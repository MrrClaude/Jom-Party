import {
  AutoplayBlockedError,
  type PlayerAdapter,
  type PlayerState,
} from './types'

interface YTPlayerInstance {
  loadVideoById(videoId: string, startSeconds?: number): void
  cueVideoById(videoId: string, startSeconds?: number): void
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead?: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  setPlaybackRate(rate: number): void
  getVolume?(): number
  setVolume?(volume: number): void
  unMute?(): void
  isMuted?(): boolean
  destroy(): void
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId?: string
      width?: string | number
      height?: string | number
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: () => void
        onStateChange?: (event: { data: number }) => void
        onError?: (event: { data: number }) => void
      }
    },
  ) => YTPlayerInstance
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null

function loadYouTubeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube player requires a browser environment.'))
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT)
  }
  if (ytApiPromise) {
    return ytApiPromise
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    )
    const previousReady = window.onYouTubeIframeAPIReady

    window.onYouTubeIframeAPIReady = () => {
      previousReady?.()
      if (window.YT?.Player) {
        resolve(window.YT)
      } else {
        reject(new Error('YouTube IFrame API failed to initialize.'))
      }
    }

    if (!existingScript) {
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      script.onerror = () => {
        ytApiPromise = null
        reject(new Error('Could not load the YouTube player script.'))
      }
      document.head.appendChild(script)
    }
  })

  return ytApiPromise
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase()
    let id: string | null = null

    if (host === 'youtu.be') {
      id = parsed.pathname.split('/').filter(Boolean)[0] ?? null
    } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (parsed.pathname === '/watch') {
        id = parsed.searchParams.get('v')
      } else {
        const parts = parsed.pathname.split('/').filter(Boolean)
        if (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') {
          id = parts[1] ?? null
        }
      }
    }

    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}

function mapYouTubeState(code: number): PlayerState {
  switch (code) {
    case 1:
      return 'playing'
    case 2:
      return 'paused'
    case 3:
      return 'buffering'
    case 0:
      return 'ended'
    default:
      return 'unstarted'
  }
}

function mapYouTubeError(code: number): string {
  switch (code) {
    case 2:
      return 'Invalid YouTube video ID.'
    case 5:
      return 'The YouTube HTML5 player encountered a playback error.'
    case 100:
      return 'This YouTube video was removed or marked private.'
    case 101:
    case 150:
      return 'Embedding is disabled by the YouTube video owner.'
    default:
      return 'Could not load this YouTube video.'
  }
}

export class YouTubePlayerAdapter implements PlayerAdapter {
  readonly provider = 'youtube' as const
  private container: HTMLElement
  private player: YTPlayerInstance | null = null
  private currentVideoId: string | null = null
  private readyListeners = new Set<() => void>()
  private stateListeners = new Set<(state: PlayerState) => void>()
  private errorListeners = new Set<(message: string) => void>()
  private isReady = false
  private destroyed = false

  constructor(container: HTMLElement) {
    this.container = container
  }

