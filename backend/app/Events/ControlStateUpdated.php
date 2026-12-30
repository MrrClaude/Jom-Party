<?php

namespace App\Events;

use App\Models\Room;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PresenceChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class ControlStateUpdated implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public Room $room,
        public ?string $controllerName,
        public int $pendingCount,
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
            'guest_control_enabled' => (bool) $this->room->guest_control_enabled,
            'controller_user_id' => $this->room->controller_user_id !== null
                ? (int) $this->room->controller_user_id
                : null,
            'controller_name' => $this->controllerName,
            'pending_count' => $this->pendingCount,
        ];
    }
}
