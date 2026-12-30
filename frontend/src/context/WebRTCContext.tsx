import { createContext, useContext } from 'react'

export type VoiceParticipant = {
  id: string
  name: string
  avatar: string
  isHost: boolean
  isSelf: boolean
  connected: boolean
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
  error: string | null
  audioBlocked: boolean
  isSupported: boolean
  toggleMute: () => void
  toggleDeafen: () => void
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
  error: null,
  audioBlocked: false,
  isSupported: false,
  toggleMute: () => {},
  toggleDeafen: () => {},
  joinVoice: async () => {},
  leaveVoice: () => {},
  reconnect: async () => {},
  unlockAudio: async () => {},
})

export function useWebRTC() {
  return useContext(WebRTCContext)
}
