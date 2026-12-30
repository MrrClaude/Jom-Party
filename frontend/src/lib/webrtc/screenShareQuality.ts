export type ScreenShareQualityTier = '1080p' | '720p' | '480p'

export type ConnectionQualityLevel = 'excellent' | 'good' | 'fair' | 'poor'

export interface ScreenShareQualityProfile {
  tier: ScreenShareQualityTier
  targetHeight: number
  maxFramerate: number
  maxBitrateBps: number
  startBitrateKbps: number
  minBitrateKbps: number
  degradationPreference: RTCDegradationPreference
}

export interface ScreenShareQualityMetrics {
  tier: ScreenShareQualityTier
  width: number | null
  height: number | null
  fps: number | null
  bitrateKbps: number | null
  packetLossPct: number | null
  jitterMs: number | null
  rttMs: number | null
  connectionQuality: ConnectionQualityLevel
}

export interface PeerStatsSample {
  packetLossPct: number
  jitterMs: number
  rttMs: number
  availableOutgoingBitrateBps: number | null
  qualityLimitationReason: string | null
  encodedWidth: number | null
  encodedHeight: number | null
  fps: number | null
  bitrateKbps: number | null
}

export interface AdaptivePeerState {
  tier: ScreenShareQualityTier
  healthyStreak: number
  degradedStreak: number
  lastAdjustedAt: number
}

export interface AdaptiveDecision {
  nextTier: ScreenShareQualityTier
  changed: boolean
  connectionQuality: ConnectionQualityLevel
  state: AdaptivePeerState
}

// High-clarity 48 kHz stereo Opus movie audio (no DTX dropouts, room for FEC)
export const SCREEN_SHARE_AUDIO_MAX_BITRATE_BPS = 192_000

export const QUALITY_PROFILES: Record<
  ScreenShareQualityTier,
  ScreenShareQualityProfile
> = {
  '1080p': {
    tier: '1080p',
    targetHeight: 1080,
    maxFramerate: 30,
    maxBitrateBps: 5_000_000,
    startBitrateKbps: 2_500,
    minBitrateKbps: 1_200,
    degradationPreference: 'maintain-resolution',
  },
  '720p': {
    tier: '720p',
    targetHeight: 720,
    maxFramerate: 30,
    maxBitrateBps: 2_500_000,
    startBitrateKbps: 1_500,
    minBitrateKbps: 700,
    degradationPreference: 'maintain-resolution',
  },
  '480p': {
    tier: '480p',
    targetHeight: 480,
    maxFramerate: 24,
    maxBitrateBps: 1_000_000,
    startBitrateKbps: 600,
    minBitrateKbps: 300,
    degradationPreference: 'balanced',
  },
}

const TIER_ORDER: ScreenShareQualityTier[] = ['480p', '720p', '1080p']

export const DEFAULT_QUALITY_METRICS: ScreenShareQualityMetrics = {
  tier: '1080p',
  width: null,
  height: null,
  fps: null,
  bitrateKbps: null,
  packetLossPct: null,
  jitterMs: null,
  rttMs: null,
  connectionQuality: 'good',
}

export function inferQualityTierFromDimensions(
  width: number | null,
  height: number | null,
): ScreenShareQualityTier {
  const effectiveHeight = height ?? 0
  const effectiveWidth = width ?? 0
  if (effectiveHeight >= 900 || effectiveWidth >= 1600) return '1080p'
  if (effectiveHeight >= 600 || effectiveWidth >= 1000) return '720p'
  return '480p'
}

/**
 * Compute scaleResolutionDownBy from the actual captured track height so
 * 1080p / 720p / 480p work cleanly across 1080p, 1440p, 4K, and 16:10 displays.
 */
export function computeScaleResolutionDownBy(
  sourceHeight: number | null | undefined,
  tier: ScreenShareQualityTier,
): number {
  const targetHeight = QUALITY_PROFILES[tier].targetHeight
  if (!sourceHeight || sourceHeight <= targetHeight) {
    return 1
  }
  const ratio = sourceHeight / targetHeight
  // Round to 2 decimals, minimum 1.0
  return Math.max(1, Math.round(ratio * 100) / 100)
}

/**
 * Cap per-peer bitrate gently when a host uploads to multiple viewers over P2P
 * so total upload bandwidth does not saturate and cause freezing for everyone.
 */
export function computePerPeerMaxBitrateBps(
  tier: ScreenShareQualityTier,
  viewerCount: number,
): number {
  const base = QUALITY_PROFILES[tier].maxBitrateBps
  const safeViewers = Math.max(1, viewerCount)
  if (safeViewers === 1) return base
  // Soft 10 Mbps total upload budget across P2P mesh while keeping a sensible floor
  const meshBudgetPerPeer = Math.floor(10_000_000 / safeViewers)
  const floorBps = tier === '1080p' ? 2_200_000 : tier === '720p' ? 1_200_000 : 600_000
  return Math.max(floorBps, Math.min(base, meshBudgetPerPeer))
}

