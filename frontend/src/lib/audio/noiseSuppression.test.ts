import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildMicConstraintsForMode,
  createNoiseSuppressionSession,
  DEEPFILTERNET3_MODEL_LATENCY_MS,
  DTLN_MODEL_LATENCY_MS,
  type AudioDiagnostics,
} from './noiseSuppression'

function createFakeAudioEnv(supportedRate?: number) {
  const closed = vi.fn().mockResolvedValue(undefined)
  const stopTrack = vi.fn()
  const fakeOutputStream = {
    getAudioTracks: () => [{ enabled: true, stop: stopTrack }],
    getTracks: () => [{ enabled: true, stop: stopTrack }],
  } as unknown as MediaStream

  const connectFn = vi.fn()
  const disconnectFn = vi.fn()
  const setTargetAtTime = vi.fn()

  class FakeAudioContext {
    sampleRate: number
    state: AudioContextState = 'running'
    baseLatency = 0.01
    outputLatency = 0.005
    currentTime = 0

    constructor(opts?: AudioContextOptions) {
      this.sampleRate = supportedRate ?? opts?.sampleRate ?? 48000
    }

    resume = vi.fn().mockResolvedValue(undefined)
    close = closed
    createMediaStreamSource = vi.fn(() => ({
      connect: connectFn,
      disconnect: disconnectFn,
    }))
    createGain = vi.fn(() => ({
      gain: { value: 1, setTargetAtTime },
      connect: connectFn,
      disconnect: disconnectFn,
    }))
    createAnalyser = vi.fn(() => ({
      fftSize: 256,
      frequencyBinCount: 128,
      connect: connectFn,
      getByteTimeDomainData: vi.fn(),
    }))
    createMediaStreamDestination = vi.fn(() => ({
      stream: fakeOutputStream,
    }))
  }

  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('AudioWorkletNode', class {})

  return {
    rawStream: {
      getAudioTracks: () => [{ enabled: true, stop: vi.fn() }],
      getTracks: () => [{ enabled: true, stop: vi.fn() }],
    } as unknown as MediaStream,
    fakeOutputStream,
    setTargetAtTime,
    closed,
  }
}

