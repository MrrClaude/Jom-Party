<?php

namespace App\Events;

use App\Models\Room;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PresenceChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class ScreenShareUpdated implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public Room $room,
    ) {}

    public function broadcastOn(): PresenceChannel
    {
        return new PresenceChannel('room.'.$this->room->public_id);
    }

    /**
     * @return array<string, mixed>
     */
    public function broadcastWith(): array
    {
        return [
            'room_id' => $this->room->public_id,
            'active' => (bool) $this->room->screen_sharing_active,
            'active_engine' => $this->room->screen_sharing_active ? 'host_share' : ($this->room->active_engine ?? 'native'),
            'host_id' => (int) $this->room->host_id,
            'broadcaster_id' => (int) $this->room->host_id,
            'label' => $this->room->screen_sharing_label,
            'started_at' => $this->room->screen_sharing_started_at?->toIso8601String(),
        ];
    }
}
