<?php

namespace App\Models;

use Database\Factories\UserFactory;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

#[Fillable(['name', 'email', 'password'])]
#[Hidden(['password', 'remember_token'])]
class User extends Authenticatable
{
    /** @use HasFactory<UserFactory> */
    use HasApiTokens, HasFactory, Notifiable;

    /**
     * Get the attributes that should be cast.
     *
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
        ];
    }

    public function createRoom(string $title, string $source_url, string $provider): Room
    {
        $room = $this->ownedRooms()->create([
            'title' => $title,
            'source_url' => $source_url,
            'provider' => $provider,
        ]);

        $room->members()->create([
            'user_id' => $this->id,
        ]);

        return $room;
    }

    public function joinRoom(Room $room): void
    {
        $this->rooms()->syncWithoutDetaching([
            $room->id => ['joined_at' => now()],
        ]);
    }

    public function leaveRoom(Room $room): void
    {
        $this->rooms()->updateExistingPivot($room->id, [
            'left_at' => now(),
        ]);
    }

    public function ownedRooms(): HasMany
    {
        return $this->hasMany(Room::class, 'host_id');
    }

    public function rooms(): BelongsToMany
    {
        return $this->belongsToMany(Room::class, 'room_members', 'user_id', 'room_id')->withPivot('joined_at', 'left_at', 'banned_at')->withTimestamps();
    }

    public function recentRooms(): BelongsToMany
    {
        return $this->rooms()->whereNull('left_at')->whereNull('banned_at');
    }

    public function hasRole(string $role): bool
    {
        return $role === 'member';
    }

    public function isMemberOf(Room $room): bool
    {
        return $this->rooms()->where('room_id', $room->id)->exists();
    }

    public function isHostOf(Room $room): bool
    {
        return $this->id === $room->host_id;
    }

    public function canViewRooms(): bool
    {
        return true;
    }
}
