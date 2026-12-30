<?php

namespace App\Policies;

use App\Models\Message;
use App\Models\Room;
use App\Models\User;

class RoomPolicy
{
    public function viewAny(User $user)
    {
        return $user->canViewRooms();
    }

    public function view(User $user, Room $room)
    {
        return $user->isMemberOf($room);
    }

    public function create(User $user)
    {
        return true;
    }

    public function update(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function delete(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function lock(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function close(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function kick(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function ban(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function transfer(User $user, Room $room)
    {
        return $user->isHostOf($room);
    }

    public function changePlayback(User $user, Room $room): bool
    {
        return $room->canBeControlledBy($user);
    }

    public function changeSource(User $user, Room $room): bool
    {
        return $user->isHostOf($room);
    }

    public function screenShare(User $user, Room $room): bool
    {
        return $user->isHostOf($room);
    }

    public function navigateSharedBrowser(User $user, Room $room): bool
    {
        return $user->isHostOf($room);
    }

    public function controlRemoteBrowser(User $user, Room $room): bool
    {
        return $user->isHostOf($room);
    }

    public function manageControl(User $user, Room $room): bool
    {
        return $user->isHostOf($room);
    }

    public function moderateVoice(User $user, Room $room): bool
    {
        return $user->isHostOf($room);
    }

    public function requestControl(User $user, Room $room): bool
    {
        return ! $user->isHostOf($room) && $user->isMemberOf($room);
    }

    public function sendMessage(User $user, Room $room)
    {
        return $user->isMemberOf($room);
    }

    public function readMessages(User $user, Room $room)
    {
        return $user->isMemberOf($room);
    }

    public function deleteMessage(User $user, Room $room, Message $message)
    {
        return $user->isMemberOf($room) || $user->isHostOf($room);
    }

    public function react(User $user, Room $room)
    {
        return $user->isMemberOf($room);
    }
}
