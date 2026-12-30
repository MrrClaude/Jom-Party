<?php

namespace App\Services;

use App\Events\PlaybackUpdated;
use App\Events\RemoteBrowserStateUpdated;
use App\Events\ScreenShareSignalSent;
use App\Events\ScreenShareUpdated;
use App\Exceptions\RoomActionException;
use App\Models\Room;
use App\Models\User;
use App\Support\SafeBroadcast;
use Illuminate\Support\Facades\Cache;

class ScreenShareService
{
    private const QUEUE_TTL = 180;

    /**
     * @return array<string, mixed>
     */
    public function start(Room $room, ?string $label = null): array
    {
        if ($room->closed_at) {
            throw new RoomActionException('Room is closed', 410);
        }

        $cleanLabel = filled($label) ? trim($label) : 'Shared tab';
        $wasRemoteBrowser = (bool) $room->remote_browser_active;
        $pausedPlayback = null;

        // Pause native playback so two audio streams never play simultaneously
        $playback = $room->playback()->first();
        if ($playback && $playback->is_playing) {
            $playback->update([
                'is_playing' => false,
                'anchored_at' => (int) round(microtime(true) * 1000),
                'version' => $playback->version + 1,
            ]);
            $pausedPlayback = $playback->refresh();
        }

        $room->update([
            'active_engine' => PlaybackEngineResolver::ENGINE_HOST_SHARE,
            'screen_sharing_active' => true,
            'screen_sharing_started_at' => now(),
            'screen_sharing_label' => $cleanLabel,
            'remote_browser_active' => false,
            'remote_browser_started_at' => null,
            'last_active_at' => now(),
        ]);

        $room->refresh();

        if ($wasRemoteBrowser) {
            app(RemoteBrowserService::class)->notifyStop($room->public_id);
            SafeBroadcast::toOthers(new RemoteBrowserStateUpdated($room));
        }

        if ($pausedPlayback) {
            SafeBroadcast::toOthers(new PlaybackUpdated($room, $pausedPlayback));
        }

        SafeBroadcast::toOthers(new ScreenShareUpdated($room));

        return $this->statePayload($room);
    }

    /**
     * @return array<string, mixed>
     */
    public function stop(Room $room): array
    {
        $wasActive = (bool) $room->screen_sharing_active;

        $nextEngine = ($room->remote_browser_active && config('services.remote_browser.enabled', false))
            ? PlaybackEngineResolver::ENGINE_REMOTE_BROWSER
            : PlaybackEngineResolver::ENGINE_NATIVE;

        $room->update([
            'active_engine' => $nextEngine,
            'screen_sharing_active' => false,
            'screen_sharing_started_at' => null,
            'screen_sharing_label' => null,
            'last_active_at' => now(),
        ]);

        $room->refresh();

        if ($wasActive) {
            SafeBroadcast::toOthers(new ScreenShareUpdated($room));
        }

        return $this->statePayload($room);
    }

