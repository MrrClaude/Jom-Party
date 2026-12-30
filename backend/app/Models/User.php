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

#[Fillable(['name', 'email', 'password', 'google_id', 'provider'])]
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
        ]);

        $room->members()->create([
            'user_id' => $this->id,
            'joined_at' => now(),
        ]);

        $room->playback()->create([
            'provider' => $provider,
            'source_url' => $source_url,
            'position_ms' => 0,
            'is_playing' => false,
            'playback_rate' => 1.0,
            'anchored_at' => (int) round(microtime(true) * 1000),
            'version' => 1,
        ]);

        return $room->load('playback');
    }

    public function joinRoom(Room $room): void
    {
        $this->rooms()->syncWithoutDetaching([
            $room->id => ['joined_at' => now(), 'left_at' => null],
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
        return $this->belongsToMany(Room::class, 'room_members', 'user_id', 'room_id')
            ->withPivot('joined_at', 'left_at', 'banned_at');
    }

    public function recentRooms(): BelongsToMany
    {
        return $this->rooms()
            ->whereNull('rooms.closed_at')
            ->whereNull('room_members.left_at')
            ->whereNull('room_members.banned_at');
    }

    public function isMemberOf(Room $room): bool
    {
        return $this->rooms()
            ->where('room_members.room_id', $room->id)
            ->whereNull('room_members.left_at')
            ->whereNull('room_members.banned_at')
            ->exists();
    }

    public function isHostOf(Room $room): bool
    {
        return (int) $this->id === (int) $room->host_id;
    }

    public function canViewRooms(): bool
    {
        return true;
    }

    public function scopeGoogleUser($query, string $googleId)
    {
        return $query->where('google_id', $googleId)->first();
    }
}
