<?php

namespace App\Support;

class SafeMediaUrl
{
    /**
     * @var array<int, string>
     */
    public const PROVIDERS = [
        'file',
        'hls',
        'youtube',
        'vimeo',
        'dailymotion',
        'twitch',
        'tiktok',
        'facebook',
        'kisskh',
        'webpage',
    ];

    public static function validatePublicHttpsUrl(string $url): ?string
    {
        if (! str_starts_with(strtolower($url), 'https://')) {
            return 'Only https:// links are allowed.';
        }

        $parts = parse_url($url);
        if (! is_array($parts) || empty($parts['host'])) {
            return 'Please enter a valid https:// URL.';
        }

        $host = strtolower(trim($parts['host'], '[]'));

        if (
            $host === 'localhost'
            || str_ends_with($host, '.localhost')
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal')
        ) {
            return 'Local and internal network links are not allowed.';
        }

        if (filter_var($host, FILTER_VALIDATE_IP)) {
            $isPublicIp = filter_var(
                $host,
                FILTER_VALIDATE_IP,
                FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE,
            );

            if ($isPublicIp === false) {
                return 'Private and internal IP addresses are not allowed.';
            }
        }

        $path = strtolower((string) ($parts['path'] ?? ''));
        if (str_ends_with($path, '.mkv')) {
            return 'MKV files are not supported by web browsers. Use YouTube, Vimeo, Dailymotion, Twitch, TikTok, Facebook Watch, KissKH, .mp4, .webm, .m3u8, or an HTTPS webpage link.';
        }

        return null;
    }

    public static function detectProvider(string $url): string
    {
        $parts = parse_url($url);
        $host = strtolower((string) ($parts['host'] ?? ''));
        $host = preg_replace('/^(www|m)\./', '', $host) ?? $host;
        $path = strtolower((string) ($parts['path'] ?? ''));

        if (in_array($host, ['youtube.com', 'youtu.be', 'youtube-nocookie.com'], true)) {
            return 'youtube';
        }

        if (in_array($host, ['vimeo.com', 'player.vimeo.com'], true)) {
            return 'vimeo';
        }

        if (in_array($host, ['dailymotion.com', 'dai.ly', 'geo.dailymotion.com'], true)) {
            return 'dailymotion';
        }

        if (in_array($host, ['twitch.tv', 'player.twitch.tv', 'clips.twitch.tv'], true)) {
            return 'twitch';
        }

        if ($host === 'tiktok.com' || str_ends_with($host, '.tiktok.com')) {
            return 'tiktok';
        }

        if (in_array($host, ['facebook.com', 'fb.watch', 'web.facebook.com'], true)) {
            return 'facebook';
        }

        if (
            $host === 'kisskh.do'
            || $host === 'kisskh.co'
            || $host === 'kisskh.ovh'
            || str_ends_with($host, '.kisskh.do')
            || str_ends_with($host, '.kisskh.co')
        ) {
            return 'kisskh';
        }

        if (str_ends_with($path, '.m3u8')) {
            return 'hls';
        }

        if (str_ends_with($path, '.mp4') || str_ends_with($path, '.webm')) {
            return 'file';
        }

        return 'webpage';
    }
}
