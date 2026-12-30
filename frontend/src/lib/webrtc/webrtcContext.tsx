import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, request } from '../../api/client'
import {
  WebRTCContext,
  type AudioDeviceOption,
  type VoiceConnectionStatus,
  type VoiceParticipant,
  type WebRTCContextValue,
} from '../../context/WebRTCContext'
import { useAuth } from '../../hooks/useAuth'

interface TurnConfig {
  urls: string[]
  username?: string | null
  credential?: string | null
}

interface VoicePeerDTO {
  id: string
  name: string
  avatar: string
  is_host?: boolean
}

interface VoicePeersResponse {
  data: {
    peers: VoicePeerDTO[]
    turn: TurnConfig | null
  }
}

interface VoiceSignalMessage {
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

interface WebRTCProviderProps {
  roomId: string
  isClosed?: boolean
  reverbConnected?: boolean
  signalTrigger?: number
  children: React.ReactNode
}

type AudioElementWithSink = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>
  playsInline?: boolean
}

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

const GLARE_WINDOW_MS = 4000
const STALE_OFFER_RETRY_MS = 10000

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

export function WebRTCProvider({
  roomId,
  isClosed = false,
  reverbConnected = false,
  signalTrigger = 0,
  children,
}: WebRTCProviderProps) {
  const { user } = useAuth()
  const localUserId = user?.id !== undefined ? Number(user.id) : null

  const isSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof RTCPeerConnection !== 'undefined'

  const supportsOutputDeviceSelection =
    typeof HTMLMediaElement !== 'undefined' &&
    'setSinkId' in HTMLMediaElement.prototype

  const [participants, setParticipants] = useState<VoiceParticipant[]>([])
  const [isMuted, setIsMuted] = useState(false)
  const [isDeafened, setIsDeafened] = useState(false)
  const [isConnected, setIsConnected] = useState(false)
  const [connectedPeerCount, setConnectedPeerCount] = useState(0)
  const [joined, setJoined] = useState(false)
  const [micLevel, setMicLevel] = useState(0)
  const [inputVolume, setInputVolumeState] = useState(100)
  const [outputVolume, setOutputVolumeState] = useState(100)
  const [inputDevices, setInputDevices] = useState<AudioDeviceOption[]>([])
  const [outputDevices, setOutputDevices] = useState<AudioDeviceOption[]>([])
  const [selectedInputId, setSelectedInputId] = useState('default')
  const [selectedOutputId, setSelectedOutputId] = useState('default')
  const [connectionStatus, setConnectionStatus] =
    useState<VoiceConnectionStatus>('disconnected')
  const [error, setError] = useState<string | null>(null)
  const [audioBlocked, setAudioBlocked] = useState(false)

  const rawMicStreamRef = useRef<MediaStream | null>(null)
  const processedMicStreamRef = useRef<MediaStream | null>(null)
  const activeOutgoingStreamRef = useRef<MediaStream | null>(null)
  const pcsRef = useRef<Map<number, RTCPeerConnection>>(new Map())
  const offerSentAtRef = useRef<Map<number, number>>(new Map())
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map())
  const remoteAudiosRef = useRef<Map<number, AudioElementWithSink>>(new Map())
  const audioCtxRef = useRef<AudioContext | null>(null)
  const gainNodeRef = useRef<GainNode | null>(null)
  const meterTimerRef = useRef<number | null>(null)
  const turnRef = useRef<TurnConfig | null>(null)
  const deafenedRef = useRef(false)
  const joinedRef = useRef(false)
  const mutedRef = useRef(false)
  const inputVolumeRef = useRef(1)
  const outputVolumeRef = useRef(1)
  const selectedInputIdRef = useRef('default')
  const selectedOutputIdRef = useRef('default')
  const pollingInFlightRef = useRef(false)
  const pollAgainRef = useRef(false)
  const pollSignalsRef = useRef<(() => Promise<void>) | null>(null)

  useEffect(() => {
    deafenedRef.current = isDeafened
  }, [isDeafened])

  useEffect(() => {
    joinedRef.current = joined
  }, [joined])

  useEffect(() => {
    mutedRef.current = isMuted
  }, [isMuted])

  const stopAudioPipeline = useCallback(() => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current)
      meterTimerRef.current = null
    }
    gainNodeRef.current = null
    if (processedMicStreamRef.current) {
      processedMicStreamRef.current.getTracks().forEach((t) => t.stop())
      processedMicStreamRef.current = null
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
    setMicLevel(0)
  }, [])

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {})
      }
      return audioCtxRef.current
    }
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!AudioContextCtor) return null

    try {
      const ctx = new AudioContextCtor()
      audioCtxRef.current = ctx
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {})
      }
      return ctx
    } catch {
      return null
    }
  }, [])

  const replaceOutgoingAudioTrackOnPeers = useCallback(
    async (track: MediaStreamTrack | undefined) => {
      if (!track) return
      track.enabled = !mutedRef.current
      await Promise.all(
        Array.from(pcsRef.current.values()).map(async (pc) => {
          const sender = pc
            .getSenders()
            .find((s) => s.track?.kind === 'audio')
          if (sender && typeof sender.replaceTrack === 'function') {
            await sender.replaceTrack(track).catch(() => {})
          }
        }),
      )
    },
    [],
  )

  /**
   * Attaches the live mic meter (AnalyserNode) and optional GainNode destination.
   * At 100% default volume we transmit the raw native mic stream directly so iOS Safari
   * and Android Chrome can never silence outgoing audio due to a suspended AudioContext.
   */
  const setupMicPipeline = useCallback(
    (rawStream: MediaStream): MediaStream => {
      if (meterTimerRef.current !== null) {
        window.clearInterval(meterTimerRef.current)
        meterTimerRef.current = null
      }
      gainNodeRef.current = null
      if (processedMicStreamRef.current) {
        processedMicStreamRef.current.getTracks().forEach((t) => t.stop())
        processedMicStreamRef.current = null
      }

      const ctx = ensureAudioContext()
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(rawStream)
          const gainNode = ctx.createGain()
          gainNode.gain.value = inputVolumeRef.current
          gainNodeRef.current = gainNode

          const analyser = ctx.createAnalyser()
          analyser.fftSize = 256

          source.connect(gainNode)
          gainNode.connect(analyser)

          if (typeof ctx.createMediaStreamDestination === 'function') {
            const dest = ctx.createMediaStreamDestination()
            gainNode.connect(dest)
            processedMicStreamRef.current = dest.stream
          }

          const data = new Uint8Array(analyser.frequencyBinCount)
          meterTimerRef.current = window.setInterval(() => {
            if (!joinedRef.current || mutedRef.current) {
              setMicLevel(0)
              return
            }
            analyser.getByteTimeDomainData(data)
            let sum = 0
            for (let i = 0; i < data.length; i += 1) {
              const normalized = (data[i] - 128) / 128
              sum += normalized * normalized
            }
            const rms = Math.sqrt(sum / data.length)
            setMicLevel(Math.min(100, Math.round(rms * 350)))
          }, 120)
        } catch {
          // Non-fatal: continue with raw mic stream
        }
      }

      const useGainTrack =
        Math.abs(inputVolumeRef.current - 1) > 0.01 &&
        Boolean(processedMicStreamRef.current) &&
        audioCtxRef.current?.state === 'running'

      const outgoing =
        useGainTrack && processedMicStreamRef.current
          ? processedMicStreamRef.current
          : rawStream

      outgoing.getAudioTracks().forEach((track) => {
        track.enabled = !mutedRef.current
      })

      activeOutgoingStreamRef.current = outgoing
      return outgoing
    },
    [ensureAudioContext],
  )

  const refreshAudioDevices = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function'
    ) {
      return
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const inputs: AudioDeviceOption[] = []
      const outputs: AudioDeviceOption[] = []

      let inputCount = 0
      let outputCount = 0

      for (const device of devices) {
        if (device.kind === 'audioinput') {
          inputCount += 1
          inputs.push({
            deviceId: device.deviceId || 'default',
            label:
              device.label ||
              (device.deviceId === 'default'
                ? 'System Default Microphone'
                : `Microphone ${inputCount}`),
          })
        } else if (device.kind === 'audiooutput') {
          outputCount += 1
          outputs.push({
            deviceId: device.deviceId || 'default',
            label:
              device.label ||
              (device.deviceId === 'default'
                ? 'System Default Output'
                : `Speaker ${outputCount}`),
          })
        }
      }

      setInputDevices(inputs)
      setOutputDevices(outputs)
    } catch {
      // Ignore permission-gated device enumeration failures
    }
  }, [])

  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.addEventListener !== 'function'
    ) {
      return
    }

    const handleDeviceChange = () => {
      void refreshAudioDevices()
    }

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange)
    return () => {
      navigator.mediaDevices.removeEventListener(
        'devicechange',
        handleDeviceChange,
      )
    }
  }, [refreshAudioDevices])

  const cleanupPeer = useCallback((peerId: number) => {
    const pc = pcsRef.current.get(peerId)
    if (pc) {
      try {
        pc.close()
      } catch {}
      pcsRef.current.delete(peerId)
    }
    offerSentAtRef.current.delete(peerId)
    pendingIceRef.current.delete(peerId)

    const audio = remoteAudiosRef.current.get(peerId)
    if (audio) {
      audio.pause()
      audio.srcObject = null
      audio.remove()
      remoteAudiosRef.current.delete(peerId)
    }
  }, [])

  const cleanupAll = useCallback(() => {
    stopAudioPipeline()
    pcsRef.current.forEach((pc) => {
      try {
        pc.close()
      } catch {}
    })
    pcsRef.current.clear()
    offerSentAtRef.current.clear()
    pendingIceRef.current.clear()

    remoteAudiosRef.current.forEach((audio) => {
      audio.pause()
      audio.srcObject = null
      audio.remove()
    })
    remoteAudiosRef.current.clear()

    activeOutgoingStreamRef.current = null
    if (rawMicStreamRef.current) {
      rawMicStreamRef.current.getTracks().forEach((track) => track.stop())
      rawMicStreamRef.current = null
    }

    pollingInFlightRef.current = false
    pollAgainRef.current = false
    joinedRef.current = false
    setJoined(false)
    setIsConnected(false)
    setConnectedPeerCount(0)
    setIsMuted(false)
    setIsDeafened(false)
    setAudioBlocked(false)
    setConnectionStatus('disconnected')
    setParticipants([])
  }, [stopAudioPipeline])

  const syncConnectionSummary = useCallback(() => {
    const connectedIds = new Set<number>()
    pcsRef.current.forEach((pc, peerId) => {
      if (
        pc.connectionState === 'connected' ||
        pc.iceConnectionState === 'connected' ||
        pc.iceConnectionState === 'completed'
      ) {
        connectedIds.add(peerId)
      }
    })
    setConnectedPeerCount(connectedIds.size)
    setParticipants((prev) =>
      prev.map((p) => ({
        ...p,
        connected: p.isSelf || connectedIds.has(Number(p.id)),
      })),
    )
    if (joinedRef.current) {
      setIsConnected(connectedIds.size > 0)
      setConnectionStatus(connectedIds.size > 0 ? 'connected' : 'connecting')
    }
  }, [])

  const sendSignal = useCallback(
    async (
      to: number,
      type: 'offer' | 'answer' | 'ice',
      data: Record<string, unknown>,
    ) => {
      if (!roomId) return
      await request(`/rooms/${roomId}/voice/signaling`, {
        method: 'POST',
        body: JSON.stringify({ to, type, data }),
      })
    },
    [roomId],
  )

  const getOrCreatePeer = useCallback(
    (peerId: number): RTCPeerConnection | null => {
      const existing = pcsRef.current.get(peerId)
      if (existing) return existing

      const stream = activeOutgoingStreamRef.current ?? rawMicStreamRef.current
      if (!stream) return null

      const pc = new RTCPeerConnection({
        iceServers: buildIceServers(turnRef.current),
      })
      pcsRef.current.set(peerId, pc)

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream)
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const json = event.candidate.toJSON()
          if (json.candidate) {
            void sendSignal(peerId, 'ice', {
              candidate: json.candidate,
              sdpMid: json.sdpMid ?? null,
              sdpMLineIndex: json.sdpMLineIndex ?? null,
            }).catch(() => {})
          }
        }
      }

      pc.ontrack = (event) => {
        let audio = remoteAudiosRef.current.get(peerId)
        if (!audio) {
          audio = document.createElement('audio') as AudioElementWithSink
          audio.autoplay = true
          audio.playsInline = true
          audio.setAttribute('playsinline', 'true')
          audio.setAttribute('webkit-playsinline', 'true')
          audio.dataset.voicePeer = String(peerId)
          // Avoid display:none so mobile Safari never suppresses audio playback
          audio.style.position = 'fixed'
          audio.style.width = '1px'
          audio.style.height = '1px'
          audio.style.opacity = '0'
          audio.style.pointerEvents = 'none'
          document.body.appendChild(audio)
          remoteAudiosRef.current.set(peerId, audio)
        }
        const remoteStream = event.streams?.[0] ?? new MediaStream([event.track])
        audio.srcObject = remoteStream
        audio.muted = deafenedRef.current
        audio.volume = outputVolumeRef.current

        if (
          selectedOutputIdRef.current &&
          selectedOutputIdRef.current !== 'default' &&
          typeof audio.setSinkId === 'function'
        ) {
          void audio.setSinkId(selectedOutputIdRef.current).catch(() => {})
        }

        const playPromise = audio.play()
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            setAudioBlocked(true)
          })
        }
        syncConnectionSummary()
      }

      pc.oniceconnectionstatechange = () => {
        syncConnectionSummary()
        if (pc.iceConnectionState === 'failed') {
          setError(
            'Voice audio could not connect directly between devices (NAT/firewall). Reconnect or configure a TURN server if on separate networks.',
          )
        }
      }

      pc.onconnectionstatechange = () => {
        syncConnectionSummary()
        if (pc.connectionState === 'connected') {
          setError(null)
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          cleanupPeer(peerId)
          syncConnectionSummary()
        }
      }

      return pc
    },
    [cleanupPeer, sendSignal, syncConnectionSummary],
  )

  const initiateOfferToPeer = useCallback(
    async (peerId: number, forceReset = false) => {
      if (forceReset) {
        cleanupPeer(peerId)
      }
      const pc = getOrCreatePeer(peerId)
      if (!pc || pc.signalingState !== 'stable') return

      try {
        offerSentAtRef.current.set(peerId, Date.now())
        const offer = await pc.createOffer({ offerToReceiveAudio: true })
        await pc.setLocalDescription(offer)
        if (offer.sdp) {
          await sendSignal(peerId, 'offer', {
            sdp: offer.sdp,
            type: offer.type,
          })
        }
      } catch (err) {
        offerSentAtRef.current.delete(peerId)
        setError(
          err instanceof Error
            ? `Voice offer failed: ${err.message}`
            : 'Could not start voice connection.',
        )
      }
    },
    [cleanupPeer, getOrCreatePeer, sendSignal],
  )

  const refreshPeersAndConnect = useCallback(async () => {
    if (!roomId || !joinedRef.current || localUserId === null) return

    try {
      const res = await request<VoicePeersResponse>(`/rooms/${roomId}/voice/peers`)
      if (res.data?.turn) {
        turnRef.current = res.data.turn
      }

      const rawPeers = res.data?.peers ?? []
      const activeIds = new Set(rawPeers.map((p) => Number(p.id)))

      pcsRef.current.forEach((_pc, peerId) => {
        if (!activeIds.has(peerId)) {
          cleanupPeer(peerId)
        }
      })

      setParticipants(
        rawPeers.map((peer) => {
          const pid = Number(peer.id)
          const pc = pcsRef.current.get(pid)
          const peerConnected =
            pid === localUserId ||
            pc?.connectionState === 'connected' ||
            pc?.iceConnectionState === 'connected' ||
            pc?.iceConnectionState === 'completed'
          return {
            id: String(peer.id),
            name: peer.name,
            avatar: peer.avatar,
            isHost: Boolean(peer.is_host),
            isSelf: pid === localUserId,
            connected: peerConnected,
          }
        }),
      )

      const now = Date.now()
      for (const peer of rawPeers) {
        const pid = Number(peer.id)
        if (pid === localUserId) continue
        const existing = pcsRef.current.get(pid)
        if (!existing && localUserId > pid) {
          void initiateOfferToPeer(pid)
        } else if (
          existing &&
          localUserId > pid &&
          existing.connectionState !== 'connected' &&
          existing.iceConnectionState !== 'connected' &&
          existing.iceConnectionState !== 'completed'
        ) {
          const sentAt = offerSentAtRef.current.get(pid) ?? 0
          if (now - sentAt > STALE_OFFER_RETRY_MS) {
            void initiateOfferToPeer(pid, true)
          }
        }
      }
      syncConnectionSummary()
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not reach voice signaling server.',
      )
    }
  }, [cleanupPeer, initiateOfferToPeer, localUserId, roomId, syncConnectionSummary])

  const pollSignals = useCallback(async () => {
    if (!roomId || !joinedRef.current || localUserId === null) return

    // Serialize signal processing so bursts of Reverb nudges never race and close a peer mid-handshake
    if (pollingInFlightRef.current) {
      pollAgainRef.current = true
      return
    }

    pollingInFlightRef.current = true
    try {
      do {
        pollAgainRef.current = false
        const res = await request<{ data: { messages: VoiceSignalMessage[] } }>(
          `/rooms/${roomId}/voice/signaling`,
        )

        for (const msg of res.data?.messages ?? []) {
          const fromId = Number(msg.from)
          if (!fromId || fromId === localUserId) continue

          if (msg.type === 'offer' && msg.data.sdp) {
            const existing = pcsRef.current.get(fromId)
            const isPolite = localUserId < fromId
            const sentAt = offerSentAtRef.current.get(fromId) ?? 0
            const isFreshGlare =
              Boolean(existing) &&
              existing?.signalingState === 'have-local-offer' &&
              Date.now() - sentAt < GLARE_WINDOW_MS

            if (isFreshGlare && !isPolite) {
              continue
            }

            if (existing) {
              cleanupPeer(fromId)
            }

            const pc = getOrCreatePeer(fromId)
            if (!pc) continue

            try {
              await pc.setRemoteDescription({
                type: 'offer',
                sdp: normalizeSdp(msg.data.sdp),
              })
              const queued = pendingIceRef.current.get(fromId) ?? []
              pendingIceRef.current.delete(fromId)
              for (const candidate of queued) {
                await pc.addIceCandidate(candidate).catch(() => {})
              }

              const answer = await pc.createAnswer()
              await pc.setLocalDescription(answer)
              if (answer.sdp) {
                await sendSignal(fromId, 'answer', {
                  sdp: answer.sdp,
                  type: answer.type,
                })
              }
            } catch (err) {
              setError(
                err instanceof Error
                  ? `Voice answer failed: ${err.message}`
                  : 'Could not answer voice call.',
              )
            }
          } else if (msg.type === 'answer' && msg.data.sdp) {
            const pc = pcsRef.current.get(fromId)
            if (pc && pc.signalingState === 'have-local-offer') {
              try {
                await pc.setRemoteDescription({
                  type: 'answer',
                  sdp: normalizeSdp(msg.data.sdp),
                })
                const queued = pendingIceRef.current.get(fromId) ?? []
                pendingIceRef.current.delete(fromId)
                for (const candidate of queued) {
                  await pc.addIceCandidate(candidate).catch(() => {})
                }
              } catch (err) {
                setError(
                  err instanceof Error
                    ? `Voice handshake failed: ${err.message}`
                    : 'Voice handshake failed.',
                )
              }
            }
          } else if (msg.type === 'ice' && msg.data.candidate) {
            const candidateInit: RTCIceCandidateInit = {
              candidate: msg.data.candidate,
              sdpMid: msg.data.sdpMid ?? undefined,
              sdpMLineIndex: msg.data.sdpMLineIndex ?? undefined,
            }
            const pc = pcsRef.current.get(fromId)
            if (pc && pc.remoteDescription) {
              await pc.addIceCandidate(candidateInit).catch(() => {})
            } else {
              const existing = pendingIceRef.current.get(fromId) ?? []
              existing.push(candidateInit)
              pendingIceRef.current.set(fromId, existing)
            }
          }
        }
      } while (pollAgainRef.current && joinedRef.current)
    } catch {
      // Ignore transient network polling errors
    } finally {
      pollingInFlightRef.current = false
    }
  }, [cleanupPeer, getOrCreatePeer, localUserId, roomId, sendSignal])

  useEffect(() => {
    pollSignalsRef.current = pollSignals
  }, [pollSignals])

  const captureMicStream = useCallback(async (deviceId: string) => {
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(deviceId && deviceId !== 'default'
        ? { deviceId: { exact: deviceId } }
        : {}),
    }

    return navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false,
    })
  }, [])

  const joinVoice = useCallback(async () => {
    if (!roomId || isClosed || localUserId === null) return
    setError(null)

    if (!isSupported) {
      setConnectionStatus('error')
      setError(
        'Voice chat requires a secure HTTPS browser with microphone access.',
      )
      return
    }

    // Unlock AudioContext synchronously inside user click/tap gesture (critical for iOS Safari)
    ensureAudioContext()
    setConnectionStatus('connecting')

    try {
      const rawStream = await captureMicStream(selectedInputIdRef.current)
      rawMicStreamRef.current = rawStream

      setupMicPipeline(rawStream)

      joinedRef.current = true
      setJoined(true)
      setIsMuted(false)
      setIsDeafened(false)
      setIsConnected(false)
      setConnectedPeerCount(0)
      setConnectionStatus('connecting')

      void refreshAudioDevices()
      await refreshPeersAndConnect()
      await pollSignals()

      window.setTimeout(() => {
        if (!joinedRef.current || localUserId === null) return
        void request<VoicePeersResponse>(`/rooms/${roomId}/voice/peers`)
          .then((res) => {
            for (const peer of res.data?.peers ?? []) {
              const pid = Number(peer.id)
              if (pid !== localUserId && !pcsRef.current.has(pid)) {
                void initiateOfferToPeer(pid)
              }
            }
          })
          .catch(() => {})
      }, 1500)
    } catch (err) {
      cleanupAll()
      const domName = err instanceof DOMException ? err.name : ''
      if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
        setError('Microphone permission was denied. Allow mic access to join voice chat.')
      } else if (domName === 'NotFoundError') {
        setError('No microphone was found on this device.')
      } else {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Could not start voice chat. Make sure you are on HTTPS or localhost.',
        )
      }
      setConnectionStatus('error')
    }
  }, [
    captureMicStream,
    cleanupAll,
    ensureAudioContext,
    initiateOfferToPeer,
    isClosed,
    isSupported,
    localUserId,
    pollSignals,
    refreshAudioDevices,
    refreshPeersAndConnect,
    roomId,
    setupMicPipeline,
  ])

  const leaveVoice = useCallback(() => {
    setError(null)
    cleanupAll()
  }, [cleanupAll])

  const reconnect = useCallback(async () => {
    cleanupAll()
    await joinVoice()
  }, [cleanupAll, joinVoice])

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev
      activeOutgoingStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next
      })
      rawMicStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next
      })
      processedMicStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next
      })
      return next
    })
  }, [])

  const toggleDeafen = useCallback(() => {
    setIsDeafened((prev) => {
      const next = !prev
      deafenedRef.current = next
      remoteAudiosRef.current.forEach((audio) => {
        audio.muted = next
      })
      return next
    })
  }, [])

  const setInputVolume = useCallback(
    (volumePercent: number) => {
      const clamped = Math.max(0, Math.min(200, Math.round(volumePercent)))
      const gainValue = clamped / 100
      inputVolumeRef.current = gainValue
      setInputVolumeState(clamped)

      const ctx = audioCtxRef.current
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {})
      }

      const gainNode = gainNodeRef.current
      if (gainNode && ctx) {
        gainNode.gain.setTargetAtTime(gainValue, ctx.currentTime, 0.02)
      }

      if (!joinedRef.current) return

      // Switch between direct raw mic track (at 100%) and GainNode-scaled track (when != 100%)
      const wantsGainTrack =
        Math.abs(gainValue - 1) > 0.01 && Boolean(processedMicStreamRef.current)
      const targetStream =
        wantsGainTrack && processedMicStreamRef.current
          ? processedMicStreamRef.current
          : rawMicStreamRef.current

      if (targetStream && targetStream !== activeOutgoingStreamRef.current) {
        activeOutgoingStreamRef.current = targetStream
        void replaceOutgoingAudioTrackOnPeers(targetStream.getAudioTracks()[0])
      }
    },
    [replaceOutgoingAudioTrackOnPeers],
  )

  const setOutputVolume = useCallback((volumePercent: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)))
    const normalized = clamped / 100
    outputVolumeRef.current = normalized
    setOutputVolumeState(clamped)

    remoteAudiosRef.current.forEach((audio) => {
      audio.volume = normalized
    })
  }, [])

  const selectInputDevice = useCallback(
    async (deviceId: string) => {
      selectedInputIdRef.current = deviceId
      setSelectedInputId(deviceId)

      if (!joinedRef.current || !isSupported) return

      try {
        const newRawStream = await captureMicStream(deviceId)
        const oldRaw = rawMicStreamRef.current

        rawMicStreamRef.current = newRawStream
        const newOutgoing = setupMicPipeline(newRawStream)

        await replaceOutgoingAudioTrackOnPeers(newOutgoing.getAudioTracks()[0])

        oldRaw?.getTracks().forEach((t) => t.stop())
        setError(null)
      } catch {
        setError('Could not switch microphone. Check device permissions.')
      }
    },
    [
      captureMicStream,
      isSupported,
      replaceOutgoingAudioTrackOnPeers,
      setupMicPipeline,
    ],
  )

  const selectOutputDevice = useCallback(async (deviceId: string) => {
    selectedOutputIdRef.current = deviceId
    setSelectedOutputId(deviceId)

    await Promise.all(
      Array.from(remoteAudiosRef.current.values()).map(async (audio) => {
        if (typeof audio.setSinkId === 'function') {
          await audio.setSinkId(deviceId).catch(() => {})
        }
      }),
    )
  }, [])

  const unlockAudio = useCallback(async () => {
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {})
    }
    let stillBlocked = false
    for (const audio of remoteAudiosRef.current.values()) {
      audio.muted = deafenedRef.current
      audio.volume = outputVolumeRef.current
      try {
        await audio.play()
      } catch {
        stillBlocked = true
      }
    }
    setAudioBlocked(stillBlocked)
  }, [])

  useEffect(() => {
    if (!joined || isClosed || !roomId) return

    const peerTimer = window.setInterval(() => {
      void refreshPeersAndConnect()
    }, 5000)

    const signalInterval = reverbConnected ? 2500 : 1200
    const signalTimer = window.setInterval(() => {
      void pollSignals()
    }, signalInterval)

    return () => {
      window.clearInterval(peerTimer)
      window.clearInterval(signalTimer)
    }
  }, [isClosed, joined, pollSignals, refreshPeersAndConnect, reverbConnected, roomId])

  useEffect(() => {
    if (signalTrigger > 0 && joinedRef.current && pollSignalsRef.current) {
      void pollSignalsRef.current()
    }
  }, [signalTrigger])

  useEffect(() => {
    if (isClosed && joinedRef.current) {
      cleanupAll()
    }
  }, [cleanupAll, isClosed])

  useEffect(() => {
    return () => {
      cleanupAll()
    }
  }, [cleanupAll])

  const value: WebRTCContextValue = {
    participants,
    isConnected,
    connectedPeerCount,
    isMuted,
    isDeafened,
    connectionStatus,
    joined,
    micLevel,
    inputVolume,
    outputVolume,
    inputDevices,
    outputDevices,
    selectedInputId,
    selectedOutputId,
    supportsOutputDeviceSelection,
    error,
    audioBlocked,
    isSupported,
    toggleMute,
    toggleDeafen,
    setInputVolume,
    setOutputVolume,
    selectInputDevice,
    selectOutputDevice,
    refreshAudioDevices,
    joinVoice,
    leaveVoice,
    reconnect,
    unlockAudio,
  }

  return (
    <WebRTCContext.Provider value={value}>{children}</WebRTCContext.Provider>
  )
}
