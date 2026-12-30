<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('rooms', function (Blueprint $table) {
            $table->boolean('screen_sharing_active')->default(false)->after('last_active_at');
            $table->timestamp('screen_sharing_started_at')->nullable()->after('screen_sharing_active');
            $table->string('screen_sharing_label', 120)->nullable()->after('screen_sharing_started_at');
        });
    }

    public function down(): void
    {
        Schema::table('rooms', function (Blueprint $table) {
            $table->dropColumn([
                'screen_sharing_active',
                'screen_sharing_started_at',
                'screen_sharing_label',
            ]);
        });
    }
};
