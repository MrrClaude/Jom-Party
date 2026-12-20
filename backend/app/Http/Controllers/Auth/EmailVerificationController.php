<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class EmailVerificationController extends Controller
{
    /**
     * Verify a user's email address using the token from the verification link.
     */
    public function verify(Request $request): RedirectResponse
    {
        $request->validate([
            'token' => ['required', 'string'],
        ]);

        $user = User::where('email_verification_token', $request->string('token')->toString())
            ->first();

        if (! $user) {
            return redirect()->route('verify-email')
                ->with('error', 'This verification link is invalid or has expired.');
        }

        if ($user->email_verified_at !== null) {
            return redirect()->route('verify-email')
                ->with('status', 'Email already verified. Please sign in.');
        }

        $user->forceFill([
            'email_verified_at' => now(),
            'email_verification_token' => null,
        ])->save();

        if (! Auth::guard('web')->check()) {
            Auth::login($user);
        }

        return redirect()->route('verify-email')
            ->with('status', 'Email verified successfully. You can now sign in.');
    }

    /**
     * Resend the verification link to the authenticated user.
     */
    public function resend(Request $request): JsonResponse
    {
        $request->validate([
            'email' => ['required', 'email', 'exists:users,email'],
        ]);

        $user = User::where('email', $request->string('email')->toString())->first();

        if (! $user) {
            return response()->json([
                'message' => 'If an account exists with this email, a verification link has been sent.',
            ]);
        }

        if ($user->email_verified_at !== null) {
            return response()->json([
                'message' => 'This email address is already verified.',
            ], 409);
        }

        $token = $user->createEmailVerificationToken();

        $user->notify(new VerifyEmail);

        return response()->json([
            'message' => 'Verification link sent.',
            'token' => $token,
        ]);
    }

    /**
     * Show the "resend verification" form.
     */
    public function showResendForm(): JsonResponse
    {
        return response()->json([
            'message' => 'Enter your email to receive a verification link.',
        ]);
    }
}
