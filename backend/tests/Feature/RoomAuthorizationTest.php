<?php

use App\Models\Message;
use App\Models\Reaction;
use App\Models\Room;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Laravel\Sanctum\Sanctum;

it('prevents non-member from reading messages', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    $message = Message::factory()->create(['room_id' => $room->id]);

    $this->getJson("/api/rooms/{$room->public_id}/messages")->assertForbidden();
});

it('allows a member to read messages', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $actor->id, 'joined_at' => now()]);

    $message = Message::factory()->create(['room_id' => $room->id]);

    $this->getJson("/api/rooms/{$room->public_id}/messages")->assertOk();
});

it('accepts public https webpage links and rejects non-https or internal SSRF links in room creation', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $this->postJson('/api/rooms', [
        'title' => 'Webpage Room',
        'source_url' => 'https://kisskh.do/Explore?order=1&country=2',
        'provider' => 'webpage',
    ])->assertOk()
        ->assertJsonPath('data.room.provider', 'webpage')
        ->assertJsonPath('data.room.source_url', 'https://kisskh.do/Explore?order=1&country=2');

    $this->postJson('/api/rooms', [
        'title' => 'Insecure Room',
        'source_url' => 'http://kisskh.do/Explore?order=1',
        'provider' => 'webpage',
    ])->assertStatus(422);

    $this->postJson('/api/rooms', [
        'title' => 'Internal SSRF Room',
        'source_url' => 'https://127.0.0.1/admin',
        'provider' => 'webpage',
    ])->assertStatus(422);
});

it('accepts public https webpage links and rejects internal SSRF links in playback change', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);
    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://kisskh.do/Explore?order=1&country=2',
        'expected_version' => 1,
    ])->assertOk()
        ->assertJsonPath('data.provider', 'kisskh')
        ->assertJsonPath('data.source_url', 'https://kisskh.do/Explore?order=1&country=2');

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://example.org/watch',
        'expected_version' => 2,
    ])->assertOk()
        ->assertJsonPath('data.provider', 'webpage')
        ->assertJsonPath('data.source_url', 'https://example.org/watch');

    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://localhost:8000/secret',
        'expected_version' => 2,
    ])->assertStatus(422);
});

it('rejects case-insensitive room codes', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['code' => 'AAAAAAAA', 'host_id' => $host->id]);

    $this->postJson('/api/rooms/join', ['code' => 'aaaaaaaa'])
        ->assertStatus(404);

    $this->postJson('/api/rooms/join', ['public_id' => $room->public_id])
        ->assertOk();
});

it('prevents kicked member from accessing room', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now(), 'left_at' => now()]);

    $this->getJson("/api/rooms/{$room->public_id}")->assertForbidden();
});

it('prevents banned member from accessing room', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now(), 'banned_at' => now()]);

    $this->getJson("/api/rooms/{$room->public_id}")->assertForbidden();
});

it('prevents non-member from sending messages', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $this->postJson("/api/rooms/{$room->public_id}/messages", ['body' => 'test'])
        ->assertForbidden();
});

it('prevents non-member from deleting messages', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $message = Message::factory()->create(['room_id' => $room->id]);

    $this->deleteJson("/api/rooms/{$room->public_id}/messages/{$message->id}")->assertForbidden();
});

it('allows a member to delete their own messages', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $actor->id, 'joined_at' => now()]);

    $message = Message::factory()->create(['room_id' => $room->id]);

    $this->deleteJson("/api/rooms/{$room->public_id}/messages/{$message->id}")->assertOk();
});

it('prevents non-member from reacting', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $message = Message::factory()->create(['room_id' => $room->id]);

    $this->postJson("/api/rooms/{$room->public_id}/reactions", [
        'message_id' => $message->id,
        'emoji' => '👍'
    ])
        ->assertForbidden();
});

it('allows a member to react', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $actor->id, 'joined_at' => now()]);
    $message = Message::factory()->create(['room_id' => $room->id]);

    $this->postJson("/api/rooms/{$room->public_id}/reactions", [
        'message_id' => $message->id,
        'emoji' => '👍'
    ])
        ->assertCreated();
});

it('allows an ordinary member to view a room', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now()]);

    $this->getJson("/api/rooms/{$room->public_id}")->assertOk();
});