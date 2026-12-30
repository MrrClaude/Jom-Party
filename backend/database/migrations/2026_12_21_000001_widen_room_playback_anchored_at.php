<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * anchored_at stores a Unix timestamp in milliseconds (~1.7 trillion),
     * which overflows a signed 32-bit INT column (max 2,147,483,647).
     */
    public function up(): void
    {
        Schema::table('room_playback', function (Blueprint $table) {
            $table->bigInteger('anchored_at')->change();
        });
    }

    public function down(): void
    {
        Schema::table('room_playback', function (Blueprint $table) {
            $table->integer('anchored_at')->change();
        });
    }
};
