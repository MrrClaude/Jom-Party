<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('rooms', function (Blueprint $table) {
            $table->id();
            $table->string('public_id')->unique();
            $table->string('code')->unique();
            $table->foreignId('host_id')->constrained('users')->onDelete('cascade');
            $table->string('title');
            $table->boolean('is_locked')->default(false);
            $table->timestamp('closed_at')->nullable();
            $table->timestamp('last_active_at')->useCurrent();
            $table->timestamps();
        });

        Schema::create('room_playback', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->unique()->constrained('rooms')->onDelete('cascade');
            $table->string('provider'); // file|hls|youtube|vimeo
            $table->string('source_url');
            $table->integer('position_ms');
            $table->boolean('is_playing')->default(true);
            $table->float('playback_rate')->default(1.0);
            $table->integer('anchored_at');
            $table->integer('version')->default(1);
        });

        Schema::create('room_members', function (Blueprint $table) {
            $table->foreignId('room_id')->constrained('rooms')->onDelete('cascade');
            $table->foreignId('user_id')->constrained('users')->onDelete('cascade');
            $table->timestamp('joined_at')->useCurrent();
            $table->timestamp('left_at')->nullable();
            $table->timestamp('banned_at')->nullable();
            $table->primary(['room_id', 'user_id']);
        });

        Schema::create('messages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->constrained('rooms')->onDelete('cascade');
            $table->foreignId('user_id')->constrained('users')->onDelete('cascade');
            $table->string('body', 1000);
            $table->timestamp('deleted_at')->nullable();
            $table->index(['room_id', 'id']);
            $table->timestamps();
        });

        Schema::create('watch_history', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->onDelete('cascade');
            $table->foreignId('room_id')->constrained('rooms')->onDelete('cascade');
            $table->string('provider');
            $table->string('source_url');
            $table->string('title');
            $table->timestamp('watched_at')->useCurrent();
            $table->index(['user_id', 'room_id']);
        });

        Schema::create('favorites', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->onDelete('cascade');
            $table->string('provider');
            $table->string('source_url');
            $table->string('title');
            $table->index(['user_id', 'provider', 'source_url']);
        });

        Schema::create('reports', function (Blueprint $table) {
            $table->id();
            $table->foreignId('reporter_id')->constrained('users')->onDelete('cascade');
            $table->foreignId('room_id')->constrained('rooms')->onDelete('cascade');
            $table->string('reason');
            $table->string('status')->default('pending');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('reports');
        Schema::dropIfExists('favorites');
        Schema::dropIfExists('watch_history');
        Schema::dropIfExists('messages');
        Schema::dropIfExists('room_members');
        Schema::dropIfExists('room_playback');
        Schema::dropIfExists('rooms');
    }
};
