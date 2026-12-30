import { describe, expect, it, vi } from 'vitest'
import {
  applyScreenShareSenderParameters,
  classifyConnectionQuality,
  computePerPeerMaxBitrateBps,
  computeScaleResolutionDownBy,
  createInitialAdaptivePeerState,
  evaluateAdaptiveQuality,
  inferQualityTierFromDimensions,
  QUALITY_PROFILES,
  tuneScreenShareSdp,
  type PeerStatsSample,
} from './screenShareQuality'

function healthySample(overrides: Partial<PeerStatsSample> = {}): PeerStatsSample {
  return {
    packetLossPct: 0.2,
    jitterMs: 8,
    rttMs: 40,
    availableOutgoingBitrateBps: 6_000_000,
    qualityLimitationReason: 'none',
    encodedWidth: 1920,
    encodedHeight: 1080,
    fps: 30,
    bitrateKbps: 3800,
    ...overrides,
  }
}

describe('screenShareQuality adaptive engine & SDP/sender tuning', () => {
  it('infers 1080p, 720p, and 480p tiers accurately from dimensions', () => {
    expect(inferQualityTierFromDimensions(1920, 1080)).toBe('1080p')
    expect(inferQualityTierFromDimensions(2560, 1440)).toBe('1080p')
    expect(inferQualityTierFromDimensions(1280, 720)).toBe('720p')
    expect(inferQualityTierFromDimensions(854, 480)).toBe('480p')
  })

  it('computes scaleResolutionDownBy cleanly for 1080p, 1440p, 4K, and 720p displays', () => {
    expect(computeScaleResolutionDownBy(1080, '1080p')).toBe(1)
    expect(computeScaleResolutionDownBy(1080, '720p')).toBe(1.5)
    expect(computeScaleResolutionDownBy(1080, '480p')).toBe(2.25)
    expect(computeScaleResolutionDownBy(2160, '1080p')).toBe(2)
    expect(computeScaleResolutionDownBy(720, '1080p')).toBe(1)
  })

  it('budgets per-peer bitrate for single and multi-viewer P2P meshes without dropping below quality floor', () => {
    expect(computePerPeerMaxBitrateBps('1080p', 1)).toBe(5_000_000)
    expect(computePerPeerMaxBitrateBps('1080p', 3)).toBe(3_333_333)
    expect(computePerPeerMaxBitrateBps('1080p', 8)).toBe(2_200_000)
    expect(computePerPeerMaxBitrateBps('720p', 1)).toBe(2_500_000)
    expect(computePerPeerMaxBitrateBps('480p', 1)).toBe(1_000_000)
  })

  it('steps down 1080p -> 720p -> 480p under unstable network and recovers smoothly when bandwidth improves', () => {
    let state = createInitialAdaptivePeerState('1080p')

    // Severe packet loss steps down immediately from 1080p -> 720p
    let res = evaluateAdaptiveQuality(
      state,
      healthySample({ packetLossPct: 7.5, jitterMs: 80 }),
      1,
      10_000,
    )
    expect(res.changed).toBe(true)
    expect(res.nextTier).toBe('720p')
    expect(res.connectionQuality).toBe('poor')
    state = res.state

    // Moderate bandwidth limitation for 2 intervals steps down 720p -> 480p
    res = evaluateAdaptiveQuality(
      state,
      healthySample({ qualityLimitationReason: 'bandwidth', packetLossPct: 3.5 }),
      1,
      13_000,
    )
    expect(res.changed).toBe(false)
    state = res.state

    res = evaluateAdaptiveQuality(
      state,
      healthySample({ qualityLimitationReason: 'bandwidth', packetLossPct: 3.8 }),
      1,
      16_000,
    )
    expect(res.changed).toBe(true)
    expect(res.nextTier).toBe('480p')
    state = res.state

    // 3 consecutive healthy intervals with headroom recover 480p -> 720p
    for (const ts of [20_000, 22_500]) {
      res = evaluateAdaptiveQuality(state, healthySample(), 1, ts)
      expect(res.changed).toBe(false)
      state = res.state
    }
    res = evaluateAdaptiveQuality(state, healthySample(), 1, 25_000)
    expect(res.changed).toBe(true)
    expect(res.nextTier).toBe('720p')
    expect(res.connectionQuality).toBe('excellent')
    state = res.state

    // Another 3 consecutive healthy intervals recover 720p -> 1080p
    for (const ts of [30_000, 32_500]) {
      res = evaluateAdaptiveQuality(state, healthySample(), 1, ts)
      expect(res.changed).toBe(false)
      state = res.state
    }
    res = evaluateAdaptiveQuality(state, healthySample(), 1, 35_000)
    expect(res.changed).toBe(true)
    expect(res.nextTier).toBe('1080p')
  })

  it('classifies connection quality accurately', () => {
    expect(
      classifyConnectionQuality({
        packetLossPct: 0,
        jitterMs: 5,
        rttMs: 30,
        qualityLimitationReason: 'none',
      }),
    ).toBe('excellent')
    expect(
      classifyConnectionQuality({
        packetLossPct: 3,
        jitterMs: 25,
        rttMs: 120,
        qualityLimitationReason: 'none',
      }),
    ).toBe('fair')
    expect(
      classifyConnectionQuality({
        packetLossPct: 6,
        jitterMs: 15,
        rttMs: 90,
        qualityLimitationReason: 'none',
      }),
    ).toBe('poor')
  })

  it('tunes SDP with video start/min/max bitrates, b=AS, stereo Opus, and CRLF endings', () => {
    const rawSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 0.0.0.0',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10',
      'm=video 9 UDP/TLS/RTP/SAVPF 98',
      'c=IN IP4 0.0.0.0',
      'a=rtpmap:98 VP9/90000',
      'a=fmtp:98 profile-id=0',
    ].join('\r\n')

    const tuned = tuneScreenShareSdp(rawSdp, '1080p', 1)

    expect(tuned.endsWith('\r\n')).toBe(true)
    expect(tuned).toContain('stereo=1')
    expect(tuned).toContain('sprop-stereo=1')
    expect(tuned).toContain('usedtx=0')
    expect(tuned).toContain('maxplaybackrate=48000')
    expect(tuned).toContain('sprop-maxcapturerate=48000')
    expect(tuned).toContain('maxaveragebitrate=192000')
    expect(tuned).toContain('b=AS:5000')
    expect(tuned).toContain('x-google-start-bitrate=2500')
    expect(tuned).toContain('x-google-min-bitrate=1200')
    expect(tuned).toContain('x-google-max-bitrate=5000')
  })

  it('applies crisp screen-sharing sender parameters (maintain-resolution, bitrate, framerate, scale, high-priority audio)', async () => {
    const setVideoParams = vi.fn().mockResolvedValue(undefined)
    const setAudioParams = vi.fn().mockResolvedValue(undefined)

    const fakePc = {
      getSenders: () => [
        {
          track: { kind: 'video' },
          getParameters: () => ({ encodings: [{}] }),
          setParameters: setVideoParams,
        },
        {
          track: { kind: 'audio' },
          getParameters: () => ({ encodings: [{}] }),
          setParameters: setAudioParams,
        },
      ],
    } as unknown as RTCPeerConnection

    await applyScreenShareSenderParameters(fakePc, '1080p', 1080, 1)

    expect(setVideoParams).toHaveBeenCalledTimes(1)
    const videoArg = setVideoParams.mock.calls[0][0]
    expect(videoArg.degradationPreference).toBe('maintain-resolution')
    expect(videoArg.encodings[0].maxBitrate).toBe(
      QUALITY_PROFILES['1080p'].maxBitrateBps,
    )
    expect(videoArg.encodings[0].maxFramerate).toBe(30)
    expect(videoArg.encodings[0].scaleResolutionDownBy).toBe(1)

    expect(setAudioParams).toHaveBeenCalledTimes(1)
    const audioArg = setAudioParams.mock.calls[0][0]
    expect(audioArg.encodings[0].maxBitrate).toBe(192_000)
    expect(audioArg.encodings[0].priority).toBe('high')
    expect(audioArg.encodings[0].networkPriority).toBe('high')
  })
})
