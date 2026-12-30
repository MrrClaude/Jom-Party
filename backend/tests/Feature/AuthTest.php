<?php

use App\Models\User;
use Illuminate\Contracts\Auth\PasswordBroker;
use Illuminate\Contracts\Hashing\Hasher;
use Illuminate\Foundation\Testing\RefreshDatabase;

uses(RefreshDatabase::class);

test('users can register', function () {
    $response = $this->post('/api/auth/register', [
        'name' => 'Test User',
        'email' => 'test@example.com',
        'password' => 'password123',
        'password_confirmation' => 'password123',
    ]);

    $response->assertStatus(201)
        ->assertJsonStructure(['user' => ['id', 'name', 'email', 'avatar_path']]);
});

test('users can login', function () {
    User::factory()->create([
        'name' => 'Test User',
        'email' => 'test@example.com',
        'password' => bcrypt('password123'),
    ]);

    $response = $this->post('/api/auth/login', [
        'email' => 'test@example.com',
        'password' => 'password123',
    ]);

    $response->assertStatus(200)
        ->assertJsonStructure(['user' => ['id', 'name', 'email', 'avatar_path']]);
});

test('login fails with invalid credentials', function () {
    $response = $this->post('/api/auth/login', [
        'email' => 'test@example.com',
        'password' => 'wrongpassword',
    ]);

    $response->assertStatus(401)
        ->assertJson(['message' => 'The provided credentials are incorrect.']);
});

test('users can request password reset link', function () {
    User::factory()->create([
        'email' => 'test@example.com',
        'password' => bcrypt('password123'),
    ]);

    $response = $this->post('/api/auth/forgot-password', [
        'email' => 'test@example.com',
    ]);

    $response->assertStatus(200);
});

test('users can logout', function () {
    $user = User::factory()->create([
        'email' => 'test@example.com',
        'password' => bcrypt('password123'),
    ]);

    $response = $this->actingAs($user, 'sanctum')
        ->post('/api/auth/logout');

    $response->assertStatus(200)
        ->assertJson(['message' => 'Logged out successfully']);
});

test('users can reset password with valid token', function () {
    $user = User::factory()->create([
        'email' => 'test@example.com',
        'password' => bcrypt('password123'),
    ]);

    // Generate a real password reset token via Laravel's broker
    $token = app(PasswordBroker::class)->createToken($user);

    $response = $this->post('/api/auth/reset-password', [
        'token' => $token,
        'email' => 'test@example.com',
        'password' => 'newpassword123',
        'password_confirmation' => 'newpassword123',
    ]);

    $response->assertStatus(200)
        ->assertJson(['message' => 'Password reset successfully. Please sign in.']);

    // Confirm the new password works
    $this->assertTrue(
        app(Hasher::class)->check('newpassword123', $user->fresh()->password)
    );
});

test('stateful session login persists user and logout clears the session', function () {
    User::factory()->create([
        'name' => 'Alex Rivera',
        'email' => 'alex@example.com',
        'password' => bcrypt('password123'),
    ]);

    $headers = [
        'Origin' => 'http://localhost:5173',
        'Referer' => 'http://localhost:5173/login',
    ];

    $loginResponse = $this->withHeaders($headers)->postJson('/api/auth/login', [
        'email' => 'alex@example.com',
        'password' => 'password123',
    ]);

    $loginResponse->assertStatus(200)
        ->assertJsonPath('user.email', 'alex@example.com');

    $userResponse = $this->withHeaders($headers)->getJson('/api/auth/user');
    $userResponse->assertStatus(200)
        ->assertJsonPath('email', 'alex@example.com');

    $logoutResponse = $this->withHeaders($headers)->postJson('/api/auth/logout');
    $logoutResponse->assertStatus(200)
        ->assertJson(['message' => 'Logged out successfully']);

    expect(auth('web')->check())->toBeFalse();
});

test('stateful registration and login work from an ngrok HTTPS origin', function () {
    $headers = [
        'Host' => 'glacier-recycled-routing.ngrok-free.dev',
        'Origin' => 'https://glacier-recycled-routing.ngrok-free.dev',
        'Referer' => 'https://glacier-recycled-routing.ngrok-free.dev/register',
        'X-Forwarded-Proto' => 'https',
        'X-Forwarded-Host' => 'glacier-recycled-routing.ngrok-free.dev',
    ];

    $registerResponse = $this->withHeaders($headers)->postJson('/api/auth/register', [
        'name' => 'Phone Friend',
        'email' => 'friend@example.com',
        'password' => 'password123',
        'password_confirmation' => 'password123',
    ]);

    $registerResponse->assertStatus(201)
        ->assertJsonPath('user.email', 'friend@example.com');

    $this->withHeaders($headers)
        ->getJson('/api/auth/user')
        ->assertOk()
        ->assertJsonPath('email', 'friend@example.com');

    $this->withHeaders($headers)
        ->postJson('/api/auth/logout')
        ->assertOk();

    $this->withHeaders($headers)
        ->postJson('/api/auth/login', [
            'email' => 'friend@example.com',
            'password' => 'password123',
        ])
        ->assertOk()
        ->assertJsonPath('user.email', 'friend@example.com');

    $this->withHeaders($headers)
        ->getJson('/api/auth/user')
        ->assertOk()
        ->assertJsonPath('email', 'friend@example.com');
});
