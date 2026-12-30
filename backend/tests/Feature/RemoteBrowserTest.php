<?php

use App\Events\RemoteBrowserStateUpdated;
use App\Models\Room;
use App\Models\User;
use Firebase\JWT\JWT;
use Firebase\JWT\Key;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;

beforeEach(function () {
    config([
        'services.livekit.url' => 'ws://livekit:7880',
        'services.livekit.http_url' => 'http://livekit:7880',
        'services.livekit.public_url' => '',
        'services.livekit.api_key' => 'test_lk_key',
        'services.livekit.api_secret' => 'test_livekit_secret_key_minimum_32_characters',
        'services.remote_browser.enabled' => true,
        'services.remote_browser.url' => 'http://remote-browser:4000',
        'services.remote_browser.secret' => 'test-rb-secret',
    ]);
});

it('issues LiveKit JWT with canPublishData exclusively for the host (even when guest control is approved)', function () {
    $host = User::factory()->create(['name' => 'Host User']);
    $member = User::factory()->create(['name' => 'Guest User']);
    $outsider = User::factory()->create();

    $room = Room::factory()->create([
        'host_id' => $host->id,
        'guest_control_enabled' => true,
        'controller_user_id' => null,
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);

    // Outsider rejected with 403
    Sanctum::actingAs($outsider);
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/token")->assertForbidden();

    // Host gets canPublishData = true
    Sanctum::actingAs($host);
    $hostToken = $this->postJson("/api/rooms/{$room->public_id}/remote-browser/token")
        ->assertOk()
        ->assertJsonPath('data.can_control', true)
        ->json('data.token');

    $hostClaims = JWT::decode($hostToken, new Key('test_livekit_secret_key_minimum_32_characters', 'HS256'));
    expect($hostClaims->video->canSubscribe)->toBeTrue();
    expect($hostClaims->video->canPublish)->toBeFalse();
    expect($hostClaims->video->canPublishData)->toBeTrue();

    // Unapproved member gets canPublishData = false
    Sanctum::actingAs($member);
    $memberToken = $this->postJson("/api/rooms/{$room->public_id}/remote-browser/token")
        ->assertOk()
        ->assertJsonPath('data.can_control', false)
        ->json('data.token');

    $memberClaims = JWT::decode($memberToken, new Key('test_livekit_secret_key_minimum_32_characters', 'HS256'));
    expect($memberClaims->video->canPublishData)->toBeFalse();

    // Approved native playback guest STILL gets canPublishData = false (remote browser is host-exclusive)
    $room->update(['controller_user_id' => $member->id]);
    $approvedToken = $this->postJson("/api/rooms/{$room->public_id}/remote-browser/token")
        ->assertOk()
        ->assertJsonPath('data.can_control', false)
        ->json('data.token');

    $approvedClaims = JWT::decode($approvedToken, new Key('test_livekit_secret_key_minimum_32_characters', 'HS256'));
    expect($approvedClaims->video->canPublishData)->toBeFalse();
});

it('starts, controls, and stops the remote browser with SSRF protection and permission checks', function () {
    Event::fake([RemoteBrowserStateUpdated::class]);
    Http::fake([
        'http://remote-browser:4000/sessions' => Http::response([
            'session' => [
                'roomId' => 'TEST',
                'status' => 'running',
                'url' => 'https://kisskh.do/Explore?order=1&country=2',
                'quality' => '1080p',
            ],
        ], 201),
        'http://remote-browser:4000/sessions/*/input' => Http::response([
            'session' => [
                'roomId' => 'TEST',
                'status' => 'running',
                'url' => 'https://kisskh.do/Drama/Perfect-Crown/Episode-1?id=11923&ep=207851',
            ],
        ], 200),
        'http://remote-browser:4000/sessions/*' => Http::response(['stopped' => true], 200),
    ]);

    $host = User::factory()->create();
    $member = User::factory()->create();
    $room = Room::factory()->create([
        'host_id' => $host->id,
        'shared_url' => 'https://kisskh.do/Explore?order=1&country=2',
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $member->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'kisskh',
        'source_url' => 'https://kisskh.do/Explore?order=1&country=2',
        'position_ms' => 0,
        'is_playing' => true,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    // Regular member cannot start or send input
    Sanctum::actingAs($member);
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/start", [
        'url' => 'https://kisskh.do/Explore?order=1&country=2',
    ])->assertForbidden();

    // Host SSRF attempt blocked with 422
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/start", [
        'url' => 'https://127.0.0.1/secret',
    ])->assertStatus(422);

    // Host starts remote browser -> native playback paused, engine switched
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/start", [
        'url' => 'https://kisskh.do/Explore?order=1&country=2',
        'quality' => '1080p',
    ])
        ->assertOk()
        ->assertJsonPath('data.remote_browser.active', true)
        ->assertJsonPath('data.remote_browser.active_engine', 'remote_browser')
        ->assertJsonPath('data.remote_browser.quality', '1080p');

    expect((bool) $room->fresh()->playback->is_playing)->toBeFalse();

    // Host sends click input -> accepted
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/input", [
        'type' => 'click',
        'nx' => 0.5,
        'ny' => 0.5,
    ])->assertOk();

    // Regular member still cannot send input
    Sanctum::actingAs($member);
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/input", [
        'type' => 'click',
        'nx' => 0.5,
        'ny' => 0.5,
    ])->assertForbidden();

    // Host stops remote browser -> returns to native engine
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/stop")
        ->assertOk()
        ->assertJsonPath('data.remote_browser.active', false)
        ->assertJsonPath('data.remote_browser.active_engine', 'native');

    Event::assertDispatched(RemoteBrowserStateUpdated::class, 2);
});
