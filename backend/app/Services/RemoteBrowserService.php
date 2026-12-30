<?php

namespace App\Services;

use App\Events\RemoteBrowserStateUpdated;
use App\Events\ScreenShareUpdated;
use App\Events\SharedNavigationUpdated;
use App\Exceptions\RoomActionException;
use App\Models\Room;
use App\Models\User;
use App\Support\SafeBroadcast;
use App\Support\SafeMediaUrl;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

class RemoteBrowserService
{
    public function __construct(
        private readonly RoomService $rooms,
        private readonly LiveKitTokenService $livekit,
    ) {}

    /**
     * @return array<string, mixed>
     */
    public function start(Room $room, User $actor, ?string $url = null, string $quality = '720p'): array
    {
        $this->rooms->ensureOpen($room);

        if (! config('services.remote_browser.enabled', false)) {
            throw new RoomActionException('Remote browser engine is disabled on this server.', 503);
        }

        $targetUrl = trim((string) ($url ?: $room->shared_url ?: $room->playback?->source_url ?: ''));
        $urlError = SafeMediaUrl::validatePublicHttpsUrl($targetUrl);
        if ($urlError !== null) {
            throw new RoomActionException($urlError, 422);
        }

        $baseUrl = rtrim((string) config('services.remote_browser.url', ''), '/');
        $secret = (string) config('services.remote_browser.secret', '');
        $livekitUrl = (string) config('services.livekit.url', 'ws://livekit:7880');

        if ($baseUrl === '' || $secret === '') {
            throw new RoomActionException('Remote browser service is not configured.', 503);
        }

        $publisherToken = $this->livekit->createPublisherToken($room);

        try {
            $response = Http::timeout(30)
                ->withHeaders(['X-Remote-Browser-Secret' => $secret])
                ->post("{$baseUrl}/sessions", [
                    'roomId' => $room->public_id,
                    'url' => $targetUrl,
                    'livekitUrl' => $livekitUrl,
                    'livekitToken' => $publisherToken,
                    'hostUserId' => (int) $room->host_id,
                    'controllerUserId' => null,
                    'quality' => in_array($quality, ['720p', '1080p'], true) ? $quality : '720p',
                ]);
        } catch (Throwable $e) {
            Log::error('Remote browser start failed', [
                'room' => $room->public_id,
                'message' => $e->getMessage(),
            ]);
            throw new RoomActionException('Could not reach the remote browser service. Make sure the remote-browser container is running.', 503);
        }

        if (! $response->successful()) {
            $msg = (string) ($response->json('error') ?? 'Failed to start remote browser session.');
            throw new RoomActionException($msg, $response->status() >= 400 && $response->status() < 500 ? $response->status() : 502);
        }

        $wasSharing = (bool) $room->screen_sharing_active;

        // Pause native playback and stop tab screen share so only one engine plays
        $playback = $room->playback()->first();
        if ($playback && $playback->is_playing) {
            $playback->update([
                'is_playing' => false,
                'anchored_at' => (int) round(microtime(true) * 1000),
                'version' => $playback->version + 1,
            ]);
        }

        $room->update([
            'active_engine' => 'remote_browser',
            'remote_browser_active' => true,
            'remote_browser_quality' => in_array($quality, ['720p', '1080p'], true) ? $quality : '720p',
            'remote_browser_started_at' => now(),
            'shared_url' => $targetUrl,
            'screen_sharing_active' => false,
            'screen_sharing_started_at' => null,
            'screen_sharing_label' => null,
            'last_active_at' => now(),
        ]);

        $room->refresh();

        if ($wasSharing) {
            SafeBroadcast::toOthers(new ScreenShareUpdated($room));
        }

        SafeBroadcast::toOthers(new RemoteBrowserStateUpdated($room));

        return [
            'remote_browser' => $this->statePayload($room),
            'session' => $response->json('session'),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function stop(Room $room): array
    {
        $this->notifyStop($room->public_id);

        $wasActive = (bool) $room->remote_browser_active || $room->active_engine === 'remote_browser';

        $room->update([
            'active_engine' => $room->screen_sharing_active
                ? PlaybackEngineResolver::ENGINE_HOST_SHARE
                : PlaybackEngineResolver::ENGINE_NATIVE,
            'remote_browser_active' => false,
            'remote_browser_started_at' => null,
            'last_active_at' => now(),
        ]);

        $room->refresh();

        if ($wasActive) {
            SafeBroadcast::toOthers(new RemoteBrowserStateUpdated($room));
        }

        return [
            'remote_browser' => $this->statePayload($room),
        ];
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function sendInput(Room $room, User $actor, array $input): array
    {
        $this->rooms->ensureOpen($room);

        if (! config('services.remote_browser.enabled', false)) {
            throw new RoomActionException('Remote browser engine is disabled on this server.', 503);
        }

        if (! $room->remote_browser_active) {
            throw new RoomActionException('Remote browser is not active for this room.', 409);
        }

        $baseUrl = rtrim((string) config('services.remote_browser.url', ''), '/');
        $secret = (string) config('services.remote_browser.secret', '');

        try {
            $response = Http::timeout(20)
                ->withHeaders(['X-Remote-Browser-Secret' => $secret])
                ->post("{$baseUrl}/sessions/{$room->public_id}/input", $input);
        } catch (Throwable $e) {
            throw new RoomActionException('Remote browser service is unreachable.', 503);
        }

        if (! $response->successful()) {
            $msg = (string) ($response->json('error') ?? 'Remote browser input failed.');
            throw new RoomActionException($msg, 422);
        }

        $session = $response->json('session');
        $newUrl = is_array($session) ? ($session['url'] ?? null) : null;

        if (is_string($newUrl) && str_starts_with($newUrl, 'https://') && $newUrl !== $room->shared_url) {
            $provider = SafeMediaUrl::detectProvider($newUrl);
            $room->update([
                'shared_url' => $newUrl,
                'last_active_at' => now(),
            ]);
            SafeBroadcast::toOthers(new SharedNavigationUpdated($room->refresh(), $provider, (int) $actor->id, $actor->name));
        }

        return [
            'session' => $session,
        ];
    }

    public function syncController(Room $room, ?int $previousGuestId, ?int $newGuestId): void
    {
        if ($previousGuestId !== null && $previousGuestId !== (int) $room->host_id) {
            $this->livekit->syncParticipantPermissions($room, $previousGuestId, false);
        }

        if ($newGuestId !== null && $room->guest_control_enabled) {
            $this->livekit->syncParticipantPermissions($room, $newGuestId, true);
        }

        if (! config('services.remote_browser.enabled', false)) {
            throw new RoomActionException('Remote browser engine is disabled on this server.', 503);
        }

        if (! $room->remote_browser_active) {
            return;
        }

        $baseUrl = rtrim((string) config('services.remote_browser.url', ''), '/');
        $secret = (string) config('services.remote_browser.secret', '');
        if ($baseUrl === '' || $secret === '') {
            return;
        }

        try {
            Http::timeout(4)
                ->withHeaders(['X-Remote-Browser-Secret' => $secret])
                ->patch("{$baseUrl}/sessions/{$room->public_id}/controller", [
                    'controllerUserId' => $room->guest_control_enabled ? $newGuestId : null,
                ]);
        } catch (Throwable $e) {
            Log::debug('Remote browser controller sync skipped', [
                'room' => $room->public_id,
                'message' => $e->getMessage(),
            ]);
        }
    }

    public function notifyStop(string $publicId): void
    {
        $baseUrl = rtrim((string) config('services.remote_browser.url', ''), '/');
        $secret = (string) config('services.remote_browser.secret', '');
        if ($baseUrl === '' || $secret === '') {
            return;
        }

        try {
            Http::timeout(5)
                ->withHeaders(['X-Remote-Browser-Secret' => $secret])
                ->delete("{$baseUrl}/sessions/{$publicId}");
        } catch (Throwable $e) {
            Log::debug('Remote browser stop cleanup skipped', [
                'room' => $publicId,
                'message' => $e->getMessage(),
            ]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function statePayload(Room $room): array
    {
        return [
            'active_engine' => $room->active_engine ?? 'native',
            'active' => (bool) $room->remote_browser_active,
            'quality' => $room->remote_browser_quality ?? '720p',
            'started_at' => $room->remote_browser_started_at?->toIso8601String(),
            'shared_url' => $room->shared_url,
        ];
    }
}
