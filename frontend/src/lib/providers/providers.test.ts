import { describe, expect, it } from 'vitest'
import { detectVideoSource } from './index'

describe('Universal website provider registry', () => {
  it('detects KissKH with iframe support and honest limitation note', () => {
    const res = detectVideoSource('https://kisskh.do/Explore?order=1&country=2')
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.provider).toBe('kisskh')
      expect(res.mode).toBe('website_embed')
      expect(res.supportsIframe).toBe(true)
      expect(res.supportsPlaybackSync).toBe(false)
      expect(res.embedUrl).toBe('https://kisskh.do/Explore?order=1&country=2')
      expect(res.limitationNote).toBeTruthy()
    }
  })

  it('detects YouTube, Vimeo, MP4, WebM, and HLS as synced_player providers', () => {
    const yt = detectVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(yt.ok && yt.provider === 'youtube' && yt.supportsPlaybackSync).toBe(true)

    const vimeo = detectVideoSource('https://vimeo.com/76979871')
    expect(vimeo.ok && vimeo.provider === 'vimeo' && vimeo.supportsPlaybackSync).toBe(true)

    const mp4 = detectVideoSource('https://cdn.example.com/movie.mp4')
    expect(mp4.ok && mp4.provider === 'file' && mp4.supportsPlaybackSync).toBe(true)

    const webm = detectVideoSource('https://cdn.example.com/clip.webm')
    expect(webm.ok && webm.provider === 'file' && webm.supportsPlaybackSync).toBe(true)

    const hls = detectVideoSource('https://cdn.example.com/live/stream.m3u8')
    expect(hls.ok && hls.provider === 'hls' && hls.supportsPlaybackSync).toBe(true)
  })

  it('detects Dailymotion, Twitch, TikTok, and Facebook Watch with official embed URLs', () => {
    const dm = detectVideoSource('https://www.dailymotion.com/video/x84sh87')
    expect(dm.ok).toBe(true)
    if (dm.ok) {
      expect(dm.provider).toBe('dailymotion')
      expect(dm.embedUrl).toBe('https://geo.dailymotion.com/player.html?video=x84sh87')
    }

    const twitch = detectVideoSource('https://www.twitch.tv/shroud')
    expect(twitch.ok).toBe(true)
    if (twitch.ok) {
      expect(twitch.provider).toBe('twitch')
      expect(twitch.embedUrl).toContain('https://player.twitch.tv/?channel=shroud&parent=')
    }

    const tiktok = detectVideoSource(
      'https://www.tiktok.com/@scout2015/video/6718335390845095173',
    )
    expect(tiktok.ok).toBe(true)
    if (tiktok.ok) {
      expect(tiktok.provider).toBe('tiktok')
      expect(tiktok.embedUrl).toBe('https://www.tiktok.com/embed/v2/6718335390845095173')
    }

    const fbVideo = detectVideoSource(
      'https://www.facebook.com/facebook/videos/10153231379946729/',
    )
    expect(fbVideo.ok).toBe(true)
    if (fbVideo.ok) {
      expect(fbVideo.provider).toBe('facebook')
      expect(fbVideo.supportsIframe).toBe(true)
      expect(fbVideo.embedUrl).toContain('https://www.facebook.com/plugins/video.php?href=')
    }

    const fbFeed = detectVideoSource('https://www.facebook.com/watch/')
    expect(fbFeed.ok).toBe(true)
    if (fbFeed.ok) {
      expect(fbFeed.provider).toBe('facebook')
      expect(fbFeed.supportsIframe).toBe(false)
    }
  })

  it('rejects non-HTTPS, MKV, and private/internal network links', () => {
    expect(detectVideoSource('http://kisskh.do/Explore').ok).toBe(false)
    expect(detectVideoSource('https://example.com/movie.mkv').ok).toBe(false)
    expect(detectVideoSource('https://localhost:8000/secret').ok).toBe(false)
    expect(detectVideoSource('https://192.168.1.1/router').ok).toBe(false)
  })
})
