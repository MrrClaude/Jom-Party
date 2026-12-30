<?php

namespace App\Policies;

use App\Models\User;
use Illuminate\Auth\Access\HandlesAuthorization;

class UserPolicy
{
    use HandlesAuthorization;

    public function viewAny(User $user)
    {
        return true;
    }

    public function view(User $user, User $target)
    {
        // Users can view public profiles; no sensitive data exposed via API
        return true;
    }

    public function update(User $user, User $target)
    {
        return $user->id === $target->id;
    }

    public function delete(User $user, User $target)
    {
        return $user->id === $target->id;
    }
}
