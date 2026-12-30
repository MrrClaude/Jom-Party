import Hls from 'hls.js'
import {
  AutoplayBlockedError,
  type PlayerAdapter,
  type PlayerProvider,
  type PlayerState,
} from './types'

export class Html5PlayerAdapter implements PlayerAdapter {
  readonly provider: PlayerProvider
  private video: HTMLVideoElement
  private hls: Hls | null = null
  private readyListeners = new Set<() => void>()
  private stateListeners = new Set<(state: PlayerState) => void>()
  private errorListeners = new Set<(message: string) => void>()
  private isReady = false
  private destroyed = false
  private userVolume = 1
  private duckMultiplier = 1
  private applyingDuckVolume = false

  private readonly handleVolumeChange = () => {
    if (this.destroyed || this.applyingDuckVolume) return
    const current = this.video.volume
    // Recover the user's intended baseline volume even if they drag the native slider while ducked
    this.userVolume =
      this.duckMultiplier > 0.05
        ? Math.max(0, Math.min(1, current / this.duckMultiplier))
        : current
  }

  private readonly handleReady = () => {
    if (this.destroyed || this.isReady) return
    this.isReady = true
    this.readyListeners.forEach((cb) => cb())
  }

  private readonly handlePlaying = () => {
    if (!this.destroyed) this.emitState('playing')
  }

  private readonly handlePause = () => {
    if (!this.destroyed && !this.video.ended) this.emitState('paused')
  }

  private readonly handleWaiting = () => {
    if (!this.destroyed) this.emitState('buffering')
  }

  private readonly handleEnded = () => {
    if (!this.destroyed) this.emitState('ended')
  }

  private readonly handleError = () => {
    if (this.destroyed) return
    const message =
      this.provider === 'hls'
        ? 'This HLS (.m3u8) stream could not be loaded. The link may have expired or blocked cross-origin access.'
        : 'This video could not be loaded. The link may have expired or the server may block cross-origin playback.'
    this.errorListeners.forEach((cb) => cb(message))
  }

  constructor(video: HTMLVideoElement, provider: 'file' | 'hls' = 'file') {
    this.video = video
    this.provider = provider
    this.userVolume = Number.isFinite(video.volume) ? video.volume : 1

    video.addEventListener('loadedmetadata', this.handleReady)
    video.addEventListener('canplay', this.handleReady)
    video.addEventListener('playing', this.handlePlaying)
    video.addEventListener('pause', this.handlePause)
    video.addEventListener('waiting', this.handleWaiting)
    video.addEventListener('ended', this.handleEnded)
    video.addEventListener('error', this.handleError)
    video.addEventListener('volumechange', this.handleVolumeChange)
  }

  async load(url: string): Promise<void> {
    if (this.destroyed) return
    this.isReady = false

    if (this.hls) {
      this.hls.destroy()
      this.hls = null
    }

    if (this.provider === 'hls') {
      const canPlayNative =
        typeof this.video.canPlayType === 'function' &&
        Boolean(this.video.canPlayType('application/vnd.apple.mpegurl'))

      if (!canPlayNative && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
        })
        this.hls = hls
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          this.handleReady()
        })
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal && !this.destroyed) {
            this.errorListeners.forEach((cb) =>
              cb('HLS stream failed to load. The stream URL may be offline or blocking cross-origin access.'),
            )
          }
        })
        hls.loadSource(url)
        hls.attachMedia(this.video)
        return
      }
    }

    if (this.video.src !== url) {
      this.video.src = url
      this.video.load()
    }
    if (this.video.readyState >= 1) {
      this.handleReady()
    }
  }

  unlockAndPlay(): void {
    if (this.destroyed) return
    try {
      this.video.muted = false
      if (this.video.volume === 0) {
        this.video.volume = this.userVolume > 0 ? this.userVolume : 1
      }
      void this.video.play().catch(() => {})
    } catch {
      // Ignore browser autoplay rejection outside user gesture
    }
  }

  async play(): Promise<void> {
    if (this.destroyed) return
    try {
      this.video.muted = false
      await this.video.play()
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      if (name === 'NotAllowedError') {
        throw new AutoplayBlockedError()
      }
      throw err
    }
  }

  async pause(): Promise<void> {
    if (this.destroyed) return
    this.video.pause()
  }

  async seek(positionMs: number): Promise<void> {
    if (this.destroyed) return
    const targetSec = Math.max(0, positionMs / 1000)
    if (Number.isFinite(this.video.duration) && this.video.duration > 0) {
      this.video.currentTime = Math.min(targetSec, this.video.duration)
    } else {
      this.video.currentTime = targetSec
    }
  }

  async getPosition(): Promise<number> {
    if (this.destroyed) return 0
    return Math.max(0, Math.round((this.video.currentTime || 0) * 1000))
  }

  async getDuration(): Promise<number> {
    if (this.destroyed) return 0
    const dur = this.video.duration
    return Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : 0
  }

  async setRate(rate: number): Promise<void> {
    if (this.destroyed) return
    const clamped = Math.min(2, Math.max(0.5, rate))
    if (Math.abs(this.video.playbackRate - clamped) > 0.005) {
      this.video.playbackRate = clamped
    }
  }

  setDuckingMultiplier(multiplier: number): void {
    if (this.destroyed) return
    const clamped = Math.max(0, Math.min(1, multiplier))
    this.duckMultiplier = clamped
    const target = Math.max(0, Math.min(1, this.userVolume * clamped))
    if (Math.abs(this.video.volume - target) < 0.004) return
    this.applyingDuckVolume = true
    try {
      this.video.volume = target
    } catch {
      // iOS Safari treats HTMLMediaElement.volume as read-only
    } finally {
      this.applyingDuckVolume = false
    }
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    if (this.hls) {
      this.hls.destroy()
      this.hls = null
    }
    this.video.removeEventListener('loadedmetadata', this.handleReady)
    this.video.removeEventListener('canplay', this.handleReady)
    this.video.removeEventListener('playing', this.handlePlaying)
    this.video.removeEventListener('pause', this.handlePause)
    this.video.removeEventListener('waiting', this.handleWaiting)
    this.video.removeEventListener('ended', this.handleEnded)
    this.video.removeEventListener('error', this.handleError)
    this.video.removeEventListener('volumechange', this.handleVolumeChange)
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
}
