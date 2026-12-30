<?php

use App\Events\VoiceModerationUpdated;
use App\Models\Room;
use App\Models\User;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;

function createRoomWithMembers(User $owner, array $members): Room
{
    $room = Room::factory()->create(['host_id' => $owner->id]);
    $room->members()->create(['user_id' => $owner->id, 'joined_at' => now()]);
    foreach ($members as $member) {
        $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);
    }
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    return $room;
}

it('allows only the verified room owner to block and unblock a member voice and persists state across reloads', function () {
    Event::fake([VoiceModerationUpdated::class]);

    $owner = User::factory()->create(['name' => 'Room Owner']);
    $member = User::factory()->create(['name' => 'Guest Member']);
    $otherMember = User::factory()->create(['name' => 'Other Member']);
    $outsider = User::factory()->create(['name' => 'Outsider']);

    $room = createRoomWithMembers($owner, [$member, $otherMember]);

    // Non-owner member cannot block or unblock anyone
    Sanctum::actingAs($member);
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$otherMember->id}/voice", [
        'blocked' => true,
    ])->assertForbidden();

    // Outsider cannot moderate
    Sanctum::actingAs($outsider);
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$member->id}/voice", [
        'blocked' => true,
    ])->assertForbidden();

    // Owner cannot block themselves
    Sanctum::actingAs($owner);
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$owner->id}/voice", [
        'blocked' => true,
    ])->assertStatus(422);

    // Owner cannot block a non-member
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$outsider->id}/voice", [
        'blocked' => true,
    ])->assertNotFound();

    // Owner blocks member voice
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$member->id}/voice", [
        'blocked' => true,
    ])
        ->assertOk()
        ->assertJsonPath('data.user_id', $member->id)
        ->assertJsonPath('data.voice_blocked', true)
        ->assertJsonPath('data.blocked_by_id', $owner->id);

    Event::assertDispatched(VoiceModerationUpdated::class, function (VoiceModerationUpdated $event) use ($member, $owner) {
        $payload = $event->broadcastWith();

        return $payload['user_id'] === $member->id
            && $payload['voice_blocked'] === true
            && $payload['blocked_by_id'] === $owner->id;
    });

    // Persists in DB and reflected on room reload, members list, and voice peers
    Sanctum::actingAs($member);
    $this->getJson("/api/rooms/{$room->public_id}")
        ->assertOk()
        ->assertJsonPath('data.room.my_voice_blocked', true);

    $this->getJson("/api/rooms/{$room->public_id}/members")
        ->assertOk()
        ->assertJsonFragment([
            'user_id' => $member->id,
            'voice_blocked' => true,
        ]);

    $this->getJson("/api/rooms/{$room->public_id}/voice/peers")
        ->assertOk()
        ->assertJsonFragment([
            'id' => (string) $member->id,
            'voice_blocked' => true,
        ]);

    // Blocked member STILL cannot unblock themselves
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$member->id}/voice", [
        'blocked' => false,
    ])->assertForbidden();

    // Owner unblocks member voice
    Sanctum::actingAs($owner);
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$member->id}/voice", [
        'blocked' => false,
    ])
        ->assertOk()
        ->assertJsonPath('data.voice_blocked', false)
        ->assertJsonPath('data.blocked_by_id', null);

    Sanctum::actingAs($member);
    $this->getJson("/api/rooms/{$room->public_id}")
        ->assertOk()
        ->assertJsonPath('data.room.my_voice_blocked', false);
});

