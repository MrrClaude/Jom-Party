<?php

namespace App\Events;

use App\Models\Room;
use App\Models\RoomPlayback;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PresenceChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class PlaybackUpdated implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public Room $room,
        public RoomPlayback $playback,
    ) {}

    public function broadcastOn(): PresenceChannel
    {
        return new PresenceChannel('room.'.$this->room->public_id);
    }

    public function broadcastWith(): array
    {
        return [
            'room_id' => $this->room->public_id,
            'provider' => $this->playback->provider,
            'source_url' => $this->playback->source_url,
            'position_ms' => $this->playback->position_ms,
            'is_playing' => $this->playback->is_playing,
            'playback_rate' => $this->playback->playback_rate,
            'anchored_at' => $this->playback->anchored_at,
            'version' => $this->playback->version,
        ];
    }
}
