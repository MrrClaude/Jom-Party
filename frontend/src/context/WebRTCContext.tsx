import { createContext, useContext } from 'react'
import type {
  AudioDiagnostics,
  NoiseSuppressionMode,
} from '../lib/audio/noiseSuppression'

export type VoiceParticipant = {
  id: string
  name: string
  avatar: string
  isHost: boolean
  isSelf: boolean
  connected: boolean
  voiceBlocked: boolean
  personallyBlocked?: boolean
  speaking?: boolean
}

export type AudioDeviceOption = {
  deviceId: string
  label: string
}

export type VoiceConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error'

export const DEFAULT_AUDIO_DIAGNOSTICS: AudioDiagnostics = {
  mode: 'auto',
  activeEngine: 'browser',
  status: 'idle',
  sampleRate: null,
  loadTimeMs: null,
  estimatedLatencyMs: null,
  medianCpuLoad: null,
  p95CpuLoad: null,
  maxCpuLoad: null,
  slowFrames: 0,
  overloaded: false,
  fallbackReason: null,
}

export type WebRTCContextValue = {
  participants: VoiceParticipant[]
  isConnected: boolean
  connectedPeerCount: number
  isMuted: boolean
  isDeafened: boolean
  isVoiceBlocked: boolean
  personallyBlockedUserIds: number[]
  micPermissionDenied: boolean
  voiceUnblockedNotice: string | null
  connectionStatus: VoiceConnectionStatus
  joined: boolean
  micLevel: number
  speakingUserIds: string[]
  isAnyoneSpeaking: boolean
  isMovieDucked: boolean
  duckingTargetMultiplier: number
  audioDuckingEnabled: boolean
  duckingLevelPercent: number
  inputVolume: number
  outputVolume: number
  inputDevices: AudioDeviceOption[]
  outputDevices: AudioDeviceOption[]
  selectedInputId: string
  selectedOutputId: string
  supportsOutputDeviceSelection: boolean
  noiseSuppressionMode: NoiseSuppressionMode
  audioDiagnostics: AudioDiagnostics
  error: string | null
  audioBlocked: boolean
  isSupported: boolean
  toggleMute: () => void
  toggleDeafen: () => void
  dismissVoiceUnblockedNotice: () => void
  setInputVolume: (volumePercent: number) => void
  setOutputVolume: (volumePercent: number) => void
  setAudioDuckingEnabled: (enabled: boolean) => void
  setDuckingLevelPercent: (percent: number) => void
  isPersonallyBlocked: (userId: number) => boolean
  blockVoiceForMe: (userId: number) => void
  unblockVoiceForMe: (userId: number) => void
  setNoiseSuppressionMode: (mode: NoiseSuppressionMode) => Promise<void>
  selectInputDevice: (deviceId: string) => Promise<void>
  selectOutputDevice: (deviceId: string) => Promise<void>
  refreshAudioDevices: () => Promise<void>
  joinVoice: () => Promise<void>
  retryMicrophone: () => Promise<void>
  leaveVoice: () => void
  reconnect: () => Promise<void>
  unlockAudio: () => Promise<void>
}

export const WebRTCContext = createContext<WebRTCContextValue>({
  participants: [],
  isConnected: false,
  connectedPeerCount: 0,
  isMuted: false,
  isDeafened: false,
  isVoiceBlocked: false,
  personallyBlockedUserIds: [],
  micPermissionDenied: false,
  voiceUnblockedNotice: null,
  connectionStatus: 'disconnected',
  joined: false,
  micLevel: 0,
  speakingUserIds: [],
  isAnyoneSpeaking: false,
  isMovieDucked: false,
  duckingTargetMultiplier: 1,
  audioDuckingEnabled: true,
  duckingLevelPercent: 30,
  inputVolume: 100,
  outputVolume: 100,
  inputDevices: [],
  outputDevices: [],
  selectedInputId: 'default',
  selectedOutputId: 'default',
  supportsOutputDeviceSelection: false,
  noiseSuppressionMode: 'auto',
  audioDiagnostics: DEFAULT_AUDIO_DIAGNOSTICS,
  error: null,
  audioBlocked: false,
  isSupported: false,
  toggleMute: () => {},
  toggleDeafen: () => {},
  dismissVoiceUnblockedNotice: () => {},
  setInputVolume: () => {},
  setOutputVolume: () => {},
  setAudioDuckingEnabled: () => {},
  setDuckingLevelPercent: () => {},
  isPersonallyBlocked: () => false,
  blockVoiceForMe: () => {},
  unblockVoiceForMe: () => {},
  setNoiseSuppressionMode: async () => {},
  selectInputDevice: async () => {},
  selectOutputDevice: async () => {},
  refreshAudioDevices: async () => {},
  joinVoice: async () => {},
  retryMicrophone: async () => {},
  leaveVoice: () => {},
  reconnect: async () => {},
  unlockAudio: async () => {},
})

export function useWebRTC() {
  return useContext(WebRTCContext)
}
