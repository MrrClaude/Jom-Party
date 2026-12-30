<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('room_members', function (Blueprint $table) {
            $table->timestamp('voice_blocked_at')->nullable()->after('banned_at');
            $table->foreignId('voice_blocked_by')
                ->nullable()
                ->after('voice_blocked_at')
                ->constrained('users')
                ->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('room_members', function (Blueprint $table) {
            $table->dropConstrainedForeignId('voice_blocked_by');
            $table->dropColumn('voice_blocked_at');
        });
    }
};
