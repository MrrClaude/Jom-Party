/**
 * Voice Activity Detection (VAD) and multi-speaker Automatic Audio Ducking engine.
 *
 * Keeps the user's movie volume untouched and computes a smooth multiplier in [duckLevel, 1.0]:
 * - Drops smoothly (~150 ms) when any participant starts speaking.
 * - Stays ducked if multiple people speak and one stops while another continues.
 * - Waits a short hold delay (~650 ms) after everyone stops speaking before smoothly restoring (~500 ms).
 */

export interface AudioDuckingConfig {
  enabled: boolean
  /** Fraction of normal movie volume when someone is speaking (0.20–0.50, default 0.30). */
  duckLevel: number
  /** Milliseconds to wait after all speakers stop before restoring volume. */
  holdMs: number
  /** Fade-down duration in ms. */
  attackMs: number
  /** Fade-up duration in ms. */
  releaseMs: number
}

export const DEFAULT_AUDIO_DUCKING_CONFIG: AudioDuckingConfig = {
  enabled: true,
  duckLevel: 0.3,
  holdMs: 650,
  attackMs: 150,
  releaseMs: 500,
}

export const VAD_ONSET_RMS = 0.028
export const VAD_SILENCE_RMS = 0.014
export const VAD_SPEECH_HOLD_MS = 280

export interface VadChannelState {
  speaking: boolean
  lastVoiceAt: number
}

export function createVadChannelState(): VadChannelState {
  return { speaking: false, lastVoiceAt: 0 }
}

/**
 * Hysteresis Voice Activity Detector on normalized RMS [0..1]:
 * - Requires RMS >= VAD_ONSET_RMS to enter speaking state (ignores quiet fan/hum).
 * - Stays speaking while RMS >= VAD_SILENCE_RMS or within VAD_SPEECH_HOLD_MS after speech.
 */
export function updateVadChannel(
  prev: VadChannelState,
  rms: number,
  nowMs: number,
  canSpeak = true,
): VadChannelState {
  if (!canSpeak) {
    return prev.speaking ? { speaking: false, lastVoiceAt: 0 } : prev
  }

  if (rms >= VAD_ONSET_RMS) {
    return { speaking: true, lastVoiceAt: nowMs }
  }

  if (prev.speaking) {
    if (rms >= VAD_SILENCE_RMS) {
      return { speaking: true, lastVoiceAt: nowMs }
    }
    if (nowMs - prev.lastVoiceAt < VAD_SPEECH_HOLD_MS) {
      return prev
    }
    return { speaking: false, lastVoiceAt: prev.lastVoiceAt }
  }

  return prev
}

/**
 * Compute normalized RMS [0..1] from an AnalyserNode byte time-domain buffer.
 */
export function computeRmsFromTimeDomain(buffer: Uint8Array): number {
  if (buffer.length === 0) return 0
  let sum = 0
  for (let i = 0; i < buffer.length; i += 1) {
    const centered = (buffer[i] - 128) / 128
    sum += centered * centered
  }
  return Math.sqrt(sum / buffer.length)
}

export interface DuckingMachineState {
  activeSpeakers: string[]
  isDucked: boolean
  targetMultiplier: number
  lastSpeechEndedAt: number | null
}

export function createDuckingMachineState(): DuckingMachineState {
  return {
    activeSpeakers: [],
    isDucked: false,
    targetMultiplier: 1,
    lastSpeechEndedAt: null,
  }
}

export function clampDuckLevel(level: number): number {
  if (!Number.isFinite(level)) return DEFAULT_AUDIO_DUCKING_CONFIG.duckLevel
  return Math.max(0.2, Math.min(0.5, Math.round(level * 100) / 100))
}

/**
 * Pure multi-speaker ducking state machine:
 * - Multiple simultaneous speakers stay tracked in `activeSpeakers`.
 * - If one speaker stops while another continues, `isDucked` remains true.
 * - After the last speaker stops, stays ducked for `config.holdMs` before targeting 1.0.
 * - When `config.enabled` is false, immediately targets 1.0 (no ducking).
 */
