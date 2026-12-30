export type VideoProvider =
  | 'youtube'
  | 'vimeo'
  | 'dailymotion'
  | 'twitch'
  | 'tiktok'
  | 'facebook'
  | 'kisskh'
  | 'hls'
  | 'file'
  | 'webpage'

export type ProviderRenderMode = 'synced_player' | 'website_embed'

export interface ProviderDetectionSuccess {
  ok: true
  provider: VideoProvider
  label: string
  mode: ProviderRenderMode
  supportsIframe: boolean
  supportsPlaybackSync: boolean
  embedUrl?: string
  videoId?: string
  limitationNote?: string
}

export interface ProviderDetectionFailure {
  ok: false
  provider: 'invalid' | 'unsupported'
  reason: string
}

export type DetectedVideoSource = ProviderDetectionSuccess | ProviderDetectionFailure

function getCurrentParentHost(): string {
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return window.location.hostname
  }
  return 'localhost'
}

export function isBlockedInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '0.0.0.0'
  ) {
    return true
  }

  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return true
  }

  const match172 = host.match(/^172\.(\d+)\./)
  if (match172) {
    const secondOctet = Number(match172[1])
    if (secondOctet >= 16 && secondOctet <= 31) {
      return true
    }
  }

  return false
}

function matchYouTube(url: URL, host: string): ProviderDetectionSuccess | null {
  let id: string | null = null

  if (host === 'youtu.be') {
    id = url.pathname.split('/').filter(Boolean)[0] ?? null
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') {
      id = url.searchParams.get('v')
    } else {
      const parts = url.pathname.split('/').filter(Boolean)
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live')
      ) {
        id = parts[1]
      }
    }
  }

  if (!id || !/^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
    return null
  }

  return {
    ok: true,
    provider: 'youtube',
    label: 'YouTube',
    mode: 'synced_player',
    supportsIframe: true,
    supportsPlaybackSync: true,
    videoId: id,
    embedUrl: `https://www.youtube.com/embed/${id}`,
  }
}

function matchVimeo(url: URL, host: string): ProviderDetectionSuccess | null {
  if (host !== 'vimeo.com' && host !== 'player.vimeo.com') {
    return null
  }

  const parts = url.pathname.split('/').filter(Boolean)
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (/^\d+$/.test(parts[i])) {
      return {
        ok: true,
        provider: 'vimeo',
        label: 'Vimeo',
        mode: 'synced_player',
        supportsIframe: true,
        supportsPlaybackSync: true,
        videoId: parts[i],
        embedUrl: `https://player.vimeo.com/video/${parts[i]}`,
      }
    }
  }

  return null
}

function matchDailymotion(url: URL, host: string): ProviderDetectionSuccess | null {
  if (host !== 'dailymotion.com' && host !== 'dai.ly' && host !== 'geo.dailymotion.com') {
    return null
  }

  let id: string | null = null
  if (host === 'dai.ly') {
    id = url.pathname.split('/').filter(Boolean)[0] ?? null
  } else if (host === 'geo.dailymotion.com') {
    id = url.searchParams.get('video')
  } else {
    const parts = url.pathname.split('/').filter(Boolean)
    const videoIdx = parts.indexOf('video')
    if (videoIdx >= 0 && parts[videoIdx + 1]) {
      id = parts[videoIdx + 1].split('_')[0]
    }
  }

  if (!id || !/^[a-zA-Z0-9]+$/.test(id)) {
    return {
      ok: true,
      provider: 'dailymotion',
      label: 'Dailymotion',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      embedUrl: url.toString(),
      limitationNote:
        'Paste a specific Dailymotion video URL for the official embed player, or use Tab Screen Share while browsing.',
    }
  }

  return {
    ok: true,
    provider: 'dailymotion',
    label: 'Dailymotion',
    mode: 'website_embed',
    supportsIframe: true,
    supportsPlaybackSync: false,
    videoId: id,
    embedUrl: `https://geo.dailymotion.com/player.html?video=${encodeURIComponent(id)}`,
    limitationNote:
      'Dailymotion embeds using its official player with synced URL switching. For frame-exact Play/Pause sync across all devices, use Tab Screen Share.',
  }
}

