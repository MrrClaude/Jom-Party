<?php

namespace App\Events;

use App\Models\Room;
use App\Models\RoomControlRequest;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PresenceChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class ControlRequestUpdated implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public Room $room,
        public RoomControlRequest $controlRequest,
        public ?string $userName,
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
            'request_id' => (int) $this->controlRequest->id,
            'user_id' => (int) $this->controlRequest->user_id,
            'user_name' => $this->userName,
            'status' => $this->controlRequest->status,
            'decided_at' => $this->controlRequest->decided_at?->toIso8601String(),
        ];
    }
}
