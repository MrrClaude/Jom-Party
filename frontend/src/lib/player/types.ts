export type PlayerProvider = 'file' | 'hls' | 'youtube' | 'vimeo'

export type PlayerState = 'unstarted' | 'buffering' | 'playing' | 'paused' | 'ended'

export interface PlaybackState {
  provider: string
  source_url: string
  position_ms: number
  is_playing: boolean
  playback_rate: number
  anchored_at: number
  version: number
}

export class AutoplayBlockedError extends Error {
  constructor(message = 'Browser blocked automatic playback.') {
    super(message)
    this.name = 'AutoplayBlockedError'
  }
}

export interface PlayerAdapter {
  readonly provider: PlayerProvider
  load(url: string): Promise<void>
  play(): Promise<void>
  pause(): Promise<void>
  seek(positionMs: number): Promise<void>
  getPosition(): Promise<number>
  getDuration(): Promise<number>
  setRate(rate: number): Promise<void>
  setDuckingMultiplier?(multiplier: number): void
  /** Synchronously unmute & start playback inside a user tap/click gesture (required by iOS Safari). */
  unlockAndPlay?(): void
  destroy(): void
  onReady(cb: () => void): () => void
  onStateChange(cb: (state: PlayerState) => void): () => void
  onError(cb: (message: string) => void): () => void
}

export function calculateExpectedPositionMs(
  state: PlaybackState,
  serverNowMs: number,
): number {
  if (!state.is_playing) {
    return Math.max(0, Math.round(state.position_ms))
  }

  const elapsedMs = Math.max(0, serverNowMs - state.anchored_at)
  const rate = state.playback_rate > 0 ? state.playback_rate : 1
  return Math.max(0, Math.round(state.position_ms + elapsedMs * rate))
}

export function formatTimeMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`
}
