<?php

use App\Events\ControlRequestUpdated;
use App\Events\ControlStateUpdated;
use App\Events\SharedNavigationUpdated;
use App\Models\Room;
use App\Models\User;
use App\Support\SafeMediaUrl;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;

it('detects KissKH, Dailymotion, Twitch, TikTok, Facebook, YouTube, Vimeo, MP4, WebM, HLS, and general webpages', function () {
    expect(SafeMediaUrl::detectProvider('https://kisskh.do/Explore?order=1&country=2'))->toBe('kisskh');
    expect(SafeMediaUrl::detectProvider('https://www.youtube.com/watch?v=dQw4w9WgXcQ'))->toBe('youtube');
    expect(SafeMediaUrl::detectProvider('https://vimeo.com/76979871'))->toBe('vimeo');
    expect(SafeMediaUrl::detectProvider('https://www.dailymotion.com/video/x84sh87'))->toBe('dailymotion');
    expect(SafeMediaUrl::detectProvider('https://www.twitch.tv/shroud'))->toBe('twitch');
    expect(SafeMediaUrl::detectProvider('https://www.tiktok.com/@scout2015/video/6718335390845095173'))->toBe('tiktok');
    expect(SafeMediaUrl::detectProvider('https://www.facebook.com/facebook/videos/10153231379946729/'))->toBe('facebook');
    expect(SafeMediaUrl::detectProvider('https://cdn.example.com/movie.mp4'))->toBe('file');
    expect(SafeMediaUrl::detectProvider('https://cdn.example.com/clip.webm'))->toBe('file');
    expect(SafeMediaUrl::detectProvider('https://cdn.example.com/live/index.m3u8'))->toBe('hls');
    expect(SafeMediaUrl::detectProvider('https://example.org/watch/drama'))->toBe('webpage');
});

it('allows creating a room with a KissKH URL and initializes shared navigation history', function () {
    $host = User::factory()->create();
    Sanctum::actingAs($host);

    $response = $this->postJson('/api/rooms', [
        'title' => 'KissKH Drama Night',
        'source_url' => 'https://kisskh.do/Explore?order=1&country=2',
        'provider' => 'kisskh',
    ]);

    $response->assertOk()
        ->assertJsonPath('data.room.provider', 'kisskh')
        ->assertJsonPath('data.room.shared_url', 'https://kisskh.do/Explore?order=1&country=2')
        ->assertJsonPath('data.room.guest_control_enabled', false)
        ->assertJsonPath('data.room.can_control', true);
});