export function evaluateDuckingState(
  prev: DuckingMachineState,
  speakingIds: readonly string[],
  config: AudioDuckingConfig,
  nowMs: number,
): DuckingMachineState {
  const uniqueSpeakers = Array.from(new Set(speakingIds)).sort()

  if (!config.enabled) {
    return {
      activeSpeakers: uniqueSpeakers,
      isDucked: false,
      targetMultiplier: 1,
      lastSpeechEndedAt: null,
    }
  }

  const duckLevel = clampDuckLevel(config.duckLevel)

  if (uniqueSpeakers.length > 0) {
    return {
      activeSpeakers: uniqueSpeakers,
      isDucked: true,
      targetMultiplier: duckLevel,
      lastSpeechEndedAt: null,
    }
  }

  // Nobody is currently speaking
  if (prev.isDucked) {
    const endedAt = prev.lastSpeechEndedAt ?? nowMs
    if (nowMs - endedAt < config.holdMs) {
      return {
        activeSpeakers: [],
        isDucked: true,
        targetMultiplier: duckLevel,
        lastSpeechEndedAt: endedAt,
      }
    }
  }

  return {
    activeSpeakers: [],
    isDucked: false,
    targetMultiplier: 1,
    lastSpeechEndedAt: null,
  }
}

/**
 * Smooth step interpolation for movie volume fade-down (attack) and fade-up (release).
 */
export function stepDuckingMultiplier(
  current: number,
  target: number,
  deltaMs: number,
  config: Pick<AudioDuckingConfig, 'attackMs' | 'releaseMs'>,
): number {
  if (Math.abs(target - current) < 0.002) {
    return target
  }
  const durationMs = target < current ? config.attackMs : config.releaseMs
  const safeDuration = Math.max(16, durationMs)
  const step = Math.min(1, Math.max(0, deltaMs) / safeDuration)
  const next = current + (target - current) * step
  return Math.max(0, Math.min(1, next))
}

export interface TabAudioLimiterSession {
  processedTrack: MediaStreamTrack
  dispose: () => void
}

/**
 * Transparent Web Audio soft peak limiter for captured screen-share tab audio.
 * Prevents loud movie explosions/transients from clipping over WebRTC on laptops/phones
 * while leaving normal dialogue and music completely uncolored.
 */
export function createTabAudioLimiter(
  rawAudioTrack: MediaStreamTrack,
): TabAudioLimiterSession | null {
  if (typeof window === 'undefined') return null
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext
  if (!AudioCtx || typeof MediaStream === 'undefined') return null

  try {
    const ctx = new AudioCtx({ sampleRate: 48000, latencyHint: 'interactive' })
    if (
      typeof ctx.createMediaStreamSource !== 'function' ||
      typeof ctx.createDynamicsCompressor !== 'function' ||
      typeof ctx.createMediaStreamDestination !== 'function'
    ) {
      void ctx.close().catch(() => {})
      return null
    }

    const inputStream = new MediaStream([rawAudioTrack])
    const source = ctx.createMediaStreamSource(inputStream)

    // Gentle high-headroom peak limiter: transparent below -2 dB, prevents digital clipping above it
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -2
    limiter.knee.value = 6
    limiter.ratio.value = 12
    limiter.attack.value = 0.003
    limiter.release.value = 0.12

    const destination = ctx.createMediaStreamDestination()
    destination.channelCount = 2

    source.connect(limiter)
    limiter.connect(destination)

    const processedTrack = destination.stream.getAudioTracks()[0]
    if (!processedTrack) {
      void ctx.close().catch(() => {})
      return null
    }

    if ('contentHint' in processedTrack) {
      try {
        processedTrack.contentHint = 'music'
      } catch {}
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }

    return {
      processedTrack,
      dispose: () => {
        try {
          source.disconnect()
          limiter.disconnect()
          processedTrack.stop()
        } catch {}
        void ctx.close().catch(() => {})
      },
    }
  } catch {
    return null
  }
}
