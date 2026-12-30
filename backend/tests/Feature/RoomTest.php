<?php

use App\Models\Room;
use App\Models\User;
use Laravel\Sanctum\Sanctum;

it('requires authentication to create a room', function () {
    $this->postJson('/api/rooms', [
        'title' => 'Test Room',
        'source_url' => 'https://example.com/video.mp4',
        'provider' => 'file',
    ])->assertUnauthorized();
});

it('requires authentication to join a room', function () {
    $this->postJson('/api/rooms/join', [
        'code' => 'AAAAAAAA',
    ])->assertUnauthorized();
});

it('requires authentication for host-only actions', function () {
    $room = Room::factory()->create(['host_id' => User::factory()->create()->id]);

    $this->patchJson("/api/rooms/{$room->public_id}", ['title' => 'x'])->assertUnauthorized();
    $this->deleteJson("/api/rooms/{$room->public_id}")->assertUnauthorized();
    $this->postJson("/api/rooms/{$room->public_id}/close")->assertUnauthorized();
    $this->postJson("/api/rooms/{$room->public_id}/ban", ['user_id' => 1])->assertUnauthorized();
    $this->deleteJson("/api/rooms/{$room->public_id}/members/1")->assertUnauthorized();
    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => 1])->assertUnauthorized();
    $this->postJson("/api/rooms/{$room->public_id}/playback", ['action' => 'play'])->assertUnauthorized();
});

it('allows a host to create a room with playback', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $response = $this->postJson('/api/rooms', [
        'title' => 'Party',
        'source_url' => 'https://example.com/video.mp4',
        'provider' => 'file',
    ]);

    $response->assertOk()->assertJsonStructure([
        'success',
        'data' => ['room' => [
            'id', 'public_id', 'code', 'title', 'host_id', 'is_locked',
            'provider', 'source_url', 'position_ms', 'is_playing',
            'playback_rate', 'version', 'member_count',
        ]],
        'message',
    ]);

    $data = $response->json('data.room');

    expect($data['host_id'])->toBe($user->id);
    expect($data['member_count'])->toBe(1);
    expect($data['is_playing'])->toBeFalse();
    expect($data['version'])->toBe(1);
    expect($data['position_ms'])->toBe(0);
    expect($data['provider'])->toBe('file');
});

it('allows a host to lock and update a room', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $response = $this->patchJson("/api/rooms/{$room->public_id}", [
        'title' => 'Locked Party',
        'is_locked' => true,
    ]);

    $response->assertOk();

    $this->assertDatabaseHas('rooms', [
        'id' => $room->id,
        'title' => 'Locked Party',
        'is_locked' => true,
    ]);
});

it('allows a host to delete their room', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $this->deleteJson("/api/rooms/{$room->public_id}")->assertOk();

    $this->assertDatabaseMissing('rooms', ['id' => $room->id]);
});

it('allows a host to kick an active member', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    $this->deleteJson("/api/rooms/{$room->public_id}/members/{$member->id}")->assertOk();

    $this->assertDatabaseHas('room_members', [
        'room_id' => $room->id,
        'user_id' => $member->id,
    ]);
    expect($room->fresh()->members()->where('user_id', $member->id)->value('left_at'))->not()->toBeNull();
    expect($room->fresh()->members()->where('user_id', $member->id)->value('banned_at'))->toBeNull();
});

it('prevents a host from kicking themselves', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    $this->deleteJson("/api/rooms/{$room->public_id}/members/{$host->id}")->assertStatus(400);
});

it('allows a host to ban a member', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    $this->postJson("/api/rooms/{$room->public_id}/ban", ['user_id' => $member->id])->assertOk();

    $this->assertDatabaseHas('room_members', [
        'room_id' => $room->id,
        'user_id' => $member->id,
    ]);
    expect($room->fresh()->members()->where('user_id', $member->id)->value('banned_at'))->not()->toBeNull();
});

it('prevents a host from banning themselves', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    $this->postJson("/api/rooms/{$room->public_id}/ban", ['user_id' => $host->id])->assertStatus(400);
});

