<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\RegisterRequest;
use App\Models\User;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;

class RegisterController extends Controller
{
    public function register(RegisterRequest $request): JsonResponse
    {
        $validated = $request->validated();

        $user = User::create([
            'name' => $validated['name'],
            'email' => $validated['email'],
            'password' => bcrypt($validated['password']),
            'email_verification_token' => Str::random(60),
        ]);

        // Send verification email notification (but don't fail if mail fails)
        try {
            $user->notify(new VerifyEmail);
        } catch (\Exception $e) {
            // Log but don't block registration
        }

        if ($request->hasSession()) {
            Auth::guard('web')->login($user);
            $request->session()->regenerate();
        }

        return response()->json([
            'user' => $user->only(['id', 'name', 'email', 'avatar_path']),
            'message' => 'Registration successful. Please check your email for verification.',
        ], 201);
    }
}
