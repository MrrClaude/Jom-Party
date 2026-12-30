import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCsrfCookie } from '../api/client'
import { VoiceChat, VoiceUserDock } from '../components/VoiceChat'
import { AuthProvider } from '../context/AuthContext'
import { WebRTCProvider } from '../context/WebRTCProvider'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

class MockTrack {
  kind = 'audio'
  enabled = true
  stopped = false
  stop() {
    this.stopped = true
  }
}

class MockMediaStream {
  private tracks: MockTrack[]
  constructor(tracks: MockTrack[] = [new MockTrack()]) {
    this.tracks = tracks
  }
  getTracks() {
    return this.tracks
  }
  getAudioTracks() {
    return this.tracks
  }
}

const createdPeerConnections: MockRTCPeerConnection[] = []

class MockRTCPeerConnection {
  connectionState: RTCPeerConnectionState = 'connected'
  iceConnectionState: RTCIceConnectionState = 'connected'
  signalingState: RTCSignalingState = 'stable'
  localDescription: RTCSessionDescriptionInit | null = null
  remoteDescription: RTCSessionDescriptionInit | null = null
  onicecandidate: ((e: RTCPeerConnectionIceEvent) => void) | null = null
  ontrack: ((e: RTCTrackEvent) => void) | null = null
  onconnectionstatechange: (() => void) | null = null
  oniceconnectionstatechange: (() => void) | null = null
  closed = false
  transceivers: Array<{ kind: string; direction: string }> = []
  senders: Array<{
    track: MockTrack | null
    replaceTrack: ReturnType<typeof vi.fn>
  }> = []

  constructor() {
    createdPeerConnections.push(this)
  }

  addTransceiver(kind: string, init?: { direction?: string }) {
    const t = { kind, direction: init?.direction ?? 'sendrecv' }
    this.transceivers.push(t)
    return t
  }

  addTrack(track: MockTrack) {
    const sender = { track, replaceTrack: vi.fn().mockResolvedValue(undefined) }
    this.senders.push(sender)
    return sender
  }

  getSenders() {
    return this.senders
  }

  async createOffer() {
    const dir = this.transceivers[0]?.direction ?? 'sendrecv'
    return {
      type: 'offer' as const,
      sdp: `v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=${dir}\r\n`,
    }
  }

  async createAnswer() {
    return {
      type: 'answer' as const,
      sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n',
    }
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit) {
    this.localDescription = desc
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit) {
    this.remoteDescription = desc
  }

  async addIceCandidate() {}

  close() {
    this.closed = true
    this.connectionState = 'closed'
  }
}