it('enforces receive-only and send-only SDP directions on the signaling server for blocked members', function () {
    $owner = User::factory()->create();
    $blockedMember = User::factory()->create();
    $room = createRoomWithMembers($owner, [$blockedMember]);

    // Owner blocks member
    Sanctum::actingAs($owner);
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$blockedMember->id}/voice", [
        'blocked' => true,
    ])->assertOk();

    // Even if the blocked member tampers with their client and sends an a=sendrecv SDP with outbound SSRCs,
    // the server rewrites it to a=recvonly and strips outbound audio SSRC/MSID lines.
    $tamperedSdp = "v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\na=msid:stream1 track1\r\na=ssrc:12345 cname:hack\r\n";

    Sanctum::actingAs($blockedMember);
    $this->postJson("/api/rooms/{$room->public_id}/voice/signaling", [
        'to' => $owner->id,
        'type' => 'offer',
        'data' => ['sdp' => $tamperedSdp, 'type' => 'offer'],
    ])->assertOk();

    Sanctum::actingAs($owner);
    $receivedByOwner = $this->getJson("/api/rooms/{$room->public_id}/voice/signaling")
        ->assertOk()
        ->json('data.messages.0.data.sdp');

    expect($receivedByOwner)->toContain("a=recvonly\r\n");
    expect($receivedByOwner)->not->toContain('a=sendrecv');
    expect($receivedByOwner)->not->toContain('a=ssrc:');
    expect($receivedByOwner)->not->toContain('a=msid:');
    expect(str_ends_with($receivedByOwner, "\r\n"))->toBeTrue();

    // When owner (or any unblocked peer) sends an offer/answer TO the blocked member,
    // the server rewrites it to a=sendonly so the blocked member still hears others.
    $ownerSdp = "v=0\r\no=- 456 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\na=ssrc:99999 cname:owner\r\n";
    $this->postJson("/api/rooms/{$room->public_id}/voice/signaling", [
        'to' => $blockedMember->id,
        'type' => 'answer',
        'data' => ['sdp' => $ownerSdp, 'type' => 'answer'],
    ])->assertOk();

    Sanctum::actingAs($blockedMember);
    $receivedByBlocked = $this->getJson("/api/rooms/{$room->public_id}/voice/signaling")
        ->assertOk()
        ->json('data.messages.0.data.sdp');

    expect($receivedByBlocked)->toContain("a=sendonly\r\n");
    expect($receivedByBlocked)->toContain('a=ssrc:99999 cname:owner');
    expect($receivedByBlocked)->not->toContain('a=sendrecv');

    // After unblocking, a=sendrecv is allowed again
    Sanctum::actingAs($owner);
    $this->patchJson("/api/rooms/{$room->public_id}/members/{$blockedMember->id}/voice", [
        'blocked' => false,
    ])->assertOk();

    Sanctum::actingAs($blockedMember);
    $this->postJson("/api/rooms/{$room->public_id}/voice/signaling", [
        'to' => $owner->id,
        'type' => 'offer',
        'data' => ['sdp' => $tamperedSdp, 'type' => 'offer'],
    ])->assertOk();

    Sanctum::actingAs($owner);
    $afterUnblock = $this->getJson("/api/rooms/{$room->public_id}/voice/signaling")
        ->assertOk()
        ->json('data.messages.0.data.sdp');

    expect($afterUnblock)->toContain("a=sendrecv\r\n");
});

it('isolates voice blocking strictly per room so other rooms remain unaffected', function () {
    $ownerA = User::factory()->create();
    $ownerB = User::factory()->create();
    $member = User::factory()->create();

    $roomA = createRoomWithMembers($ownerA, [$member]);
    $roomB = createRoomWithMembers($ownerB, [$member]);

    Sanctum::actingAs($ownerA);
    $this->patchJson("/api/rooms/{$roomA->public_id}/members/{$member->id}/voice", [
        'blocked' => true,
    ])->assertOk();

    // Room A shows blocked
    Sanctum::actingAs($member);
    $this->getJson("/api/rooms/{$roomA->public_id}")
        ->assertOk()
        ->assertJsonPath('data.room.my_voice_blocked', true);

    // Room B remains completely unaffected
    $this->getJson("/api/rooms/{$roomB->public_id}")
        ->assertOk()
        ->assertJsonPath('data.room.my_voice_blocked', false);

    $this->getJson("/api/rooms/{$roomB->public_id}/voice/peers")
        ->assertOk()
        ->assertJsonFragment([
            'id' => (string) $member->id,
            'voice_blocked' => false,
        ]);
});