    /**
     * @return array<string, mixed>
     */
    public function peers(Room $room): array
    {
        $members = $room->members()
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->with('user:id,name')
            ->orderBy('joined_at')
            ->get();

        $turn = config('services.rtc.turn');

        return [
            'room' => [
                'public_id' => $room->public_id,
                'host_id' => (int) $room->host_id,
            ],
            'screen_share' => $this->statePayload($room),
            'peers' => $members->map(function ($member) use ($room) {
                return [
                    'id' => (int) $member->user_id,
                    'name' => $member->user?->name ?? 'Participant',
                    'is_host' => (int) $member->user_id === (int) $room->host_id,
                ];
            })->values()->all(),
            'turn' => ($turn && ! empty($turn['urls'])) ? [
                'urls' => $turn['urls'],
                'username' => $turn['username'],
                'credential' => $turn['credential'],
            ] : null,
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     */
    public function sendSignal(Room $room, User $sender, int $targetUserId, string $type, array $data): void
    {
        if ($room->closed_at) {
            throw new RoomActionException('Room is closed', 410);
        }

        if ((int) $sender->id === $targetUserId) {
            throw new RoomActionException('Cannot send signal to yourself', 422);
        }

        $senderActive = $room->members()
            ->where('user_id', $sender->id)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->exists();

        if (! $senderActive) {
            throw new RoomActionException('You are not an active member of this room', 403);
        }

        $targetActive = $room->members()
            ->where('user_id', $targetUserId)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->exists();

        if (! $targetActive) {
            throw new RoomActionException('Target is not an active member of this room', 403);
        }

        $broadcasterId = (int) $room->host_id;

        if ($type === 'offer' && ! $sender->isHostOf($room)) {
            throw new RoomActionException('Only the room host can send tab-sharing offers', 403);
        }

        if ($type === 'answer') {
            if ((int) $sender->id === $broadcasterId || $targetUserId !== $broadcasterId) {
                throw new RoomActionException('Screen-sharing answers must be sent from a viewer to the room host', 403);
            }
        }

        if ($type === 'offer' || $type === 'answer') {
            if (! isset($data['sdp']) || ! is_string($data['sdp'])) {
                throw new RoomActionException('Invalid SDP payload', 422);
            }
        }

        if ($type === 'ice') {
            if (! isset($data['candidate']) || ! is_string($data['candidate'])) {
                throw new RoomActionException('Invalid ICE candidate', 422);
            }
        }

        $queueKey = $this->queueKey($room->public_id, $targetUserId, (int) $sender->id);
        $senderId = (int) $sender->id;

        Cache::lock("lock:{$queueKey}", 5)->block(3, function () use ($queueKey, $senderId, $type, $data): void {
            $queue = Cache::get($queueKey, []);
            $queue[] = [
                'from' => $senderId,
                'type' => $type,
                'data' => $data,
                'created_at' => now()->toIso8601String(),
            ];

            Cache::put($queueKey, $queue, self::QUEUE_TTL);
        });

        SafeBroadcast::toOthers(new ScreenShareSignalSent($room, $senderId, $targetUserId, $type));
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function receiveSignals(Room $room, User $recipient, ?int $peerId = null): array
    {
        if ($peerId !== null && $peerId > 0) {
            $queueKey = $this->queueKey($room->public_id, (int) $recipient->id, $peerId);
            $queue = Cache::lock("lock:{$queueKey}", 5)->block(3, function () use ($queueKey): array {
                $items = Cache::get($queueKey, []);
                Cache::forget($queueKey);

                return is_array($items) ? $items : [];
            });

            return array_values(array_filter(
                $queue,
                fn (array $item) => (int) ($item['from'] ?? 0) === $peerId,
            ));
        }

        $memberIds = $room->members()
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->pluck('user_id')
            ->map(fn ($id) => (int) $id)
            ->filter(fn (int $id) => $id !== (int) $recipient->id)
            ->all();

        $messages = [];
        foreach ($memberIds as $senderId) {
            $queueKey = $this->queueKey($room->public_id, (int) $recipient->id, $senderId);
            $queue = Cache::lock("lock:{$queueKey}", 5)->block(3, function () use ($queueKey): array {
                $items = Cache::get($queueKey, []);
                if (! empty($items)) {
                    Cache::forget($queueKey);
                }

                return is_array($items) ? $items : [];
            });
            if (! empty($queue)) {
                array_push($messages, ...$queue);
            }
        }

        return $messages;
    }

    /**
     * @return array<string, mixed>
     */
    public function statePayload(Room $room): array
    {
        $activeEngine = app(PlaybackEngineResolver::class)->normalizeActiveEngine(
            $room->active_engine,
            (bool) $room->screen_sharing_active,
            (bool) $room->remote_browser_active,
        );

        return [
            'active' => (bool) $room->screen_sharing_active,
            'active_engine' => $activeEngine,
            'host_id' => (int) $room->host_id,
            'broadcaster_id' => (int) $room->host_id,
            'label' => $room->screen_sharing_label,
            'started_at' => $room->screen_sharing_started_at?->toIso8601String(),
        ];
    }

    private function queueKey(string $publicId, int $toUserId, int $fromUserId): string
    {
        return "screen:{$publicId}:{$toUserId}:{$fromUserId}";
    }
}
