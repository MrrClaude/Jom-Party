<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\Request;

class ForgotPasswordController extends Controller
{
    public function sendResetLink(Request $request)
    {
        $request->validate([
            'email' => ['required', 'email'],
        ]);

        $user = User::where('email', $request->email)->first();

        if ($user) {
            $user->sendPasswordResetNotification(config('app.url').'/reset-password');
        }

        return response()->json([
            'message' => 'If an account exists with this email, a password reset link has been sent.',
        ]);
    }
}
