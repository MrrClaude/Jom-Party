import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, request } from '../../api/client'
import {
  WebRTCContext,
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

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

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

  const [participants, setParticipants] = useState<VoiceParticipant[]>([])
  const [isMuted, setIsMuted] = useState(false)
  const [isDeafened, setIsDeafened] = useState(false)
  const [isConnected, setIsConnected] = useState(false)
  const [joined, setJoined] = useState(false)
  const [connectionStatus, setConnectionStatus] =
    useState<VoiceConnectionStatus>('disconnected')
  const [error, setError] = useState<string | null>(null)
  const [audioBlocked, setAudioBlocked] = useState(false)

  const localStreamRef = useRef<MediaStream | null>(null)
  const pcsRef = useRef<Map<number, RTCPeerConnection>>(new Map())
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map())
  const remoteAudiosRef = useRef<Map<number, HTMLAudioElement>>(new Map())
  const turnRef = useRef<TurnConfig | null>(null)
  const deafenedRef = useRef(false)
  const joinedRef = useRef(false)
  const pollSignalsRef = useRef<(() => Promise<void>) | null>(null)

  useEffect(() => {
    deafenedRef.current = isDeafened
  }, [isDeafened])

  useEffect(() => {
    joinedRef.current = joined
  }, [joined])

  const cleanupPeer = useCallback((peerId: number) => {
    const pc = pcsRef.current.get(peerId)
    if (pc) {
      try {
        pc.close()
      } catch {}
      pcsRef.current.delete(peerId)
    }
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
    pcsRef.current.forEach((pc) => {
      try {
        pc.close()
      } catch {}
    })
    pcsRef.current.clear()
    pendingIceRef.current.clear()

    remoteAudiosRef.current.forEach((audio) => {
      audio.pause()
      audio.srcObject = null
      audio.remove()
    })
    remoteAudiosRef.current.clear()

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop())
      localStreamRef.current = null
    }

    joinedRef.current = false
    setJoined(false)
    setIsConnected(false)
    setIsMuted(false)
    setIsDeafened(false)
    setAudioBlocked(false)
    setConnectionStatus('disconnected')
    setParticipants([])
  }, [])

  const syncConnectionSummary = useCallback(() => {
    const connectedIds = new Set<number>()
    pcsRef.current.forEach((pc, peerId) => {
      if (pc.connectionState === 'connected') {
        connectedIds.add(peerId)
      }
    })
    setParticipants((prev) =>
      prev.map((p) => ({
        ...p,
        connected: p.isSelf || connectedIds.has(Number(p.id)),
      })),
    )
    if (joinedRef.current) {
      setIsConnected(true)
      setConnectionStatus('connected')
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

      const stream = localStreamRef.current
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
          audio = document.createElement('audio')
          audio.autoplay = true
          audio.setAttribute('playsinline', 'true')
          audio.dataset.voicePeer = String(peerId)
          audio.style.display = 'none'
          document.body.appendChild(audio)
          remoteAudiosRef.current.set(peerId, audio)
        }
        const remoteStream = event.streams?.[0] ?? new MediaStream([event.track])
        audio.srcObject = remoteStream
        audio.muted = deafenedRef.current
        const playPromise = audio.play()
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            setAudioBlocked(true)
          })
        }
        syncConnectionSummary()
      }

      pc.onconnectionstatechange = () => {
        syncConnectionSummary()
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          cleanupPeer(peerId)
          syncConnectionSummary()
        }
      }

      return pc
    },
    [cleanupPeer, sendSignal, syncConnectionSummary],
  )

  const initiateOfferToPeer = useCallback(
    async (peerId: number) => {
      const pc = getOrCreatePeer(peerId)
      if (!pc || pc.signalingState !== 'stable') return

      try {
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        if (offer.sdp) {
          await sendSignal(peerId, 'offer', {
            sdp: offer.sdp,
            type: offer.type,
          })
        }
      } catch {
        // Ignore transient negotiation race
      }
    },
    [getOrCreatePeer, sendSignal],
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

      // Tear down peers who left the room
      pcsRef.current.forEach((_pc, peerId) => {
        if (!activeIds.has(peerId)) {
          cleanupPeer(peerId)
        }
      })

      setParticipants(
        rawPeers.map((peer) => {
          const pid = Number(peer.id)
          const pc = pcsRef.current.get(pid)
          return {
            id: String(peer.id),
            name: peer.name,
            avatar: peer.avatar,
            isHost: Boolean(peer.is_host),
            isSelf: pid === localUserId,
            connected:
              pid === localUserId || pc?.connectionState === 'connected',
          }
        }),
      )

      // Deterministic glare-free initiation: higher user ID initiates offers
      for (const peer of rawPeers) {
        const pid = Number(peer.id)
        if (pid === localUserId) continue
        if (!pcsRef.current.has(pid) && localUserId > pid) {
          void initiateOfferToPeer(pid)
        }
      }
    } catch {
      // Transient network errors handled on next refresh
    }
  }, [cleanupPeer, initiateOfferToPeer, localUserId, roomId])

  const pollSignals = useCallback(async () => {
    if (!roomId || !joinedRef.current || localUserId === null) return

    try {
      const res = await request<{ data: { messages: VoiceSignalMessage[] } }>(
        `/rooms/${roomId}/voice/signaling`,
      )

      for (const msg of res.data?.messages ?? []) {
        const fromId = Number(msg.from)
        if (!fromId || fromId === localUserId) continue

        if (msg.type === 'offer' && msg.data.sdp) {
          const existing = pcsRef.current.get(fromId)
          const isPolite = localUserId < fromId

          if (existing && existing.signalingState !== 'stable') {
            if (!isPolite) {
              // Impolite peer keeps its own offer
              continue
            }
            cleanupPeer(fromId)
          }

          const pc = getOrCreatePeer(fromId)
          if (!pc) continue

          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription({ type: 'offer', sdp: msg.data.sdp }),
            )
            const queued = pendingIceRef.current.get(fromId) ?? []
            pendingIceRef.current.delete(fromId)
            for (const candidate of queued) {
              await pc
                .addIceCandidate(new RTCIceCandidate(candidate))
                .catch(() => {})
            }

            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            if (answer.sdp) {
              await sendSignal(fromId, 'answer', {
                sdp: answer.sdp,
                type: answer.type,
              })
            }
          } catch {
            // Safe to retry on next cycle
          }
        } else if (msg.type === 'answer' && msg.data.sdp) {
          const pc = pcsRef.current.get(fromId)
          if (pc && pc.signalingState === 'have-local-offer') {
            try {
              await pc.setRemoteDescription(
                new RTCSessionDescription({
                  type: 'answer',
                  sdp: msg.data.sdp,
                }),
              )
              const queued = pendingIceRef.current.get(fromId) ?? []
              pendingIceRef.current.delete(fromId)
              for (const candidate of queued) {
                await pc
                  .addIceCandidate(new RTCIceCandidate(candidate))
                  .catch(() => {})
              }
            } catch {}
          }
        } else if (msg.type === 'ice' && msg.data.candidate) {
          const candidateInit: RTCIceCandidateInit = {
            candidate: msg.data.candidate,
            sdpMid: msg.data.sdpMid ?? undefined,
            sdpMLineIndex: msg.data.sdpMLineIndex ?? undefined,
          }
          const pc = pcsRef.current.get(fromId)
          if (pc && pc.remoteDescription) {
            await pc
              .addIceCandidate(new RTCIceCandidate(candidateInit))
              .catch(() => {})
          } else {
            const existing = pendingIceRef.current.get(fromId) ?? []
            existing.push(candidateInit)
            pendingIceRef.current.set(fromId, existing)
          }
        }
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [cleanupPeer, getOrCreatePeer, localUserId, roomId, sendSignal])

  useEffect(() => {
    pollSignalsRef.current = pollSignals
  }, [pollSignals])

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
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      })

      localStreamRef.current = stream
      joinedRef.current = true
      setJoined(true)
      setIsMuted(false)
      setIsDeafened(false)
      setIsConnected(true)
      setConnectionStatus('connected')

      await refreshPeersAndConnect()
      await pollSignals()

      // If we are the lower user ID and the higher ID joined earlier, nudge with an offer
      // after a short delay if no peer connection was created yet.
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
    cleanupAll,
    initiateOfferToPeer,
    isClosed,
    isSupported,
    localUserId,
    pollSignals,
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
      localStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next
      })
      return next
    })
  }, [])

  const toggleDeafen = useCallback(() => {
    setIsDeafened((prev) => {
      const next = !prev
      deafenedRef.current = next
      // Only mute voice-chat peer audio elements, never movie/tab-share playback
      remoteAudiosRef.current.forEach((audio) => {
        audio.muted = next
      })
      return next
    })
  }, [])

  const unlockAudio = useCallback(async () => {
    let stillBlocked = false
    for (const audio of remoteAudiosRef.current.values()) {
      audio.muted = deafenedRef.current
      try {
        await audio.play()
      } catch {
        stillBlocked = true
      }
    }
    setAudioBlocked(stillBlocked)
  }, [])

  // Periodic peer list & fallback signaling poll while joined
  useEffect(() => {
    if (!joined || isClosed || !roomId) return

    const peerTimer = window.setInterval(() => {
      void refreshPeersAndConnect()
    }, 5000)

    const signalInterval = reverbConnected ? 3500 : 1500
    const signalTimer = window.setInterval(() => {
      void pollSignals()
    }, signalInterval)

    return () => {
      window.clearInterval(peerTimer)
      window.clearInterval(signalTimer)
    }
  }, [isClosed, joined, pollSignals, refreshPeersAndConnect, reverbConnected, roomId])

  // Immediate fetch when Reverb notifies us of a voice signal
  useEffect(() => {
    if (signalTrigger > 0 && joinedRef.current && pollSignalsRef.current) {
      void pollSignalsRef.current()
    }
  }, [signalTrigger])

  // Leave voice automatically if room closes or unmounts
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
    isMuted,
    isDeafened,
    connectionStatus,
    joined,
    error,
    audioBlocked,
    isSupported,
    toggleMute,
    toggleDeafen,
    joinVoice,
    leaveVoice,
    reconnect,
    unlockAudio,
  }

  return (
    <WebRTCContext.Provider value={value}>{children}</WebRTCContext.Provider>
  )
}
