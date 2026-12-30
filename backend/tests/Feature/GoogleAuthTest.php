<?php

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Socialite\Facades\Socialite;
use Laravel\Socialite\Two\User as GoogleUser;

uses(RefreshDatabase::class);

function mockGoogleUser($attributes = [])
{
    $googleUser = Mockery::mock(GoogleUser::class);
    $googleUser->shouldReceive('getId')->andReturn($attributes['id'] ?? 'google_123');
    $googleUser->shouldReceive('getEmail')->andReturn($attributes['email'] ?? 'googleuser@example.com');
    $googleUser->shouldReceive('getName')->andReturn($attributes['name'] ?? 'Google User');
    $googleUser->shouldReceive('getNickname')->andReturn('googleuser');

    return $googleUser;
}

function mockSocialiteProvider($googleUser)
{
    $provider = Mockery::mock(\Laravel\Socialite\Contracts\Provider::class);
    $provider->shouldReceive('stateless')->andReturnSelf();
    $provider->shouldReceive('user')->andReturn($googleUser);
    Socialite::shouldReceive('driver')->with('google')->andReturn($provider);
}

beforeEach(function () {
    config(['app.frontend_url' => 'http://localhost:5173']);
});

test('google redirect returns 302', function () {
    $this->get('/api/auth/google/redirect')->assertStatus(302);
});

test('google callback logs in existing google user with session cookie and stays authenticated on api user', function () {
    $user = User::factory()->create([
        'google_id' => 'google_123',
        'provider' => 'google',
        'email' => 'googleuser@example.com',
        'email_verified_at' => now(),
        'password' => null,
    ]);
    mockSocialiteProvider(mockGoogleUser([
        'id' => 'google_123',
        'email' => 'googleuser@example.com',
        'name' => 'Google User',
    ]));

    $callbackResponse = $this->withHeaders([
        'Referer' => 'https://accounts.google.com/',
    ])->get('/api/auth/google/callback');

    $callbackResponse
        ->assertRedirect('http://localhost:5173/dashboard')
        ->assertCookie(config('session.cookie'));

    $this->assertAuthenticatedAs($user, 'web');

    $this->withHeaders([
        'Origin' => 'http://localhost:5173',
        'Referer' => 'http://localhost:5173/dashboard',
    ])->getJson('/api/auth/user')
        ->assertStatus(200)
        ->assertJsonPath('email', 'googleuser@example.com');
});

test('google callback creates new user for new google account with session cookie and redirects to dashboard', function () {
    mockSocialiteProvider(mockGoogleUser([
        'id' => 'google_new_456',
        'email' => 'newgoogle@example.com',
        'name' => 'New Google User',
    ]));

    $this->withHeaders([
        'Referer' => 'https://accounts.google.com/',
    ])->get('/api/auth/google/callback')
        ->assertRedirect('http://localhost:5173/dashboard')
        ->assertCookie(config('session.cookie'));

    $this->assertDatabaseHas('users', [
        'google_id' => 'google_new_456',
        'provider' => 'google',
        'email' => 'newgoogle@example.com',
    ]);

    $created = User::where('email', 'newgoogle@example.com')->first();
    expect($created->email_verified_at)->not->toBeNull();
    $this->assertAuthenticatedAs($created, 'web');
});

test('google callback links existing email account and redirects straight to dashboard', function () {
    $existing = User::factory()->create([
        'email' => 'googleuser@example.com',
        'google_id' => null,
        'provider' => null,
        'email_verified_at' => null,
        'password' => bcrypt('password123'),
    ]);
    mockSocialiteProvider(mockGoogleUser([
        'id' => 'google_789',
        'email' => 'googleuser@example.com',
        'name' => 'Google User',
    ]));

    $this->withHeaders([
        'Referer' => 'https://accounts.google.com/',
    ])->get('/api/auth/google/callback')
        ->assertRedirect('http://localhost:5173/dashboard')
        ->assertCookie(config('session.cookie'));

    $existing->refresh();
    expect($existing->google_id)->toBe('google_789');
    expect($existing->email_verified_at)->not->toBeNull();
    $this->assertAuthenticatedAs($existing, 'web');
});

test('google callback returns google_failed when socialite throws exception', function () {
    Socialite::shouldReceive('driver')->with('google')->andReturn(
        Mockery::mock(\Laravel\Socialite\Contracts\Provider::class, function ($mock) {
            $mock->shouldReceive('stateless')->andReturnSelf();
            $mock->shouldReceive('user')->andThrow(new \Exception('Invalid code'));
        })
    );
    $this->get('/api/auth/google/callback')->assertRedirect('http://localhost:5173/login?error=google_failed');
    $this->assertGuest();
});

test('google callback returns google_failed when google user has no id', function () {
    $googleUser = Mockery::mock(GoogleUser::class);
    $googleUser->shouldReceive('getId')->andReturn(null);
    $googleUser->shouldReceive('getEmail')->andReturn('googleuser@example.com');
    mockSocialiteProvider($googleUser);
    $this->get('/api/auth/google/callback')->assertRedirect('http://localhost:5173/login?error=google_failed');
    $this->assertGuest();
});

test('existing email password login still works', function () {
    User::factory()->create([
        'email' => 'existing@example.com',
        'password' => bcrypt('password123'),
        'google_id' => null,
        'provider' => null,
    ]);
    $this->post('/api/auth/login', [
        'email' => 'existing@example.com',
        'password' => 'password123',
    ])->assertStatus(200);
    $this->assertAuthenticated();
});

test('google redirect and callback use ngrok HTTPS origin instead of localhost when accessed remotely', function () {
    $ngrokHeaders = [
        'Host' => 'glacier-recycled-routing.ngrok-free.dev',
        'X-Forwarded-Proto' => 'https',
        'X-Forwarded-Host' => 'glacier-recycled-routing.ngrok-free.dev',
    ];

    $redirectResponse = $this->withHeaders($ngrokHeaders)->get('/api/auth/google/redirect');
    $redirectResponse->assertStatus(302);
    expect($redirectResponse->headers->get('Location'))->toContain(
        urlencode('https://glacier-recycled-routing.ngrok-free.dev/api/auth/google/callback')
    );

    mockSocialiteProvider(mockGoogleUser([
        'id' => 'google_ngrok_999',
        'email' => 'phonegoogle@example.com',
        'name' => 'Phone Google User',
    ]));

    $this->withHeaders($ngrokHeaders)
        ->get('/api/auth/google/callback')
        ->assertRedirect('https://glacier-recycled-routing.ngrok-free.dev/dashboard')
        ->assertCookie(config('session.cookie'));
});