function matchTwitch(url: URL, host: string): ProviderDetectionSuccess | null {
  if (host !== 'twitch.tv' && host !== 'player.twitch.tv' && host !== 'clips.twitch.tv') {
    return null
  }

  const parent = encodeURIComponent(getCurrentParentHost())

  if (host === 'clips.twitch.tv') {
    const clip = url.pathname.split('/').filter(Boolean)[0]
    if (clip) {
      return {
        ok: true,
        provider: 'twitch',
        label: 'Twitch Clip',
        mode: 'website_embed',
        supportsIframe: true,
        supportsPlaybackSync: false,
        videoId: clip,
        embedUrl: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(clip)}&parent=${parent}`,
        limitationNote:
          'Twitch clips embed via Twitch’s official player with synced URL switching.',
      }
    }
  }

  if (host === 'player.twitch.tv') {
    const clone = new URL(url.toString())
    clone.searchParams.set('parent', getCurrentParentHost())
    return {
      ok: true,
      provider: 'twitch',
      label: 'Twitch',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      embedUrl: clone.toString(),
      limitationNote:
        'Twitch live channels stay naturally in sync; use the Shared Address Bar to switch streams together.',
    }
  }

  const parts = url.pathname.split('/').filter(Boolean)
  if (parts[0] === 'videos' && parts[1] && /^\d+$/.test(parts[1])) {
    return {
      ok: true,
      provider: 'twitch',
      label: 'Twitch VOD',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      videoId: parts[1],
      embedUrl: `https://player.twitch.tv/?video=v${parts[1]}&parent=${parent}&autoplay=false`,
      limitationNote:
        'Twitch VODs embed via the official Twitch player with synced URL navigation.',
    }
  }

  if (parts.length >= 3 && parts[1] === 'clip') {
    return {
      ok: true,
      provider: 'twitch',
      label: 'Twitch Clip',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      videoId: parts[2],
      embedUrl: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(parts[2])}&parent=${parent}`,
      limitationNote:
        'Twitch clips embed via Twitch’s official player with synced URL switching.',
    }
  }

  if (parts.length >= 1 && !['directory', 'downloads', 'settings'].includes(parts[0])) {
    return {
      ok: true,
      provider: 'twitch',
      label: 'Twitch Live',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      videoId: parts[0],
      embedUrl: `https://player.twitch.tv/?channel=${encodeURIComponent(parts[0])}&parent=${parent}&autoplay=false`,
      limitationNote:
        'Twitch live streams embed via the official Twitch player (the main twitch.tv browse page blocks framing).',
    }
  }

  return {
    ok: true,
    provider: 'twitch',
    label: 'Twitch',
    mode: 'website_embed',
    supportsIframe: false,
    supportsPlaybackSync: false,
    embedUrl: url.toString(),
    limitationNote:
      'Twitch’s browse pages block iframe embedding (X-Frame-Options: SAMEORIGIN). Paste a specific channel or video URL, or use Tab Screen Share.',
  }
}

function matchTikTok(url: URL, host: string): ProviderDetectionSuccess | null {
  if (host !== 'tiktok.com' && !host.endsWith('.tiktok.com')) {
    return null
  }

  const match = url.pathname.match(/\/video\/(\d+)/)
  if (match?.[1]) {
    return {
      ok: true,
      provider: 'tiktok',
      label: 'TikTok',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      videoId: match[1],
      embedUrl: `https://www.tiktok.com/embed/v2/${match[1]}`,
      limitationNote:
        'TikTok videos embed using TikTok’s official v2 player with synced URL navigation. TikTok does not expose seek/timestamp sync APIs.',
    }
  }

  return {
    ok: true,
    provider: 'tiktok',
    label: 'TikTok',
    mode: 'website_embed',
    supportsIframe: false,
    supportsPlaybackSync: false,
    embedUrl: url.toString(),
    limitationNote:
      'Paste a specific TikTok video URL (/video/...) to embed, or open TikTok in a Chrome tab and use Tab Screen Share.',
  }
}