it('enforces full guest control lifecycle, single guest controller rule, playback/navigation permissions, and immediate revocation', function () {
    Event::fake([ControlStateUpdated::class, ControlRequestUpdated::class, SharedNavigationUpdated::class]);

    $host = User::factory()->create(['name' => 'Host Alex']);
    $guest1 = User::factory()->create(['name' => 'Guest Sam', 'email' => 'sam-private@example.com']);
    $guest2 = User::factory()->create(['name' => 'Guest Mia', 'email' => 'mia-private@example.com']);

    $room = Room::factory()->create([
        'host_id' => $host->id,
        'shared_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'shared_nav_history' => ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
        'shared_nav_index' => 0,
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $guest1->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $guest2->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    // 1. Regular guest cannot enable guest control or navigate before approval
    Sanctum::actingAs($guest1);
    $this->patchJson("/api/rooms/{$room->public_id}/control/settings", ['enabled' => true])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/control/request")->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://kisskh.do/Drama/Test-Drama?id=123',
    ])->assertForbidden();

    // 2. Host enables Allow Guest Control
    Sanctum::actingAs($host);
    $this->patchJson("/api/rooms/{$room->public_id}/control/settings", ['enabled' => true])
        ->assertOk()
        ->assertJsonPath('data.control.guest_control_enabled', true);

    // 3. Guest 1 requests control -> Host sees pending request
    Sanctum::actingAs($guest1);
    $req1 = $this->postJson("/api/rooms/{$room->public_id}/control/request")
        ->assertOk()
        ->assertJsonPath('data.request.status', 'pending')
        ->json('data.request.id');

    // Verify no private email leaked in broadcast
    Event::assertDispatched(ControlRequestUpdated::class, function (ControlRequestUpdated $event) {
        $payload = $event->broadcastWith();

        return $payload['status'] === 'pending'
            && ! array_key_exists('email', $payload);
    });

    // 4. Guest 1 cannot self-approve
    $this->postJson("/api/rooms/{$room->public_id}/control/requests/{$req1}/approve")->assertForbidden();

    // 5. Host approves Guest 1
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/control/requests/{$req1}/approve")
        ->assertOk()
        ->assertJsonPath('data.control.controller_user_id', $guest1->id);

    // 6. Approved Guest 1 can control native playback, while website navigation stays host-only
    Sanctum::actingAs($guest1);
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'position_ms' => 5000,
    ])
        ->assertOk()
        ->assertJsonPath('data.is_playing', true);

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://kisskh.do/Drama/Test-Drama?id=123',
    ])->assertForbidden();

    // Host exclusively controls shared website navigation (goto + back + forward)
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://kisskh.do/Drama/Test-Drama?id=123',
    ])
        ->assertOk()
        ->assertJsonPath('data.navigation.shared_url', 'https://kisskh.do/Drama/Test-Drama?id=123')
        ->assertJsonPath('data.navigation.provider', 'kisskh')
        ->assertJsonPath('data.navigation.can_go_back', true)
        ->assertJsonPath('data.navigation.can_go_forward', false);

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", ['action' => 'back'])
        ->assertOk()
        ->assertJsonPath('data.navigation.shared_url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
        ->assertJsonPath('data.navigation.can_go_forward', true);

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", ['action' => 'forward'])
        ->assertOk()
        ->assertJsonPath('data.navigation.shared_url', 'https://kisskh.do/Drama/Test-Drama?id=123');

    // Return to YouTube native source for remaining playback checks
    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", ['action' => 'back'])->assertOk();

    // 7. Unapproved Guest 2 still cannot navigate or control playback
    Sanctum::actingAs($guest2);
    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://kisskh.do/Drama/Other?id=999',
    ])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/playback", ['action' => 'pause'])->assertForbidden();

    // 8. Single-controller enforcement: Guest 2 requests & Host approves -> Guest 1 loses native playback control immediately
    $req2 = $this->postJson("/api/rooms/{$room->public_id}/control/request")
        ->assertOk()
        ->json('data.request.id');

    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/control/requests/{$req2}/approve")
        ->assertOk()
        ->assertJsonPath('data.control.controller_user_id', $guest2->id);

    Sanctum::actingAs($guest1);
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'pause',
    ])->assertForbidden();

    // 9. Host takes back control immediately -> Guest 2 loses control immediately
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/control/revoke")
        ->assertOk()
        ->assertJsonPath('data.control.controller_user_id', null);

    Sanctum::actingAs($guest2);
    $this->postJson("/api/rooms/{$room->public_id}/playback", ['action' => 'pause'])->assertForbidden();
    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://kisskh.do/Drama/Blocked?id=2',
    ])->assertForbidden();

    Event::assertDispatched(SharedNavigationUpdated::class);
    Event::assertDispatched(ControlStateUpdated::class);
});

it('rejects control requests cleanly and auto-revokes guest control when member leaves or is kicked', function () {
    $host = User::factory()->create();
    $guest = User::factory()->create();

    $room = Room::factory()->create([
        'host_id' => $host->id,
        'guest_control_enabled' => true,
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $guest->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    // Reject flow
    Sanctum::actingAs($guest);
    $req1 = $this->postJson("/api/rooms/{$room->public_id}/control/request")->assertOk()->json('data.request.id');

    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/control/requests/{$req1}/reject")->assertOk();
    expect($room->fresh()->controller_user_id)->toBeNull();

    // Re-request, approve, then kick -> controller auto-revoked
    Sanctum::actingAs($guest);
    $req2 = $this->postJson("/api/rooms/{$room->public_id}/control/request")->assertOk()->json('data.request.id');

    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/control/requests/{$req2}/approve")->assertOk();
    expect($room->fresh()->controller_user_id)->toBe($guest->id);

    $this->deleteJson("/api/rooms/{$room->public_id}/members/{$guest->id}")->assertOk();
    expect($room->fresh()->controller_user_id)->toBeNull();
});

it('blocks private/SSRF and non-HTTPS URLs in shared browser navigation', function () {
    $host = User::factory()->create();
    $room = Room::factory()->create(['host_id' => $host->id]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);

    Sanctum::actingAs($host);

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'http://kisskh.do/Explore',
    ])->assertStatus(422);

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://127.0.0.1/admin',
    ])->assertStatus(422);

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://example.com/movie.mkv',
    ])->assertStatus(422);
});
