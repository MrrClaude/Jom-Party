import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, request } from '../api/client'
import {
  createTabAudioLimiter,
  type TabAudioLimiterSession,
} from '../lib/audio/audioDucking'
import {
  applyPreferredVideoCodecs,
  applyScreenShareSenderParameters,
  classifyConnectionQuality,
  createInitialAdaptivePeerState,
  DEFAULT_QUALITY_METRICS,
  evaluateAdaptiveQuality,
  inferQualityTierFromDimensions,
  QUALITY_PROFILES,
  tuneScreenShareSdp,
  type AdaptivePeerState,
  type PeerStatsSample,
  type ScreenShareQualityMetrics,
  type ScreenShareQualityTier,
} from '../lib/webrtc/screenShareQuality'

export type ScreenShareStatus =
  | 'idle'
  | 'starting'
  | 'sharing'
  | 'connecting'
  | 'watching'
  | 'error'

interface TurnConfig {
  urls: string[]
  username?: string | null
  credential?: string | null
}

interface PeersPayload {
  room: { public_id: string; host_id: number }
  screen_share: {
    active: boolean
    active_engine?: string
    host_id: number
    broadcaster_id?: number
    label: string | null
    started_at: string | null
  }
  peers: Array<{ id: number; name: string; is_host: boolean }>
  turn: TurnConfig | null
}

interface SignalMessage {
  from: number
  type: 'offer' | 'answer' | 'ice'
  data: {
    sdp?: string
    type?: RTCSdpType
    candidate?: string
    sdpMid?: string | null
    sdpMLineIndex?: number | null
  }
}

interface PrevOutboundStats {
  bytesSent: number
  timestamp: number
  packetsSent: number
  packetsLost: number
}

interface PrevInboundStats {
  bytesReceived: number
  timestamp: number
  packetsReceived: number
  packetsLost: number
}

interface UseScreenShareOptions {
  roomId?: string
  currentUserId?: number
  isHost: boolean
  isClosed: boolean
  screenSharingActive: boolean
  screenSharingBroadcasterId?: number
  memberIds: number[]
  reverbConnected?: boolean
  signalTrigger?: number
  onServerStateChange?: (state: {
    active: boolean
    active_engine?: 'native' | 'host_share' | 'remote_browser'
    label: string | null
    started_at: string | null
    broadcaster_id?: number
  }) => void
}

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

const HOST_STATS_INTERVAL_MS = 2_500
const VIEWER_STATS_INTERVAL_MS = 2_000

function normalizeSdp(sdp: string): string {
  const crlf = sdp
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\r\n')
  return crlf.endsWith('\r\n') ? crlf : `${crlf}\r\n`
}

function buildIceServers(turn: TurnConfig | null): RTCIceServer[] {
  if (!turn || !turn.urls?.length) {
    return DEFAULT_STUN_SERVERS
  }

  return [
    ...DEFAULT_STUN_SERVERS,
    {
      urls: turn.urls,
      ...(turn.username ? { username: turn.username } : {}),
      ...(turn.credential ? { credential: turn.credential } : {}),
    },
  ]
}

function getTrackHeight(stream: MediaStream | null): number | null {
  const track = stream?.getVideoTracks()[0]
  if (!track || typeof track.getSettings !== 'function') return null
  const settings = track.getSettings()
  return typeof settings.height === 'number' && settings.height > 0
    ? settings.height
    : null
}

function getTrackWidth(stream: MediaStream | null): number | null {
  const track = stream?.getVideoTracks()[0]
  if (!track || typeof track.getSettings !== 'function') return null
  const settings = track.getSettings()
  return typeof settings.width === 'number' && settings.width > 0
    ? settings.width
    : null
}

