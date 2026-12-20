<?php

use App\Models\Room;
use App\Models\User;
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