describe('Automatic voice joining & P2P lifecycle', () => {
  beforeEach(() => {
    resetCsrfCookie()
    window.localStorage.clear()
    createdPeerConnections.length = 0
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    document.querySelectorAll('audio[data-voice-peer]').forEach((el) => el.remove())
  })

  function installWebRTCMocks(getUserMediaImpl?: () => Promise<MockMediaStream>) {
    const tracks: MockTrack[] = []
    const getUserMediaMock = vi.fn().mockImplementation(async () => {
      if (getUserMediaImpl) return getUserMediaImpl()
      const track = new MockTrack()
      tracks.push(track)
      return new MockMediaStream([track])
    })

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: getUserMediaMock,
        enumerateDevices: vi.fn().mockResolvedValue([
          { deviceId: 'default', kind: 'audioinput', label: 'Default Mic' },
          { deviceId: 'mic-usb', kind: 'audioinput', label: 'USB Mic' },
        ]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    vi.stubGlobal('RTCPeerConnection', MockRTCPeerConnection)
    return { getUserMediaMock, tracks }
  }

  it('auto-joins immediately under React StrictMode without duplicate mic init, connects existing & newly arriving members, and cleans up on room switch', async () => {
    const { getUserMediaMock, tracks } = installWebRTCMocks()
    const offeredPeers: number[] = []
    let currentPeers = [
      { id: '1', name: 'Host User', avatar: '', is_host: true, voice_blocked: false },
      { id: '5', name: 'Guest User', avatar: '', is_host: false, voice_blocked: false },
    ]

    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(
          jsonResponse({ id: 5, name: 'Guest User', email: 'guest@example.com', avatar_path: null }),
        )
      }
      if (url.includes('/voice/peers')) {
        return Promise.resolve(jsonResponse({ data: { peers: currentPeers, turn: null } }))
      }
      if (url.includes('/voice/signaling') && method === 'POST') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { to: number; type: string }
        if (payload.type === 'offer') offeredPeers.push(payload.to)
        return Promise.resolve(jsonResponse({ success: true }))
      }
      if (url.includes('/voice/signaling') && method === 'GET') {
        return Promise.resolve(jsonResponse({ data: { messages: [] } }))
      }
      return Promise.resolve(jsonResponse({ data: {} }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { rerender, unmount } = render(
      <StrictMode>
        <AuthProvider>
          <WebRTCProvider roomId="ROOM_A" memberIds={[1, 5]}>
            <VoiceChat />
            <VoiceUserDock userName="Guest User" />
          </WebRTCProvider>
        </AuthProvider>
      </StrictMode>,
    )

    // No manual Join Voice button required — connects automatically and offers to peer 1 (since 5 > 1)
    expect(screen.queryByRole('button', { name: /join voice/i })).not.toBeInTheDocument()

    await waitFor(() => {
      expect(offeredPeers).toEqual([1])
    })

    // StrictMode double-mount must NOT cause duplicate microphone initialization or duplicate PCs
    expect(getUserMediaMock).toHaveBeenCalledTimes(1)
    expect(createdPeerConnections).toHaveLength(1)
    expect(screen.getByText('Auto-connected')).toBeInTheDocument()

    // New member (id 3) enters room -> existing member (id 5 > 3) connects automatically with zero clicks
    currentPeers = [
      ...currentPeers,
      { id: '3', name: 'New Friend', avatar: '', is_host: false, voice_blocked: false },
    ]

    rerender(
      <StrictMode>
        <AuthProvider>
          <WebRTCProvider roomId="ROOM_A" memberIds={[1, 3, 5]}>
            <VoiceChat />
            <VoiceUserDock userName="Guest User" />
          </WebRTCProvider>
        </AuthProvider>
      </StrictMode>,
    )

    await waitFor(() => {
      expect(offeredPeers).toEqual([1, 3])
    })
    expect(createdPeerConnections).toHaveLength(2)

    // Switching rooms cleans up old peer connections & mic track and auto-joins the new room
    const firstRoomPc = createdPeerConnections[0]
    const firstRoomTrack = tracks[0]

    rerender(
      <StrictMode>
        <AuthProvider>
          <WebRTCProvider roomId="ROOM_B" memberIds={[1, 5]}>
            <VoiceChat />
            <VoiceUserDock userName="Guest User" />
          </WebRTCProvider>
        </AuthProvider>
      </StrictMode>,
    )

    await waitFor(() => {
      expect(firstRoomPc.closed).toBe(true)
      expect(firstRoomTrack.stopped).toBe(true)
      expect(getUserMediaMock).toHaveBeenCalledTimes(2)
    })

    // Unmount stops all tracks and closes all peer connections cleanly
    unmount()
    expect(tracks.every((t) => t.stopped)).toBe(true)
    expect(createdPeerConnections.every((pc) => pc.closed)).toBe(true)
  })

  it('handles denied microphone permission gracefully in listen-only mode with a working Retry microphone button', async () => {
    let allowMic = false
    const { getUserMediaMock } = installWebRTCMocks(async () => {
      if (!allowMic) {
        throw new DOMException('Permission denied', 'NotAllowedError')
      }
      return new MockMediaStream()
    })

    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(
          jsonResponse({ id: 2, name: 'Owner', email: 'owner@example.com', avatar_path: null }),
        )
      }
      if (url.includes('/voice/peers')) {
        return Promise.resolve(
          jsonResponse({
            data: {
              peers: [
                { id: '1', name: 'Friend', avatar: '', is_host: false, voice_blocked: false },
                { id: '2', name: 'Owner', avatar: '', is_host: true, voice_blocked: false },
              ],
              turn: null,
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({ data: { messages: [] } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <WebRTCProvider roomId="PERM_ROOM" memberIds={[1, 2]}>
          <VoiceChat />
          <VoiceUserDock userName="Owner" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    // Automatically attempts mic, handles denial gracefully, stays connected in listen-only mode
    expect(
      await screen.findByText(/microphone permission was denied/i),
    ).toBeInTheDocument()
    const retryButtons = screen.getAllByRole('button', { name: /retry microphone/i })
    expect(retryButtons.length).toBeGreaterThan(0)
    expect(getUserMediaMock).toHaveBeenCalledTimes(1)

    // User grants permission and clicks Retry microphone -> acquires mic and clears error
    allowMic = true
    fireEvent.click(retryButtons[0])

    await waitFor(() => {
      expect(getUserMediaMock).toHaveBeenCalledTimes(2)
      expect(screen.queryByText(/microphone permission was denied/i)).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /^mute$/i })).toBeInTheDocument()
  })

  it('provides one-click Enable audio when browser autoplay blocks incoming voice without disconnecting, and preserves audio preferences across refresh', async () => {
    installWebRTCMocks()

    let allowPlay = false
    const playMock = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => {
      if (!allowPlay) {
        return Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError'))
      }
      return Promise.resolve()
    })

    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(
          jsonResponse({ id: 2, name: 'Listener', email: 'listener@example.com', avatar_path: null }),
        )
      }
      if (url.includes('/voice/peers')) {
        return Promise.resolve(
          jsonResponse({
            data: {
              peers: [
                { id: '1', name: 'Speaker', avatar: '', is_host: true, voice_blocked: false },
                { id: '2', name: 'Listener', avatar: '', is_host: false, voice_blocked: false },
              ],
              turn: null,
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({ data: { messages: [] } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { unmount } = render(
      <AuthProvider>
        <WebRTCProvider roomId="AUTOPLAY_ROOM" memberIds={[1, 2]}>
          <VoiceChat />
          <VoiceUserDock userName="Listener" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(createdPeerConnections).toHaveLength(1)
    })

    // Simulate incoming remote audio track whose autoplay is blocked by browser
    const pc = createdPeerConnections[0]
    pc.ontrack?.({
      track: new MockTrack() as unknown as MediaStreamTrack,
      streams: [new MockMediaStream() as unknown as MediaStream],
    } as unknown as RTCTrackEvent)

    const enableBtn = await screen.findByRole('button', { name: /enable audio/i })
    expect(enableBtn).toBeInTheDocument()

    // One-click Enable audio unlocks playback without closing or disconnecting the peer connection
    allowPlay = true
    fireEvent.click(enableBtn)

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /enable audio/i })).not.toBeInTheDocument()
    })
    expect(pc.closed).toBe(false)
    expect(playMock).toHaveBeenCalled()

    // Adjust input & output volume and noise suppression mode, unmount, and verify persistence after remount
    fireEvent.click(screen.getByRole('button', { name: /input volume settings/i }))
    fireEvent.change(screen.getByRole('slider', { name: /^input volume$/i }), {
      target: { value: '140' },
    })
    fireEvent.click(screen.getByRole('radio', { name: /^dtln$/i }))
    fireEvent.click(screen.getByRole('button', { name: /output volume settings/i }))
    fireEvent.change(screen.getByRole('slider', { name: /^output volume$/i }), {
      target: { value: '65' },
    })

    unmount()

    render(
      <AuthProvider>
        <WebRTCProvider roomId="AUTOPLAY_ROOM" memberIds={[1, 2]}>
          <VoiceChat />
          <VoiceUserDock userName="Listener" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /input volume settings/i }))
    expect(screen.getByText('140%')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^dtln$/i })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: /output volume settings/i }))
    expect(screen.getByText('65%')).toBeInTheDocument()
  })
})
