<?php

namespace App\Services;

use App\Models\Room;
use App\Support\SafeMediaUrl;

class PlaybackEngineResolver
{
    public const ENGINE_NATIVE = 'native';

    public const ENGINE_HOST_SHARE = 'host_share';

    public const ENGINE_REMOTE_BROWSER = 'remote_browser';

    /**
     * Providers with native, server-clock synchronized playback on desktop and Android.
     *
     * @var array<int, string>
     */
    public const NATIVE_PROVIDERS = [
        'youtube',
        'vimeo',
        'file',
        'hls',
    ];

    public function isNativeProvider(?string $provider): bool
    {
        return $provider !== null && in_array($provider, self::NATIVE_PROVIDERS, true);
    }

    public function isRemoteBrowserEnabled(): bool
    {
        return (bool) config('services.remote_browser.enabled', false);
    }

    public function normalizeActiveEngine(
        ?string $engine,
        bool $screenSharingActive = false,
        bool $remoteBrowserActive = false,
    ): string {
        if ($remoteBrowserActive && $this->isRemoteBrowserEnabled()) {
            return self::ENGINE_REMOTE_BROWSER;
        }

        if ($screenSharingActive || $engine === 'screen_share' || $engine === self::ENGINE_HOST_SHARE) {
            return $screenSharingActive ? self::ENGINE_HOST_SHARE : self::ENGINE_NATIVE;
        }

        return self::ENGINE_NATIVE;
    }

    /**
     * Select the best playback engine in priority order:
     * 1. native (YouTube, Vimeo, MP4, WebM, HLS)
     * 2. host_share (authorized host browser tab video/audio sharing)
     * 3. remote_browser (optional manual engine, disabled by default, never auto-selected)
     *
     * @return array<string, mixed>
     */
    public function resolveForUrl(?string $url, ?string $provider = null): array
    {
        $resolvedProvider = $provider;
        if (($resolvedProvider === null || $resolvedProvider === '') && $url) {
            $resolvedProvider = SafeMediaUrl::detectProvider($url);
        }

        $isNative = $this->isNativeProvider($resolvedProvider);
        $remoteEnabled = $this->isRemoteBrowserEnabled();

        $recommended = $isNative ? self::ENGINE_NATIVE : self::ENGINE_HOST_SHARE;

        $supported = $isNative
            ? [self::ENGINE_NATIVE, self::ENGINE_HOST_SHARE]
            : [self::ENGINE_HOST_SHARE];

        if ($remoteEnabled) {
            $supported[] = self::ENGINE_REMOTE_BROWSER;
        }

        $reason = $isNative
            ? 'Uses the lightweight Native Player Engine with server-clock synchronization on desktop and Android.'
            : 'Uses Host Browser Tab Sharing so all room members receive live video and audio without heavy server containers.';

        return [
            'provider' => $resolvedProvider,
            'recommended_engine' => $recommended,
            'supports_native_sync' => $isNative,
            'supported_engines' => $supported,
            'remote_browser_enabled' => $remoteEnabled,
            'reason' => $reason,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function resolveForRoom(Room $room): array
    {
        $room->loadMissing('playback');
        $sharedUrl = $room->shared_url ?: $room->playback?->source_url;
        $provider = $room->playback?->provider ?? ($sharedUrl ? SafeMediaUrl::detectProvider($sharedUrl) : null);

        $strategy = $this->resolveForUrl($sharedUrl, $provider);
        $strategy['active_engine'] = $this->normalizeActiveEngine(
            $room->active_engine,
            (bool) $room->screen_sharing_active,
            (bool) $room->remote_browser_active,
        );

        return $strategy;
    }
}
