import {
  AutoplayBlockedError,
  type PlayerAdapter,
  type PlayerState,
} from './types'

interface VimeoPlayerInstance {
  loadVideo(id: number): Promise<number>
  play(): Promise<void>
  pause(): Promise<void>
  setCurrentTime(seconds: number): Promise<number>
  getCurrentTime(): Promise<number>
  getDuration(): Promise<number>
  setPlaybackRate(rate: number): Promise<number>
  getVolume?(): Promise<number>
  setVolume?(volume: number): Promise<number>
  setMuted?(muted: boolean): Promise<boolean>
  on(event: string, cb: (...args: unknown[]) => void): void
  destroy(): Promise<void>
  ready(): Promise<void>
}

interface VimeoNamespace {
  Player: new (
    element: HTMLElement,
    options: { id: number; responsive?: boolean },
  ) => VimeoPlayerInstance
}

declare global {
  interface Window {
    Vimeo?: VimeoNamespace
  }
}

let vimeoApiPromise: Promise<VimeoNamespace> | null = null

function loadVimeoApi(): Promise<VimeoNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Vimeo player requires a browser environment.'))
  }
  if (window.Vimeo?.Player) {
    return Promise.resolve(window.Vimeo)
  }
  if (vimeoApiPromise) {
    return vimeoApiPromise
  }

  vimeoApiPromise = new Promise<VimeoNamespace>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://player.vimeo.com/api/player.js"]',
    )
    if (existing && window.Vimeo?.Player) {
      resolve(window.Vimeo)
      return
    }

    const script = document.createElement('script')
    script.src = 'https://player.vimeo.com/api/player.js'
    script.async = true
    script.onload = () => {
      if (window.Vimeo?.Player) {
        resolve(window.Vimeo)
      } else {
        reject(new Error('Vimeo Player SDK failed to initialize.'))
      }
    }
    script.onerror = () => {
      vimeoApiPromise = null
      reject(new Error('Could not load the Vimeo player script.'))
    }
    document.head.appendChild(script)
  })

  return vimeoApiPromise
}

export function extractVimeoVideoId(rawUrl: string): number | null {
  try {
    const parsed = new URL(rawUrl)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const numeric = [...parts].reverse().find((seg) => /^\d+$/.test(seg))
    return numeric ? Number(numeric) : null
  } catch {
    return null
  }
}

export class VimeoPlayerAdapter implements PlayerAdapter {
  readonly provider = 'vimeo' as const
  private container: HTMLElement
  private player: VimeoPlayerInstance | null = null
  private currentVideoId: number | null = null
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
    const videoId = extractVimeoVideoId(url)
    if (!videoId) {
      this.emitError('Invalid Vimeo video URL.')
      return
    }

    if (this.player && this.isReady) {
      if (this.currentVideoId !== videoId) {
        this.currentVideoId = videoId
        await this.player.loadVideo(videoId)
        if (!this.destroyed) {
          this.readyListeners.forEach((cb) => cb())
        }
      }
      return
    }

    this.currentVideoId = videoId

    try {
      const Vimeo = await loadVimeoApi()
      if (this.destroyed) return

      this.container.innerHTML = ''
      const player = new Vimeo.Player(this.container, {
        id: videoId,
        responsive: true,
      })
      this.player = player

      player.on('play', () => {
        if (!this.destroyed) this.emitState('playing')
      })
      player.on('pause', () => {
        if (!this.destroyed) this.emitState('paused')
      })
      player.on('bufferstart', () => {
        if (!this.destroyed) this.emitState('buffering')
      })
      player.on('ended', () => {
        if (!this.destroyed) this.emitState('ended')
      })
      player.on('error', () => {
        if (!this.destroyed) {
          this.emitError('Could not load this Vimeo video. Embedding may be restricted.')
        }
      })

      await player.ready()
      if (this.destroyed) return
      this.isReady = true
      this.readyListeners.forEach((cb) => cb())
    } catch (err) {
      this.emitError(
        err instanceof Error ? err.message : 'Could not initialize Vimeo player.',
      )
    }
  }

  unlockAndPlay(): void {
    if (this.destroyed || !this.player || !this.isReady) return
    try {
      void this.player.setMuted?.(false)?.catch(() => {})
      void this.player.play().catch(() => {})
    } catch {}
  }

  async play(): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    try {
      void this.player.setMuted?.(false)?.catch(() => {})
      await this.player.play()
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      if (name === 'NotAllowedError' || name === 'PasswordError') {
        throw new AutoplayBlockedError()
      }
      throw err
    }
  }

  async pause(): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    await this.player.pause()
  }

  async seek(positionMs: number): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    await this.player.setCurrentTime(Math.max(0, positionMs / 1000))
  }

  async getPosition(): Promise<number> {
    if (this.destroyed || !this.player || !this.isReady) return 0
    const sec = await this.player.getCurrentTime().catch(() => 0)
    return Math.max(0, Math.round(sec * 1000))
  }

  async getDuration(): Promise<number> {
    if (this.destroyed || !this.player || !this.isReady) return 0
    const sec = await this.player.getDuration().catch(() => 0)
    return Math.max(0, Math.round(sec * 1000))
  }

  private baseVolume: number | null = null
  private lastAppliedVolume: number | null = null

  async setRate(rate: number): Promise<void> {
    if (this.destroyed || !this.player || !this.isReady) return
    await this.player.setPlaybackRate(Math.min(2, Math.max(0.5, rate))).catch(() => {})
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
    const clamped = Math.max(0, Math.min(1, multiplier))
    void this.player
      .getVolume()
      .then((current) => {
        if (this.destroyed || !this.player?.setVolume) return
        if (
          this.baseVolume === null ||
          (this.lastAppliedVolume !== null &&
            Math.abs(current - this.lastAppliedVolume) >= 0.04)
        ) {
          this.baseVolume = current
        }
        const target = Math.max(0, Math.min(1, this.baseVolume * clamped))
        this.lastAppliedVolume = target
        void this.player.setVolume(target).catch(() => {})
        if (clamped >= 0.999) {
          this.baseVolume = null
          this.lastAppliedVolume = null
        }
      })
      .catch(() => {})
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    void this.player?.destroy().catch(() => {})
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

  private emitState(state: PlayerState): void {
    this.stateListeners.forEach((cb) => cb(state))
  }

  private emitError(message: string): void {
    this.errorListeners.forEach((cb) => cb(message))
  }
}
