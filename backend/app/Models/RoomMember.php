<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['room_id', 'user_id', 'joined_at', 'left_at', 'banned_at', 'voice_blocked_at', 'voice_blocked_by'])]
class RoomMember extends Model
{
    use HasFactory;

    protected $table = 'room_members';

    public $incrementing = false;

    protected $primaryKey = null;

    public $timestamps = false;

    protected $casts = [
        'joined_at' => 'datetime',
        'left_at' => 'datetime',
        'banned_at' => 'datetime',
        'voice_blocked_at' => 'datetime',
        'voice_blocked_by' => 'integer',
    ];

    public function isVoiceBlocked(): bool
    {
        return $this->voice_blocked_at !== null;
    }

    public function room(): BelongsTo
    {
        return $this->belongsTo(Room::class, 'room_id');
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'user_id');
    }
}
