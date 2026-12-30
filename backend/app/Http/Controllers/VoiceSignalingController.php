<?php

namespace App\Http\Controllers;

use App\Events\VoiceSignalSent;
use App\Exceptions\RoomActionException;
use App\Http\Requests\Room\VoiceModerationRequest;
use App\Models\Room;
use App\Services\VoiceModerationService;
use App\Support\SafeBroadcast;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

class VoiceSignalingController extends ApiController
{
    private const QUEUE_TTL = 300;

    public function __construct(
        private readonly VoiceModerationService $moderation,
    ) {}

    public function moderate(VoiceModerationRequest $request, string $roomId, int $userId): JsonResponse
    {
        $room = Room::where('public_id', $roomId)->firstOrFail();

        if ($room->closed_at) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('moderateVoice', $room);

        try {
            $result = $this->moderation->setVoiceBlocked(
                $room,
                $request->user(),
                $userId,
                (bool) $request->validated('blocked'),
            );
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(
            $result,
            $result['voice_blocked'] ? 'Member voice blocked' : 'Member voice unblocked',
        );
    }

    public function peers(Request $request, string $roomId)
    {
        $room = Room::where('public_id', $roomId)->firstOrFail();

        if ($room->closed_at) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $members = $room->members()
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->with('user:id,name')
            ->get();

        $turn = config('services.rtc.turn');

        return $this->success([
            'room' => [
                'public_id' => $room->public_id,
            ],
            'peers' => $members->map(function ($member) use ($room) {
                $isHost = (int) $member->user_id === (int) $room->host_id;

                return [
                    'id' => (string) $member->user_id,
                    'name' => $member->user?->name ?? 'Participant',
                    'avatar' => $member->user?->avatar_path ?? '',
                    'is_host' => $isHost,
                    'voice_blocked' => ! $isHost && $member->isVoiceBlocked(),
                    'voice_blocked_at' => ! $isHost ? $member->voice_blocked_at?->toIso8601String() : null,
                ];
            })->values(),
            'turn' => ($turn && ! empty($turn['urls'])) ? [
                'urls' => $turn['urls'],
                'username' => $turn['username'],
                'credential' => $turn['credential'],
            ] : null,
        ]);
    }

    public function send(Request $request, string $roomId)
    {
        $room = Room::where('public_id', $roomId)->firstOrFail();

        if ($room->closed_at) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $validated = $request->validate([
            'to' => 'required|integer',
            'type' => 'required|in:offer,answer,ice',
            'data' => 'required|array',
        ]);

        if ((int) $validated['to'] === (int) $request->user()->id) {
            return $this->error('Cannot send signal to yourself', 422);
        }

        $member = $room->members()
            ->where('user_id', $request->user()->id)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->first();

        if (! $member) {
            return $this->error('You are not a member of this room', 403);
        }

        $target = $room->members()
            ->where('user_id', $validated['to'])
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->first();

        if (! $target) {
            return $this->error('Target is not an active member of this room', 403);
        }

        if ($validated['type'] === 'offer' || $validated['type'] === 'answer') {
            if (! isset($validated['data']['sdp']) || ! is_string($validated['data']['sdp'])) {
                return $this->error('Invalid SDP payload', 422);
            }
        }

        if ($validated['type'] === 'ice') {
            if (! isset($validated['data']['candidate']) || ! is_string($validated['data']['candidate'])) {
                return $this->error('Invalid ICE candidate', 422);
            }
        }

        $payloadData = $validated['data'];

        // Server-side SDP direction enforcement for blocked members (prevents transmitting while allowing listening)
        if ($validated['type'] === 'offer' || $validated['type'] === 'answer') {
            $senderBlocked = (int) $member->user_id !== (int) $room->host_id && $member->isVoiceBlocked();
            $targetBlocked = (int) $target->user_id !== (int) $room->host_id && $target->isVoiceBlocked();

            if ($senderBlocked) {
                $payloadData['sdp'] = $this->moderation->enforceSdpDirection(
                    (string) $payloadData['sdp'],
                    'recvonly',
                );
            } elseif ($targetBlocked) {
                $payloadData['sdp'] = $this->moderation->enforceSdpDirection(
                    (string) $payloadData['sdp'],
                    'sendonly',
                );
            }
        }

        $senderId = (int) $request->user()->id;
        $targetId = (int) $validated['to'];
        $queueKey = "voice:{$room->public_id}:{$targetId}:{$senderId}";

        Cache::lock("lock:{$queueKey}", 5)->block(3, function () use ($queueKey, $senderId, $validated, $payloadData): void {
            $queue = Cache::get($queueKey, []);
            $queue[] = [
                'from' => $senderId,
                'type' => $validated['type'],
                'data' => $payloadData,
                'created_at' => now()->toIso8601String(),
            ];

            Cache::put($queueKey, $queue, self::QUEUE_TTL);
        });

        SafeBroadcast::toOthers(new VoiceSignalSent($room, $senderId, $targetId, (string) $validated['type']));

        return $this->success(['accepted' => true]);
    }

    public function receive(Request $request, string $roomId)
    {
        $room = Room::where('public_id', $roomId)->firstOrFail();

        if ($room->closed_at) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $recipientId = (int) $request->user()->id;
        $peer = $request->has('peer') ? $request->integer('peer') : 0;

        if ($peer > 0) {
            $queueKey = "voice:{$room->public_id}:{$recipientId}:{$peer}";
            $queue = Cache::lock("lock:{$queueKey}", 5)->block(3, function () use ($queueKey): array {
                $items = Cache::get($queueKey, []);
                Cache::forget($queueKey);

                return is_array($items) ? $items : [];
            });

            $messages = array_values(array_filter(
                $queue,
                fn (array $item) => (int) ($item['from'] ?? 0) === $peer,
            ));

            return $this->success(['messages' => $messages]);
        }

        $memberIds = $room->members()
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->pluck('user_id')
            ->map(fn ($id) => (int) $id)
            ->filter(fn (int $id) => $id !== $recipientId)
            ->all();

        $messages = [];
        foreach ($memberIds as $senderId) {
            $queueKey = "voice:{$room->public_id}:{$recipientId}:{$senderId}";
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

        return $this->success(['messages' => $messages]);
    }
}
