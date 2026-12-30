<?php

namespace App\Events;

use App\Models\Room;
use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PresenceChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;
use Illuminate\Queue\SerializesModels;

class RemoteBrowserStateUpdated implements ShouldBroadcastNow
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
            'active_engine' => $this->room->active_engine ?? 'native',
            'remote_browser_active' => (bool) $this->room->remote_browser_active,
            'remote_browser_quality' => $this->room->remote_browser_quality ?? '720p',
            'remote_browser_started_at' => $this->room->remote_browser_started_at?->toIso8601String(),
            'shared_url' => $this->room->shared_url,
        ];
    }
}
