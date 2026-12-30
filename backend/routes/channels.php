<?php

use App\Models\Room;
use Illuminate\Support\Facades\Broadcast;

Broadcast::channel('App.Models.User.{id}', function ($user, $id) {
    return (string) $user->id === (string) $id;
});

Broadcast::channel('room.{room}', function ($user, $room) {
    $identifier = (string) $room;

    $room = Room::where('public_id', $identifier)
        ->orWhere('code', strtoupper($identifier))
        ->first();

    if (! $room || $room->closed_at) {
        return false;
    }

    if (! $user->isMemberOf($room)) {
        return false;
    }

    return [
        'id' => $user->id,
        'name' => $user->name,
    ];
});
