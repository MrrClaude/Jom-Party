<?php

namespace App\Events;

use App\Models\Room;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PresenceChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class SharedNavigationUpdated implements ShouldBroadcastNow
{
    use Dispatchable, InteractsWithSockets, SerializesModels;

    public function __construct(
        public Room $room,
        public string $provider,
        public int $updatedByUserId,
        public ?string $updatedByName,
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
        $history = is_array($this->room->shared_nav_history) ? $this->room->shared_nav_history : [];
        $index = (int) $this->room->shared_nav_index;

        return [
            'room_id' => $this->room->public_id,
            'shared_url' => $this->room->shared_url,
            'provider' => $this->provider,
            'can_go_back' => $index > 0,
            'can_go_forward' => $index < (count($history) - 1),
            'history_length' => count($history),
            'nav_index' => $index,
            'updated_by_user_id' => $this->updatedByUserId,
            'updated_by_name' => $this->updatedByName,
        ];
    }
}
