<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Support\Str;

#[Fillable([
    'public_id',
    'code',
    'host_id',
    'title',
    'is_locked',
    'closed_at',
    'last_active_at',
    'screen_sharing_active',
    'screen_sharing_started_at',
    'screen_sharing_label',
    'guest_control_enabled',
    'controller_user_id',
    'shared_url',
    'shared_nav_history',
    'shared_nav_index',
    'active_engine',
    'remote_browser_active',
    'remote_browser_quality',
    'remote_browser_started_at',
])]
class Room extends Model
{
    use HasFactory;

    protected $casts = [
        'host_id' => 'integer',
        'is_locked' => 'boolean',
        'closed_at' => 'datetime',
        'last_active_at' => 'datetime',
        'screen_sharing_active' => 'boolean',
        'screen_sharing_started_at' => 'datetime',
        'guest_control_enabled' => 'boolean',
        'controller_user_id' => 'integer',
        'shared_nav_history' => 'array',
        'shared_nav_index' => 'integer',
        'remote_browser_active' => 'boolean',
        'remote_browser_started_at' => 'datetime',
    ];

    protected static function booted(): void
    {
        static::creating(function (Room $room) {
            if (blank($room->public_id)) {
                $room->public_id = (string) Str::ulid();
            }
            if (blank($room->code)) {
                $room->code = Str::upper(Str::random(8));
            }
        });
    }

    public function host(): BelongsTo
    {
        return $this->belongsTo(User::class, 'host_id');
    }

    public function controller(): BelongsTo
    {
        return $this->belongsTo(User::class, 'controller_user_id');
    }

    public function controlRequests(): HasMany
    {
        return $this->hasMany(RoomControlRequest::class, 'room_id');
    }

    public function canBeControlledBy(User $user): bool
    {
        if ($user->isHostOf($this)) {
            return true;
        }

        return (bool) $this->guest_control_enabled
            && $this->controller_user_id !== null
            && (int) $this->controller_user_id === (int) $user->id
            && $user->isMemberOf($this);
    }

    public function activeControllerId(): int
    {
        if ($this->guest_control_enabled && $this->controller_user_id !== null) {
            return (int) $this->controller_user_id;
        }

        return (int) $this->host_id;
    }

    public function members(): HasMany
    {
        return $this->hasMany(RoomMember::class, 'room_id');
    }

    public function playback(): HasOne
    {
        return $this->hasOne(RoomPlayback::class, 'room_id');
    }

    public function messages(): HasMany
    {
        return $this->hasMany(Message::class, 'room_id')->latest();
    }

    public function scopeActive($query)
    {
        return $query->whereNull('closed_at');
    }

    public function scopeLocked($query)
    {
        return $query->where('is_locked', true);
    }

    public function getRouteKeyName()
    {
        return 'public_id';
    }

    public function scopeUnlocked($query)
    {
        return $query->where('is_locked', false);
    }
}