export function useScreenShare({
  roomId,
  currentUserId,
  isHost,
  isClosed,
  screenSharingActive,
  screenSharingBroadcasterId,
  memberIds,
  reverbConnected = false,
  signalTrigger = 0,
  onServerStateChange,
}: UseScreenShareOptions) {
  const isSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    typeof RTCPeerConnection !== 'undefined'

  const [isSharingLocally, setIsSharingLocally] = useState(false)
  const [hasAudioTrack, setHasAudioTrack] = useState(false)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [status, setStatus] = useState<ScreenShareStatus>('idle')
  const [connectedViewerCount, setConnectedViewerCount] = useState(0)
  const [qualityMetrics, setQualityMetrics] = useState<ScreenShareQualityMetrics>(
    DEFAULT_QUALITY_METRICS,
  )
  const [error, setError] = useState<string | null>(null)
  const [viewerReconnectNonce, setViewerReconnectNonce] = useState(0)

  const localStreamRef = useRef<MediaStream | null>(null)
  const rawDisplayStreamRef = useRef<MediaStream | null>(null)
  const audioLimiterRef = useRef<TabAudioLimiterSession | null>(null)
  const hostPeersRef = useRef<Map<number, RTCPeerConnection>>(new Map())
  const hostPendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map())
  const hostAdaptiveRef = useRef<Map<number, AdaptivePeerState>>(new Map())
  const hostPrevStatsRef = useRef<Map<number, PrevOutboundStats>>(new Map())
  const viewerPcRef = useRef<RTCPeerConnection | null>(null)
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([])
  const viewerPrevStatsRef = useRef<PrevInboundStats | null>(null)
  const turnRef = useRef<TurnConfig | null>(null)
  const stoppingRef = useRef(false)
  const createOfferRef = useRef<
    (
      viewerId: number,
      stream: MediaStream,
      forceRecreate?: boolean,
    ) => Promise<void>
  >(null)
  const pollHostRef = useRef<(() => Promise<void>) | null>(null)
  const pollViewerRef = useRef<(() => Promise<void>) | null>(null)

  const syncConnectedCount = useCallback(() => {
    let count = 0
    hostPeersRef.current.forEach((pc) => {
      if (pc.connectionState === 'connected') {
        count += 1
      }
    })
    setConnectedViewerCount(count)
  }, [])

  const closeHostPeers = useCallback(() => {
    hostPeersRef.current.forEach((pc) => {
      try {
        pc.close()
      } catch {}
    })
    hostPeersRef.current.clear()
    hostPendingIceRef.current.clear()
    hostAdaptiveRef.current.clear()
    hostPrevStatsRef.current.clear()
    setConnectedViewerCount(0)
  }, [])

  const closeViewerPeer = useCallback(() => {
    if (viewerPcRef.current) {
      try {
        viewerPcRef.current.close()
      } catch {}
      viewerPcRef.current = null
    }
    viewerPendingIceRef.current = []
    viewerPrevStatsRef.current = null
    setRemoteStream(null)
  }, [])

  const sendSignal = useCallback(
    async (
      to: number,
      type: 'offer' | 'answer' | 'ice',
      data: Record<string, unknown>,
    ) => {
      if (!roomId) return
      await request(`/rooms/${roomId}/screen-share/signaling`, {
        method: 'POST',
        body: JSON.stringify({ to, type, data }),
      })
    },
    [roomId],
  )

  const fetchPeersConfig = useCallback(async (): Promise<PeersPayload | null> => {
    if (!roomId) return null
    try {
      const res = await request<{ data: PeersPayload }>(
        `/rooms/${roomId}/screen-share/peers`,
      )
      if (res.data?.turn) {
        turnRef.current = res.data.turn
      }
      return res.data ?? null
    } catch {
      return null
    }
  }, [roomId])

  const createOfferForViewer = useCallback(
    async (viewerId: number, stream: MediaStream, forceRecreate = false) => {
      if (!roomId) return
      const existing = hostPeersRef.current.get(viewerId)
      if (existing && !forceRecreate) return
      if (existing) {
        try {
          existing.close()
        } catch {}
        hostPeersRef.current.delete(viewerId)
        hostPendingIceRef.current.delete(viewerId)
        hostPrevStatsRef.current.delete(viewerId)
      }

      const pc = new RTCPeerConnection({
        iceServers: buildIceServers(turnRef.current),
      })
      hostPeersRef.current.set(viewerId, pc)

      const sourceHeight = getTrackHeight(stream)
      const sourceWidth = getTrackWidth(stream)
      const defaultTier: ScreenShareQualityTier =
        sourceHeight || sourceWidth
          ? inferQualityTierFromDimensions(sourceWidth, sourceHeight)
          : '1080p'

      if (!hostAdaptiveRef.current.has(viewerId)) {
        hostAdaptiveRef.current.set(
          viewerId,
          createInitialAdaptivePeerState(defaultTier),
        )
      }
      const peerTier = hostAdaptiveRef.current.get(viewerId)?.tier ?? defaultTier

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream)
      }

      applyPreferredVideoCodecs(pc)
      const viewerCount = Math.max(1, hostPeersRef.current.size)
      await applyScreenShareSenderParameters(
        pc,
        peerTier,
        sourceHeight,
        viewerCount,
      )

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const json = event.candidate.toJSON()
          if (json.candidate) {
            void sendSignal(viewerId, 'ice', {
              candidate: json.candidate,
              sdpMid: json.sdpMid ?? null,
              sdpMLineIndex: json.sdpMLineIndex ?? null,
            }).catch(() => {})
          }
        }
      }

      pc.onconnectionstatechange = () => {
        syncConnectedCount()
        if (pc.connectionState === 'connected') {
          const currentTier =
            hostAdaptiveRef.current.get(viewerId)?.tier ?? peerTier
          void applyScreenShareSenderParameters(
            pc,
            currentTier,
            getTrackHeight(localStreamRef.current),
            Math.max(1, hostPeersRef.current.size),
          )
        } else if (pc.connectionState === 'disconnected') {
          window.setTimeout(() => {
            if (
              localStreamRef.current &&
              hostPeersRef.current.get(viewerId) === pc &&
              (pc.connectionState === 'disconnected' ||
                pc.connectionState === 'failed')
            ) {
              void createOfferRef.current?.(viewerId, localStreamRef.current, true)
            }
          }, 4000)
        } else if (pc.connectionState === 'failed') {
          // Attempt clean re-offer if the host is still actively sharing
          if (
            localStreamRef.current &&
            hostPeersRef.current.get(viewerId) === pc
          ) {
            void createOfferRef.current?.(viewerId, localStreamRef.current, true)
          }
        } else if (pc.connectionState === 'closed') {
          hostPeersRef.current.delete(viewerId)
          hostPendingIceRef.current.delete(viewerId)
          hostAdaptiveRef.current.delete(viewerId)
          hostPrevStatsRef.current.delete(viewerId)
          syncConnectedCount()
        }
      }

      try {
        const offer = await pc.createOffer()
        const tunedSdp = offer.sdp
          ? tuneScreenShareSdp(offer.sdp, peerTier, viewerCount)
          : offer.sdp
        const tunedOffer: RTCSessionDescriptionInit = {
          type: offer.type,
          sdp: tunedSdp,
        }
        await pc.setLocalDescription(tunedOffer)
        if (tunedOffer.sdp) {
          await sendSignal(viewerId, 'offer', {
            sdp: tunedOffer.sdp,
            type: tunedOffer.type,
          })
        }
      } catch {
        pc.close()
        hostPeersRef.current.delete(viewerId)
      }
    },
    [roomId, sendSignal, syncConnectedCount],
  )

  useEffect(() => {
    createOfferRef.current = createOfferForViewer
  }, [createOfferForViewer])

  const stopSharing = useCallback(async () => {
    if (stoppingRef.current) return
    stoppingRef.current = true

    try {
      if (audioLimiterRef.current) {
        audioLimiterRef.current.dispose()
        audioLimiterRef.current = null
      }

      const rawStream = rawDisplayStreamRef.current
      if (rawStream) {
        rawStream.getTracks().forEach((track) => {
          track.onended = null
          track.stop()
        })
        rawDisplayStreamRef.current = null
      }

      const stream = localStreamRef.current
      if (stream) {
        stream.getTracks().forEach((track) => {
          track.onended = null
          track.stop()
        })
        localStreamRef.current = null
      }

      closeHostPeers()
      setLocalStream(null)
      setHasAudioTrack(false)
      setIsSharingLocally(false)
      setQualityMetrics(DEFAULT_QUALITY_METRICS)
      setStatus('idle')

      if (roomId && isHost) {
        try {
          await request(`/rooms/${roomId}/screen-share/stop`, {
            method: 'POST',
          })
        } catch {
          // Best-effort cleanup on server
        }
        onServerStateChange?.({
          active: false,
          active_engine: 'native',
          label: null,
          started_at: null,
        })
      }
    } finally {
      stoppingRef.current = false
    }
  }, [closeHostPeers, isHost, onServerStateChange, roomId])

  const startSharing = useCallback(async () => {
    if (!roomId || !isHost || isClosed) return

    setError(null)

    if (!isSupported) {
      setStatus('error')
      setError(
        'Browser tab sharing is not supported on this device. Use desktop Chrome or Edge to share a tab (Android phones can watch shared tabs smoothly).',
      )
      return
    }

    setStatus('starting')

    let stream: MediaStream
    try {
      // Request crisp 1080p @ 30 FPS at the source's native aspect ratio (no forced cropping)
      const crispDisplayOptions: DisplayMediaStreamOptions & {
        preferCurrentTab?: boolean
        selfBrowserSurface?: string
        systemAudio?: string
      } = {
        video: {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: {
            ideal: QUALITY_PROFILES['1080p'].maxFramerate,
            max: QUALITY_PROFILES['1080p'].maxFramerate,
          },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          sampleRate: 48000,
        } as MediaTrackConstraints,
        preferCurrentTab: false,
        selfBrowserSurface: 'exclude',
        systemAudio: 'include',
      }

      try {
        stream = await navigator.mediaDevices.getDisplayMedia(crispDisplayOptions)
      } catch (firstErr) {
        const name = firstErr instanceof DOMException ? firstErr.name : ''
        if (name === 'NotAllowedError' || name === 'AbortError') {
          throw firstErr
        }
        // Second attempt: keep speech processing OFF so music/movie audio is never hollowed out
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            },
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            } as MediaTrackConstraints,
          })
        } catch (secondErr) {
          const secondName = secondErr instanceof DOMException ? secondErr.name : ''
          if (secondName === 'NotAllowedError' || secondName === 'AbortError') {
            throw secondErr
          }
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            },
            audio: true,
          })
        }
      }
    } catch (err) {
      setStatus('idle')
      const domName = err instanceof DOMException ? err.name : ''
      if (domName === 'NotAllowedError' || domName === 'AbortError') {
        setError('Tab sharing was cancelled or permission was denied.')
      } else {
        setError(
          'Could not start tab sharing. Check browser screen-recording permissions and try again.',
        )
      }
      return
    }

    const videoTrack = stream.getVideoTracks()[0]
    if (videoTrack && 'contentHint' in videoTrack) {
      try {
        // Prioritize text sharpness and screen UI clarity over webcam motion blur
        videoTrack.contentHint = 'detail'
      } catch {}
    }

    const audioTracks = stream.getAudioTracks()
    for (const track of audioTracks) {
      if ('contentHint' in track) {
        try {
          track.contentHint = 'music'
        } catch {}
      }
      if (typeof track.applyConstraints === 'function') {
        void track
          .applyConstraints({
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          })
          .catch(() => {})
      }
    }
    setHasAudioTrack(audioTracks.length > 0)

    // Apply transparent soft peak limiter to prevent loud movie peaks from clipping over WebRTC
    let outgoingStream = stream
    if (audioLimiterRef.current) {
      audioLimiterRef.current.dispose()
      audioLimiterRef.current = null
    }
    if (audioTracks[0] && videoTrack && typeof MediaStream !== 'undefined') {
      const limiterSession = createTabAudioLimiter(audioTracks[0])
      if (limiterSession) {
        audioLimiterRef.current = limiterSession
        outgoingStream = new MediaStream([
          videoTrack,
          limiterSession.processedTrack,
        ])
      }
    }

    const capturedWidth = getTrackWidth(stream)
    const capturedHeight = getTrackHeight(stream)
    const initialTier =
      capturedWidth || capturedHeight
        ? inferQualityTierFromDimensions(capturedWidth, capturedHeight)
        : '1080p'

    setQualityMetrics({
      tier: initialTier,
      width: capturedWidth,
      height: capturedHeight,
      fps: QUALITY_PROFILES[initialTier].maxFramerate,
      bitrateKbps: null,
      packetLossPct: 0,
      jitterMs: 0,
      rttMs: null,
      connectionQuality: 'good',
    })

    const rawLabel = videoTrack?.label?.trim() ?? ''
    const isOpaqueId = rawLabel.length >= 28 && !rawLabel.includes(' ')
    const label =
      rawLabel && !isOpaqueId ? rawLabel.slice(0, 120) : 'Shared tab'

    try {
      const res = await request<{
        data: {
          screen_share: {
            active: boolean
            active_engine?: 'native' | 'host_share' | 'remote_browser'
            label: string | null
            started_at: string | null
            broadcaster_id?: number
          }
        }
      }>(`/rooms/${roomId}/screen-share/start`, {
        method: 'POST',
        body: JSON.stringify({ label }),
      })

      rawDisplayStreamRef.current = stream
      localStreamRef.current = outgoingStream
      setLocalStream(outgoingStream)
      setIsSharingLocally(true)
      setStatus('sharing')

      onServerStateChange?.({
        active: true,
        active_engine: res.data?.screen_share?.active_engine ?? 'host_share',
        label: res.data?.screen_share?.label ?? label,
        started_at:
          res.data?.screen_share?.started_at ?? new Date().toISOString(),
        broadcaster_id: res.data?.screen_share?.broadcaster_id ?? currentUserId,
      })

      if (videoTrack) {
        videoTrack.onended = () => {
          void stopSharing()
        }
      }

      const peersData = await fetchPeersConfig()
      const viewers = (peersData?.peers ?? []).filter(
        (p) => p.id !== currentUserId,
      )
      await Promise.all(
        viewers.map((viewer) => createOfferForViewer(viewer.id, outgoingStream)),
      )
    } catch (err) {
      if (audioLimiterRef.current) {
        audioLimiterRef.current.dispose()
        audioLimiterRef.current = null
      }
      stream.getTracks().forEach((t) => t.stop())
      rawDisplayStreamRef.current = null
      setHasAudioTrack(false)
      setStatus('error')
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not register tab sharing on the server.',
      )
    }
  }, [
    createOfferForViewer,
    currentUserId,
    fetchPeersConfig,
    isClosed,
    isHost,
    isSupported,
    onServerStateChange,
    roomId,
    stopSharing,
  ])

  // Host: connect to newly joined viewers while sharing & rebalance per-peer upload budgets
  useEffect(() => {
    if (!isSharingLocally || !localStreamRef.current || !isHost) return
    const stream = localStreamRef.current
    const activeViewerIds = new Set(
      memberIds.filter((id) => id !== currentUserId),
    )

    hostPeersRef.current.forEach((pc, peerId) => {
      if (!activeViewerIds.has(peerId)) {
        pc.close()
        hostPeersRef.current.delete(peerId)
        hostPendingIceRef.current.delete(peerId)
        hostAdaptiveRef.current.delete(peerId)
        hostPrevStatsRef.current.delete(peerId)
      }
    })
    syncConnectedCount()

    activeViewerIds.forEach((viewerId) => {
      if (!hostPeersRef.current.has(viewerId)) {
        void createOfferForViewer(viewerId, stream)
      }
    })

    // Rebalance bitrate caps across active viewers when viewer count changes
    const totalViewers = Math.max(1, activeViewerIds.size)
    const sourceHeight = getTrackHeight(stream)
    hostPeersRef.current.forEach((pc, peerId) => {
      const tier = hostAdaptiveRef.current.get(peerId)?.tier ?? '1080p'
      void applyScreenShareSenderParameters(pc, tier, sourceHeight, totalViewers)
    })
  }, [
    createOfferForViewer,
    currentUserId,
    isHost,
    isSharingLocally,
    memberIds,
    syncConnectedCount,
  ])

  // Host: per-peer adaptive quality monitoring loop using WebRTC getStats()
  useEffect(() => {
    if (!isSharingLocally || !isHost) return

    let active = true

    const inspectHostStats = async () => {
      const stream = localStreamRef.current
      if (!active || !stream) return

      const sourceHeight = getTrackHeight(stream)
      const sourceWidth = getTrackWidth(stream)
      const viewerCount = Math.max(1, hostPeersRef.current.size)

      let bestWidth: number | null = sourceWidth
      let bestHeight: number | null = sourceHeight
      let bestFps: number | null = null
      let bestBitrateKbps: number | null = null
      let worstLoss = 0
      let worstJitter = 0
      let worstRtt = 0
      let anyConnectedStats = false
      let aggregateTier: ScreenShareQualityTier =
        sourceHeight || sourceWidth
          ? inferQualityTierFromDimensions(sourceWidth, sourceHeight)
          : '1080p'

      const nowMs = Date.now()

      for (const [peerId, pc] of hostPeersRef.current.entries()) {
        if (
          pc.connectionState !== 'connected' ||
          typeof pc.getStats !== 'function'
        ) {
          continue
        }

        try {
          const report = await pc.getStats()
          if (!active) return

          let bytesSent = 0
          let packetsSent = 0
          let timestamp = nowMs
          let encodedWidth: number | null = null
          let encodedHeight: number | null = null
          let fps: number | null = null
          let qualityLimitationReason: string | null = null
          let packetsLost = 0
          let jitterMs = 0
          let rttMs = 0
          let availableOutgoingBitrateBps: number | null = null

          report.forEach((stat) => {
            const s = stat as Record<string, unknown>
            if (
              s.type === 'outbound-rtp' &&
              (s.kind === 'video' || s.mediaType === 'video')
            ) {
              bytesSent = Number(s.bytesSent ?? 0)
              packetsSent = Number(s.packetsSent ?? 0)
              timestamp = Number(s.timestamp ?? nowMs)
              if (typeof s.frameWidth === 'number' && s.frameWidth > 0) {
                encodedWidth = s.frameWidth
              }
              if (typeof s.frameHeight === 'number' && s.frameHeight > 0) {
                encodedHeight = s.frameHeight
              }
              if (typeof s.framesPerSecond === 'number') {
                fps = Math.round(s.framesPerSecond)
              }
              if (typeof s.qualityLimitationReason === 'string') {
                qualityLimitationReason = s.qualityLimitationReason
              }
            } else if (
              s.type === 'remote-inbound-rtp' &&
              (s.kind === 'video' || s.mediaType === 'video')
            ) {
              packetsLost = Math.max(0, Number(s.packetsLost ?? 0))
              if (typeof s.jitter === 'number') {
                jitterMs = Math.round(s.jitter * 1000)
              }
              if (typeof s.roundTripTime === 'number') {
                rttMs = Math.round(s.roundTripTime * 1000)
              }
            } else if (
              s.type === 'candidate-pair' &&
              (s.state === 'succeeded' || s.nominated === true)
            ) {
              if (typeof s.availableOutgoingBitrate === 'number') {
                availableOutgoingBitrateBps = s.availableOutgoingBitrate
              }
              if (rttMs === 0 && typeof s.currentRoundTripTime === 'number') {
                rttMs = Math.round(s.currentRoundTripTime * 1000)
              }
            }
          })

          const prev = hostPrevStatsRef.current.get(peerId)
          let bitrateKbps: number | null = null
          let packetLossPct = 0

          if (prev && timestamp > prev.timestamp) {
            const dtSec = (timestamp - prev.timestamp) / 1000
            const dBytes = Math.max(0, bytesSent - prev.bytesSent)
            bitrateKbps = Math.round((dBytes * 8) / dtSec / 1000)

            const dSent = Math.max(0, packetsSent - prev.packetsSent)
            const dLost = Math.max(0, packetsLost - prev.packetsLost)
            if (dSent + dLost > 0) {
              packetLossPct = Math.round((dLost / (dSent + dLost)) * 1000) / 10
            }
          }

          hostPrevStatsRef.current.set(peerId, {
            bytesSent,
            timestamp,
            packetsSent,
            packetsLost,
          })

          const sample: PeerStatsSample = {
            packetLossPct,
            jitterMs,
            rttMs,
            availableOutgoingBitrateBps,
            qualityLimitationReason,
            encodedWidth,
            encodedHeight,
            fps,
            bitrateKbps,
          }

          const currentState =
            hostAdaptiveRef.current.get(peerId) ??
            createInitialAdaptivePeerState(aggregateTier)
          const decision = evaluateAdaptiveQuality(
            currentState,
            sample,
            viewerCount,
            nowMs,
          )
          hostAdaptiveRef.current.set(peerId, decision.state)

          if (decision.changed) {
            await applyScreenShareSenderParameters(
              pc,
              decision.nextTier,
              sourceHeight,
              viewerCount,
            )
          }

          anyConnectedStats = true
          if (encodedWidth && encodedHeight) {
            bestWidth = encodedWidth
            bestHeight = encodedHeight
            aggregateTier = inferQualityTierFromDimensions(
              encodedWidth,
              encodedHeight,
            )
          } else {
            aggregateTier = decision.nextTier
          }
          if (fps !== null) bestFps = fps
          if (bitrateKbps !== null) bestBitrateKbps = bitrateKbps
          worstLoss = Math.max(worstLoss, packetLossPct)
          worstJitter = Math.max(worstJitter, jitterMs)
          worstRtt = Math.max(worstRtt, rttMs)
        } catch {
          // Ignore transient getStats failures on closing peer
        }
      }

      if (!active) return

      if (anyConnectedStats) {
        setQualityMetrics({
          tier: aggregateTier,
          width: bestWidth,
          height: bestHeight,
          fps: bestFps,
          bitrateKbps: bestBitrateKbps,
          packetLossPct: worstLoss,
          jitterMs: worstJitter,
          rttMs: worstRtt || null,
          connectionQuality: classifyConnectionQuality({
            packetLossPct: worstLoss,
            jitterMs: worstJitter,
            rttMs: worstRtt,
            qualityLimitationReason: null,
          }),
        })
      } else if (sourceWidth || sourceHeight) {
        setQualityMetrics((prev) => ({
          ...prev,
          tier: inferQualityTierFromDimensions(sourceWidth, sourceHeight),
          width: sourceWidth,
          height: sourceHeight,
        }))
      }
    }

    const timer = window.setInterval(() => {
      void inspectHostStats()
    }, HOST_STATS_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [isHost, isSharingLocally])

  // Host: fetch incoming viewer answers and ICE candidates (Reverb-triggered + fallback interval)
  useEffect(() => {
    if (!roomId || !isHost || !isSharingLocally) {
      pollHostRef.current = null
      return
    }

    let active = true
    let inFlight = false
    let pollAgain = false

    const pollHostSignals = async () => {
      if (inFlight) {
        pollAgain = true
        return
      }
      inFlight = true
      try {
        do {
          pollAgain = false
          const res = await request<{ data: { messages: SignalMessage[] } }>(
            `/rooms/${roomId}/screen-share/signaling`,
          )
          if (!active) return

          for (const msg of res.data?.messages ?? []) {
            const pc = hostPeersRef.current.get(msg.from)
            if (!pc) continue

            if (msg.type === 'answer' && msg.data.sdp) {
              if (pc.signalingState === 'have-local-offer') {
                await pc.setRemoteDescription({
                  type: 'answer',
                  sdp: normalizeSdp(msg.data.sdp),
                })
                // Re-apply sender encoding parameters after SDP negotiation completes
                const peerTier =
                  hostAdaptiveRef.current.get(msg.from)?.tier ?? '1080p'
                await applyScreenShareSenderParameters(
                  pc,
                  peerTier,
                  getTrackHeight(localStreamRef.current),
                  Math.max(1, hostPeersRef.current.size),
                )

                const queued = hostPendingIceRef.current.get(msg.from) ?? []
                hostPendingIceRef.current.delete(msg.from)
                for (const candidate of queued) {
                  await pc.addIceCandidate(candidate).catch(() => {})
                }
              }
            } else if (msg.type === 'ice' && msg.data.candidate) {
              const candidateInit: RTCIceCandidateInit = {
                candidate: msg.data.candidate,
                sdpMid: msg.data.sdpMid ?? undefined,
                sdpMLineIndex: msg.data.sdpMLineIndex ?? undefined,
              }
              if (pc.remoteDescription) {
                await pc.addIceCandidate(candidateInit).catch(() => {})
              } else {
                const existing = hostPendingIceRef.current.get(msg.from) ?? []
                existing.push(candidateInit)
                hostPendingIceRef.current.set(msg.from, existing)
              }
            }
          }
        } while (pollAgain && active)
      } catch {
        // Ignore transient polling errors
      } finally {
        inFlight = false
      }
    }

    pollHostRef.current = pollHostSignals

    const intervalMs = reverbConnected ? 4000 : 1500
    const timer = window.setInterval(() => {
      void pollHostSignals()
    }, intervalMs)
    void pollHostSignals()

    return () => {
      active = false
      pollHostRef.current = null
      window.clearInterval(timer)
    }
  }, [isHost, isSharingLocally, reverbConnected, roomId])

  const isViewerOfActiveShare =
    Boolean(screenSharingActive) &&
    !isSharingLocally &&
    screenSharingBroadcasterId !== undefined &&
    currentUserId !== undefined &&
    Number(screenSharingBroadcasterId) !== Number(currentUserId)

  // Viewer: receive host's WebRTC offer + ICE and display read-only live stream
  useEffect(() => {
    if (
      !roomId ||
      !isViewerOfActiveShare ||
      isClosed ||
      !screenSharingBroadcasterId
    ) {
      pollViewerRef.current = null
      return
    }

    if (typeof RTCPeerConnection === 'undefined') {
      return
    }

    let active = true
    let inboundStream: MediaStream | null = null

    const handleOffer = async (msg: SignalMessage) => {
      if (!msg.data.sdp) return

      await fetchPeersConfig()
      if (!active) return

      closeViewerPeer()
      inboundStream = new MediaStream()

      const pc = new RTCPeerConnection({
        iceServers: buildIceServers(turnRef.current),
      })
      viewerPcRef.current = pc

      pc.ontrack = (event) => {
        if (!active) return
        if (event.streams && event.streams[0]) {
          setRemoteStream(event.streams[0])
        } else if (inboundStream) {
          inboundStream.addTrack(event.track)
          setRemoteStream(inboundStream)
        }
        setStatus('watching')
        setError(null)
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const json = event.candidate.toJSON()
          if (json.candidate) {
            void sendSignal(msg.from, 'ice', {
              candidate: json.candidate,
              sdpMid: json.sdpMid ?? null,
              sdpMLineIndex: json.sdpMLineIndex ?? null,
            }).catch(() => {})
          }
        }
      }

      pc.onconnectionstatechange = () => {
        if (!active) return
        if (pc.connectionState === 'connected') {
          setStatus('watching')
          setError(null)
        } else if (pc.connectionState === 'disconnected') {
          setStatus('connecting')
        } else if (pc.connectionState === 'failed') {
          setStatus('error')
          setError(
            'Connection to the host’s shared tab dropped. Click Reconnect or ask the host to restart sharing if it does not recover.',
          )
        }
      }

      await pc.setRemoteDescription({
        type: 'offer',
        sdp: normalizeSdp(msg.data.sdp),
      })

      const queued = viewerPendingIceRef.current
      viewerPendingIceRef.current = []
      for (const candidate of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {})
      }

      const answer = await pc.createAnswer()
      const tunedSdp = answer.sdp
        ? tuneScreenShareSdp(answer.sdp, '1080p', 1)
        : answer.sdp
      const tunedAnswer: RTCSessionDescriptionInit = {
        type: answer.type,
        sdp: tunedSdp,
      }
      await pc.setLocalDescription(tunedAnswer)
      if (tunedAnswer.sdp) {
        await sendSignal(msg.from, 'answer', {
          sdp: tunedAnswer.sdp,
          type: tunedAnswer.type,
        })
      }
    }

    let inFlight = false
    let pollAgain = false

    const pollViewerSignals = async () => {
      if (inFlight) {
        pollAgain = true
        return
      }
      inFlight = true
      try {
        do {
          pollAgain = false
          const res = await request<{ data: { messages: SignalMessage[] } }>(
            `/rooms/${roomId}/screen-share/signaling?peer=${screenSharingBroadcasterId}`,
          )
          if (!active) return

          for (const msg of res.data?.messages ?? []) {
            if (msg.type === 'offer') {
              setStatus('connecting')
              await handleOffer(msg)
            } else if (msg.type === 'ice' && msg.data.candidate) {
              const candidateInit: RTCIceCandidateInit = {
                candidate: msg.data.candidate,
                sdpMid: msg.data.sdpMid ?? undefined,
                sdpMLineIndex: msg.data.sdpMLineIndex ?? undefined,
              }
              const pc = viewerPcRef.current
              if (pc && pc.remoteDescription) {
                await pc.addIceCandidate(candidateInit).catch(() => {})
              } else {
                viewerPendingIceRef.current.push(candidateInit)
              }
            }
          }
        } while (pollAgain && active)
      } catch {
        // Ignore transient polling errors
      } finally {
        inFlight = false
      }
    }

    pollViewerRef.current = pollViewerSignals

    const intervalMs = reverbConnected ? 4000 : 1500
    const timer = window.setInterval(() => {
      void pollViewerSignals()
    }, intervalMs)
    void pollViewerSignals()

    return () => {
      active = false
      pollViewerRef.current = null
      window.clearInterval(timer)
      closeViewerPeer()
    }
  }, [
    closeViewerPeer,
    fetchPeersConfig,
    isClosed,
    isViewerOfActiveShare,
    reverbConnected,
    roomId,
    screenSharingBroadcasterId,
    sendSignal,
    viewerReconnectNonce,
  ])

  // Viewer: read live inbound WebRTC stats (resolution, FPS, bitrate, loss, jitter)
  useEffect(() => {
    if (!isViewerOfActiveShare || isClosed) return

    let active = true

    const inspectViewerStats = async () => {
      const pc = viewerPcRef.current
      if (!active || !pc || typeof pc.getStats !== 'function') return

      try {
        const report = await pc.getStats()
        if (!active) return

        let bytesReceived = 0
        let packetsReceived = 0
        let packetsLost = 0
        let timestamp = Date.now()
        let width: number | null = null
        let height: number | null = null
        let fps: number | null = null
        let jitterMs = 0
        let rttMs = 0

        report.forEach((stat) => {
          const s = stat as Record<string, unknown>
          if (
            s.type === 'inbound-rtp' &&
            (s.kind === 'video' || s.mediaType === 'video')
          ) {
            bytesReceived = Number(s.bytesReceived ?? 0)
            packetsReceived = Number(s.packetsReceived ?? 0)
            packetsLost = Math.max(0, Number(s.packetsLost ?? 0))
            timestamp = Number(s.timestamp ?? timestamp)
            if (typeof s.frameWidth === 'number' && s.frameWidth > 0) {
              width = s.frameWidth
            }
            if (typeof s.frameHeight === 'number' && s.frameHeight > 0) {
              height = s.frameHeight
            }
            if (typeof s.framesPerSecond === 'number') {
              fps = Math.round(s.framesPerSecond)
            }
            if (typeof s.jitter === 'number') {
              jitterMs = Math.round(s.jitter * 1000)
            }
          } else if (
            s.type === 'candidate-pair' &&
            (s.state === 'succeeded' || s.nominated === true)
          ) {
            if (typeof s.currentRoundTripTime === 'number') {
              rttMs = Math.round(s.currentRoundTripTime * 1000)
            }
          }
        })

        const prev = viewerPrevStatsRef.current
        let bitrateKbps: number | null = null
        let packetLossPct = 0

        if (prev && timestamp > prev.timestamp) {
          const dtSec = (timestamp - prev.timestamp) / 1000
          const dBytes = Math.max(0, bytesReceived - prev.bytesReceived)
          bitrateKbps = Math.round((dBytes * 8) / dtSec / 1000)

          const dRecv = Math.max(0, packetsReceived - prev.packetsReceived)
          const dLost = Math.max(0, packetsLost - prev.packetsLost)
          if (dRecv + dLost > 0) {
            packetLossPct = Math.round((dLost / (dRecv + dLost)) * 1000) / 10
          }
        }

        viewerPrevStatsRef.current = {
          bytesReceived,
          timestamp,
          packetsReceived,
          packetsLost,
        }

        if (width || height || bitrateKbps !== null) {
          setQualityMetrics({
            tier:
              width || height
                ? inferQualityTierFromDimensions(width, height)
                : '720p',
            width,
            height,
            fps,
            bitrateKbps,
            packetLossPct,
            jitterMs,
            rttMs: rttMs || null,
            connectionQuality: classifyConnectionQuality({
              packetLossPct,
              jitterMs,
              rttMs,
              qualityLimitationReason: null,
            }),
          })
        }
      } catch {
        // Ignore transient getStats failures
      }
    }

    const timer = window.setInterval(() => {
      void inspectViewerStats()
    }, VIEWER_STATS_INTERVAL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [isClosed, isViewerOfActiveShare])

  const reconnectViewer = useCallback(() => {
    setError(null)
    setStatus('connecting')
    closeViewerPeer()
    setViewerReconnectNonce((n) => n + 1)
  }, [closeViewerPeer])

  // Immediately fetch queued signaling messages whenever Reverb pushes a nudge
  useEffect(() => {
    if (signalTrigger <= 0) return
    if (isHost && isSharingLocally && pollHostRef.current) {
      void pollHostRef.current()
    } else if (isViewerOfActiveShare && pollViewerRef.current) {
      void pollViewerRef.current()
    }
  }, [isHost, isSharingLocally, isViewerOfActiveShare, signalTrigger])

  // Stop sharing if host role is lost or room closes
  useEffect(() => {
    if ((!isHost || isClosed) && localStreamRef.current) {
      void stopSharing()
    }
  }, [isClosed, isHost, stopSharing])

  // Cleanup on unmount
  useEffect(() => {
    const hostPeers = hostPeersRef.current
    const hostAdaptive = hostAdaptiveRef.current
    const hostPrevStats = hostPrevStatsRef.current
    return () => {
      if (audioLimiterRef.current) {
        audioLimiterRef.current.dispose()
        audioLimiterRef.current = null
      }
      if (rawDisplayStreamRef.current) {
        rawDisplayStreamRef.current.getTracks().forEach((track) => track.stop())
        rawDisplayStreamRef.current = null
      }
      const stream = localStreamRef.current
      if (stream) {
        stream.getTracks().forEach((track) => track.stop())
        localStreamRef.current = null
      }
      hostPeers.forEach((pc) => pc.close())
      hostPeers.clear()
      hostAdaptive.clear()
      hostPrevStats.clear()
      if (viewerPcRef.current) {
        viewerPcRef.current.close()
        viewerPcRef.current = null
      }
    }
  }, [])

  const effectiveRemoteStream =
    isViewerOfActiveShare && !isClosed ? remoteStream : null
  const effectiveStatus: ScreenShareStatus =
    !screenSharingActive
      ? 'idle'
      : isViewerOfActiveShare && !effectiveRemoteStream && status === 'idle'
        ? 'connecting'
        : status

  return {
    isSupported,
    isSharingLocally,
    hasAudioTrack,
    localStream,
    remoteStream: effectiveRemoteStream,
    status: effectiveStatus,
    connectedViewerCount,
    qualityMetrics,
    error,
    startSharing,
    stopSharing,
    reconnectViewer,
    clearError: () => setError(null),
  }
}