export function createInitialAdaptivePeerState(
  initialTier: ScreenShareQualityTier = '1080p',
): AdaptivePeerState {
  return {
    tier: initialTier,
    healthyStreak: 0,
    degradedStreak: 0,
    lastAdjustedAt: 0,
  }
}

export function classifyConnectionQuality(
  sample: Pick<
    PeerStatsSample,
    'packetLossPct' | 'jitterMs' | 'rttMs' | 'qualityLimitationReason'
  >,
): ConnectionQualityLevel {
  if (
    sample.packetLossPct >= 5 ||
    sample.jitterMs >= 60 ||
    sample.rttMs >= 350
  ) {
    return 'poor'
  }
  if (
    sample.packetLossPct >= 2.5 ||
    sample.jitterMs >= 35 ||
    sample.rttMs >= 200 ||
    sample.qualityLimitationReason === 'bandwidth'
  ) {
    return 'fair'
  }
  if (
    sample.packetLossPct < 1 &&
    sample.jitterMs < 20 &&
    sample.rttMs < 120
  ) {
    return 'excellent'
  }
  return 'good'
}

/**
 * Pure adaptive quality state machine with hysteresis:
 * - Steps down quickly (2 consecutive degraded intervals or severe loss/jitter)
 *   to avoid freezing & excessive buffering.
 * - Steps up smoothly after 3 consecutive healthy intervals with adequate headroom.
 */
export function evaluateAdaptiveQuality(
  prev: AdaptivePeerState,
  sample: PeerStatsSample,
  viewerCount: number,
  nowMs: number,
): AdaptiveDecision {
  const connectionQuality = classifyConnectionQuality(sample)
  const currentIndex = TIER_ORDER.indexOf(prev.tier)

  const severeDegradation =
    sample.packetLossPct >= 6 ||
    sample.jitterMs >= 70 ||
    sample.rttMs >= 400

  const moderateDegradation =
    sample.packetLossPct >= 3 ||
    sample.jitterMs >= 40 ||
    sample.rttMs >= 260 ||
    sample.qualityLimitationReason === 'bandwidth' ||
    (sample.availableOutgoingBitrateBps !== null &&
      sample.availableOutgoingBitrateBps > 0 &&
      sample.availableOutgoingBitrateBps <
        computePerPeerMaxBitrateBps(prev.tier, viewerCount) * 0.45)

  const isHealthy =
    sample.packetLossPct < 1 &&
    sample.jitterMs < 22 &&
    sample.rttMs < 150 &&
    sample.qualityLimitationReason !== 'bandwidth' &&
    sample.qualityLimitationReason !== 'cpu'

  let healthyStreak = isHealthy ? prev.healthyStreak + 1 : 0
  let degradedStreak =
    severeDegradation || moderateDegradation ? prev.degradedStreak + 1 : 0
  let nextTier = prev.tier
  let lastAdjustedAt = prev.lastAdjustedAt

  // Cooldown prevents ping-ponging between tiers
  const DOWN_COOLDOWN_MS = 4_000
  const UP_COOLDOWN_MS = 8_000

  if (
    currentIndex > 0 &&
    (severeDegradation || degradedStreak >= 2) &&
    nowMs - prev.lastAdjustedAt >= DOWN_COOLDOWN_MS
  ) {
    nextTier = TIER_ORDER[currentIndex - 1]
    degradedStreak = 0
    healthyStreak = 0
    lastAdjustedAt = nowMs
  } else if (currentIndex < TIER_ORDER.length - 1 && healthyStreak >= 3) {
    const candidateTier = TIER_ORDER[currentIndex + 1]
    const neededBps =
      computePerPeerMaxBitrateBps(candidateTier, viewerCount) * 0.7
    const hasBandwidthHeadroom =
      sample.availableOutgoingBitrateBps === null ||
      sample.availableOutgoingBitrateBps === 0 ||
      sample.availableOutgoingBitrateBps >= neededBps

    if (
      hasBandwidthHeadroom &&
      nowMs - prev.lastAdjustedAt >= UP_COOLDOWN_MS
    ) {
      nextTier = candidateTier
      healthyStreak = 0
      degradedStreak = 0
      lastAdjustedAt = nowMs
    }
  }

  return {
    nextTier,
    changed: nextTier !== prev.tier,
    connectionQuality,
    state: {
      tier: nextTier,
      healthyStreak,
      degradedStreak,
      lastAdjustedAt,
    },
  }
}