function matchFacebook(url: URL, host: string): ProviderDetectionSuccess | null {
  if (host !== 'facebook.com' && host !== 'fb.watch' && host !== 'web.facebook.com') {
    return null
  }

  const isVideo =
    host === 'fb.watch' ||
    url.pathname.includes('/videos/') ||
    url.pathname.includes('/reel/') ||
    (url.pathname.startsWith('/watch') && url.searchParams.has('v'))

  if (isVideo) {
    return {
      ok: true,
      provider: 'facebook',
      label: 'Facebook Watch',
      mode: 'website_embed',
      supportsIframe: true,
      supportsPlaybackSync: false,
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url.toString())}&show_text=false`,
      limitationNote:
        'Public Facebook Watch videos embed via Facebook’s official plugin. Private or login-gated videos require opening in a new tab or Tab Screen Share.',
    }
  }

  return {
    ok: true,
    provider: 'facebook',
    label: 'Facebook',
    mode: 'website_embed',
    supportsIframe: false,
    supportsPlaybackSync: false,
    embedUrl: url.toString(),
    limitationNote:
      'Facebook’s main Watch feed blocks iframe embedding (X-Frame-Options: DENY). Paste a specific public video link or use Tab Screen Share.',
  }
}

function matchKissKh(url: URL, host: string): ProviderDetectionSuccess | null {
  if (
    host !== 'kisskh.do' &&
    host !== 'kisskh.co' &&
    host !== 'kisskh.ovh' &&
    !host.endsWith('.kisskh.do') &&
    !host.endsWith('.kisskh.co')
  ) {
    return null
  }

  return {
    ok: true,
    provider: 'kisskh',
    label: 'KissKH',
    mode: 'website_embed',
    supportsIframe: true,
    supportsPlaybackSync: false,
    embedUrl: url.toString(),
    limitationNote:
      'KissKH allows iframe display, but browser cross-origin rules prevent syncing clicks, scrolling, or episode playback inside the iframe. Use the Shared Address Bar to switch dramas/episodes for everyone, or click Share Chrome Tab so everyone watches live scrolling, clicks, and synced video/audio.',
  }
}

export function detectVideoSource(rawUrl: string): DetectedVideoSource {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return {
      ok: false,
      provider: 'invalid',
      reason: 'Please enter a video or website link.',
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      ok: false,
      provider: 'invalid',
      reason: 'Please enter a valid https:// URL.',
    }
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      provider: 'invalid',
      reason: 'Only https:// links are allowed.',
    }
  }

  if (isBlockedInternalHost(parsed.hostname)) {
    return {
      ok: false,
      provider: 'invalid',
      reason: 'Local and internal network links are not allowed.',
    }
  }

  const host = parsed.hostname.toLowerCase().replace(/^(www|m)\./, '')

  const matched =
    matchYouTube(parsed, host) ??
    matchVimeo(parsed, host) ??
    matchDailymotion(parsed, host) ??
    matchTwitch(parsed, host) ??
    matchTikTok(parsed, host) ??
    matchFacebook(parsed, host) ??
    matchKissKh(parsed, host)

  if (matched) {
    return matched
  }

  const pathname = parsed.pathname.toLowerCase()
  if (pathname.endsWith('.m3u8')) {
    return {
      ok: true,
      provider: 'hls',
      label: 'HLS (.m3u8)',
      mode: 'synced_player',
      supportsIframe: false,
      supportsPlaybackSync: true,
    }
  }

  if (pathname.endsWith('.mp4') || pathname.endsWith('.webm')) {
    return {
      ok: true,
      provider: 'file',
      label: pathname.endsWith('.webm') ? 'WebM video' : 'MP4 video',
      mode: 'synced_player',
      supportsIframe: false,
      supportsPlaybackSync: true,
    }
  }

  if (pathname.endsWith('.mkv')) {
    return {
      ok: false,
      provider: 'unsupported',
      reason:
        'MKV files are not supported in web browsers. Use YouTube, Vimeo, Dailymotion, Twitch, TikTok, Facebook Watch, KissKH, .mp4, .webm, .m3u8, or an HTTPS webpage link.',
    }
  }

  return {
    ok: true,
    provider: 'webpage',
    label: 'Website embed',
    mode: 'website_embed',
    supportsIframe: true,
    supportsPlaybackSync: false,
    embedUrl: parsed.toString(),
    limitationNote:
      'Best-effort website display. Use the Shared Address Bar to sync page URLs for all members. If the site blocks framing or you want live shared scrolling/clicks, open it in a Chrome tab and use Share Chrome Tab.',
  }
}
