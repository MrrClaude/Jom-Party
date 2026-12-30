<?php

namespace App\Http\Controllers;

use App\Http\Requests\User\UpdateAvatarRequest;
use App\Http\Requests\User\UpdateProfileRequest;
use Illuminate\Http\Request;

class UserController extends Controller
{
    public function show()
    {
        return response()->json(auth()->user()->only(['id', 'name', 'email', 'avatar_path']));
    }

    public function update(UpdateProfileRequest $request)
    {
        $validated = $request->validated();

        $user = auth()->user();
        $user->update($validated);

        return response()->json($user->only(['id', 'name', 'email', 'avatar_path']));
    }

    public function updatePassword(Request $request)
    {
        $request->validate([
            'current_password' => ['required'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
        ]);

        $user = auth()->user();

        if (! password_verify($request->input('current_password'), $user->password)) {
            return response()->json([
                'message' => 'The current password is incorrect.',
            ], 403);
        }

        $user->update([
            'password' => bcrypt($request->input('password')),
        ]);

        return response()->json(['message' => 'Password updated successfully']);
    }

    public function uploadAvatar(UpdateAvatarRequest $request)
    {
        $validated = $request->validated();

        $user = auth()->user();
        $user->update(['avatar_path' => $validated['avatar_path']]);

        return response()->json($user->only(['id', 'name', 'email', 'avatar_path']));
    }

    public function delete(Request $request)
    {
        $user = auth()->user();
        $user->delete();

        return response()->json(['message' => 'Account deleted successfully']);
    }
}