/**
 * Prefer VP9/H.264 for crisp screen video and Opus for high-fidelity stereo movie audio.
 */
export function applyPreferredVideoCodecs(pc: RTCPeerConnection): void {
  if (
    typeof RTCRtpSender === 'undefined' ||
    typeof RTCRtpSender.getCapabilities !== 'function' ||
    typeof pc.getTransceivers !== 'function'
  ) {
    return
  }

  try {
    const videoCaps = RTCRtpSender.getCapabilities('video')
    const audioCaps = RTCRtpSender.getCapabilities('audio')

    const videoOrder = ['video/vp9', 'video/h264', 'video/av1', 'video/vp8']
    const sortedVideo = videoCaps?.codecs?.length
      ? [...videoCaps.codecs].sort((a, b) => {
          const ia = videoOrder.indexOf(a.mimeType.toLowerCase())
          const ib = videoOrder.indexOf(b.mimeType.toLowerCase())
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
        })
      : null

    const sortedAudio = audioCaps?.codecs?.length
      ? [...audioCaps.codecs].sort((a, b) => {
          const aOpus = a.mimeType.toLowerCase() === 'audio/opus' ? 0 : 1
          const bOpus = b.mimeType.toLowerCase() === 'audio/opus' ? 0 : 1
          return aOpus - bOpus
        })
      : null

    for (const transceiver of pc.getTransceivers()) {
      if (typeof transceiver.setCodecPreferences !== 'function') continue
      const kind =
        transceiver.sender?.track?.kind ?? transceiver.receiver?.track?.kind
      if (kind === 'video' && sortedVideo) {
        transceiver.setCodecPreferences(sortedVideo)
      } else if (kind === 'audio' && sortedAudio) {
        transceiver.setCodecPreferences(sortedAudio)
      }
    }
  } catch {
    // Some browsers throw on setCodecPreferences; fall back to default negotiation
  }
}

/**
 * Apply per-peer video and audio RTCRtpSender parameters for crisp screen sharing.
 */
export async function applyScreenShareSenderParameters(
  pc: RTCPeerConnection,
  tier: ScreenShareQualityTier,
  sourceHeight: number | null | undefined,
  viewerCount: number,
): Promise<void> {
  if (typeof pc.getSenders !== 'function') return

  const profile = QUALITY_PROFILES[tier]
  const maxBitrate = computePerPeerMaxBitrateBps(tier, viewerCount)
  const scaleResolutionDownBy = computeScaleResolutionDownBy(sourceHeight, tier)

  for (const sender of pc.getSenders()) {
    const kind = sender.track?.kind
    if (!kind || typeof sender.getParameters !== 'function') continue

    try {
      const params = sender.getParameters()
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}]
      }

      if (kind === 'video') {
        params.degradationPreference = profile.degradationPreference
        params.encodings[0].maxBitrate = maxBitrate
        params.encodings[0].maxFramerate = profile.maxFramerate
        params.encodings[0].scaleResolutionDownBy = scaleResolutionDownBy
        ;(
          params.encodings[0] as RTCRtpEncodingParameters & {
            priority?: string
            networkPriority?: string
          }
        ).priority = 'high'
        ;(
          params.encodings[0] as RTCRtpEncodingParameters & {
            priority?: string
            networkPriority?: string
          }
        ).networkPriority = 'high'
      } else if (kind === 'audio') {
        params.encodings[0].maxBitrate = SCREEN_SHARE_AUDIO_MAX_BITRATE_BPS
        // Audio MUST stay high priority so 1080p video bursts never starve or stutter movie sound
        ;(
          params.encodings[0] as RTCRtpEncodingParameters & {
            priority?: string
            networkPriority?: string
          }
        ).priority = 'high'
        ;(
          params.encodings[0] as RTCRtpEncodingParameters & {
            priority?: string
            networkPriority?: string
          }
        ).networkPriority = 'high'
      }

      await sender.setParameters(params)
    } catch {
      // Retry without extended fields if a browser rejects priority/degradationPreference
      try {
        const fallbackParams = sender.getParameters()
        if (!fallbackParams.encodings || fallbackParams.encodings.length === 0) {
          fallbackParams.encodings = [{}]
        }
        if (kind === 'video') {
          fallbackParams.encodings[0].maxBitrate = maxBitrate
          fallbackParams.encodings[0].maxFramerate = profile.maxFramerate
          fallbackParams.encodings[0].scaleResolutionDownBy =
            scaleResolutionDownBy
        } else if (kind === 'audio') {
          fallbackParams.encodings[0].maxBitrate =
            SCREEN_SHARE_AUDIO_MAX_BITRATE_BPS
        }
        await sender.setParameters(fallbackParams)
      } catch {
        // Safe to ignore on restricted browsers
      }
    }
  }
}

