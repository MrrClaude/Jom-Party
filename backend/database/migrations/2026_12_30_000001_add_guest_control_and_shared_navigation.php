<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('rooms', function (Blueprint $table) {
            $table->boolean('guest_control_enabled')->default(false)->after('screen_sharing_label');
            $table->foreignId('controller_user_id')
                ->nullable()
                ->after('guest_control_enabled')
                ->constrained('users')
                ->nullOnDelete();
            $table->text('shared_url')->nullable()->after('controller_user_id');
            $table->json('shared_nav_history')->nullable()->after('shared_url');
            $table->unsignedInteger('shared_nav_index')->default(0)->after('shared_nav_history');
        });

        Schema::create('room_control_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('room_id')->constrained('rooms')->onDelete('cascade');
            $table->foreignId('user_id')->constrained('users')->onDelete('cascade');
            $table->string('status', 20)->default('pending'); // pending|approved|rejected|revoked
            $table->foreignId('decided_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('decided_at')->nullable();
            $table->timestamps();

            $table->index(['room_id', 'status']);
            $table->index(['room_id', 'user_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('room_control_requests');

        Schema::table('rooms', function (Blueprint $table) {
            $table->dropConstrainedForeignId('controller_user_id');
            $table->dropColumn([
                'guest_control_enabled',
                'shared_url',
                'shared_nav_history',
                'shared_nav_index',
            ]);
        });
    }
};