  async load(url: string): Promise<void> {
    if (this.destroyed) return
    const videoId = extractYouTubeVideoId(url)
    if (!videoId) {
      this.emitError('Invalid YouTube video URL.')
      return
    }

    if (this.player && this.isReady) {
      if (this.currentVideoId !== videoId) {
        this.currentVideoId = videoId
        this.player.cueVideoById(videoId, 0)
        // Notify sync layer so the newly loaded video immediately plays/seeks per server state
        this.readyListeners.forEach((cb) => cb())
      }
      return
    }

    this.currentVideoId = videoId

    try {
      const YT = await loadYouTubeApi()
      if (this.destroyed) return

      this.container.innerHTML = ''
      const mount = document.createElement('div')
      mount.style.width = '100%'
      mount.style.height = '100%'
      this.container.appendChild(mount)

      this.player = new YT.Player(mount, {
        videoId,
        width: '100%',
        height: '100%',
        playerVars: {
          enablejsapi: 1,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            if (this.destroyed) return
            this.isReady = true
            this.readyListeners.forEach((cb) => cb())
          },
          onStateChange: (event) => {
            if (this.destroyed) return
            this.stateListeners.forEach((cb) => cb(mapYouTubeState(event.data)))
          },
          onError: (event) => {
            if (this.destroyed) return
            this.emitError(mapYouTubeError(event.data))
          },
        },
      })
    } catch (err) {
      this.emitError(
        err instanceof Error ? err.message : 'Could not initialize YouTube player.',
      )
    }
  }

  unlockAndPlay(): void {
    if (this.destroyed || !this.player || !this.isReady) return
    try {
      if (typeof this.player.unMute === 'function') {
        this.player.unMute()
      }
      if (
        typeof this.player.getVolume === 'function' &&
        typeof this.player.setVolume === 'function' &&
        this.player.getVolume() === 0
      ) {
        this.player.setVolume(100)
      }
      this.player.playVideo()
    } catch {
      // Ignore transient iframe readiness errors
    }
  }

  async play(): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    try {
      if (typeof this.player.unMute === 'function') {
        this.player.unMute()
      }
      if (
        typeof this.player.getVolume === 'function' &&
        typeof this.player.setVolume === 'function' &&
        this.player.getVolume() === 0
      ) {
        this.player.setVolume(100)
      }
    } catch {}
    this.player.playVideo()

    // Detect browser autoplay block: if YouTube stays unstarted/paused after a short delay
    await new Promise<void>((resolve, reject) => {
      window.setTimeout(() => {
        if (this.destroyed || !this.player) {
          resolve()
          return
        }
        const state = this.player.getPlayerState()
        if (state === -1 || state === 5) {
          reject(new AutoplayBlockedError())
        } else {
          resolve()
        }
      }, 900)
    })
  }

  async pause(): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    this.player.pauseVideo()
  }

  async seek(positionMs: number): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    this.player.seekTo(Math.max(0, positionMs / 1000), true)
  }

  async getPosition(): Promise<number> {
    if (this.destroyed || !this.player || !this.isReady) return 0
    return Math.max(0, Math.round((this.player.getCurrentTime() || 0) * 1000))
  }

  async getDuration(): Promise<number> {
    if (this.destroyed || !this.player || !this.isReady) return 0
    return Math.max(0, Math.round((this.player.getDuration() || 0) * 1000))
  }

  private baseVolume: number | null = null
  private lastAppliedVolume: number | null = null

  async setRate(rate: number): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    this.player.setPlaybackRate(Math.min(2, Math.max(0.5, rate)))
  }

  setDuckingMultiplier(multiplier: number): void {
    if (
      this.destroyed ||
      !this.player ||
      !this.isReady ||
      typeof this.player.getVolume !== 'function' ||
      typeof this.player.setVolume !== 'function'
    ) {
      return
    }
    try {
      const current = this.player.getVolume()
      if (
        this.baseVolume === null ||
        (this.lastAppliedVolume !== null &&
          Math.abs(current - this.lastAppliedVolume) >= 3)
      ) {
        this.baseVolume = current
      }
      const clamped = Math.max(0, Math.min(1, multiplier))
      const target = Math.max(0, Math.min(100, Math.round(this.baseVolume * clamped)))
      if (this.lastAppliedVolume !== target) {
        this.lastAppliedVolume = target
        this.player.setVolume(target)
      }
      if (clamped >= 0.999) {
        this.baseVolume = null
        this.lastAppliedVolume = null
      }
    } catch {
      // Ignore YT iframe cross-origin timing errors
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    try {
      this.player?.destroy()
    } catch {}
    this.player = null
    this.readyListeners.clear()
    this.stateListeners.clear()
    this.errorListeners.clear()
  }

  onReady(cb: () => void): () => void {
    this.readyListeners.add(cb)
    if (this.isReady) cb()
    return () => {
      this.readyListeners.delete(cb)
    }
  }

  onStateChange(cb: (state: PlayerState) => void): () => void {
    this.stateListeners.add(cb)
    return () => {
      this.stateListeners.delete(cb)
    }
  }

  onError(cb: (message: string) => void): () => void {
    this.errorListeners.add(cb)
    return () => {
      this.errorListeners.delete(cb)
    }
  }

  private emitError(message: string): void {
    this.errorListeners.forEach((cb) => cb(message))
  }
}
