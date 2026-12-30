<?php

namespace App\Http\Controllers;

use App\Events\PlaybackUpdated;
use App\Http\Requests\Room\PlaybackUpdateRequest;
use App\Models\Room;
use App\Services\PlaybackEngineResolver;
use App\Support\SafeBroadcast;
use App\Support\SafeMediaUrl;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class PlaybackController extends ApiController
{
    public function __construct(
        private readonly PlaybackEngineResolver $engines,
    ) {}

    public function update(PlaybackUpdateRequest $request, string $public_id): JsonResponse
    {
        $room = Room::where('public_id', $public_id)->firstOrFail();

        $validated = $request->validated();

        if ($validated['action'] === 'change_source') {
            $this->authorize('changeSource', $room);
        } else {
            $this->authorize('changePlayback', $room);
        }

        if ($room->closed_at) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $actor = $request->user();
        $isHost = $actor->isHostOf($room);

        return DB::transaction(function () use ($room, $validated, $isHost) {
            $playback = $room->playback()->lockForUpdate()->firstOrFail();

            if (! $isHost) {
                $activeEngine = $this->engines->normalizeActiveEngine(
                    $room->active_engine,
                    (bool) $room->screen_sharing_active,
                    (bool) $room->remote_browser_active,
                );

                if ($activeEngine !== PlaybackEngineResolver::ENGINE_NATIVE || ! $this->engines->isNativeProvider($playback->provider)) {
                    return $this->error('Approved guests can only control native playback.', 403);
                }
            }

            if (isset($validated['expected_version']) && $playback->version !== (int) $validated['expected_version']) {
                return response()->json([
                    'success' => false,
                    'message' => 'Version conflict',
                    'data' => $this->playbackPayload($room, $playback),
                ], 409);
            }

            $nowMs = (int) round(microtime(true) * 1000);

            $updates = [];
            $roomUpdates = ['last_active_at' => now()];

            if ($validated['action'] === 'play') {
                $updates['is_playing'] = true;
                $updates['position_ms'] = isset($validated['position_ms'])
                    ? (int) $validated['position_ms']
                    : $this->computePosition($playback, $nowMs);
                $updates['anchored_at'] = $nowMs;
                $updates['version'] = $playback->version + 1;
            } elseif ($validated['action'] === 'pause') {
                $updates['is_playing'] = false;
                $updates['position_ms'] = isset($validated['position_ms'])
                    ? (int) $validated['position_ms']
                    : $this->computePosition($playback, $nowMs);
                $updates['anchored_at'] = $nowMs;
                $updates['version'] = $playback->version + 1;
            } elseif ($validated['action'] === 'seek') {
                $updates['position_ms'] = (int) $validated['position_ms'];
                $updates['anchored_at'] = $nowMs;
                $updates['version'] = $playback->version + 1;
            } elseif ($validated['action'] === 'rate') {
                $updates['position_ms'] = $this->computePosition($playback, $nowMs);
                $updates['playback_rate'] = (float) $validated['rate'];
                $updates['anchored_at'] = $nowMs;
                $updates['version'] = $playback->version + 1;
            } elseif ($validated['action'] === 'change_source') {
                $newUrl = $validated['source_url'];
                $newProvider = SafeMediaUrl::detectProvider($newUrl);
                $wantAutoPlay = array_key_exists('auto_play', $validated)
                    ? (bool) $validated['auto_play']
                    : true;
                $canAutoPlay = $wantAutoPlay
                    && $this->engines->isNativeProvider($newProvider)
                    && ! $room->screen_sharing_active
                    && ! $room->remote_browser_active;

                $updates['source_url'] = $newUrl;
                $updates['provider'] = $newProvider;
                $updates['position_ms'] = 0;
                $updates['is_playing'] = $canAutoPlay;
                $updates['anchored_at'] = $nowMs;
                $updates['version'] = $playback->version + 1;

                $history = is_array($room->shared_nav_history) ? $room->shared_nav_history : [];
                $index = min((int) $room->shared_nav_index, max(0, count($history) - 1));
                $history = array_slice($history, 0, $index + 1);
                if (end($history) !== $newUrl) {
                    $history[] = $newUrl;
                }
                if (count($history) > 50) {
                    $history = array_slice($history, -50);
                }

                $roomUpdates['shared_url'] = $newUrl;
                $roomUpdates['shared_nav_history'] = array_values($history);
                $roomUpdates['shared_nav_index'] = count($history) - 1;
            }

            $playback->update($updates);
            $playback->refresh();

            $room->update($roomUpdates);

            SafeBroadcast::toOthers(new PlaybackUpdated($room, $playback));

            return $this->success($this->playbackPayload($room, $playback), 'Playback updated');
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function playbackPayload(Room $room, object $playback): array
    {
        return [
            'room_id' => $room->id,
            'provider' => $playback->provider,
            'source_url' => $playback->source_url,
            'position_ms' => (int) $playback->position_ms,
            'is_playing' => (bool) $playback->is_playing,
            'playback_rate' => (float) $playback->playback_rate,
            'anchored_at' => (int) $playback->anchored_at,
            'version' => (int) $playback->version,
        ];
    }

    private function computePosition(object $playback, int $nowMs): int
    {
        if (! $playback->is_playing) {
            return $playback->position_ms;
        }

        $elapsed = $nowMs - $playback->anchored_at;

        return $playback->position_ms + (int) ($elapsed * $playback->playback_rate);
    }
}
