import { spawn } from 'node:child_process'
import {
  AudioFrame,
  AudioSource,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
  VideoBufferType,
  VideoFrame,
  VideoSource,
} from '@livekit/rtc-node'

const AUDIO_SAMPLE_RATE = 48000
const AUDIO_CHANNELS = 2
const AUDIO_SAMPLES_PER_FRAME = 960 // 20ms at 48kHz
const AUDIO_FRAME_BYTES = AUDIO_SAMPLES_PER_FRAME * AUDIO_CHANNELS * 2

export class LiveKitMediaPublisher {
  constructor({ width, height, fps, onControlData }) {
    this.width = width
    this.height = height
    this.fps = fps
    this.onControlData = onControlData

    this.room = null
    this.videoSource = null
    this.audioSource = null
    this.videoProc = null
    this.audioProc = null
    this.stopped = false
  }

  async start(livekitUrl, token) {
    this.stopped = false
    this.room = new Room()

    this.room.on(RoomEvent.DataReceived, (payload, participant) => {
      if (this.stopped || !participant?.identity) return
      try {
        const text = Buffer.from(payload).toString('utf8')
        const parsed = JSON.parse(text)
        this.onControlData?.(participant.identity, parsed)
      } catch {
        // Ignore malformed control payloads
      }
    })

    await this.room.connect(livekitUrl, token, {
      autoSubscribe: false,
      dynacast: true,
    })

    // 1. Video track (X11 grab -> RGBA frames -> LiveKit WebRTC VP8/H264 with simulcast)
    this.videoSource = new VideoSource(this.width, this.height)
    const videoTrack = LocalVideoTrack.createVideoTrack('remote-browser-video', this.videoSource)
    const videoOpts = new TrackPublishOptions()
    videoOpts.source = TrackSource.SOURCE_SCREENSHARE
    videoOpts.simulcast = true
    await this.room.localParticipant.publishTrack(videoTrack, videoOpts)

    // 2. Audio track (PulseAudio monitor -> 48kHz stereo PCM -> LiveKit Opus)
    this.audioSource = new AudioSource(AUDIO_SAMPLE_RATE, AUDIO_CHANNELS)
    const audioTrack = LocalAudioTrack.createAudioTrack('remote-browser-audio', this.audioSource)
    const audioOpts = new TrackPublishOptions()
    audioOpts.source = TrackSource.SOURCE_SCREENSHARE_AUDIO
    await this.room.localParticipant.publishTrack(audioTrack, audioOpts)

    this.startVideoCapture()
    this.startAudioCapture()
  }

  startVideoCapture() {
    const frameBytes = this.width * this.height * 4
    let pending = Buffer.alloc(0)

    this.videoProc = spawn(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-f',
        'x11grab',
        '-framerate',
        String(this.fps),
        '-video_size',
        `${this.width}x${this.height}`,
        '-draw_mouse',
        '1',
        '-i',
        `${process.env.DISPLAY || ':99'}.0`,
        '-pix_fmt',
        'rgba',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )

    this.videoProc.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim()
      if (msg) console.error('[ffmpeg-video]', msg)
    })

    this.videoProc.stdout.on('data', (chunk) => {
      if (this.stopped || !this.videoSource) return
      pending = Buffer.concat([pending, chunk])

      while (pending.length >= frameBytes) {
        const raw = pending.subarray(0, frameBytes)
        pending = pending.subarray(frameBytes)
        try {
          const frame = new VideoFrame(
            new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
            this.width,
            this.height,
            VideoBufferType.RGBA,
          )
          this.videoSource.captureFrame(frame)
        } catch (err) {
          if (!this.stopped) console.error('[video-capture]', err.message)
        }
      }
    })
  }

  startAudioCapture() {
    let pending = Buffer.alloc(0)
    let inFlight = Promise.resolve()

    this.audioProc = spawn(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-f',
        'pulse',
        '-i',
        'movietogether_sink.monitor',
        '-ac',
        String(AUDIO_CHANNELS),
        '-ar',
        String(AUDIO_SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1',
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PULSE_SERVER: process.env.PULSE_SERVER || 'unix:/tmp/pulse-socket' },
      },
    )

    this.audioProc.stderr.on('data', (chunk) => {
      const msg = chunk.toString().trim()
      if (msg) console.error('[ffmpeg-audio]', msg)
    })

    this.audioProc.stdout.on('data', (chunk) => {
      if (this.stopped || !this.audioSource) return
      pending = Buffer.concat([pending, chunk])

      while (pending.length >= AUDIO_FRAME_BYTES) {
        const raw = Buffer.from(pending.subarray(0, AUDIO_FRAME_BYTES))
        pending = pending.subarray(AUDIO_FRAME_BYTES)

        const int16 = new Int16Array(
          raw.buffer,
          raw.byteOffset,
          raw.byteLength / 2,
        )
        const frame = new AudioFrame(
          int16,
          AUDIO_SAMPLE_RATE,
          AUDIO_CHANNELS,
          AUDIO_SAMPLES_PER_FRAME,
        )
        inFlight = inFlight
          .then(() => {
            if (!this.stopped && this.audioSource) {
              return this.audioSource.captureFrame(frame)
            }
          })
          .catch(() => {})
      }
    })
  }

  async stop() {
    this.stopped = true

    for (const proc of [this.videoProc, this.audioProc]) {
      if (proc && !proc.killed) {
        try {
          proc.kill('SIGTERM')
        } catch {}
      }
    }
    this.videoProc = null
    this.audioProc = null

    if (this.room) {
      try {
        await this.room.disconnect()
      } catch {}
      this.room = null
    }

    this.videoSource = null
    this.audioSource = null
  }
}
