<?php

use App\Events\PlaybackUpdated;
use App\Events\RoomMembersUpdated;
use App\Models\Room;
use App\Models\User;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;

it('requires authentication for playback update', function () {
    $user = User::factory()->create();
    $room = Room::factory()->create(['host_id' => $user->id]);

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
    ])->assertUnauthorized();
});

it('rejects old expected_version with 409', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $user->id]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    $response = $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'expected_version' => 999,
    ]);

    $response->assertStatus(409)->assertJson([
        'message' => 'Version conflict',
    ]);
});

it('allows host to update playback and bumps version', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $user->id]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    $response = $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'expected_version' => 1,
    ]);

    $response->assertOk()->assertJsonStructure([
        'success',
        'data' => ['version', 'is_playing', 'position_ms', 'anchored_at'],
        'message',
    ]);

    $this->assertDatabaseHas('room_playback', [
        'room_id' => $room->id,
        'version' => 2,
        'is_playing' => true,
    ]);
});

it('prevents non-member from updating playback', function () {
    $member = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($member);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
    ])->assertForbidden();
});

it('returns server time', function () {
    $this->getJson('/api/time')->assertOk()->assertJsonStructure([
        'success',
        'data' => ['server_time_ms'],
        'message',
    ]);
});

it('retrieves current playback state for an active member via GET playback endpoint', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 45000,
        'is_playing' => true,
        'playback_rate' => 1.25,
        'anchored_at' => 1700000000000,
        'version' => 4,
    ]);

    Sanctum::actingAs($member);

    $this->getJson("/api/rooms/{$room->public_id}/playback")
        ->assertOk()
        ->assertJsonPath('data.provider', 'youtube')
        ->assertJsonPath('data.position_ms', 45000)
        ->assertJsonPath('data.is_playing', true)
        ->assertJsonPath('data.playback_rate', 1.25)
        ->assertJsonPath('data.version', 4);
});

it('returns current playback state on 409 version conflict and dispatches PlaybackUpdated on valid commands', function () {
    Event::fake([PlaybackUpdated::class]);

    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 15000,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 3,
    ]);

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'expected_version' => 1,
    ])
        ->assertStatus(409)
        ->assertJsonPath('data.version', 3)
        ->assertJsonPath('data.position_ms', 15000);

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'position_ms' => 22000,
        'expected_version' => 3,
    ])
        ->assertOk()
        ->assertJsonPath('data.version', 4)
        ->assertJsonPath('data.is_playing', true)
        ->assertJsonPath('data.position_ms', 22000);

    Event::assertDispatched(PlaybackUpdated::class, 1);
});

it('broadcasts RoomMembersUpdated without private user data when members join and leave', function () {
    Event::fake([RoomMembersUpdated::class]);

    $host = User::factory()->create();
    $guest = User::factory()->create(['email' => 'private-guest@example.com']);

    $room = Room::factory()->create(['host_id' => $host->id, 'code' => 'SYNC1234']);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    Sanctum::actingAs($guest);

    $this->postJson('/api/rooms/join', ['code' => 'SYNC1234'])->assertOk();
    $this->postJson("/api/rooms/{$room->public_id}/leave")->assertOk();

    Event::assertDispatched(RoomMembersUpdated::class, function (RoomMembersUpdated $event) use ($guest) {
        $payload = $event->broadcastWith();

        return $event->action === 'joined'
            && $payload['user_id'] === $guest->id
            && $payload['member_count'] === 2
            && ! array_key_exists('email', $payload);
    });

    Event::assertDispatched(RoomMembersUpdated::class, function (RoomMembersUpdated $event) use ($guest) {
        $payload = $event->broadcastWith();

        return $event->action === 'left'
            && $payload['user_id'] === $guest->id
            && $payload['member_count'] === 1;
    });
});

it('auto-plays native video links on change_source while keeping websites paused and honoring auto_play=false', function () {
    Event::fake([PlaybackUpdated::class]);

    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 12000,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    // Native playable video link -> automatically sets is_playing=true and position_ms=0
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://example.com/movie.mp4',
        'expected_version' => 1,
    ])
        ->assertOk()
        ->assertJsonPath('data.provider', 'file')
        ->assertJsonPath('data.source_url', 'https://example.com/movie.mp4')
        ->assertJsonPath('data.position_ms', 0)
        ->assertJsonPath('data.is_playing', true)
        ->assertJsonPath('data.version', 2);

    // Explicit auto_play=false stays paused
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://vimeo.com/76979871',
        'auto_play' => false,
        'expected_version' => 2,
    ])
        ->assertOk()
        ->assertJsonPath('data.provider', 'vimeo')
        ->assertJsonPath('data.is_playing', false)
        ->assertJsonPath('data.version', 3);

    // Non-native website URL stays is_playing=false (uses Host Tab Share)
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://kisskh.do/Explore?order=1',
        'auto_play' => true,
        'expected_version' => 3,
    ])
        ->assertOk()
        ->assertJsonPath('data.provider', 'kisskh')
        ->assertJsonPath('data.is_playing', false)
        ->assertJsonPath('data.version', 4);

    Event::assertDispatched(PlaybackUpdated::class, 3);
});