it('allows a host to close their room', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $this->postJson("/api/rooms/{$room->public_id}/close")->assertOk();

    $this->assertDatabaseHas('rooms', [
        'id' => $room->id,
    ]);
    expect($room->fresh()->closed_at)->not()->toBeNull();
});

it('shuts down the whole room when closed: pauses playback, removes members, hides from recent rooms, and rejects further access with 410', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();
    $outsider = User::factory()->create();

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 12000,
        'is_playing' => true,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/close")
        ->assertOk()
        ->assertJsonPath('data.room.member_count', 0);

    $room->refresh();
    expect($room->closed_at)->not()->toBeNull();
    expect((bool) $room->playback->fresh()->is_playing)->toBeFalse();
    expect($room->members()->whereNull('left_at')->count())->toBe(0);

    // Closed room is removed from active recent rooms and cannot be opened or controlled
    $this->getJson('/api/rooms/recent')
        ->assertOk()
        ->assertJsonCount(0, 'data');

    $this->getJson("/api/rooms/{$room->public_id}")->assertStatus(410);
    $this->getJson("/api/rooms/{$room->public_id}/members")->assertStatus(410);
    $this->patchJson("/api/rooms/{$room->public_id}", ['title' => 'Edited'])->assertStatus(410);
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'expected_version' => 2,
    ])->assertStatus(410);

    // Former member also receives 410 Gone
    Sanctum::actingAs($member);
    $this->getJson("/api/rooms/{$room->public_id}")->assertStatus(410);
    $this->getJson('/api/rooms/recent')->assertOk()->assertJsonCount(0, 'data');

    // Outsider who was never a member still receives 403 Forbidden
    Sanctum::actingAs($outsider);
    $this->getJson("/api/rooms/{$room->public_id}")->assertForbidden();
});

it('allows a host to transfer hosting to a member', function () {
    $host = User::factory()->create();
    $newHost = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $newHost->id, 'joined_at' => now()]);

    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $newHost->id])->assertOk();

    $this->assertDatabaseHas('rooms', ['id' => $room->id, 'host_id' => $newHost->id]);
});

it('prevents a host from transferring to themselves', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $host->id])->assertStatus(400);
});

it('prevents a host from transferring to a non-member', function () {
    $host = User::factory()->create();
    $outsider = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $outsider->id])->assertStatus(422);
});

it('requires active membership for playback control', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();
    Sanctum::actingAs($member);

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
        'action' => 'play',
        'expected_version' => 1,
    ])->assertForbidden();
});

it('prevents non-member from host-only actions', function () {
    $actor = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($actor);

    $room = Room::factory()->create(['host_id' => $host->id]);

    $this->patchJson("/api/rooms/{$room->public_id}", ['title' => 'x'])->assertForbidden();
    $this->deleteJson("/api/rooms/{$room->public_id}")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/close")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/ban", ['user_id' => $actor->id])->assertForbidden();
    $this->deleteJson("/api/rooms/{$room->public_id}/members/{$actor->id}")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $host->id])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/playback", ['action' => 'play'])->assertForbidden();
});

it('prevents regular member from host-only actions', function () {
    $member = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($member);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    $before = $room->title;

    $this->patchJson("/api/rooms/{$room->public_id}", ['title' => 'Hacked'])->assertForbidden();
    $this->deleteJson("/api/rooms/{$room->public_id}")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/close")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/ban", ['user_id' => $host->id])->assertForbidden();

    $this->assertDatabaseHas('rooms', ['id' => $room->id, 'title' => $before]);
});

it('rejects joining a closed room with 410', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => User::factory()->create()->id, 'closed_at' => now()]);

    $this->postJson('/api/rooms/join', ['code' => $room->code])->assertStatus(410);
});

it('rejects joining a locked room as non-member with 403', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => User::factory()->create()->id, 'is_locked' => true]);

    $this->postJson('/api/rooms/join', ['code' => $room->code])->assertStatus(403);
});

it('rejects joining as banned user with 403', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now(), 'banned_at' => now(), 'left_at' => now()]);

    $this->postJson('/api/rooms/join', ['code' => $room->code])->assertStatus(403);
});

