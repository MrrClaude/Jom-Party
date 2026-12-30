import { Track, type AudioProcessorOptions, type TrackProcessor } from 'livekit-client'
import {
  createNoiseSuppressionSession,
  type AudioDiagnostics,
  type NoiseSuppressionMode,
  type NoiseSuppressionSession,
} from './noiseSuppression'

/**
 * Optional LiveKit-compatible TrackProcessor adapter wrapping MovieTogether's
 * lazy-loaded DeepFilterNet3 -> DTLN -> Browser noise suppression engine.
 *
 * MovieTogether's active voice chat remains lightweight P2P WebRTC; this adapter
 * is ready to plug into `localAudioTrack.setProcessor(...)` if LiveKit microphone
 * publishing is ever enabled in a future phase.
 */
export class MovieTogetherNoiseSuppressionProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  readonly name = 'movietogether-noise-suppression'
  processedTrack?: MediaStreamTrack

  private mode: NoiseSuppressionMode
  private session: NoiseSuppressionSession | null = null
  private onDiagnosticsChange?: (diagnostics: AudioDiagnostics) => void

  constructor(options?: {
    mode?: NoiseSuppressionMode
    onDiagnosticsChange?: (diagnostics: AudioDiagnostics) => void
  }) {
    this.mode = options?.mode ?? 'auto'
    this.onDiagnosticsChange = options?.onDiagnosticsChange
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    await this.destroy()
    const rawStream = new MediaStream([opts.track])
    this.session = await createNoiseSuppressionSession({
      mode: this.mode,
      rawStream,
      onDiagnosticsChange: this.onDiagnosticsChange,
    })
    this.processedTrack = this.session.outputStream.getAudioTracks()[0] ?? opts.track
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts)
  }

  async destroy(): Promise<void> {
    this.session?.dispose()
    this.session = null
    this.processedTrack = undefined
  }
}
