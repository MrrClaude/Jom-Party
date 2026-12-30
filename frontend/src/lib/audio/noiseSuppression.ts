import type { LoadReport } from '@workadventure/noise-suppression/deepfilternet'

export type NoiseSuppressionMode = 'auto' | 'deepfilternet3' | 'dtln' | 'browser' | 'off'

export type ActiveNoiseSuppressionEngine =
  | 'deepfilternet3'
  | 'dtln'
  | 'browser'
  | 'off'

export type NoiseSuppressionStatus =
  | 'idle'
  | 'loading'
  | 'active'
  | 'fallback'
  | 'error'

export interface AudioDiagnostics {
  mode: NoiseSuppressionMode
  activeEngine: ActiveNoiseSuppressionEngine
  status: NoiseSuppressionStatus
  sampleRate: number | null
  loadTimeMs: number | null
  estimatedLatencyMs: number | null
  medianCpuLoad: number | null
  p95CpuLoad: number | null
  maxCpuLoad: number | null
  slowFrames: number
  overloaded: boolean
  fallbackReason: string | null
}

export interface NoiseSuppressionSession {
  activeEngine: ActiveNoiseSuppressionEngine
  audioContext: AudioContext | null
  outputStream: MediaStream
  gainNode: GainNode | null
  analyserNode: AnalyserNode | null
  diagnostics: AudioDiagnostics
  setInputGain(gain: number): void
  dispose(): void
}

export interface NoiseSuppressionEngineOptions {
  mode: NoiseSuppressionMode
  rawStream: MediaStream
  initialGain?: number
  onDiagnosticsChange?: (diagnostics: AudioDiagnostics) => void
  onOverload?: (load: number) => void
  /** Test seam for injecting custom model loaders in unit tests */
  loaders?: NoiseSuppressionLoaders
}

export interface WorkletHandleLike {
  node: AudioWorkletNode
  ready: Promise<unknown>
  dispose(): void
}

export interface NoiseSuppressionLoaders {
  loadDeepFilterNet?: (
    context: AudioContext,
    callbacks: {
      onOverload: (load: number) => void
      onLoadReport: (report: LoadReport) => void
    },
  ) => Promise<WorkletHandleLike>
  loadDtln?: (context: AudioContext) => Promise<WorkletHandleLike>
}

export const DEEPFILTERNET3_MODEL_LATENCY_MS = 71 // ~30ms model + ~10.7ms reframe + ~30ms pause gate lookahead
export const DTLN_MODEL_LATENCY_MS = 32 // 512 samples @ 16 kHz

export function detectNoiseSuppressionSupport(): {
  supported: boolean
  isAndroid: boolean
  isLowEndMobile: boolean
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { supported: false, isAndroid: false, isLowEndMobile: false }
  }

  const ua = navigator.userAgent || ''
  const isAndroid = /Android/i.test(ua)
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
  const cores = navigator.hardwareConcurrency ?? 4
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number })
    .deviceMemory
  const isLowEndMobile =
    isMobile &&
    (cores <= 2 || (typeof deviceMemory === 'number' && deviceMemory <= 2))

  const AudioContextCtor = getAudioContextCtor()
  const hasAudioWorklet =
    Boolean(AudioContextCtor) && typeof AudioWorkletNode !== 'undefined'
  const hasWasm = typeof WebAssembly === 'object'

  return {
    supported: hasAudioWorklet && hasWasm,
    isAndroid,
    isLowEndMobile,
  }
}

export function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ||
    null
  )
}

/**
 * Compute getUserMedia audio constraints so echo cancellation stays ON while
 * avoiding double noise suppression when DeepFilterNet3 or DTLN is active.
 */
