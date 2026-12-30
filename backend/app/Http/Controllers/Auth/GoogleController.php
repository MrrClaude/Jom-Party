<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Log;
use Laravel\Socialite\Facades\Socialite;

class GoogleController extends Controller
{
    public function redirect(Request $request): RedirectResponse
    {
        return $this->googleDriver($request)->stateless()->redirect();
    }

    public function callback(Request $request): RedirectResponse
    {
        try {
            $googleUser = $this->googleDriver($request)->stateless()->user();
        } catch (\Exception $e) {
            Log::error('Google OAuth callback failed', [
                'exception' => get_class($e),
                'message' => $e->getMessage(),
            ]);

            return redirect()->to($this->frontendUrl($request, '/login?error=google_failed'));
        }

        if (! $googleUser || ! $googleUser->getId()) {
            return redirect()->to($this->frontendUrl($request, '/login?error=google_failed'));
        }

        $googleId = $googleUser->getId();
        $email = $googleUser->getEmail();
        $name = $googleUser->getName() ?? $googleUser->getNickname() ?? 'Google User';

        $user = User::where('google_id', $googleId)->first();

        if (! $user && $email) {
            $existingUser = User::where('email', $email)->first();

            if ($existingUser) {
                $existingUser->forceFill([
                    'google_id' => $googleId,
                    'provider' => $existingUser->provider ?? 'google',
                    'email_verified_at' => $existingUser->email_verified_at ?? now(),
                ])->save();

                $user = $existingUser;
            }
        }

        if (! $user) {
            $user = User::create([
                'name' => $name,
                'email' => $email,
                'password' => null,
                'google_id' => $googleId,
                'provider' => 'google',
            ]);

            $user->forceFill([
                'email_verified_at' => now(),
            ])->save();
        }

        Auth::guard('web')->login($user, true);

        if ($request->hasSession()) {
            $request->session()->regenerate();
        }

        return redirect()->to($this->frontendUrl($request, '/dashboard'));
    }

    private function googleDriver(Request $request): mixed
    {
        $driver = Socialite::driver('google');

        if (! $this->isLocalHost($request) && method_exists($driver, 'redirectUrl')) {
            $driver->redirectUrl($request->getSchemeAndHttpHost().'/api/auth/google/callback');
        }

        return $driver;
    }

    private function isLocalHost(Request $request): bool
    {
        $host = strtolower($request->getHost());

        return in_array($host, ['localhost', '127.0.0.1', '::1'], true);
    }

    private function frontendUrl(Request $request, string $path): string
    {
        if (! $this->isLocalHost($request)) {
            return rtrim($request->getSchemeAndHttpHost(), '/').$path;
        }

        return rtrim(config('app.frontend_url', 'http://localhost:5173'), '/').$path;
    }
}
