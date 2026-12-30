<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Models\Message;
use App\Models\Room;
use App\Policies\RoomPolicy;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MessageController extends ApiController
{
    public function index(Request $request, Room $room): JsonResponse
    {
        if ($room->closed_at && ($request->user()->isHostOf($room) || $room->members()->where('user_id', $request->user()->id)->whereNull('banned_at')->exists())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $messages = $room->messages()
            ->whereNull('deleted_at')
            ->with('user:id,name')
            ->get();

        return response()->json(['messages' => $messages]);
    }

    public function store(Request $request, Room $room): JsonResponse
    {
        if ($room->closed_at && ($request->user()->isHostOf($room) || $room->members()->where('user_id', $request->user()->id)->whereNull('banned_at')->exists())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('sendMessage', $room);

        $validated = $request->validate([
            'body' => ['required', 'string', 'max:2000'],
        ]);

        $message = $room->messages()->create([
            'user_id' => $request->user()->id,
            'body' => $validated['body'],
        ]);

        return response()->json(['message' => $message->load('user:id,name')], 201);
    }

    public function delete(Request $request, Room $room, Message $message): JsonResponse
    {
        if ($message->room_id !== $room->id) {
            abort(404);
        }

        if ($room->closed_at && ($request->user()->isHostOf($room) || $room->members()->where('user_id', $request->user()->id)->whereNull('banned_at')->exists())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('deleteMessage', [$room, $message]);

        $message->forceDelete();

        return response()->json(['success' => true]);
    }
}