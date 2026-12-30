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
  clampDuckLevel,
  computeRmsFromTimeDomain,
  createDuckingMachineState,
  createVadChannelState,
  DEFAULT_AUDIO_DUCKING_CONFIG,
  evaluateDuckingState,
  updateVadChannel,
  type DuckingMachineState,
  type VadChannelState,
} from '../audio/audioDucking'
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
  voice_blocked?: boolean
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
  memberIds?: number[]
  initialVoiceBlocked?: boolean
  blockedUserIds?: number[]
  children: React.ReactNode
}

interface StoredVoicePrefs {
  inputVolume: number
  outputVolume: number
  selectedInputId: string
  selectedOutputId: string
  noiseSuppressionMode: NoiseSuppressionMode
  audioDuckingEnabled: boolean
  duckingLevelPercent: number
}

const VOICE_PREFS_STORAGE_KEY = 'mt_voice_prefs_v1'
const VALID_NOISE_MODES: NoiseSuppressionMode[] = [
  'auto',
  'deepfilternet3',
  'dtln',
  'browser',
  'off',
]

function loadStoredVoicePrefs(): StoredVoicePrefs {
  const defaults: StoredVoicePrefs = {
    inputVolume: 100,
    outputVolume: 100,
    selectedInputId: 'default',
    selectedOutputId: 'default',
    noiseSuppressionMode: 'auto',
    audioDuckingEnabled: true,
    duckingLevelPercent: 30,
  }
  if (typeof window === 'undefined' || !window.localStorage) {
    return defaults
  }
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<StoredVoicePrefs>
    const inputVolume =
      typeof parsed.inputVolume === 'number' && Number.isFinite(parsed.inputVolume)
        ? Math.max(0, Math.min(200, Math.round(parsed.inputVolume)))
        : defaults.inputVolume
    const outputVolume =
      typeof parsed.outputVolume === 'number' && Number.isFinite(parsed.outputVolume)
        ? Math.max(0, Math.min(100, Math.round(parsed.outputVolume)))
        : defaults.outputVolume
    const selectedInputId =
      typeof parsed.selectedInputId === 'string' && parsed.selectedInputId.length > 0
        ? parsed.selectedInputId
        : defaults.selectedInputId
    const selectedOutputId =
      typeof parsed.selectedOutputId === 'string' && parsed.selectedOutputId.length > 0
        ? parsed.selectedOutputId
        : defaults.selectedOutputId
    const noiseSuppressionMode =
      typeof parsed.noiseSuppressionMode === 'string' &&
      VALID_NOISE_MODES.includes(parsed.noiseSuppressionMode as NoiseSuppressionMode)
        ? (parsed.noiseSuppressionMode as NoiseSuppressionMode)
        : defaults.noiseSuppressionMode
    const audioDuckingEnabled =
      typeof parsed.audioDuckingEnabled === 'boolean'
        ? parsed.audioDuckingEnabled
        : defaults.audioDuckingEnabled
    const duckingLevelPercent =
      typeof parsed.duckingLevelPercent === 'number' &&
      Number.isFinite(parsed.duckingLevelPercent)
        ? Math.max(20, Math.min(50, Math.round(parsed.duckingLevelPercent)))
        : defaults.duckingLevelPercent
    return {
      inputVolume,
      outputVolume,
      selectedInputId,
      selectedOutputId,
      noiseSuppressionMode,
      audioDuckingEnabled,
      duckingLevelPercent,
    }
  } catch {
    return defaults
  }
}

function saveStoredVoicePrefs(prefs: StoredVoicePrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota / private-browsing errors
  }
}

function personalBlockStorageKey(userId: number, roomId: string): string {
  return `mt_personal_voice_blocks_v1:${userId}:${roomId}`
}

