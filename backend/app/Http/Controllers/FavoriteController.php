<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Controller;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use App\Models\Favorite;

class FavoriteController extends Controller
{
    public function index()
    {
        return Auth::user()->favorites;
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'provider' => ['required', 'string'],
            'source_url' => ['required', 'string'],
            'title' => ['required', 'string'],
        ]);

        $favorite = Auth::user()->favorites()->create($validated);

        return response()->json($favorite, 201);
    }

    public function destroy(Request $request)
    {
        $validated = $request->validate([
            'provider' => ['required', 'string'],
            'source_url' => ['required', 'string'],
        ]);

        Auth::user()->favorites()
            ->where('provider', $validated['provider'])
            ->where('source_url', $validated['source_url'])
            ->delete();

        return response()->json(['message' => 'Favorite removed']);
    }
}