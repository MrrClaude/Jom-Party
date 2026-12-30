import { createContext, useContext } from 'react'

export type VoiceParticipant = {
  id: string
  name: string
  avatar: string
  isHost: boolean
  isSelf: boolean
  connected: boolean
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

export type WebRTCContextValue = {
  participants: VoiceParticipant[]
  isConnected: boolean
  connectedPeerCount: number
  isMuted: boolean
  isDeafened: boolean
  connectionStatus: VoiceConnectionStatus
  joined: boolean
  micLevel: number
  inputVolume: number
  outputVolume: number
  inputDevices: AudioDeviceOption[]
  outputDevices: AudioDeviceOption[]
  selectedInputId: string
  selectedOutputId: string
  supportsOutputDeviceSelection: boolean
  error: string | null
  audioBlocked: boolean
  isSupported: boolean
  toggleMute: () => void
  toggleDeafen: () => void
  setInputVolume: (volumePercent: number) => void
  setOutputVolume: (volumePercent: number) => void
  selectInputDevice: (deviceId: string) => Promise<void>
  selectOutputDevice: (deviceId: string) => Promise<void>
  refreshAudioDevices: () => Promise<void>
  joinVoice: () => Promise<void>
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
  connectionStatus: 'disconnected',
  joined: false,
  micLevel: 0,
  inputVolume: 100,
  outputVolume: 100,
  inputDevices: [],
  outputDevices: [],
  selectedInputId: 'default',
  selectedOutputId: 'default',
  supportsOutputDeviceSelection: false,
  error: null,
  audioBlocked: false,
  isSupported: false,
  toggleMute: () => {},
  toggleDeafen: () => {},
  setInputVolume: () => {},
  setOutputVolume: () => {},
  selectInputDevice: async () => {},
  selectOutputDevice: async () => {},
  refreshAudioDevices: async () => {},
  joinVoice: async () => {},
  leaveVoice: () => {},
  reconnect: async () => {},
  unlockAudio: async () => {},
})

export function useWebRTC() {
  return useContext(WebRTCContext)
}