export function buildMicConstraintsForMode(
  mode: NoiseSuppressionMode,
  deviceId?: string,
): MediaTrackConstraints {
  const support = detectNoiseSuppressionSupport()
  const willUseAi =
    support.supported &&
    (mode === 'auto' || mode === 'deepfilternet3' || mode === 'dtln')

  // DeepFilterNet3 includes postGain leveling after denoising; browser AGC runs before denoising and amplifies background noise.
  const willPreferDeepFilter =
    willUseAi &&
    (mode === 'deepfilternet3' || (mode === 'auto' && !support.isLowEndMobile))

  return {
    echoCancellation: true,
    noiseSuppression: mode === 'browser' || (!willUseAi && mode !== 'off'),
    autoGainControl: !willPreferDeepFilter,
    channelCount: 1,
    ...(willPreferDeepFilter ? { sampleRate: { ideal: 48000 } } : {}),
    ...(deviceId && deviceId !== 'default'
      ? { deviceId: { exact: deviceId } }
      : {}),
  }
}

function estimateContextLatencyMs(
  ctx: AudioContext | null,
  modelLatencyMs: number,
): number {
  const baseSec =
    ctx && typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency)
      ? ctx.baseLatency
      : 0
  const outputSec =
    ctx &&
    typeof ctx.outputLatency === 'number' &&
    Number.isFinite(ctx.outputLatency)
      ? ctx.outputLatency
      : 0
  return Math.round((baseSec + outputSec) * 1000 + modelLatencyMs)
}

async function defaultLoadDeepFilterNet(
  context: AudioContext,
  callbacks: {
    onOverload: (load: number) => void
    onLoadReport: (report: LoadReport) => void
  },
): Promise<WorkletHandleLike> {
  // Dynamic import ensures ~11MB WASM/model is ONLY loaded when voice chat is enabled
  const mod = await import('@workadventure/noise-suppression/deepfilternet')
  return mod.createDeepFilterNetAudioWorklet(context, {
    speechAttenuationDb: 25,
    pauseAttenuationDb: 45,
    minSpeechFrames: 1,
    pauseGateLookaheadFrames: 3,
    postGain: true,
    bypassUntilReady: true,
    maxLoad: 0.7,
    loadReportAfterMs: 12000,
    readyTimeoutMs: 20000,
    onOverload: callbacks.onOverload,
    onLoadReport: callbacks.onLoadReport,
  })
}

async function defaultLoadDtln(
  context: AudioContext,
): Promise<WorkletHandleLike> {
  // Dynamic import ensures ~6MB DTLN fallback is ONLY loaded if requested or needed
  const mod = await import('@workadventure/noise-suppression/audio-worklet')
  return mod.createNoiseSuppressionAudioWorklet(context, {
    bypassUntilReady: true,
    readyTimeoutMs: 20000,
  })
}

function createPassthroughSession(
  mode: NoiseSuppressionMode,
  activeEngine: 'browser' | 'off',
  rawStream: MediaStream,
  initialGain: number,
  fallbackReason: string | null,
  onDiagnosticsChange?: (d: AudioDiagnostics) => void,
): NoiseSuppressionSession {
  const AudioContextCtor = getAudioContextCtor()
  let ctx: AudioContext | null = null
  let gainNode: GainNode | null = null
  let analyserNode: AnalyserNode | null = null
  let processedStream: MediaStream | null = null

  if (AudioContextCtor) {
    try {
      ctx = new AudioContextCtor()
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {})
      }
      const source = ctx.createMediaStreamSource(rawStream)
      gainNode = ctx.createGain()
      gainNode.gain.value = initialGain
      analyserNode = ctx.createAnalyser()
      analyserNode.fftSize = 256
      source.connect(gainNode)
      gainNode.connect(analyserNode)

      if (
        Math.abs(initialGain - 1) > 0.01 &&
        typeof ctx.createMediaStreamDestination === 'function' &&
        ctx.state === 'running'
      ) {
        const dest = ctx.createMediaStreamDestination()
        gainNode.connect(dest)
        processedStream = dest.stream
      }
    } catch {
      ctx = null
      gainNode = null
      analyserNode = null
    }
  }

  const diagnostics: AudioDiagnostics = {
    mode,
    activeEngine,
    status: fallbackReason ? 'fallback' : 'active',
    sampleRate: ctx?.sampleRate ?? null,
    loadTimeMs: 0,
    estimatedLatencyMs: estimateContextLatencyMs(ctx, 0),
    medianCpuLoad: null,
    p95CpuLoad: null,
    maxCpuLoad: null,
    slowFrames: 0,
    overloaded: false,
    fallbackReason,
  }
  onDiagnosticsChange?.(diagnostics)

  return {
    activeEngine,
    audioContext: ctx,
    outputStream: processedStream ?? rawStream,
    gainNode,
    analyserNode,
    diagnostics,
    setInputGain(gain: number) {
      if (gainNode && ctx) {
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {})
        }
        gainNode.gain.setTargetAtTime(gain, ctx.currentTime, 0.02)
      }
    },
    dispose() {
      if (processedStream) {
        processedStream.getTracks().forEach((t) => t.stop())
      }
      if (ctx) {
        void ctx.close().catch(() => {})
      }
    },
  }
}

