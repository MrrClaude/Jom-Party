import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, request } from '../../api/client'
import {
  DEFAULT_AUDIO_DIAGNOSTICS,
  WebRTCContext,
  type AudioDeviceOption,
  type VoiceConnectionStatus,
  type VoiceParticipant,
  type WebRTCContextValue,
} from '../../context/WebRTCContext'
import { useAuth } from '../../hooks/useAuth'
import {
  buildMicConstraintsForMode,
  createNoiseSuppressionSession,
  type AudioDiagnostics,
  type NoiseSuppressionMode,
  type NoiseSuppressionSession,
} from '../audio/noiseSuppression'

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
  const [noiseSuppressionMode, setNoiseSuppressionModeState] =
    useState<NoiseSuppressionMode>('auto')
  const [audioDiagnostics, setAudioDiagnostics] = useState<AudioDiagnostics>(
    DEFAULT_AUDIO_DIAGNOSTICS,
  )
  const [connectionStatus, setConnectionStatus] =
    useState<VoiceConnectionStatus>('disconnected')
  const [error, setError] = useState<string | null>(null)
  const [audioBlocked, setAudioBlocked] = useState(false)

  const rawMicStreamRef = useRef<MediaStream | null>(null)
  const denoiserSessionRef = useRef<NoiseSuppressionSession | null>(null)
  const denoiserGenerationRef = useRef(0)
  const activeOutgoingStreamRef = useRef<MediaStream | null>(null)
  const pcsRef = useRef<Map<number, RTCPeerConnection>>(new Map())
  const offerSentAtRef = useRef<Map<number, number>>(new Map())
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map())
  const remoteAudiosRef = useRef<Map<number, AudioElementWithSink>>(new Map())
  const meterTimerRef = useRef<number | null>(null)
  const turnRef = useRef<TurnConfig | null>(null)
  const deafenedRef = useRef(false)
  const joinedRef = useRef(false)
  const mutedRef = useRef(false)
  const inputVolumeRef = useRef(1)
  const outputVolumeRef = useRef(1)
  const selectedInputIdRef = useRef('default')
  const selectedOutputIdRef = useRef('default')
  const noiseModeRef = useRef<NoiseSuppressionMode>('auto')
  const pollingInFlightRef = useRef(false)
  const pollAgainRef = useRef(false)
  const pollSignalsRef = useRef<(() => Promise<void>) | null>(null)
  const initDenoiserRef = useRef<
    ((rawStream: MediaStream, mode: NoiseSuppressionMode) => Promise<void>) | null
  >(null)

  useEffect(() => {
    deafenedRef.current = isDeafened
  }, [isDeafened])

  useEffect(() => {
    joinedRef.current = joined
  }, [joined])

  useEffect(() => {
    mutedRef.current = isMuted
  }, [isMuted])

  const stopMeter = useCallback(() => {
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current)
      meterTimerRef.current = null
    }
    setMicLevel(0)
  }, [])

  const startMeterFromAnalyser = useCallback(
    (analyser: AnalyserNode | null) => {
      stopMeter()
      if (!analyser) return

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
    },
    [stopMeter],
  )

  const disposeDenoiser = useCallback(() => {
    denoiserGenerationRef.current += 1
    stopMeter()
    if (denoiserSessionRef.current) {
      denoiserSessionRef.current.dispose()
      denoiserSessionRef.current = null
    }
  }, [stopMeter])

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
   * Lazy-initialize DeepFilterNet3 -> DTLN -> Browser noise suppression on an
   * active microphone stream and seamlessly hot-swap the track on all peers.
   */
  const initDenoiserForStream = useCallback(
    async (rawStream: MediaStream, mode: NoiseSuppressionMode) => {
      const generation = denoiserGenerationRef.current + 1
      denoiserGenerationRef.current = generation

      // Dispose previous denoiser session cleanly before creating a new one
      stopMeter()
      if (denoiserSessionRef.current) {
        denoiserSessionRef.current.dispose()
        denoiserSessionRef.current = null
      }

      const rawTrack = rawStream.getAudioTracks()[0]
      // Adjust raw mic constraints so echoCancellation stays ON and browser NS only runs when needed (no double NS)
      if (rawTrack && typeof rawTrack.applyConstraints === 'function') {
        const constraints = buildMicConstraintsForMode(mode)
        await rawTrack
          .applyConstraints({
            echoCancellation: true,
            noiseSuppression: constraints.noiseSuppression,
            autoGainControl: constraints.autoGainControl,
          })
          .catch(() => {})
      }

      const session = await createNoiseSuppressionSession({
        mode,
        rawStream,
        initialGain: inputVolumeRef.current,
        onDiagnosticsChange: (diag) => {
          if (denoiserGenerationRef.current === generation) {
            setAudioDiagnostics(diag)
          }
        },
        onOverload: () => {
          // If DeepFilterNet3 overloads a low-power Android device in Auto mode, auto-fallback to DTLN
          if (
            denoiserGenerationRef.current === generation &&
            noiseModeRef.current === 'auto' &&
            joinedRef.current &&
            rawMicStreamRef.current
          ) {
            void initDenoiserRef.current?.(rawMicStreamRef.current, 'dtln')
          }
        },
      })

      // Discard if user left voice or switched mic/mode while model was loading
      if (denoiserGenerationRef.current !== generation || !joinedRef.current) {
        session.dispose()
        return
      }

      denoiserSessionRef.current = session

      // If AI mode fell back to browser-native NS, ensure browser NS is enabled on the raw mic track
      if (
        session.activeEngine === 'browser' &&
        rawTrack &&
        typeof rawTrack.applyConstraints === 'function'
      ) {
        await rawTrack
          .applyConstraints({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          })
          .catch(() => {})
      }

      const outgoingStream = session.outputStream
      outgoingStream.getAudioTracks().forEach((track) => {
        track.enabled = !mutedRef.current
      })
      activeOutgoingStreamRef.current = outgoingStream

      startMeterFromAnalyser(session.analyserNode)
      await replaceOutgoingAudioTrackOnPeers(outgoingStream.getAudioTracks()[0])
    },
    [replaceOutgoingAudioTrackOnPeers, startMeterFromAnalyser, stopMeter],
  )

  useEffect(() => {
    initDenoiserRef.current = initDenoiserForStream
  }, [initDenoiserForStream])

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
    disposeDenoiser()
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
    setAudioDiagnostics({
      ...DEFAULT_AUDIO_DIAGNOSTICS,
      mode: noiseModeRef.current,
    })
  }, [disposeDenoiser])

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

  const captureMicStream = useCallback(
    async (deviceId: string, mode: NoiseSuppressionMode) => {
      const audioConstraints = buildMicConstraintsForMode(mode, deviceId)
      return navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      })
    },
    [],
  )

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

    setConnectionStatus('connecting')

    try {
      const currentMode = noiseModeRef.current
      const rawStream = await captureMicStream(
        selectedInputIdRef.current,
        currentMode,
      )
      rawMicStreamRef.current = rawStream
      // Publish raw stream immediately so voice connects with zero wait while AI model lazy-loads
      activeOutgoingStreamRef.current = rawStream

      joinedRef.current = true
      setJoined(true)
      setIsMuted(false)
      setIsDeafened(false)
      setIsConnected(false)
      setConnectedPeerCount(0)
      setConnectionStatus('connecting')

      void refreshAudioDevices()

      // Lazy-load & attach DeepFilterNet3 (with DTLN/browser fallback) in background
      void initDenoiserForStream(rawStream, currentMode)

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
        setError(
          'Microphone permission was denied. Allow mic access to join voice chat.',
        )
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
    initDenoiserForStream,
    initiateOfferToPeer,
    isClosed,
    isSupported,
    localUserId,
    pollSignals,
    refreshAudioDevices,
    refreshPeersAndConnect,
    roomId,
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
      denoiserSessionRef.current?.outputStream
        .getAudioTracks()
        .forEach((track) => {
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

      const session = denoiserSessionRef.current
      if (!session) return

      session.setInputGain(gainValue)

      // In passthrough modes (browser/off), rebuild session if user moves away from 100% so GainNode output connects
      if (
        (session.activeEngine === 'browser' || session.activeEngine === 'off') &&
        Math.abs(gainValue - 1) > 0.01 &&
        session.outputStream === rawMicStreamRef.current &&
        rawMicStreamRef.current
      ) {
        void initDenoiserForStream(rawMicStreamRef.current, noiseModeRef.current)
      }
    },
    [initDenoiserForStream],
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

  const setNoiseSuppressionMode = useCallback(
    async (mode: NoiseSuppressionMode) => {
      noiseModeRef.current = mode
      setNoiseSuppressionModeState(mode)
      setAudioDiagnostics((prev) => ({ ...prev, mode }))

      if (!joinedRef.current || !rawMicStreamRef.current) return

      await initDenoiserForStream(rawMicStreamRef.current, mode)
    },
    [initDenoiserForStream],
  )

  const selectInputDevice = useCallback(
    async (deviceId: string) => {
      selectedInputIdRef.current = deviceId
      setSelectedInputId(deviceId)

      if (!joinedRef.current || !isSupported) return

      try {
        const newRawStream = await captureMicStream(
          deviceId,
          noiseModeRef.current,
        )
        const oldRaw = rawMicStreamRef.current
        rawMicStreamRef.current = newRawStream
        activeOutgoingStreamRef.current = newRawStream

        await replaceOutgoingAudioTrackOnPeers(newRawStream.getAudioTracks()[0])
        await initDenoiserForStream(newRawStream, noiseModeRef.current)

        oldRaw?.getTracks().forEach((t) => t.stop())
        setError(null)
      } catch {
        setError('Could not switch microphone. Check device permissions.')
      }
    },
    [
      captureMicStream,
      initDenoiserForStream,
      isSupported,
      replaceOutgoingAudioTrackOnPeers,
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
    const ctx = denoiserSessionRef.current?.audioContext
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume().catch(() => {})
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
    noiseSuppressionMode,
    audioDiagnostics,
    error,
    audioBlocked,
    isSupported,
    toggleMute,
    toggleDeafen,
    setInputVolume,
    setOutputVolume,
    setNoiseSuppressionMode,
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