describe('Noise suppression engine (DeepFilterNet3 -> DTLN -> Browser)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('keeps echo cancellation ON and prevents double noise suppression when AI is active', () => {
    createFakeAudioEnv()

    const autoConstraints = buildMicConstraintsForMode('auto')
    expect(autoConstraints.echoCancellation).toBe(true)
    expect(autoConstraints.noiseSuppression).toBe(false)
    expect(autoConstraints.autoGainControl).toBe(false)

    const dtlnConstraints = buildMicConstraintsForMode('dtln')
    expect(dtlnConstraints.echoCancellation).toBe(true)
    expect(dtlnConstraints.noiseSuppression).toBe(false)
    expect(dtlnConstraints.autoGainControl).toBe(true)

    const browserConstraints = buildMicConstraintsForMode('browser')
    expect(browserConstraints.echoCancellation).toBe(true)
    expect(browserConstraints.noiseSuppression).toBe(true)

    const offConstraints = buildMicConstraintsForMode('off')
    expect(offConstraints.echoCancellation).toBe(true)
    expect(offConstraints.noiseSuppression).toBe(false)
  })

  it('prefers DeepFilterNet3 at 48 kHz in auto mode and records CPU/latency diagnostics', async () => {
    const { rawStream, fakeOutputStream, setTargetAtTime } = createFakeAudioEnv()
    const diagnosticsLog: AudioDiagnostics[] = []
    const onOverload = vi.fn()

    let capturedCallbacks:
      | {
          onOverload: (load: number) => void
          onLoadReport: (report: {
            windows: number
            medianLoad: number
            p95Load: number
            maxLoad: number
            slowFrames: number
            frames: number
          }) => void
        }
      | undefined

    const dfDispose = vi.fn()
    const loadDeepFilterNet = vi.fn(async (ctx, callbacks) => {
      expect(ctx.sampleRate).toBe(48000)
      capturedCallbacks = callbacks
      return {
        node: {
          connect: vi.fn(),
          disconnect: vi.fn(),
        } as unknown as AudioWorkletNode,
        ready: Promise.resolve({ type: 'ready' }),
        dispose: dfDispose,
      }
    })
    const loadDtln = vi.fn()

    const session = await createNoiseSuppressionSession({
      mode: 'auto',
      rawStream,
      initialGain: 1.2,
      onDiagnosticsChange: (d) => diagnosticsLog.push(d),
      onOverload,
      loaders: { loadDeepFilterNet, loadDtln },
    })

    expect(session.activeEngine).toBe('deepfilternet3')
    expect(session.outputStream).toBe(fakeOutputStream)
    expect(loadDeepFilterNet).toHaveBeenCalledTimes(1)
    expect(loadDtln).not.toHaveBeenCalled()
    expect(session.diagnostics.estimatedLatencyMs).toBeGreaterThanOrEqual(
      DEEPFILTERNET3_MODEL_LATENCY_MS,
    )

    // Verify input volume gain update works smoothly
    session.setInputGain(1.5)
    expect(setTargetAtTime).toHaveBeenCalledWith(1.5, 0, 0.02)

    // Verify telemetry load report and overload hook propagate
    capturedCallbacks?.onLoadReport({
      windows: 6,
      medianLoad: 0.14,
      p95Load: 0.22,
      maxLoad: 0.28,
      slowFrames: 0,
      frames: 1200,
    })
    const latest = diagnosticsLog[diagnosticsLog.length - 1]
    expect(latest.medianCpuLoad).toBe(0.14)
    expect(latest.p95CpuLoad).toBe(0.22)

    capturedCallbacks?.onOverload(0.81)
    expect(onOverload).toHaveBeenCalledWith(0.81)

    session.dispose()
    expect(dfDispose).toHaveBeenCalledTimes(1)
  })

  it('automatically falls back from DeepFilterNet3 to DTLN (16 kHz) when DeepFilterNet3 fails', async () => {
    const { rawStream } = createFakeAudioEnv()

    const loadDeepFilterNet = vi
      .fn()
      .mockRejectedValue(new Error('WASM fetch failed'))
    const loadDtln = vi.fn(async (ctx) => {
      expect(ctx.sampleRate).toBe(16000)
      return {
        node: {
          connect: vi.fn(),
          disconnect: vi.fn(),
        } as unknown as AudioWorkletNode,
        ready: Promise.resolve({ type: 'ready' }),
        dispose: vi.fn(),
      }
    })

    const session = await createNoiseSuppressionSession({
      mode: 'auto',
      rawStream,
      loaders: { loadDeepFilterNet, loadDtln },
    })

    expect(session.activeEngine).toBe('dtln')
    expect(session.diagnostics.status).toBe('fallback')
    expect(session.diagnostics.fallbackReason).toContain('DTLN')
    expect(session.diagnostics.estimatedLatencyMs).toBeGreaterThanOrEqual(
      DTLN_MODEL_LATENCY_MS,
    )
    session.dispose()
  })

  it('falls back cleanly to browser noise suppression when both AI models fail', async () => {
    const { rawStream } = createFakeAudioEnv()

    const session = await createNoiseSuppressionSession({
      mode: 'auto',
      rawStream,
      loaders: {
        loadDeepFilterNet: vi.fn().mockRejectedValue(new Error('DF failed')),
        loadDtln: vi.fn().mockRejectedValue(new Error('DTLN failed')),
      },
    })

    expect(session.activeEngine).toBe('browser')
    expect(session.diagnostics.status).toBe('fallback')
    expect(session.outputStream).toBe(rawStream)
    session.dispose()
  })

  it('does not load AI models in browser or off modes', async () => {
    const { rawStream } = createFakeAudioEnv()
    const loadDeepFilterNet = vi.fn()
    const loadDtln = vi.fn()

    const session = await createNoiseSuppressionSession({
      mode: 'browser',
      rawStream,
      loaders: { loadDeepFilterNet, loadDtln },
    })

    expect(session.activeEngine).toBe('browser')
    expect(loadDeepFilterNet).not.toHaveBeenCalled()
    expect(loadDtln).not.toHaveBeenCalled()
    session.dispose()
  })
})
