<?php

use App\Events\VoiceSignalSent;
use App\Models\Room;
use App\Models\User;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;

it('allows active room members to list voice peers and exchange WebRTC voice signals', function () {
    Event::fake([VoiceSignalSent::class]);

    $host = User::factory()->create(['name' => 'PC Host']);
    $androidViewer = User::factory()->create(['name' => 'Android Viewer']);
    $outsider = User::factory()->create();

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $androidViewer->id, 'joined_at' => now()]);

    // Outsider blocked
    Sanctum::actingAs($outsider);
    $this->getJson("/api/rooms/{$room->public_id}/voice/peers")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/voice/signaling", [
        'to' => $host->id,
        'type' => 'offer',
        'data' => ['sdp' => 'v=0'],
    ])->assertForbidden();

    // Host lists peers
    Sanctum::actingAs($host);
    $this->getJson("/api/rooms/{$room->public_id}/voice/peers")
        ->assertOk()
        ->assertJsonCount(2, 'data.peers');

    // Cannot signal yourself
    $this->postJson("/api/rooms/{$room->public_id}/voice/signaling", [
        'to' => $host->id,
        'type' => 'offer',
        'data' => ['sdp' => 'v=0'],
    ])->assertStatus(422);

    // Host sends voice offer to Android viewer
    $this->postJson("/api/rooms/{$room->public_id}/voice/signaling", [
        'to' => $androidViewer->id,
        'type' => 'offer',
        'data' => ['sdp' => 'v=0-voice-offer', 'type' => 'offer'],
    ])->assertOk();

    Event::assertDispatched(VoiceSignalSent::class);

    // Android viewer receives all queued voice signals (without needing peer query param)
    Sanctum::actingAs($androidViewer);
    $this->getJson("/api/rooms/{$room->public_id}/voice/signaling")
        ->assertOk()
        ->assertJsonPath('data.messages.0.from', $host->id)
        ->assertJsonPath('data.messages.0.type', 'offer')
        ->assertJsonPath('data.messages.0.data.sdp', 'v=0-voice-offer');

    // Second fetch is empty (consumed)
    $this->getJson("/api/rooms/{$room->public_id}/voice/signaling")
        ->assertOk()
        ->assertJsonCount(0, 'data.messages');
});