async function tryInitAiEngine(
  engine: 'deepfilternet3' | 'dtln',
  mode: NoiseSuppressionMode,
  rawStream: MediaStream,
  initialGain: number,
  options: {
    onDiagnosticsChange?: (d: AudioDiagnostics) => void
    onOverload?: (load: number) => void
    loaders?: NoiseSuppressionLoaders
    fallbackReason?: string | null
  },
): Promise<NoiseSuppressionSession> {
  const AudioContextCtor = getAudioContextCtor()
  if (!AudioContextCtor) {
    throw new Error('AudioContext is not supported in this browser.')
  }

  const targetSampleRate = engine === 'deepfilternet3' ? 48000 : 16000
  const startedAt = performance.now()
  const ctx = new AudioContextCtor({ sampleRate: targetSampleRate })

  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {})
  }

  if (ctx.sampleRate !== targetSampleRate) {
    await ctx.close().catch(() => {})
    throw new Error(
      `${engine} requires ${targetSampleRate} Hz audio, but this device opened at ${ctx.sampleRate} Hz.`,
    )
  }

  const diagnostics: AudioDiagnostics = {
    mode,
    activeEngine: engine,
    status: 'loading',
    sampleRate: ctx.sampleRate,
    loadTimeMs: null,
    estimatedLatencyMs: estimateContextLatencyMs(
      ctx,
      engine === 'deepfilternet3'
        ? DEEPFILTERNET3_MODEL_LATENCY_MS
        : DTLN_MODEL_LATENCY_MS,
    ),
    medianCpuLoad: null,
    p95CpuLoad: null,
    maxCpuLoad: null,
    slowFrames: 0,
    overloaded: false,
    fallbackReason: options.fallbackReason ?? null,
  }
  options.onDiagnosticsChange?.({ ...diagnostics })

  let handle: WorkletHandleLike | null = null
  try {
    if (engine === 'deepfilternet3') {
      const loader = options.loaders?.loadDeepFilterNet ?? defaultLoadDeepFilterNet
      handle = await loader(ctx, {
        onOverload: (load) => {
          diagnostics.overloaded = true
          diagnostics.maxCpuLoad = Math.max(diagnostics.maxCpuLoad ?? 0, load)
          options.onDiagnosticsChange?.({ ...diagnostics })
          options.onOverload?.(load)
        },
        onLoadReport: (report) => {
          diagnostics.medianCpuLoad = Number(report.medianLoad.toFixed(3))
          diagnostics.p95CpuLoad = Number(report.p95Load.toFixed(3))
          diagnostics.maxCpuLoad = Number(report.maxLoad.toFixed(3))
          diagnostics.slowFrames = report.slowFrames
          options.onDiagnosticsChange?.({ ...diagnostics })
        },
      })
    } else {
      const loader = options.loaders?.loadDtln ?? defaultLoadDtln
      handle = await loader(ctx)
    }

    await handle.ready

    const source = ctx.createMediaStreamSource(rawStream)
    const gainNode = ctx.createGain()
    gainNode.gain.value = initialGain
    const analyserNode = ctx.createAnalyser()
    analyserNode.fftSize = 256
    const destination = ctx.createMediaStreamDestination()

    // Pipeline: Mic -> AI Noise Suppression Worklet -> Input Volume Gain -> Mic Meter + WebRTC Track
    source.connect(handle.node)
    handle.node.connect(gainNode)
    gainNode.connect(analyserNode)
    gainNode.connect(destination)

    diagnostics.status = options.fallbackReason ? 'fallback' : 'active'
    diagnostics.loadTimeMs = Math.round(performance.now() - startedAt)
    diagnostics.estimatedLatencyMs = estimateContextLatencyMs(
      ctx,
      engine === 'deepfilternet3'
        ? DEEPFILTERNET3_MODEL_LATENCY_MS
        : DTLN_MODEL_LATENCY_MS,
    )
    options.onDiagnosticsChange?.({ ...diagnostics })

    let disposed = false

    return {
      activeEngine: engine,
      audioContext: ctx,
      outputStream: destination.stream,
      gainNode,
      analyserNode,
      diagnostics,
      setInputGain(gain: number) {
        if (disposed) return
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {})
        }
        gainNode.gain.setTargetAtTime(gain, ctx.currentTime, 0.02)
      },
      dispose() {
        if (disposed) return
        disposed = true
        try {
          source.disconnect()
        } catch {}
        try {
          handle?.node.disconnect()
          handle?.dispose()
        } catch {}
        try {
          gainNode.disconnect()
        } catch {}
        destination.stream.getTracks().forEach((t) => t.stop())
        void ctx.close().catch(() => {})
      },
    }
  } catch (err) {
    try {
      handle?.dispose()
    } catch {}
    await ctx.close().catch(() => {})
    throw err
  }
}