function loadPersonalVoiceBlocks(userId: number | null, roomId: string): number[] {
  if (userId === null || !roomId || typeof window === 'undefined' || !window.localStorage) {
    return []
  }
  try {
    const raw = window.localStorage.getItem(personalBlockStorageKey(userId, roomId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const unique = new Set<number>()
    for (const item of parsed) {
      const id = Number(item)
      if (Number.isInteger(id) && id > 0 && id !== userId) {
        unique.add(id)
      }
    }
    return Array.from(unique).sort((a, b) => a - b)
  } catch {
    return []
  }
}

function savePersonalVoiceBlocks(
  userId: number | null,
  roomId: string,
  ids: readonly number[],
): void {
  if (userId === null || !roomId || typeof window === 'undefined' || !window.localStorage) {
    return
  }
  try {
    const clean = Array.from(
      new Set(ids.filter((id) => Number.isInteger(id) && id > 0 && id !== userId)),
    ).sort((a, b) => a - b)
    window.localStorage.setItem(
      personalBlockStorageKey(userId, roomId),
      JSON.stringify(clean),
    )
  } catch {
    // Ignore storage quota / private-browsing errors
  }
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
  memberIds = [],
  initialVoiceBlocked = false,
  blockedUserIds = [],
  children,
}: WebRTCProviderProps) {
  const { user } = useAuth()
  const localUserId = user?.id !== undefined ? Number(user.id) : null
  const [initialPrefs] = useState<StoredVoicePrefs>(() => loadStoredVoicePrefs())

  const isSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof RTCPeerConnection !== 'undefined'

  const supportsOutputDeviceSelection =
    typeof HTMLMediaElement !== 'undefined' &&
    'setSinkId' in HTMLMediaElement.prototype

  const [participants, setParticipants] = useState<VoiceParticipant[]>([])
  const [isMuted, setIsMuted] = useState(initialVoiceBlocked)
  const [isDeafened, setIsDeafened] = useState(false)
  const [isVoiceBlocked, setIsVoiceBlocked] = useState(initialVoiceBlocked)
  const [personallyBlockedUserIds, setPersonallyBlockedUserIds] = useState<
    number[]
  >(() => loadPersonalVoiceBlocks(localUserId, roomId))
  const [micPermissionDenied, setMicPermissionDenied] = useState(false)
  const [voiceUnblockedNotice, setVoiceUnblockedNotice] = useState<
    string | null
  >(null)
  const [isConnected, setIsConnected] = useState(false)
  const [connectedPeerCount, setConnectedPeerCount] = useState(0)
  const [joined, setJoined] = useState(false)
  const [micLevel, setMicLevel] = useState(0)
  const [speakingUserIds, setSpeakingUserIds] = useState<string[]>([])
  const [isMovieDucked, setIsMovieDucked] = useState(false)
  const [duckingTargetMultiplier, setDuckingTargetMultiplier] = useState(1)
  const [audioDuckingEnabled, setAudioDuckingEnabledState] = useState(
    initialPrefs.audioDuckingEnabled,
  )
  const [duckingLevelPercent, setDuckingLevelPercentState] = useState(
    initialPrefs.duckingLevelPercent,
  )
  const [inputVolume, setInputVolumeState] = useState(initialPrefs.inputVolume)
  const [outputVolume, setOutputVolumeState] = useState(initialPrefs.outputVolume)
  const [inputDevices, setInputDevices] = useState<AudioDeviceOption[]>([])
  const [outputDevices, setOutputDevices] = useState<AudioDeviceOption[]>([])
  const [selectedInputId, setSelectedInputId] = useState(initialPrefs.selectedInputId)
  const [selectedOutputId, setSelectedOutputId] = useState(initialPrefs.selectedOutputId)
  const [noiseSuppressionMode, setNoiseSuppressionModeState] =
    useState<NoiseSuppressionMode>(initialPrefs.noiseSuppressionMode)
  const [audioDiagnostics, setAudioDiagnostics] = useState<AudioDiagnostics>({
    ...DEFAULT_AUDIO_DIAGNOSTICS,
    mode: initialPrefs.noiseSuppressionMode,
  })
  const [connectionStatus, setConnectionStatus] =
    useState<VoiceConnectionStatus>('disconnected')
  const [error, setError] = useState<string | null>(null)
  const [audioBlocked, setAudioBlocked] = useState(false)

  const rawMicStreamRef = useRef<MediaStream | null>(null)
  const denoiserSessionRef = useRef<NoiseSuppressionSession | null>(null)
  const denoiserGenerationRef = useRef(0)
  const sessionGenerationRef = useRef(0)
  const joiningRef = useRef(false)
  const delayedPeerRetryTimerRef = useRef<number | null>(null)
  const activeOutgoingStreamRef = useRef<MediaStream | null>(null)
  const pcsRef = useRef<Map<number, RTCPeerConnection>>(new Map())
  const offerSentAtRef = useRef<Map<number, number>>(new Map())
  const pendingIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map())
  const remoteAudiosRef = useRef<Map<number, AudioElementWithSink>>(new Map())
  const vadAudioContextRef = useRef<AudioContext | null>(null)
  const remoteVadAnalyzersRef = useRef<
    Map<
      number,
      {
        source: MediaStreamAudioSourceNode
        analyser: AnalyserNode
        buffer: Uint8Array<ArrayBuffer>
      }
    >
  >(new Map())
  const localVadRef = useRef<VadChannelState>(createVadChannelState())
  const remoteVadStatesRef = useRef<Map<number, VadChannelState>>(new Map())
  const duckingMachineRef = useRef<DuckingMachineState>(
    createDuckingMachineState(),
  )
  const audioDuckingEnabledRef = useRef(initialPrefs.audioDuckingEnabled)
  const duckingLevelPercentRef = useRef(initialPrefs.duckingLevelPercent)
  const blockedPeersRef = useRef<Set<number>>(new Set(blockedUserIds))
  const personallyBlockedPeersRef = useRef<Set<number>>(
    new Set(loadPersonalVoiceBlocks(localUserId, roomId)),
  )
  const isVoiceBlockedRef = useRef<boolean>(initialVoiceBlocked)
  const micPermissionDeniedRef = useRef<boolean>(false)
  const meterTimerRef = useRef<number | null>(null)
  const turnRef = useRef<TurnConfig | null>(null)
  const deafenedRef = useRef(false)
  const joinedRef = useRef(false)
  const mutedRef = useRef(initialVoiceBlocked)
  const inputVolumeRef = useRef(initialPrefs.inputVolume / 100)
  const outputVolumeRef = useRef(initialPrefs.outputVolume / 100)
  const selectedInputIdRef = useRef(initialPrefs.selectedInputId)
  const selectedOutputIdRef = useRef(initialPrefs.selectedOutputId)
  const noiseModeRef = useRef<NoiseSuppressionMode>(initialPrefs.noiseSuppressionMode)
  const pollingInFlightRef = useRef(false)
  const pollAgainRef = useRef(false)
  const pollSignalsRef = useRef<(() => Promise<void>) | null>(null)
  const refreshPeersRef = useRef<(() => Promise<void>) | null>(null)
  const joinVoiceRef = useRef<(() => Promise<void>) | null>(null)
  const initDenoiserRef = useRef<
    ((rawStream: MediaStream, mode: NoiseSuppressionMode) => Promise<void>) | null
  >(null)
  const initiateOfferRef = useRef<
    ((peerId: number, forceReset?: boolean) => Promise<void>) | null
  >(null)

  const persistCurrentPrefs = useCallback(() => {
    saveStoredVoicePrefs({
      inputVolume: Math.round(inputVolumeRef.current * 100),
      outputVolume: Math.round(outputVolumeRef.current * 100),
      selectedInputId: selectedInputIdRef.current,
      selectedOutputId: selectedOutputIdRef.current,
      noiseSuppressionMode: noiseModeRef.current,
      audioDuckingEnabled: audioDuckingEnabledRef.current,
      duckingLevelPercent: duckingLevelPercentRef.current,
    })
  }, [])

  const syncDuckingState = useCallback(
    (nowMs = Date.now()) => {
      const speakers: string[] = []
      if (
        localUserId !== null &&
        joinedRef.current &&
        !mutedRef.current &&
        !isVoiceBlockedRef.current &&
        !micPermissionDeniedRef.current &&
        localVadRef.current.speaking
      ) {
        speakers.push(String(localUserId))
      }

      remoteVadStatesRef.current.forEach((state, peerId) => {
        if (
          state.speaking &&
          !blockedPeersRef.current.has(peerId) &&
          !personallyBlockedPeersRef.current.has(peerId) &&
          !deafenedRef.current &&
          pcsRef.current.has(peerId)
        ) {
          speakers.push(String(peerId))
        }
      })

      const prev = duckingMachineRef.current
      const next = evaluateDuckingState(
        prev,
        speakers,
        {
          ...DEFAULT_AUDIO_DUCKING_CONFIG,
          enabled: audioDuckingEnabledRef.current,
          duckLevel: clampDuckLevel(duckingLevelPercentRef.current / 100),
        },
        nowMs,
      )
      duckingMachineRef.current = next

      const speakersChanged =
        prev.activeSpeakers.length !== next.activeSpeakers.length ||
        prev.activeSpeakers.some((id, idx) => id !== next.activeSpeakers[idx])

      if (speakersChanged) {
        setSpeakingUserIds(next.activeSpeakers)
        const speakingSet = new Set(next.activeSpeakers)
        setParticipants((list) =>
          list.map((p) => {
            const nextSpeaking = speakingSet.has(p.id)
            return p.speaking === nextSpeaking
              ? p
              : { ...p, speaking: nextSpeaking }
          }),
        )
      }
      if (prev.isDucked !== next.isDucked) {
        setIsMovieDucked(next.isDucked)
      }
      if (prev.targetMultiplier !== next.targetMultiplier) {
        setDuckingTargetMultiplier(next.targetMultiplier)
      }
    },
    [localUserId],
  )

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
    localVadRef.current = createVadChannelState()
    setMicLevel(0)
  }, [])

  const startMeterFromAnalyser = useCallback(
    (analyser: AnalyserNode | null) => {
      stopMeter()
      if (!analyser) return

      const data = new Uint8Array(analyser.frequencyBinCount)
      meterTimerRef.current = window.setInterval(() => {
        const nowMs = Date.now()
        const canSpeak =
          joinedRef.current &&
          !mutedRef.current &&
          !isVoiceBlockedRef.current &&
          !micPermissionDeniedRef.current
        if (!canSpeak) {
          localVadRef.current = updateVadChannel(
            localVadRef.current,
            0,
            nowMs,
            false,
          )
          setMicLevel(0)
          return
        }
        analyser.getByteTimeDomainData(data)
        const rms = computeRmsFromTimeDomain(data)
        localVadRef.current = updateVadChannel(
          localVadRef.current,
          rms,
          nowMs,
          true,
        )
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

  const stopLocalMicrophone = useCallback(() => {
    disposeDenoiser()
    activeOutgoingStreamRef.current = null
    if (rawMicStreamRef.current) {
      rawMicStreamRef.current.getTracks().forEach((t) => t.stop())
      rawMicStreamRef.current = null
    }
  }, [disposeDenoiser])

  const replaceOutgoingAudioTrackOnPeers = useCallback(
    async (track: MediaStreamTrack | null | undefined) => {
      const effectiveTrack = isVoiceBlockedRef.current ? null : (track ?? null)
      if (effectiveTrack) {
        effectiveTrack.enabled = !mutedRef.current
      }
      await Promise.all(
        Array.from(pcsRef.current.values()).map(async (pc) => {
          const sender = pc
            .getSenders()
            .find((s) => s.track?.kind === 'audio' || s.track === null)
          if (sender && typeof sender.replaceTrack === 'function') {
            await sender.replaceTrack(effectiveTrack).catch(() => {})
          }
        }),
      )
    },
    [],
  )

  const initDenoiserForStream = useCallback(
    async (rawStream: MediaStream, mode: NoiseSuppressionMode) => {
      if (isVoiceBlockedRef.current) return

      const generation = denoiserGenerationRef.current + 1
      denoiserGenerationRef.current = generation

      stopMeter()
      if (denoiserSessionRef.current) {
        denoiserSessionRef.current.dispose()
        denoiserSessionRef.current = null
      }

      const rawTrack = rawStream.getAudioTracks()[0]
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
          if (
            denoiserGenerationRef.current === generation &&
            noiseModeRef.current === 'auto' &&
            joinedRef.current &&
            !isVoiceBlockedRef.current &&
            rawMicStreamRef.current
          ) {
            void initDenoiserRef.current?.(rawMicStreamRef.current, 'dtln')
          }
        },
      })

      if (
        denoiserGenerationRef.current !== generation ||
        !joinedRef.current ||
        isVoiceBlockedRef.current
      ) {
        session.dispose()
        return
      }

      denoiserSessionRef.current = session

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
        track.enabled = !mutedRef.current && !isVoiceBlockedRef.current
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

  const attachRemoteVadAnalyser = useCallback(
    (peerId: number, remoteStream: MediaStream) => {
      const existing = remoteVadAnalyzersRef.current.get(peerId)
      if (existing) {
        try {
          existing.source.disconnect()
        } catch {}
        remoteVadAnalyzersRef.current.delete(peerId)
      }

      if (typeof window === 'undefined') return
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      if (!AudioCtx) return

      try {
        let ctx = vadAudioContextRef.current
        if (!ctx || ctx.state === 'closed') {
          ctx = new AudioCtx()
          vadAudioContextRef.current = ctx
        }
        if (
          typeof ctx.createMediaStreamSource !== 'function' ||
          typeof ctx.createAnalyser !== 'function'
        ) {
          return
        }
        // Read-only tap: connect source -> analyser ONLY (never to destination)
        // so voice playback volume and routing stay untouched.
        const source = ctx.createMediaStreamSource(remoteStream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        source.connect(analyser)
        remoteVadAnalyzersRef.current.set(peerId, {
          source,
          analyser,
          buffer: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
        })
      } catch {
        // Fallback to WebRTC inbound-rtp audioLevel stats
      }
    },
    [],
  )

  const removeRemoteAudio = useCallback((peerId: number) => {
    const vadNode = remoteVadAnalyzersRef.current.get(peerId)
    if (vadNode) {
      try {
        vadNode.source.disconnect()
      } catch {}
      remoteVadAnalyzersRef.current.delete(peerId)
    }
    remoteVadStatesRef.current.delete(peerId)

    const audio = remoteAudiosRef.current.get(peerId)
    if (audio) {
      audio.muted = true
      audio.pause()
      audio.srcObject = null
      audio.remove()
      remoteAudiosRef.current.delete(peerId)
    }
  }, [])

  const cleanupPeer = useCallback(
    (peerId: number) => {
      const pc = pcsRef.current.get(peerId)
      if (pc) {
        try {
          pc.close()
        } catch {}
        pcsRef.current.delete(peerId)
      }
      offerSentAtRef.current.delete(peerId)
      pendingIceRef.current.delete(peerId)
      removeRemoteAudio(peerId)
    },
    [removeRemoteAudio],
  )

  const cleanupAll = useCallback(() => {
    sessionGenerationRef.current += 1
    joiningRef.current = false
    if (delayedPeerRetryTimerRef.current !== null) {
      window.clearTimeout(delayedPeerRetryTimerRef.current)
      delayedPeerRetryTimerRef.current = null
    }
    stopLocalMicrophone()
    pcsRef.current.forEach((pc) => {
      try {
        pc.close()
      } catch {}
    })
    pcsRef.current.clear()
    offerSentAtRef.current.clear()
    pendingIceRef.current.clear()

    remoteVadAnalyzersRef.current.forEach((node) => {
      try {
        node.source.disconnect()
      } catch {}
    })
    remoteVadAnalyzersRef.current.clear()
    remoteVadStatesRef.current.clear()
    localVadRef.current = createVadChannelState()
    duckingMachineRef.current = createDuckingMachineState()
    if (vadAudioContextRef.current) {
      void vadAudioContextRef.current.close().catch(() => {})
      vadAudioContextRef.current = null
    }

    remoteAudiosRef.current.forEach((audio) => {
      audio.muted = true
      audio.pause()
      audio.srcObject = null
      audio.remove()
    })
    remoteAudiosRef.current.clear()

    pollingInFlightRef.current = false
    pollAgainRef.current = false
    joinedRef.current = false
    micPermissionDeniedRef.current = false
    setJoined(false)
    setIsConnected(false)
    setConnectedPeerCount(0)
    setSpeakingUserIds([])
    setIsMovieDucked(false)
    setDuckingTargetMultiplier(1)
    setIsMuted(isVoiceBlockedRef.current)
    setIsDeafened(false)
    setMicPermissionDenied(false)
    setAudioBlocked(false)
    setConnectionStatus('disconnected')
    setParticipants([])
    setAudioDiagnostics({
      ...DEFAULT_AUDIO_DIAGNOSTICS,
      mode: noiseModeRef.current,
    })
  }, [stopLocalMicrophone])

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
      prev.map((p) => {
        const pid = Number(p.id)
        return {
          ...p,
          connected: p.isSelf || connectedIds.has(pid),
          voiceBlocked: p.isSelf
            ? isVoiceBlockedRef.current
            : blockedPeersRef.current.has(pid),
          personallyBlocked:
            !p.isSelf && personallyBlockedPeersRef.current.has(pid),
        }
      }),
    )
    if (joinedRef.current) {
      setIsConnected(connectedIds.size > 0)
      setConnectionStatus(connectedIds.size > 0 ? 'connected' : 'connecting')
    }
  }, [])

  /**
   * Apply authoritative server voice-block state changes immediately to
   * both the blocked user and all other participants' existing peer connections.
   */
  const setPeerAudioDirectionInPlace = useCallback(
    (pc: RTCPeerConnection, direction: RTCRtpTransceiverDirection) => {
      if (typeof pc.getTransceivers !== 'function') return
      try {
        for (const transceiver of pc.getTransceivers()) {
          const kind =
            transceiver.sender?.track?.kind ??
            transceiver.receiver?.track?.kind
          if (kind === 'audio') {
            transceiver.direction = direction
          }
        }
      } catch {
        // Ignore on browsers without transceiver direction mutation
      }
    },
    [],
  )

  const applyVoiceModerationState = useCallback(
    (nextBlockedSet: Set<number>, selfBlocked: boolean) => {
      const prevSelfBlocked = isVoiceBlockedRef.current
      const prevBlockedSet = blockedPeersRef.current

      blockedPeersRef.current = nextBlockedSet
      isVoiceBlockedRef.current = selfBlocked
      setIsVoiceBlocked(selfBlocked)

      // 1. Self became blocked: kill ONLY microphone input in-place.
      // NEVER destroy existing peer connections or incoming <audio> elements so
      // the blocked member keeps hearing everyone automatically without clicking anything.
      if (selfBlocked && !prevSelfBlocked) {
        setVoiceUnblockedNotice(null)
        mutedRef.current = true
        setIsMuted(true)
        stopLocalMicrophone()

        if (joinedRef.current) {
          void replaceOutgoingAudioTrackOnPeers(null)
          pcsRef.current.forEach((pc, pid) => {
            setPeerAudioDirectionInPlace(pc, 'recvonly')
            // Only renegotiate in-place without tearing down the connection/audio element
            if (localUserId !== null && localUserId > pid) {
              void initiateOfferRef.current?.(pid, false)
            }
          })
        }
      }

      // 2. Self became unblocked: keep microphone MUTED (do NOT auto-unmute!) and let user unmute manually
      if (!selfBlocked && prevSelfBlocked) {
        mutedRef.current = true
        setIsMuted(true)
        setVoiceUnblockedNotice(
          'The room owner re-enabled your microphone. Click Unmute when you are ready to talk.',
        )
      }

      // 3. Other peers changed moderation state (receiver-side enforcement on existing connections)
      if (joinedRef.current) {
        const allAffected = new Set<number>([
          ...prevBlockedSet,
          ...nextBlockedSet,
        ])
        allAffected.forEach((pid) => {
          if (localUserId !== null && pid === localUserId) return
          const wasBlocked = prevBlockedSet.has(pid)
          const nowBlocked = nextBlockedSet.has(pid)
          if (wasBlocked === nowBlocked) return

          const pc = pcsRef.current.get(pid)
          if (nowBlocked) {
            // Immediately drop & silence any inbound audio from newly blocked peer
            removeRemoteAudio(pid)
            // Switch existing connection in-place to sendonly so blocked peer still hears us seamlessly
            if (pc) {
              setPeerAudioDirectionInPlace(pc, 'sendonly')
              void initiateOfferRef.current?.(pid, false)
            }
          } else {
            // Peer unblocked: switch transceiver back to sendrecv in-place so we hear them once they unmute
            if (pc) {
              setPeerAudioDirectionInPlace(pc, 'sendrecv')
              if (localUserId !== null && localUserId > pid) {
                void initiateOfferRef.current?.(pid, false)
              }
            }
          }
        })
      }

      syncConnectionSummary()
    },
    [
      localUserId,
      removeRemoteAudio,
      replaceOutgoingAudioTrackOnPeers,
      setPeerAudioDirectionInPlace,
      stopLocalMicrophone,
      syncConnectionSummary,
    ],
  )

  // Synchronize external moderation state from WatchRoom (room payload + Reverb VoiceModerationUpdated)
  const blockedIdsKey = blockedUserIds
    .map(Number)
    .sort((a, b) => a - b)
    .join(',')

  useEffect(() => {
    let cancelled = false
    const nextSet = new Set<number>(
      blockedIdsKey ? blockedIdsKey.split(',').map(Number) : [],
    )
    const selfBlocked =
      Boolean(initialVoiceBlocked) ||
      (localUserId !== null && nextSet.has(localUserId))
    if (selfBlocked && localUserId !== null) {
      nextSet.add(localUserId)
    }
    queueMicrotask(() => {
      if (!cancelled) {
        applyVoiceModerationState(nextSet, selfBlocked)
      }
    })
    return () => {
      cancelled = true
    }
  }, [applyVoiceModerationState, blockedIdsKey, initialVoiceBlocked, localUserId])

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

      const selfBlocked = isVoiceBlockedRef.current
      const peerBlocked = blockedPeersRef.current.has(peerId)
      const stream = selfBlocked
        ? null
        : (activeOutgoingStreamRef.current ?? rawMicStreamRef.current)

      if (!selfBlocked && !stream && !joinedRef.current) return null

      const pc = new RTCPeerConnection({
        iceServers: buildIceServers(turnRef.current),
      })
      pcsRef.current.set(peerId, pc)

      if (selfBlocked || !stream) {
        // Blocked member stays connected in receive-only mode (hears others, sends nothing)
        if (typeof pc.addTransceiver === 'function') {
          pc.addTransceiver('audio', { direction: 'recvonly' })
        }
      } else if (peerBlocked) {
        // Honest peer connecting to a blocked member: sendonly (blocked member hears us, cannot send back)
        const track = stream.getAudioTracks()[0]
        if (track && typeof pc.addTransceiver === 'function') {
          pc.addTransceiver(track, {
            direction: 'sendonly',
            streams: [stream],
          })
        } else {
          for (const t of stream.getTracks()) {
            pc.addTrack(t, stream)
          }
        }
      } else {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream)
        }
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
        // Receiver-side enforcement: never play audio from a voice-blocked peer
        if (blockedPeersRef.current.has(peerId)) {
          event.track.enabled = false
          removeRemoteAudio(peerId)
          syncConnectionSummary()
          return
        }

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
        const isPersonalBlocked = personallyBlockedPeersRef.current.has(peerId)
        if (isPersonalBlocked) {
          event.track.enabled = false
          remoteStream.getAudioTracks().forEach((t) => {
            t.enabled = false
          })
        }
        audio.srcObject = remoteStream
        audio.muted = deafenedRef.current || isPersonalBlocked
        audio.volume = outputVolumeRef.current
        attachRemoteVadAnalyser(peerId, remoteStream)

        if (
          selectedOutputIdRef.current &&
          selectedOutputIdRef.current !== 'default' &&
          typeof audio.setSinkId === 'function'
        ) {
          void audio.setSinkId(selectedOutputIdRef.current).catch(() => {})
        }

        const playPromise = audio.play()
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise
            .then(() => {
              setAudioBlocked(false)
            })
            .catch((err: unknown) => {
              const name = err instanceof DOMException ? err.name : ''
              // Ignore transient AbortError when streams update during renegotiation
              if (name === 'AbortError') return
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
    [
      attachRemoteVadAnalyser,
      cleanupPeer,
      removeRemoteAudio,
      sendSignal,
      syncConnectionSummary,
    ],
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
        const peerBlocked = blockedPeersRef.current.has(peerId)
        const offer = await pc.createOffer({
          offerToReceiveAudio: !peerBlocked,
        })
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

  useEffect(() => {
    initiateOfferRef.current = initiateOfferToPeer
  }, [initiateOfferToPeer])

  const refreshPeersAndConnect = useCallback(async () => {
    if (!roomId || !joinedRef.current || localUserId === null) return

    try {
      const res = await request<VoicePeersResponse>(`/rooms/${roomId}/voice/peers`)
      if (res.data?.turn) {
        turnRef.current = res.data.turn
      }

      const rawPeers = res.data?.peers ?? []
      const activeIds = new Set(rawPeers.map((p) => Number(p.id)))

      // Sync authoritative server voice_blocked flags from /voice/peers
      const serverBlockedSet = new Set<number>()
      let serverSelfBlocked = false
      for (const peer of rawPeers) {
        const pid = Number(peer.id)
        if (peer.voice_blocked) {
          serverBlockedSet.add(pid)
          if (pid === localUserId) {
            serverSelfBlocked = true
          }
        }
      }
      applyVoiceModerationState(serverBlockedSet, serverSelfBlocked)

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
            voiceBlocked: Boolean(peer.voice_blocked),
            personallyBlocked:
              pid !== localUserId && personallyBlockedPeersRef.current.has(pid),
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
  }, [
    applyVoiceModerationState,
    cleanupPeer,
    initiateOfferToPeer,
    localUserId,
    roomId,
    syncConnectionSummary,
  ])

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

            const canReuseInPlace =
              Boolean(existing) &&
              existing?.signalingState === 'stable' &&
              existing?.connectionState !== 'closed' &&
              existing?.connectionState !== 'failed'

            if (existing && !canReuseInPlace) {
              cleanupPeer(fromId)
            }

            const pc = canReuseInPlace ? existing! : getOrCreatePeer(fromId)
            if (!pc) continue

            try {
              await pc.setRemoteDescription({
                type: 'offer',
                sdp: normalizeSdp(msg.data.sdp),
              })
              if (isVoiceBlockedRef.current) {
                setPeerAudioDirectionInPlace(pc, 'recvonly')
              } else if (blockedPeersRef.current.has(fromId)) {
                setPeerAudioDirectionInPlace(pc, 'sendonly')
              }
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
  }, [
    cleanupPeer,
    getOrCreatePeer,
    localUserId,
    roomId,
    sendSignal,
    setPeerAudioDirectionInPlace,
  ])

  useEffect(() => {
    pollSignalsRef.current = pollSignals
  }, [pollSignals])

  useEffect(() => {
    refreshPeersRef.current = refreshPeersAndConnect
  }, [refreshPeersAndConnect])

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
    if (joiningRef.current || joinedRef.current) return

    setError(null)

    if (!isSupported) {
      setConnectionStatus('error')
      setError(
        'Voice chat requires a secure HTTPS browser with microphone access.',
      )
      return
    }

    joiningRef.current = true
    const sessionGen = sessionGenerationRef.current + 1
    sessionGenerationRef.current = sessionGen
    setConnectionStatus('connecting')

    try {
      const currentMode = noiseModeRef.current

      if (isVoiceBlockedRef.current) {
        // Blocked member automatically joins in receive-only mode: hears others, transmits zero mic audio
        stopLocalMicrophone()
        micPermissionDeniedRef.current = false
        setMicPermissionDenied(false)
        mutedRef.current = true
        setIsMuted(true)
      } else {
        try {
          const rawStream = await captureMicStream(
            selectedInputIdRef.current,
            currentMode,
          )
          // Abort cleanly if component unmounted or room changed while awaiting permission
          if (sessionGenerationRef.current !== sessionGen) {
            rawStream.getTracks().forEach((t) => t.stop())
            return
          }
          if (isVoiceBlockedRef.current) {
            rawStream.getTracks().forEach((t) => t.stop())
            stopLocalMicrophone()
            mutedRef.current = true
            setIsMuted(true)
          } else {
            rawMicStreamRef.current = rawStream
            activeOutgoingStreamRef.current = rawStream
            micPermissionDeniedRef.current = false
            setMicPermissionDenied(false)
            mutedRef.current = false
            setIsMuted(false)
          }
        } catch (micErr) {
          if (sessionGenerationRef.current !== sessionGen) {
            return
          }
          const domName = micErr instanceof DOMException ? micErr.name : ''
          stopLocalMicrophone()
          mutedRef.current = true
          setIsMuted(true)

          if (
            domName === 'NotAllowedError' ||
            domName === 'PermissionDeniedError'
          ) {
            micPermissionDeniedRef.current = true
            setMicPermissionDenied(true)
            setError(
              'Microphone permission was denied. You can still hear others — allow mic access and click Retry microphone.',
            )
          } else if (domName === 'NotFoundError') {
            micPermissionDeniedRef.current = true
            setMicPermissionDenied(true)
            setError(
              'No microphone was found on this device. You can still hear others in listen-only mode.',
            )
          } else {
            micPermissionDeniedRef.current = true
            setMicPermissionDenied(true)
            setError(
              'Could not access microphone. You can still hear others — check mic settings and retry.',
            )
          }
        }
      }

      if (sessionGenerationRef.current !== sessionGen) {
        stopLocalMicrophone()
        return
      }

      joinedRef.current = true
      setJoined(true)
      setIsDeafened(false)
      setIsConnected(false)
      setConnectedPeerCount(0)
      setConnectionStatus('connecting')

      void refreshAudioDevices()

      if (!isVoiceBlockedRef.current && rawMicStreamRef.current) {
        void initDenoiserForStream(rawMicStreamRef.current, currentMode)
      }

      await refreshPeersAndConnect()
      if (sessionGenerationRef.current !== sessionGen) return
      await pollSignals()
      if (sessionGenerationRef.current !== sessionGen) return

      if (delayedPeerRetryTimerRef.current !== null) {
        window.clearTimeout(delayedPeerRetryTimerRef.current)
      }
      delayedPeerRetryTimerRef.current = window.setTimeout(() => {
        delayedPeerRetryTimerRef.current = null
        if (
          !joinedRef.current ||
          localUserId === null ||
          sessionGenerationRef.current !== sessionGen
        ) {
          return
        }
        void refreshPeersRef.current?.()
      }, 1500)
    } catch (err) {
      if (sessionGenerationRef.current !== sessionGen) return
      cleanupAll()
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not start voice chat. Make sure you are on HTTPS or localhost.',
      )
      setConnectionStatus('error')
    } finally {
      if (sessionGenerationRef.current === sessionGen) {
        joiningRef.current = false
      }
    }
  }, [
    captureMicStream,
    cleanupAll,
    initDenoiserForStream,
    isClosed,
    isSupported,
    localUserId,
    pollSignals,
    refreshAudioDevices,
    refreshPeersAndConnect,
    roomId,
    stopLocalMicrophone,
  ])

  useEffect(() => {
    joinVoiceRef.current = joinVoice
  }, [joinVoice])

  const retryMicrophone = useCallback(async () => {
    if (isVoiceBlockedRef.current) {
      mutedRef.current = true
      setIsMuted(true)
      return
    }

    if (!joinedRef.current) {
      await joinVoice()
      return
    }

    if (!isSupported) {
      setError('Voice chat requires a secure HTTPS browser with microphone access.')
      return
    }

    setError(null)
    try {
      const currentMode = noiseModeRef.current
      const rawStream = await captureMicStream(
        selectedInputIdRef.current,
        currentMode,
      )
      if (isVoiceBlockedRef.current || !joinedRef.current) {
        rawStream.getTracks().forEach((t) => t.stop())
        return
      }

      stopLocalMicrophone()
      rawMicStreamRef.current = rawStream
      activeOutgoingStreamRef.current = rawStream
      micPermissionDeniedRef.current = false
      setMicPermissionDenied(false)
      mutedRef.current = false
      setIsMuted(false)

      void refreshAudioDevices()
      void initDenoiserForStream(rawStream, currentMode)

      // Renegotiate peers from recvonly to sendrecv in-place (keeps incoming audio uninterrupted)
      const audioTrack = rawStream.getAudioTracks()[0]
      for (const [pid, pc] of pcsRef.current.entries()) {
        setPeerAudioDirectionInPlace(
          pc,
          blockedPeersRef.current.has(pid) ? 'sendonly' : 'sendrecv',
        )
        const sender = pc
          .getSenders()
          .find((s) => s.track?.kind === 'audio' || s.track === null)
        if (sender && typeof sender.replaceTrack === 'function' && audioTrack) {
          await sender.replaceTrack(audioTrack).catch(() => {})
        } else if (audioTrack) {
          pc.addTrack(audioTrack, rawStream)
        }
        void initiateOfferToPeer(pid, false)
      }
    } catch (err) {
      const domName = err instanceof DOMException ? err.name : ''
      micPermissionDeniedRef.current = true
      setMicPermissionDenied(true)
      mutedRef.current = true
      setIsMuted(true)
      if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
        setError(
          'Microphone permission is still blocked. Enable microphone access in your browser site settings and retry.',
        )
      } else if (domName === 'NotFoundError') {
        setError('No microphone was found on this device.')
      } else {
        setError('Could not access microphone. Check your device settings and retry.')
      }
    }
  }, [
    captureMicStream,
    initDenoiserForStream,
    initiateOfferToPeer,
    isSupported,
    joinVoice,
    refreshAudioDevices,
    setPeerAudioDirectionInPlace,
    stopLocalMicrophone,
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
    // Blocked members cannot unmute
    if (isVoiceBlockedRef.current) {
      mutedRef.current = true
      setIsMuted(true)
      return
    }

    // If mic permission was previously denied and user clicks unmute, retry mic access
    if (micPermissionDeniedRef.current && !rawMicStreamRef.current) {
      void retryMicrophone()
      return
    }

    const nextMuted = !mutedRef.current
    mutedRef.current = nextMuted
    setIsMuted(nextMuted)
    if (!nextMuted) {
      setVoiceUnblockedNotice(null)
    }

    // If user was previously blocked (so mic was stopped) and now manually unmutes after being unblocked:
    if (!nextMuted && joinedRef.current && !rawMicStreamRef.current && isSupported) {
      void (async () => {
        try {
          const rawStream = await captureMicStream(
            selectedInputIdRef.current,
            noiseModeRef.current,
          )
          if (isVoiceBlockedRef.current || !joinedRef.current) {
            rawStream.getTracks().forEach((t) => t.stop())
            return
          }
          rawMicStreamRef.current = rawStream
          activeOutgoingStreamRef.current = rawStream
          micPermissionDeniedRef.current = false
          setMicPermissionDenied(false)
          void initDenoiserForStream(rawStream, noiseModeRef.current)

          // Renegotiate peers from recvonly back to sendrecv in-place
          const audioTrack = rawStream.getAudioTracks()[0]
          for (const [pid, pc] of pcsRef.current.entries()) {
            setPeerAudioDirectionInPlace(
              pc,
              blockedPeersRef.current.has(pid) ? 'sendonly' : 'sendrecv',
            )
            const sender = pc
              .getSenders()
              .find((s) => s.track?.kind === 'audio' || s.track === null)
            if (sender && typeof sender.replaceTrack === 'function' && audioTrack) {
              await sender.replaceTrack(audioTrack).catch(() => {})
            } else if (audioTrack) {
              pc.addTrack(audioTrack, rawStream)
            }
            void initiateOfferToPeer(pid, false)
          }
        } catch {
          mutedRef.current = true
          setIsMuted(true)
          micPermissionDeniedRef.current = true
          setMicPermissionDenied(true)
          setError('Could not access microphone to unmute.')
        }
      })()
      return
    }

    activeOutgoingStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted
    })
    rawMicStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted
    })
    denoiserSessionRef.current?.outputStream
      .getAudioTracks()
      .forEach((track) => {
        track.enabled = !nextMuted
      })
  }, [
    captureMicStream,
    initDenoiserForStream,
    initiateOfferToPeer,
    isSupported,
    retryMicrophone,
    setPeerAudioDirectionInPlace,
  ])

  const toggleDeafen = useCallback(() => {
    setIsDeafened((prev) => {
      const next = !prev
      deafenedRef.current = next
      remoteAudiosRef.current.forEach((audio, peerId) => {
        audio.muted = next || personallyBlockedPeersRef.current.has(peerId)
      })
      return next
    })
  }, [])

  const applyPersonalBlockToIncomingPeer = useCallback(
    (peerId: number, blocked: boolean) => {
      // Never touch the peer's outgoing mic, signaling, or connection — filter ONLY incoming audio on this device
      const audio = remoteAudiosRef.current.get(peerId)
      const pc = pcsRef.current.get(peerId)
      const effectiveBlocked = blocked || blockedPeersRef.current.has(peerId)

      if (pc && typeof pc.getReceivers === 'function') {
        for (const receiver of pc.getReceivers()) {
          if (receiver.track && receiver.track.kind === 'audio') {
            receiver.track.enabled = !effectiveBlocked
          }
        }
      }

      if (audio) {
        const src = audio.srcObject as MediaStream | null
        if (src && typeof src.getAudioTracks === 'function') {
          src.getAudioTracks().forEach((track) => {
            track.enabled = !effectiveBlocked
          })
        }
        audio.muted = deafenedRef.current || effectiveBlocked
        if (!effectiveBlocked) {
          audio.volume = outputVolumeRef.current
          if (audio.paused) {
            void audio.play().catch(() => {})
          }
        }
      }

      if (effectiveBlocked) {
        remoteVadStatesRef.current.set(peerId, createVadChannelState())
      }
      syncDuckingState()
    },
    [syncDuckingState],
  )

  const blockVoiceForMe = useCallback(
    (userId: number) => {
      const targetId = Number(userId)
      if (
        !Number.isInteger(targetId) ||
        targetId <= 0 ||
        (localUserId !== null && targetId === localUserId)
      ) {
        return
      }
      if (!personallyBlockedPeersRef.current.has(targetId)) {
        personallyBlockedPeersRef.current.add(targetId)
        const nextIds = Array.from(personallyBlockedPeersRef.current).sort(
          (a, b) => a - b,
        )
        savePersonalVoiceBlocks(localUserId, roomId, nextIds)
        setPersonallyBlockedUserIds(nextIds)
      }
      applyPersonalBlockToIncomingPeer(targetId, true)
      syncConnectionSummary()
    },
    [
      applyPersonalBlockToIncomingPeer,
      localUserId,
      roomId,
      syncConnectionSummary,
    ],
  )

  const unblockVoiceForMe = useCallback(
    (userId: number) => {
      const targetId = Number(userId)
      if (personallyBlockedPeersRef.current.delete(targetId)) {
        const nextIds = Array.from(personallyBlockedPeersRef.current).sort(
          (a, b) => a - b,
        )
        savePersonalVoiceBlocks(localUserId, roomId, nextIds)
        setPersonallyBlockedUserIds(nextIds)
      }
      applyPersonalBlockToIncomingPeer(targetId, false)
      syncConnectionSummary()
    },
    [
      applyPersonalBlockToIncomingPeer,
      localUserId,
      roomId,
      syncConnectionSummary,
    ],
  )

  const isPersonallyBlocked = useCallback(
    (userId: number) => personallyBlockedUserIds.includes(Number(userId)),
    [personallyBlockedUserIds],
  )

  // Hydrate per-user, per-room personal blocked voice preferences when user or room changes
  useEffect(() => {
    let cancelled = false
    const stored = loadPersonalVoiceBlocks(localUserId, roomId)
    personallyBlockedPeersRef.current = new Set(stored)
    queueMicrotask(() => {
      if (cancelled) return
      setPersonallyBlockedUserIds(stored)
      remoteAudiosRef.current.forEach((_audio, peerId) => {
        applyPersonalBlockToIncomingPeer(
          peerId,
          personallyBlockedPeersRef.current.has(peerId),
        )
      })
      syncConnectionSummary()
    })
    return () => {
      cancelled = true
    }
  }, [
    applyPersonalBlockToIncomingPeer,
    localUserId,
    roomId,
    syncConnectionSummary,
  ])

  const setInputVolume = useCallback(
    (volumePercent: number) => {
      const clamped = Math.max(0, Math.min(200, Math.round(volumePercent)))
      const gainValue = clamped / 100
      inputVolumeRef.current = gainValue
      setInputVolumeState(clamped)
      persistCurrentPrefs()

      if (isVoiceBlockedRef.current) return

      const session = denoiserSessionRef.current
      if (!session) return

      session.setInputGain(gainValue)

      if (
        (session.activeEngine === 'browser' || session.activeEngine === 'off') &&
        Math.abs(gainValue - 1) > 0.01 &&
        session.outputStream === rawMicStreamRef.current &&
        rawMicStreamRef.current
      ) {
        void initDenoiserForStream(rawMicStreamRef.current, noiseModeRef.current)
      }
    },
    [initDenoiserForStream, persistCurrentPrefs],
  )

  const setOutputVolume = useCallback(
    (volumePercent: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)))
      const normalized = clamped / 100
      outputVolumeRef.current = normalized
      setOutputVolumeState(clamped)
      persistCurrentPrefs()

      remoteAudiosRef.current.forEach((audio) => {
        audio.volume = normalized
      })
    },
    [persistCurrentPrefs],
  )

  const setNoiseSuppressionMode = useCallback(
    async (mode: NoiseSuppressionMode) => {
      noiseModeRef.current = mode
      setNoiseSuppressionModeState(mode)
      setAudioDiagnostics((prev) => ({ ...prev, mode }))
      persistCurrentPrefs()

      if (!joinedRef.current || !rawMicStreamRef.current || isVoiceBlockedRef.current) {
        return
      }

      await initDenoiserForStream(rawMicStreamRef.current, mode)
    },
    [initDenoiserForStream, persistCurrentPrefs],
  )

  const selectInputDevice = useCallback(
    async (deviceId: string) => {
      selectedInputIdRef.current = deviceId
      setSelectedInputId(deviceId)
      persistCurrentPrefs()

      // Persist chosen device, but NEVER activate or transmit mic audio while voice-blocked
      // or before manually unmuting after an unblock.
      if (
        !joinedRef.current ||
        !isSupported ||
        isVoiceBlockedRef.current ||
        (!rawMicStreamRef.current && mutedRef.current)
      ) {
        return
      }

      try {
        const newRawStream = await captureMicStream(
          deviceId,
          noiseModeRef.current,
        )
        newRawStream.getAudioTracks().forEach((track) => {
          track.enabled = !mutedRef.current
        })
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
      persistCurrentPrefs,
      replaceOutgoingAudioTrackOnPeers,
    ],
  )

  const selectOutputDevice = useCallback(
    async (deviceId: string) => {
      selectedOutputIdRef.current = deviceId
      setSelectedOutputId(deviceId)
      persistCurrentPrefs()

      await Promise.all(
        Array.from(remoteAudiosRef.current.values()).map(async (audio) => {
          if (typeof audio.setSinkId === 'function') {
            await audio.setSinkId(deviceId).catch(() => {})
          }
        }),
      )
    },
    [persistCurrentPrefs],
  )

  const setAudioDuckingEnabled = useCallback(
    (enabled: boolean) => {
      audioDuckingEnabledRef.current = enabled
      setAudioDuckingEnabledState(enabled)
      persistCurrentPrefs()
      syncDuckingState()
    },
    [persistCurrentPrefs, syncDuckingState],
  )

  const setDuckingLevelPercent = useCallback(
    (percent: number) => {
      const clamped = Math.max(20, Math.min(50, Math.round(percent)))
      duckingLevelPercentRef.current = clamped
      setDuckingLevelPercentState(clamped)
      persistCurrentPrefs()
      syncDuckingState()
    },
    [persistCurrentPrefs, syncDuckingState],
  )

  const unlockAudio = useCallback(async () => {
    const ctx = denoiserSessionRef.current?.audioContext
    if (ctx && ctx.state === 'suspended') {
      await ctx.resume().catch(() => {})
    }
    const vadCtx = vadAudioContextRef.current
    if (vadCtx && vadCtx.state === 'suspended') {
      await vadCtx.resume().catch(() => {})
    }
    let stillBlocked = false
    for (const [peerId, audio] of remoteAudiosRef.current.entries()) {
      audio.muted =
        deafenedRef.current || personallyBlockedPeersRef.current.has(peerId)
      audio.volume = outputVolumeRef.current
      try {
        await audio.play()
      } catch {
        stillBlocked = true
      }
    }
    setAudioBlocked(stillBlocked)
  }, [])

  // Silently unlock voice audio on the user's very first tap/click/key anywhere
  // if the browser blocked cold-load autoplay (especially in listen-only blocked mode)
  useEffect(() => {
    if (!audioBlocked) return
    const handleUnlock = () => {
      void unlockAudio()
    }
    window.addEventListener('pointerdown', handleUnlock, { passive: true })
    window.addEventListener('touchstart', handleUnlock, { passive: true })
    window.addEventListener('keydown', handleUnlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', handleUnlock)
      window.removeEventListener('touchstart', handleUnlock)
      window.removeEventListener('keydown', handleUnlock)
    }
  }, [audioBlocked, unlockAudio])

  // Real-time multi-speaker Voice Activity Detection & Audio Ducking evaluator
  useEffect(() => {
    if (!joined || isClosed) return

    let tickCount = 0
    const timer = window.setInterval(() => {
      tickCount += 1
      const nowMs = Date.now()
      const vadCtxRunning = vadAudioContextRef.current?.state === 'running'

      // 1. Sample remote peers via Web Audio AnalyserNode when running
      remoteVadAnalyzersRef.current.forEach((node, peerId) => {
        const canSpeak =
          !blockedPeersRef.current.has(peerId) &&
          !personallyBlockedPeersRef.current.has(peerId) &&
          !deafenedRef.current
        if (!canSpeak) {
          remoteVadStatesRef.current.set(peerId, createVadChannelState())
          return
        }
        if (vadCtxRunning) {
          node.analyser.getByteTimeDomainData(node.buffer)
          const rms = computeRmsFromTimeDomain(node.buffer)
          const prev =
            remoteVadStatesRef.current.get(peerId) ?? createVadChannelState()
          remoteVadStatesRef.current.set(
            peerId,
            updateVadChannel(prev, rms, nowMs, true),
          )
        }
      })

      // 2. Zero-gesture fallback: if AudioContext is suspended (before user clicks),
      // read WebRTC inbound-rtp audioLevel every ~360ms so remote speech still ducks movies!
      if (!vadCtxRunning && tickCount % 3 === 0) {
        pcsRef.current.forEach((pc, peerId) => {
          if (
            blockedPeersRef.current.has(peerId) ||
            personallyBlockedPeersRef.current.has(peerId) ||
            deafenedRef.current ||
            typeof pc.getStats !== 'function'
          ) {
            return
          }
          void pc
            .getStats()
            .then((report) => {
              let level = 0
              report.forEach((stat) => {
                const s = stat as Record<string, unknown>
                if (
                  s.type === 'inbound-rtp' &&
                  (s.kind === 'audio' || s.mediaType === 'audio') &&
                  typeof s.audioLevel === 'number'
                ) {
                  level = Math.max(level, s.audioLevel)
                }
              })
              const prev =
                remoteVadStatesRef.current.get(peerId) ??
                createVadChannelState()
              remoteVadStatesRef.current.set(
                peerId,
                updateVadChannel(prev, level, Date.now(), true),
              )
              syncDuckingState(Date.now())
            })
            .catch(() => {})
        })
      }

      syncDuckingState(nowMs)
    }, 120)

    return () => {
      window.clearInterval(timer)
    }
  }, [isClosed, joined, syncDuckingState])

  // Automatically initialize and join voice chat immediately upon entering an open room,
  // and cleanly tear down on room switch, room close, or unmount (StrictMode-safe).
  useEffect(() => {
    if (!roomId || localUserId === null || isClosed || !isSupported) {
      if (joinedRef.current) {
        cleanupAll()
      }
      return
    }

    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) {
        void joinVoiceRef.current?.()
      }
    })

    return () => {
      cancelled = true
      cleanupAll()
    }
  }, [cleanupAll, isClosed, isSupported, localUserId, roomId])

  // Immediately discover and connect to newly arriving room members
  const membersKey = memberIds
    .map(Number)
    .sort((a, b) => a - b)
    .join(',')

  useEffect(() => {
    if (!membersKey || !joinedRef.current || isClosed || !roomId) return
    void refreshPeersRef.current?.()
  }, [isClosed, membersKey, roomId])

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

  const value: WebRTCContextValue = {
    participants,
    isConnected,
    connectedPeerCount,
    isMuted,
    isDeafened,
    isVoiceBlocked,
    personallyBlockedUserIds,
    micPermissionDenied,
    voiceUnblockedNotice,
    connectionStatus,
    joined,
    micLevel,
    speakingUserIds,
    isAnyoneSpeaking: speakingUserIds.length > 0,
    isMovieDucked,
    duckingTargetMultiplier,
    audioDuckingEnabled,
    duckingLevelPercent,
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
    dismissVoiceUnblockedNotice: () => setVoiceUnblockedNotice(null),
    setInputVolume,
    setOutputVolume,
    setAudioDuckingEnabled,
    setDuckingLevelPercent,
    isPersonallyBlocked,
    blockVoiceForMe,
    unblockVoiceForMe,
    setNoiseSuppressionMode,
    selectInputDevice,
    selectOutputDevice,
    refreshAudioDevices,
    joinVoice,
    retryMicrophone,
    leaveVoice,
    reconnect,
    unlockAudio,
  }

  return (
    <WebRTCContext.Provider value={value}>{children}</WebRTCContext.Provider>
  )
}
