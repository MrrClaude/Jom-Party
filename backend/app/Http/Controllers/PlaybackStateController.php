<?php

namespace App\Http\Controllers;

use App\Models\Room;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PlaybackStateController extends ApiController
{
    public function show(Request $request, string $public_id): JsonResponse
    {
        $room = Room::where('public_id', $public_id)->firstOrFail();

        if ($room->closed_at && ($request->user()->isHostOf($room) || $room->members()->where('user_id', $request->user()->id)->whereNull('banned_at')->exists())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $playback = $room->playback;

        return $this->success([
            'room_id' => $room->id,
            'provider' => $playback?->provider,
            'source_url' => $playback?->source_url,
            'position_ms' => $playback?->position_ms,
            'is_playing' => $playback ? (bool) $playback->is_playing : false,
            'playback_rate' => $playback?->playback_rate,
            'anchored_at' => $playback?->anchored_at,
            'version' => $playback?->version,
        ], 'Playback state retrieved');
    }
}