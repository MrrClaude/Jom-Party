<?php

use App\Http\Controllers\Auth\EmailVerificationController;
use App\Http\Controllers\Auth\ForgotPasswordController;
use App\Http\Controllers\Auth\GoogleController;
use App\Http\Controllers\Auth\LoginController;
use App\Http\Controllers\Auth\LogoutController;
use App\Http\Controllers\Auth\RegisterController;
use App\Http\Controllers\Auth\ResetPasswordController;
use App\Http\Controllers\FavoriteController;
use App\Http\Controllers\MessageController;
use App\Http\Controllers\PlaybackController;
use App\Http\Controllers\PlaybackStateController;
use App\Http\Controllers\ReactionController;
use App\Http\Controllers\RemoteBrowserController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\RoomControlController;
use App\Http\Controllers\RoomController;
use App\Http\Controllers\ScreenShareController;
use App\Http\Controllers\TimeController;
use App\Http\Controllers\UserController;
use App\Http\Controllers\VoiceSignalingController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

Route::post('/auth/register', [RegisterController::class, 'register']);
Route::post('/auth/login', [LoginController::class, 'login']);
Route::post('/auth/logout', [LogoutController::class, 'logout'])->middleware('auth:sanctum');
Route::get('/auth/user', function (Request $request) {
    return response()->json($request->user());
})->middleware('auth:sanctum');

Route::middleware('web')->group(function () {
    Route::get('/auth/google/redirect', [GoogleController::class, 'redirect']);
    Route::get('/auth/google/callback', [GoogleController::class, 'callback']);
});

Route::post('/auth/forgot-password', [ForgotPasswordController::class, 'sendResetLink']);
Route::post('/auth/reset-password', [ResetPasswordController::class, 'reset']);
Route::get('/auth/reset-password/{token}', [ResetPasswordController::class, 'show'])->name('password.reset');

Route::patch('/auth/user', [UserController::class, 'update'])->middleware('auth:sanctum');
Route::patch('/auth/user/password', [UserController::class, 'updatePassword'])->middleware('auth:sanctum');

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/user', function (Request $request) {
        return response()->json($request->user());
    });

    Route::post('/user/avatar', [UserController::class, 'uploadAvatar'])->middleware('throttle:10,1');
    Route::delete('/user', [UserController::class, 'delete']);

    Route::post('/rooms', [RoomController::class, 'store']);
    Route::get('/rooms/recent', [RoomController::class, 'recent']);
    Route::get('/rooms/{room}', [RoomController::class, 'show']);
    Route::patch('/rooms/{room}', [RoomController::class, 'update']);
    Route::delete('/rooms/{room}', [RoomController::class, 'destroy']);

    Route::post('/rooms/join', [RoomController::class, 'join'])->middleware('throttle:30,1');
    Route::post('/rooms/{room}/leave', [RoomController::class, 'leave']);

    Route::get('/rooms/{room}/members', [RoomController::class, 'members']);
    Route::delete('/rooms/{room}/members/{user}', [RoomController::class, 'kick']);
    Route::post('/rooms/{room}/ban', [RoomController::class, 'ban']);
    Route::post('/rooms/{room}/close', [RoomController::class, 'close']);
    Route::post('/rooms/{room}/transfer', [RoomController::class, 'transfer']);

    Route::post('/rooms/{room}/playback', [PlaybackController::class, 'update'])->middleware('throttle:60,1');
    Route::get('/rooms/{room}/playback', [PlaybackStateController::class, 'show']);

    Route::get('/rooms/{room}/voice/peers', [VoiceSignalingController::class, 'peers']);
    Route::post('/rooms/{room}/voice/signaling', [VoiceSignalingController::class, 'send']);
    Route::get('/rooms/{room}/voice/signaling', [VoiceSignalingController::class, 'receive']);
    Route::patch('/rooms/{room}/members/{user}/voice', [VoiceSignalingController::class, 'moderate'])->middleware('throttle:30,1');

    Route::post('/rooms/{room}/screen-share/start', [ScreenShareController::class, 'start'])->middleware('throttle:20,1');
    Route::post('/rooms/{room}/screen-share/stop', [ScreenShareController::class, 'stop'])->middleware('throttle:20,1');
    Route::get('/rooms/{room}/screen-share/peers', [ScreenShareController::class, 'peers']);
    Route::post('/rooms/{room}/screen-share/signaling', [ScreenShareController::class, 'send'])->middleware('throttle:120,1');
    Route::get('/rooms/{room}/screen-share/signaling', [ScreenShareController::class, 'receive']);

    Route::get('/rooms/{room}/control', [RoomControlController::class, 'show']);
    Route::patch('/rooms/{room}/control/settings', [RoomControlController::class, 'updateSettings'])->middleware('throttle:30,1');
    Route::post('/rooms/{room}/control/request', [RoomControlController::class, 'requestControl'])->middleware('throttle:15,1');
    Route::post('/rooms/{room}/control/requests/{controlRequest}/approve', [RoomControlController::class, 'approve'])->middleware('throttle:30,1');
    Route::post('/rooms/{room}/control/requests/{controlRequest}/reject', [RoomControlController::class, 'reject'])->middleware('throttle:30,1');
    Route::post('/rooms/{room}/control/revoke', [RoomControlController::class, 'revoke'])->middleware('throttle:30,1');
    Route::post('/rooms/{room}/browser/navigate', [RoomControlController::class, 'navigate'])->middleware('throttle:30,1');

    Route::post('/rooms/{room}/remote-browser/start', [RemoteBrowserController::class, 'start'])->middleware('throttle:10,1');
    Route::post('/rooms/{room}/remote-browser/stop', [RemoteBrowserController::class, 'stop'])->middleware('throttle:20,1');
    Route::post('/rooms/{room}/remote-browser/token', [RemoteBrowserController::class, 'token'])->middleware('throttle:30,1');
    Route::post('/rooms/{room}/remote-browser/input', [RemoteBrowserController::class, 'input'])->middleware('throttle:120,1');

    Route::get('/rooms/{room}/messages', [MessageController::class, 'index']);
    Route::post('/rooms/{room}/messages', [MessageController::class, 'store']);
    Route::delete('/rooms/{room}/messages/{message}', [MessageController::class, 'delete']);

    Route::post('/rooms/{room}/reactions', [ReactionController::class, 'store']);

    Route::get('/favorites', [FavoriteController::class, 'index']);
    Route::post('/favorites', [FavoriteController::class, 'store']);
    Route::delete('/favorites', [FavoriteController::class, 'delete']);

    Route::post('/reports', [ReportController::class, 'store']);

    Route::get('/auth/verify-email', [EmailVerificationController::class, 'verify'])->name('verification.verify');
    Route::post('/auth/verify-email', [EmailVerificationController::class, 'resend'])->name('verification.resend');
    Route::get('/auth/resend-verification', [EmailVerificationController::class, 'showResendForm'])->name('verification.showResend');
});

Route::get('/time', [TimeController::class, 'show']);
