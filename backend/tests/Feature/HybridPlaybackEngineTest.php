<?php

use App\Events\ScreenShareSignalSent;
use App\Events\ScreenShareUpdated;
use App\Models\Room;
use App\Models\User;
use App\Services\PlaybackEngineResolver;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;

it('resolves playback engines in priority order native -> host_share -> optional remote_browser', function () {
    config(['services.remote_browser.enabled' => false]);
    $resolver = app(PlaybackEngineResolver::class);

    // Priority 1: Native sources
    foreach ([
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ' => 'youtube',
        'https://vimeo.com/76979871' => 'vimeo',
        'https://cdn.example.com/movie.mp4' => 'file',
        'https://cdn.example.com/movie.webm' => 'file',
        'https://cdn.example.com/live/master.m3u8' => 'hls',
    ] as $url => $expectedProvider) {
        $result = $resolver->resolveForUrl($url);
        expect($result['provider'])->toBe($expectedProvider);
        expect($result['recommended_engine'])->toBe('native');
        expect($result['supports_native_sync'])->toBeTrue();
        expect($result['remote_browser_enabled'])->toBeFalse();
        expect($result['supported_engines'])->toBe(['native', 'host_share']);
    }

    // Priority 2: Non-native websites -> host_share (never auto-selects remote_browser)
    foreach ([
        'https://kisskh.do/Explore?order=1&country=2',
        'https://www.twitch.tv/shroud',
        'https://example.org/watch/movie',
    ] as $url) {
        $result = $resolver->resolveForUrl($url);
        expect($result['recommended_engine'])->toBe('host_share');
        expect($result['supports_native_sync'])->toBeFalse();
        expect($result['supported_engines'])->toBe(['host_share']);
    }

    // Priority 3: Optional remote_browser only listed when explicitly enabled (still never recommended automatically)
    config(['services.remote_browser.enabled' => true]);
    $enabledResult = $resolver->resolveForUrl('https://kisskh.do/Explore?order=1&country=2');
    expect($enabledResult['recommended_engine'])->toBe('host_share');
    expect($enabledResult['remote_browser_enabled'])->toBeTrue();
    expect($enabledResult['supported_engines'])->toBe(['host_share', 'remote_browser']);
});

it('defaults REMOTE_BROWSER_ENABLED to false and blocks all remote-browser endpoints when disabled', function () {
    config(['services.remote_browser.enabled' => false]);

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
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    Sanctum::actingAs($host);
    $this->getJson("/api/rooms/{$room->public_id}")
        ->assertOk()
        ->assertJsonPath('data.room.remote_browser_enabled', false)
        ->assertJsonPath('data.room.can_control_remote_browser', false)
        ->assertJsonPath('data.room.recommended_engine', 'host_share')
        ->assertJsonPath('data.room.active_engine', 'native');

    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/start", [
        'url' => 'https://kisskh.do/Explore?order=1&country=2',
    ])->assertStatus(503);

    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/token")->assertStatus(503);
    $this->postJson("/api/rooms/{$room->public_id}/remote-browser/input", [
        'type' => 'click',
        'nx' => 0.5,
        'ny' => 0.5,
    ])->assertStatus(503);
});

it('switches active_engine to host_share, pauses native playback, broadcasts signal events, and blocks approved guests from host-only actions', function () {
    Event::fake([ScreenShareUpdated::class, ScreenShareSignalSent::class]);

    $host = User::factory()->create();
    $approvedGuest = User::factory()->create();

    $room = Room::factory()->create([
        'host_id' => $host->id,
        'guest_control_enabled' => true,
        'controller_user_id' => $approvedGuest->id,
        'shared_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->members()->create(['user_id' => $approvedGuest->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 10000,
        'is_playing' => true,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    // Approved guest CAN control native playback (play/pause/seek/rate)
    Sanctum::actingAs($approvedGuest);
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'seek',
        'position_ms' => 15000,
    ])->assertOk();

    // Approved guest CANNOT change room source URL, navigate shared browser, start tab share, or send tab-share offers
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://vimeo.com/76979871',
    ])->assertForbidden();

    $this->postJson("/api/rooms/{$room->public_id}/browser/navigate", [
        'action' => 'goto',
        'url' => 'https://kisskh.do/Explore',
    ])->assertForbidden();

    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start", [
        'label' => 'Guest attempt',
    ])->assertForbidden();

    // Host starts tab sharing -> active_engine becomes host_share and native playback pauses
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/start", [
        'label' => 'Drama Tab',
    ])
        ->assertOk()
        ->assertJsonPath('data.screen_share.active', true)
        ->assertJsonPath('data.screen_share.active_engine', 'host_share')
        ->assertJsonPath('data.screen_share.broadcaster_id', $host->id);

    expect($room->fresh()->active_engine)->toBe('host_share');
    expect((bool) $room->fresh()->playback->is_playing)->toBeFalse();

    // While host_share is active, approved guest cannot control native playback
    Sanctum::actingAs($approvedGuest);
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'play',
        'position_ms' => 15000,
    ])->assertForbidden();

    // Host sends signaling offer -> broadcasts ScreenShareSignalSent
    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/signaling", [
        'to' => $approvedGuest->id,
        'type' => 'offer',
        'data' => ['sdp' => 'v=0-offer'],
    ])->assertOk();

    Event::assertDispatched(ScreenShareSignalSent::class);

    // Host stops tab share -> active_engine returns to native
    $this->postJson("/api/rooms/{$room->public_id}/screen-share/stop")
        ->assertOk()
        ->assertJsonPath('data.screen_share.active', false)
        ->assertJsonPath('data.screen_share.active_engine', 'native');

    expect($room->fresh()->active_engine)->toBe('native');
});

it('syncs rooms.shared_url when the host changes source via playback endpoint', function () {
    $host = User::factory()->create();
    $room = Room::factory()->create([
        'host_id' => $host->id,
        'shared_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'shared_nav_history' => ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
        'shared_nav_index' => 0,
    ]);
    $room->members()->create(['user_id' => $host->id, 'joined_at' => now()]);
    $room->playback()->create([
        'provider' => 'youtube',
        'source_url' => 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'position_ms' => 0,
        'is_playing' => false,
        'playback_rate' => 1.0,
        'anchored_at' => 1000,
        'version' => 1,
    ]);

    Sanctum::actingAs($host);
    $this->postJson("/api/rooms/{$room->public_id}/playback", [
        'action' => 'change_source',
        'source_url' => 'https://cdn.example.com/film.mp4',
    ])->assertOk()
        ->assertJsonPath('data.provider', 'file')
        ->assertJsonPath('data.source_url', 'https://cdn.example.com/film.mp4');

    expect($room->fresh()->shared_url)->toBe('https://cdn.example.com/film.mp4');
});