/**
 * Hint SDP video start/min/max bitrates + clean stereo Opus audio so
 * WebRTC ramps up quickly to crisp 1080p instead of lingering at ~300 kbps.
 */
export function tuneScreenShareSdp(
  sdp: string,
  tier: ScreenShareQualityTier = '1080p',
  viewerCount = 1,
): string {
  let out = sdp

  // 1. Clean 48 kHz stereo Opus movie audio (disable DTX so quiet scenes never chop out)
  const opusMatch = out.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i)
  if (opusMatch) {
    const payloadType = opusMatch[1]
    const fmtpRegex = new RegExp(`(a=fmtp:${payloadType}\\s+[^\\r\\n]+)`, 'i')
    if (fmtpRegex.test(out)) {
      out = out.replace(fmtpRegex, (line) => {
        let next = line
        if (!next.includes('stereo=')) next += ';stereo=1'
        if (!next.includes('sprop-stereo=')) next += ';sprop-stereo=1'
        if (!next.includes('maxaveragebitrate=')) {
          next += `;maxaveragebitrate=${SCREEN_SHARE_AUDIO_MAX_BITRATE_BPS}`
        } else {
          next = next.replace(
            /maxaveragebitrate=\d+/i,
            `maxaveragebitrate=${SCREEN_SHARE_AUDIO_MAX_BITRATE_BPS}`,
          )
        }
        if (!next.includes('useinbandfec=')) next += ';useinbandfec=1'
        if (!next.includes('usedtx=')) {
          next += ';usedtx=0'
        } else {
          next = next.replace(/usedtx=\d+/i, 'usedtx=0')
        }
        if (!next.includes('maxplaybackrate=')) {
          next += ';maxplaybackrate=48000'
        }
        if (!next.includes('sprop-maxcapturerate=')) {
          next += ';sprop-maxcapturerate=48000'
        }
        return next
      })
    } else {
      out = out.replace(
        new RegExp(`(a=rtpmap:${payloadType}\\s+opus\\/48000\\/2)`, 'i'),
        `$1\r\na=fmtp:${payloadType} minptime=10;useinbandfec=1;usedtx=0;stereo=1;sprop-stereo=1;maxplaybackrate=48000;sprop-maxcapturerate=48000;maxaveragebitrate=${SCREEN_SHARE_AUDIO_MAX_BITRATE_BPS}`,
      )
    }
  }

  // 2. Hint video start/min/max bitrate inside m=video section
  const profile = QUALITY_PROFILES[tier]
  const maxKbps = Math.round(
    computePerPeerMaxBitrateBps(tier, viewerCount) / 1000,
  )
  const startKbps = Math.min(profile.startBitrateKbps, maxKbps)
  const minKbps = Math.min(profile.minBitrateKbps, startKbps)

  const lines = out.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const result: string[] = []
  let inVideo = false
  let videoHasBas = false
  const videoPayloadTypes: string[] = []

  for (const line of lines) {
    if (line.startsWith('m=')) {
      inVideo = line.startsWith('m=video ')
      videoHasBas = false
      result.push(line)
      continue
    }

    if (inVideo) {
      if (line.startsWith('b=AS:')) {
        videoHasBas = true
        result.push(`b=AS:${maxKbps}`)
        continue
      }
      if (line.startsWith('c=IN ') && !videoHasBas) {
        result.push(line)
        result.push(`b=AS:${maxKbps}`)
        videoHasBas = true
        continue
      }
      const rtpmap = line.match(
        /^a=rtpmap:(\d+)\s+(VP9|H264|AV1|VP8)\/90000/i,
      )
      if (rtpmap) {
        videoPayloadTypes.push(rtpmap[1])
      }
      const fmtp = line.match(/^a=fmtp:(\d+)\s+(.+)$/i)
      if (fmtp && videoPayloadTypes.includes(fmtp[1])) {
        let params = fmtp[2]
        if (!params.includes('x-google-start-bitrate=')) {
          params += `;x-google-start-bitrate=${startKbps}`
        }
        if (!params.includes('x-google-min-bitrate=')) {
          params += `;x-google-min-bitrate=${minKbps}`
        }
        if (!params.includes('x-google-max-bitrate=')) {
          params += `;x-google-max-bitrate=${maxKbps}`
        }
        result.push(`a=fmtp:${fmtp[1]} ${params}`)
        continue
      }
    }

    result.push(line)
  }

  const joined = result.join('\r\n')
  return joined.endsWith('\r\n') ? joined : `${joined}\r\n`
}
