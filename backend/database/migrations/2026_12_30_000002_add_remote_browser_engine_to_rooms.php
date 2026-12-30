<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('rooms', function (Blueprint $table) {
            $table->string('active_engine', 24)->default('native')->after('shared_nav_index');
            $table->boolean('remote_browser_active')->default(false)->after('active_engine');
            $table->string('remote_browser_quality', 12)->default('720p')->after('remote_browser_active');
            $table->timestamp('remote_browser_started_at')->nullable()->after('remote_browser_quality');
        });
    }

    public function down(): void
    {
        Schema::table('rooms', function (Blueprint $table) {
            $table->dropColumn([
                'active_engine',
                'remote_browser_active',
                'remote_browser_quality',
                'remote_browser_started_at',
            ]);
        });
    }
};
