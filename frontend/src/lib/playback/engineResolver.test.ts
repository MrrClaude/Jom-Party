import { describe, expect, it } from 'vitest'
import {
  isNativeProvider,
  normalizeActiveEngine,
  resolvePlaybackStrategy,
} from './engineResolver'

describe('Hybrid Playback Engine Resolver', () => {
  it('selects native engine first for YouTube, Vimeo, MP4, WebM, and HLS', () => {
    const desktop = { canHostShareOnThisDevice: true, isMobileDevice: false }

    const urls = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://vimeo.com/76979871',
      'https://cdn.example.com/movie.mp4',
      'https://cdn.example.com/clip.webm',
      'https://cdn.example.com/live/master.m3u8',
    ]

    for (const url of urls) {
      const strategy = resolvePlaybackStrategy({
        url,
        remoteBrowserEnabled: false,
        capabilities: desktop,
      })
      expect(strategy.recommendedEngine).toBe('native')
      expect(strategy.supportsNativeSync).toBe(true)
      expect(strategy.supportedEngines).toEqual(['native', 'host_share'])
      expect(strategy.remoteBrowserEnabled).toBe(false)
    }
  })

  it('selects host_share for non-native websites and never auto-selects remote_browser', () => {
    const desktop = { canHostShareOnThisDevice: true, isMobileDevice: false }

    const disabledStrategy = resolvePlaybackStrategy({
      url: 'https://kisskh.do/Explore?order=1&country=2',
      remoteBrowserEnabled: false,
      capabilities: desktop,
    })
    expect(disabledStrategy.recommendedEngine).toBe('host_share')
    expect(disabledStrategy.supportsNativeSync).toBe(false)
    expect(disabledStrategy.supportedEngines).toEqual(['host_share'])

    const enabledStrategy = resolvePlaybackStrategy({
      url: 'https://kisskh.do/Explore?order=1&country=2',
      remoteBrowserEnabled: true,
      capabilities: desktop,
    })
    expect(enabledStrategy.recommendedEngine).toBe('host_share')
    expect(enabledStrategy.supportedEngines).toEqual([
      'host_share',
      'remote_browser',
    ])
  })

  it('provides clear Android/mobile capability guidance when hosting a non-native URL', () => {
    const android = { canHostShareOnThisDevice: false, isMobileDevice: true }
    const strategy = resolvePlaybackStrategy({
      url: 'https://example.org/watch/drama',
      remoteBrowserEnabled: false,
      capabilities: android,
    })
    expect(strategy.isMobileDevice).toBe(true)
    expect(strategy.canHostShareOnThisDevice).toBe(false)
    expect(strategy.deviceNote).toContain('Android')
  })

  it('normalizes legacy screen_share engine values and enforces disabled remote_browser flag', () => {
    expect(isNativeProvider('youtube')).toBe(true)
    expect(isNativeProvider('kisskh')).toBe(false)

    expect(normalizeActiveEngine('screen_share', true, false, false)).toBe(
      'host_share',
    )
    expect(normalizeActiveEngine('remote_browser', false, true, false)).toBe(
      'native',
    )
    expect(normalizeActiveEngine('remote_browser', false, true, true)).toBe(
      'remote_browser',
    )
  })
})