it('allows a member to join and leave an open room', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now()]);

    $this->postJson('/api/rooms/join', ['public_id' => $room->public_id])->assertOk();
    $this->postJson("/api/rooms/{$room->public_id}/leave")->assertOk();

    expect($room->fresh()->members()->where('user_id', $user->id)->value('left_at'))->not()->toBeNull();
});

it('prevents the host from leaving their own room', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    $this->postJson("/api/rooms/{$room->public_id}/leave")->assertStatus(400);
});

it('lists recent rooms for a member', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    $host = User::factory()->create();
    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now()]);

    $this->getJson('/api/rooms/recent')->assertOk()->assertJsonStructure(['success', 'data', 'message']);
});

it('shows a room to an active member', function () {
    $user = User::factory()->create();
    $host = User::factory()->create();
    Sanctum::actingAs($user);

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $user->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    $this->getJson("/api/rooms/{$room->public_id}")->assertOk()->assertJsonStructure([
        'success', 'data' => ['room' => [
            'id', 'public_id', 'code', 'title', 'is_host', 'can_view', 'is_locked',
            'provider', 'source_url', 'position_ms', 'is_playing', 'playback_rate', 'version', 'member_count',
        ]], 'message',
    ]);
});

it('prevents a regular member from performing any host action including kick, ban, transfer, lock, close, delete, and playback', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();
    $otherMember = User::factory()->create();
    Sanctum::actingAs($member);

    $room = Room::factory()->create(['host_id' => $host->id, 'is_locked' => false]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $otherMember->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'file',
        'source_url' => 'https://example.com/video.mp4',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    $this->patchJson("/api/rooms/{$room->public_id}", ['title' => 'Taken Over'])->assertForbidden();
    $this->patchJson("/api/rooms/{$room->public_id}", ['is_locked' => true])->assertForbidden();
    $this->deleteJson("/api/rooms/{$room->public_id}")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/close")->assertForbidden();
    $this->deleteJson("/api/rooms/{$room->public_id}/members/{$otherMember->id}")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/ban", ['user_id' => $otherMember->id])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $member->id])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'expected_version' => 1,
    ])->assertForbidden();

    $room->refresh();
    expect($room->host_id)->toBe($host->id);
    expect($room->is_locked)->toBeFalse();
    expect($room->closed_at)->toBeNull();
});

it('allows a new user to join an open room by invite code and view active members with roles', function () {
    $host = User::factory()->create(['name' => 'Host User']);
    $guest = User::factory()->create(['name' => 'Guest User']);

    $room = Room::factory()->create(['host_id' => $host->id, 'code' => 'JOIN1234']);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    Sanctum::actingAs($guest);

    $this->postJson('/api/rooms/join', ['code' => 'JOIN1234'])
        ->assertOk()
        ->assertJsonPath('data.room.code', 'JOIN1234')
        ->assertJsonPath('data.room.member_count', 2);

    $this->getJson("/api/rooms/{$room->public_id}/members")
        ->assertOk()
        ->assertJsonFragment([
            'user_id' => $host->id,
            'user_name' => 'Host User',
            'role' => 'host',
        ])
        ->assertJsonFragment([
            'user_id' => $guest->id,
            'user_name' => 'Guest User',
            'role' => 'member',
        ]);
});

it('allows former host to leave after transferring host to another member', function () {
    $host = User::factory()->create();
    $member = User::factory()->create();

    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    Sanctum::actingAs($host);

    $this->postJson("/api/rooms/{$room->public_id}/transfer", ['user_id' => $member->id])->assertOk();
    $this->postJson("/api/rooms/{$room->public_id}/leave")->assertOk();

    expect($room->fresh()->host_id)->toBe($member->id);
    expect($room->fresh()->members()->where('user_id', $host->id)->value('left_at'))->not()->toBeNull();
});

it('rate limits room join attempts', function () {
    $user = User::factory()->create();
    Sanctum::actingAs($user);

    for ($i = 0; $i < 30; $i++) {
        $this->postJson('/api/rooms/join', ['code' => 'UNKNOWN1'])->assertStatus(404);
    }

    $this->postJson('/api/rooms/join', ['code' => 'UNKNOWN1'])->assertStatus(429);
});
