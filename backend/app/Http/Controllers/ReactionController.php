<?php

namespace App\Http\Controllers;

use App\Models\Message;
use App\Models\Reaction;
use App\Models\Room;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ReactionController extends ApiController
{
    public function store(Request $request, Room $room): JsonResponse
    {
        if ($room->closed_at && ($request->user()->isHostOf($room) || $room->members()->where('user_id', $request->user()->id)->whereNull('banned_at')->exists())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('react', $room);

        $validated = $request->validate([
            'message_id' => ['required', 'integer', 'exists:messages,id'],
            'emoji' => ['required', 'string', 'max:64'],
        ]);

        $message = Message::where('room_id', $room->id)->find($validated['message_id']);

        if (! $message) {
            abort(404);
        }

        $reaction = Reaction::updateOrCreate(
            [
                'message_id' => $message->id,
                'user_id' => $request->user()->id,
            ],
            [
                'emoji' => $validated['emoji'],
                'room_id' => $room->id,
            ]
        );

        return response()->json(['reaction' => $reaction], 201);
    }
}