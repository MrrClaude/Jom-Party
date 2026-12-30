import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, request } from '../api/client'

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

// Adaptive 720p-1080p @ 30 FPS video ceiling + high-clarity stereo Opus audio
const VIDEO_MAX_BITRATE_BPS = 3_500_000
const VIDEO_MAX_FRAMERATE = 30
const AUDIO_MAX_BITRATE_BPS = 128_000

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

/**
 * Hint Opus SDP parameters for clean stereo movie/music tab audio.
 */
function preferHighQualityOpusSdp(sdp: string): string {
  const opusMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i)
  if (!opusMatch) return sdp

  const payloadType = opusMatch[1]
  const fmtpRegex = new RegExp(`(a=fmtp:${payloadType}\\s+[^\\r\\n]+)`, 'i')
  if (fmtpRegex.test(sdp)) {
    return sdp.replace(fmtpRegex, (line) => {
      let next = line
      if (!next.includes('stereo=')) next += ';stereo=1'
      if (!next.includes('sprop-stereo=')) next += ';sprop-stereo=1'
      if (!next.includes('maxaveragebitrate=')) {
        next += `;maxaveragebitrate=${AUDIO_MAX_BITRATE_BPS}`
      }
      if (!next.includes('useinbandfec=')) next += ';useinbandfec=1'
      return next
    })
  }

  return sdp.replace(
    new RegExp(`(a=rtpmap:${payloadType}\\s+opus\\/48000\\/2)`, 'i'),
    `$1\r\na=fmtp:${payloadType} minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;maxaveragebitrate=${AUDIO_MAX_BITRATE_BPS}`,
  )
}

async function tuneSenderParameters(pc: RTCPeerConnection): Promise<void> {
  if (typeof pc.getSenders !== 'function') return

  for (const sender of pc.getSenders()) {
    const kind = sender.track?.kind
    if (!kind || typeof sender.getParameters !== 'function') continue

    try {
      const params = sender.getParameters()
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}]
      }

      if (kind === 'video') {
        params.degradationPreference = 'maintain-framerate'
        params.encodings[0].maxBitrate = VIDEO_MAX_BITRATE_BPS
        params.encodings[0].maxFramerate = VIDEO_MAX_FRAMERATE
      } else if (kind === 'audio') {
        params.encodings[0].maxBitrate = AUDIO_MAX_BITRATE_BPS
      }

      await sender.setParameters(params)
    } catch {
      // Some browsers restrict specific RTCRtpParameters fields; safe to ignore
    }
  }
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
  const [error, setError] = useState<string | null>(null)

  const localStreamRef = useRef<MediaStream | null>(null)
  const hostPeersRef = useRef<Map<number, RTCPeerConnection>>(new Map())
  const hostPendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map())
  const viewerPcRef = useRef<RTCPeerConnection | null>(null)
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([])
  const turnRef = useRef<TurnConfig | null>(null)
  const stoppingRef = useRef(false)
  const createOfferRef = useRef<
    ((viewerId: number, stream: MediaStream, forceRecreate?: boolean) => Promise<void>) | null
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
      }

      const pc = new RTCPeerConnection({
        iceServers: buildIceServers(turnRef.current),
      })
      hostPeersRef.current.set(viewerId, pc)

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream)
      }

      await tuneSenderParameters(pc)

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
        if (pc.connectionState === 'failed') {
          // Attempt one clean re-offer if the host is still actively sharing
          if (localStreamRef.current && hostPeersRef.current.get(viewerId) === pc) {
            void createOfferRef.current?.(viewerId, localStreamRef.current, true)
          }
        } else if (pc.connectionState === 'closed') {
          hostPeersRef.current.delete(viewerId)
          hostPendingIceRef.current.delete(viewerId)
          syncConnectedCount()
        }
      }

      try {
        const offer = await pc.createOffer()
        const tunedSdp = offer.sdp ? preferHighQualityOpusSdp(offer.sdp) : offer.sdp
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
      const movieDisplayOptions: DisplayMediaStreamOptions & {
        preferCurrentTab?: boolean
        selfBrowserSurface?: string
        systemAudio?: string
      } = {
        video: {
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: VIDEO_MAX_FRAMERATE, max: VIDEO_MAX_FRAMERATE },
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
        stream = await navigator.mediaDevices.getDisplayMedia(movieDisplayOptions)
      } catch (firstErr) {
        const name = firstErr instanceof DOMException ? firstErr.name : ''
        if (name === 'NotAllowedError' || name === 'AbortError') {
          throw firstErr
        }
        // Fallback for browsers that reject extended audio constraints
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: VIDEO_MAX_FRAMERATE } },
          audio: true,
        })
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
        videoTrack.contentHint = 'motion'
      } catch {}
    }

    const audioTracks = stream.getAudioTracks()
    for (const track of audioTracks) {
      if ('contentHint' in track) {
        try {
          track.contentHint = 'music'
        } catch {}
      }
    }
    setHasAudioTrack(audioTracks.length > 0)

    const label = videoTrack?.label ? videoTrack.label.slice(0, 120) : 'Shared tab'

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

      localStreamRef.current = stream
      setLocalStream(stream)
      setIsSharingLocally(true)
      setStatus('sharing')

      onServerStateChange?.({
        active: true,
        active_engine: res.data?.screen_share?.active_engine ?? 'host_share',
        label: res.data?.screen_share?.label ?? label,
        started_at: res.data?.screen_share?.started_at ?? new Date().toISOString(),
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
        viewers.map((viewer) => createOfferForViewer(viewer.id, stream)),
      )
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop())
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

  // Host: connect to newly joined viewers while sharing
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
      }
    })
    syncConnectedCount()

    activeViewerIds.forEach((viewerId) => {
      if (!hostPeersRef.current.has(viewerId)) {
        void createOfferForViewer(viewerId, stream)
      }
    })
  }, [
    createOfferForViewer,
    currentUserId,
    isHost,
    isSharingLocally,
    memberIds,
    syncConnectedCount,
  ])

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
    if (!roomId || !isViewerOfActiveShare || isClosed || !screenSharingBroadcasterId) {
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
            'Connection to the host’s shared tab dropped. Check your network or ask the host to restart sharing if it does not recover.',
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
      const tunedSdp = answer.sdp ? preferHighQualityOpusSdp(answer.sdp) : answer.sdp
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
  ])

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
    return () => {
      const stream = localStreamRef.current
      if (stream) {
        stream.getTracks().forEach((track) => track.stop())
        localStreamRef.current = null
      }
      hostPeers.forEach((pc) => pc.close())
      hostPeers.clear()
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
    error,
    startSharing,
    stopSharing,
    clearError: () => setError(null),
  }
}