/**
 * Create a browser-side noise suppression session with automatic fallback:
 * Auto: DeepFilterNet3 (48 kHz) -> DTLN (16 kHz) -> Browser-native noise suppression.
 */
export async function createNoiseSuppressionSession(
  options: NoiseSuppressionEngineOptions,
): Promise<NoiseSuppressionSession> {
  const {
    mode,
    rawStream,
    initialGain = 1,
    onDiagnosticsChange,
    onOverload,
    loaders,
  } = options

  if (mode === 'off' || mode === 'browser') {
    return createPassthroughSession(
      mode,
      mode,
      rawStream,
      initialGain,
      null,
      onDiagnosticsChange,
    )
  }

  const support = detectNoiseSuppressionSupport()
  if (!support.supported && !loaders) {
    return createPassthroughSession(
      mode,
      'browser',
      rawStream,
      initialGain,
      'AudioWorklet/WebAssembly unavailable; using browser noise suppression.',
      onDiagnosticsChange,
    )
  }

  // Decide model attempt order
  const attemptOrder: Array<'deepfilternet3' | 'dtln'> =
    mode === 'dtln'
      ? ['dtln']
      : mode === 'deepfilternet3'
        ? ['deepfilternet3', 'dtln']
        : support.isLowEndMobile
          ? ['dtln']
          : ['deepfilternet3', 'dtln']

  let lastErrorMessage: string | null = null

  for (let i = 0; i < attemptOrder.length; i += 1) {
    const engine = attemptOrder[i]
    const fallbackReason =
      i > 0 && lastErrorMessage
        ? `DeepFilterNet3 unavailable (${lastErrorMessage}); using DTLN fallback.`
        : mode === 'auto' && engine === 'dtln' && support.isLowEndMobile
          ? 'Low-power mobile device detected; using lightweight DTLN model.'
          : null

    try {
      return await tryInitAiEngine(engine, mode, rawStream, initialGain, {
        onDiagnosticsChange,
        onOverload,
        loaders,
        fallbackReason,
      })
    } catch (err) {
      lastErrorMessage =
        err instanceof Error ? err.message : 'Model initialization failed'
    }
  }

  // Final graceful fallback to browser-native noise suppression
  return createPassthroughSession(
    mode,
    'browser',
    rawStream,
    initialGain,
    lastErrorMessage
      ? `AI model failed (${lastErrorMessage}); fell back to browser noise suppression.`
      : 'Fell back to browser noise suppression.',
    onDiagnosticsChange,
  )
}
