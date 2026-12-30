<?php
// Mimics a browser: sends Origin header (stateful-domain check) and persists cookies.
$base = 'http://localhost:8000/api';
$origin = 'http://localhost:5173';
$jar = __DIR__ . '/tmp_cookies.txt';

// Initialize cookie jar
if (file_exists($jar)) {
    @unlink($jar);
}

function req(string $method, string $url, array $data = [], string $origin, string $jar): array
{
    $ch = curl_init($url);
    $headers = [
        'Accept: application/json',
        'Content-Type: application/json',
        'Origin: ' . $origin,
        'Referer: ' . rtrim($origin, '/') . '/',
    ];
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_COOKIEJAR => $jar,
        CURLOPT_COOKIEFILE => $jar,
        CURLOPT_TIMEOUT => 20,
    ]);
    if (!empty($data)) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($data));
    }
    $body = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    echo "== $method $url -> $status\n";
    echo $body . "\n\n";
    return [$status, $body];
}

// Register a fresh user
$email = 'test' . time() . '@example.com';
$registerStatus = req('POST', "$base/auth/register", [
    'name' => 'Auth Tester',
    'email' => $email,
    'password' => 'Password123!',
    'password_confirmation' => 'Password123!',
], $origin, $jar);

// Login
$loginData = ['email' => $email, 'password' => 'Password123!'];
$loginStatus = req('POST', "$base/auth/login", $loginData, $origin, $jar);

// Current user (proves session is established)
$userStatus = req('GET', "$base/auth/user", [], $origin, $jar);

// Create room with valid provider
$createRoomStatus = req('POST', "$base/rooms", [
    'title' => 'Valid Room',
    'source_url' => 'https://example.com/video.mp4',
    'provider' => 'file', // Valid provider
], $origin, $jar);

// Print final status
if ($loginStatus[0] === 200 && $userStatus[0] === 200 && $createRoomStatus[0] === 200) {
    echo "SUCCESS: All requests passed!\n";
} else {
    echo "FAILURE: Login or room creation failed.\n";
}