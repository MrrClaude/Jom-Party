<?php

use App\Events\ScreenShareUpdated;
use App\Models\Room;
use App\Models\User;
use Illuminate\Broadcasting\BroadcastException;
use Illuminate\Contracts\Broadcasting\Factory as BroadcastFactory;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;

it('allows the host to start and stop tab screen sharing and broadcasts state', function () {
    Event::fake([ScreenShareUpdated::class]);

    $host = User::factory()->create();
    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    Sanctum::actingAs($host);

    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start", [
        'label' => 'Chrome Movie Tab',
    ])->assertOk()
        ->assertJsonPath('data.screen_share.active', true)
        ->assertJsonPath('data.screen_share.label', 'Chrome Movie Tab');

    $room->refresh();
    expect($room->screen_sharing_active)->toBeTrue();
    expect($room->screen_sharing_label)->toBe('Chrome Movie Tab');

    $this->postJson("/api/rooms/{$room->public_id}/screen-share/stop")
        ->assertOk()
        ->assertJsonPath('data.screen_share.active', false);

    $room->refresh();
    expect($room->screen_sharing_active)->toBeFalse();
    expect($room->screen_sharing_label)->toBeNull();

    Event::assertDispatched(ScreenShareUpdated::class, 2);
});

it('prevents non-members and regular members from starting or stopping screen sharing', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();
    $outsider = User::factory()->create();

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    // Regular member cannot start/stop
    Sanctum::actingAs($member);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start", ['label' => 'Hack'])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/stop")->assertForbidden();

    // Non-member cannot start/stop or view peers/signaling
    Sanctum::actingAs($outsider);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/stop")->assertForbidden();
    $this->getJson("/api/rooms/{$room->public_id}/screen-share/peers")->assertForbidden();
    $this->getJson("/api/rooms/{$room->public_id}/screen-share/signaling")->assertForbidden();
});

it('enforces host-only offer signaling and allows viewer answer and ice exchange', function () {
    $host = User::factory()->create();
    $viewer = User::factory()->create();

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $viewer->id, 'joined_at' => now()]);

    // Viewer cannot send an offer
    Sanctum::actingAs($viewer);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/signaling", [
        'to' => $host->id,
        'type' => 'offer',
        'data' => ['sdp' => 'v=0...'],
    ])->assertForbidden();

    // Host sends offer to viewer
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/signaling", [
        'to' => $viewer->id,
        'type' => 'offer',
        'data' => ['sdp' => 'v=0-host-offer'],
    ])->assertOk();

    // Viewer receives offer and sends answer back to host
    Sanctum::actingAs($viewer);
    $this->getJson("/api/rooms/{$room->public_id}/screen-share/signaling?peer={$host->id}")
        ->assertOk()
        ->assertJsonPath('data.messages.0.type', 'offer')
        ->assertJsonPath('data.messages.0.data.sdp', 'v=0-host-offer');

    $this->postJson("/api/rooms/{$room->public_id}/screen-share/signaling", [
        'to' => $host->id,
        'type' => 'answer',
        'data' => ['sdp' => 'v=0-viewer-answer'],
    ])->assertOk();

    // Host receives viewer's answer
    Sanctum::actingAs($host);
    $this->getJson("/api/rooms/{$room->public_id}/screen-share/signaling")
        ->assertOk()
        ->assertJsonPath('data.messages.0.type', 'answer')
        ->assertJsonPath('data.messages.0.data.sdp', 'v=0-viewer-answer');
});

it('automatically stops screen sharing when host transfers role or closes room', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();

    $room = Room::factory()->create([
        'host_id' => $host->id,
        'screen_sharing_active' => true,
        'screen_sharing_label' => 'Movie Tab',
        'screen_sharing_started_at' => now(),
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $member->id])->assertOk();

    $room->refresh();
    expect($room->host_id)->toBe($member->id);
    expect($room->screen_sharing_active)->toBeFalse();
    expect($room->screen_sharing_label)->toBeNull();

    // New host starts screen sharing, then closes room -> screen sharing stops
    Sanctum::actingAs($member);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start")->assertOk();
    expect($room->fresh()->screen_sharing_active)->toBeTrue();

    $this->postJson("/api/rooms/{$room->public_id}/close")->assertOk();
    expect($room->fresh()->screen_sharing_active)->toBeFalse();
});

it('still succeeds when reverb broadcaster is unreachable', function () {
    $host = User::factory()->create();
    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    $mockBroadcaster = Mockery::mock(BroadcastFactory::class);
    $mockBroadcaster->shouldReceive('event')
        ->andThrow(new BroadcastException('Pusher error: cURL error 7: Failed to connect to localhost port 8080'));
    app()->instance(BroadcastFactory::class, $mockBroadcaster);

    Sanctum::actingAs($host);

    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start", [
        'label' => 'Chrome Tab',
    ])->assertOk()
        ->assertJsonPath('data.screen_share.active', true);

    expect($room->fresh()->screen_sharing_active)->toBeTrue();
});
