<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;

class ResetPasswordController extends Controller
{
    public function reset(Request $request)
    {
        $request->validate([
            'token' => ['required', 'string'],
            'email' => ['required', 'email'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
        ]);

        $status = Password::reset(
            ['email' => $request->email, 'token' => $request->token, 'password' => $request->password],
            function ($user) use ($request) {
                $user->password = Hash::make($request->string('password'));
                $user->save();
            }
        );

        if ($status === Password::PASSWORD_RESET) {
            return response()->json(['message' => 'Password reset successfully. Please sign in.']);
        }

        return response()->json(['message' => 'Invalid reset token.'], 400);
    }

    public function show(string $token)
    {
        return response()->json([
            'message' => 'Reset password page. Use POST /auth/reset-password with your token.',
            'token' => $token,
        ]);
    }
}
