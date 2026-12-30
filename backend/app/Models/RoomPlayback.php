<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable(['room_id', 'provider', 'source_url', 'position_ms', 'is_playing', 'playback_rate', 'anchored_at', 'version'])]
class RoomPlayback extends Model
{
    use HasFactory;

    protected $table = 'room_playback';

    public $timestamps = false;

    protected $casts = [
        'position_ms' => 'integer',
        'is_playing' => 'boolean',
        'playback_rate' => 'float',
        'anchored_at' => 'integer',
        'version' => 'integer',
    ];

    public function room(): BelongsTo
    {
        return $this->belongsTo(Room::class, 'room_id');
    }
}
