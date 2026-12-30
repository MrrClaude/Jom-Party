import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCsrfCookie } from '../api/client'
import { VoiceChat, VoiceUserDock } from '../components/VoiceChat'
import { AuthProvider } from '../context/AuthContext'
import { WebRTCProvider } from '../lib/webrtc/webrtcContext'
import WatchRoom from './WatchRoom'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const hostUser = {
  id: 1,
  name: 'Room Owner',
  email: 'owner@example.com',
  avatar_path: null,
}

const memberUser = {
  id: 2,
  name: 'Alex Member',
  email: 'alex@example.com',
  avatar_path: null,
}

function makeRoomPayload(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    data: {
      room: {
        id: 'MODRM1',
        public_id: 'MODRM1',
        code: 'MODRM001',
        title: 'Voice Moderation Room',
        host_id: 1,
        is_host: true,
        is_locked: false,
        closed_at: null,
        provider: 'youtube',
        source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        shared_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        position_ms: 0,
        is_playing: false,
        version: 1,
        member_count: 2,
        my_voice_blocked: false,
        active_engine: 'native',
        recommended_engine: 'native',
        remote_browser_enabled: false,
        remote_browser_active: false,
        ...overrides,
      },
    },
  }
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
  transceivers: Array<{ kind: string; direction: string }> = []
  senders: Array<{
    track: MockTrack | null
    replaceTrack: ReturnType<typeof vi.fn>
  }> = []

  addTransceiver(kind: string, init?: { direction?: string }) {
    const t = {
      kind,
      direction: init?.direction ?? 'sendrecv',
      sender: { track: { kind } },
      receiver: { track: { kind } },
    }
    this.transceivers.push(t)
    return t
  }

  getTransceivers() {
    return this.transceivers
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
      sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=recvonly\r\n',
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
    this.connectionState = 'closed'
  }
}

describe('Room Owner Voice Moderation UI & WebRTC enforcement', () => {
  beforeEach(() => {
    resetCsrfCookie()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('allows the room owner to block (with confirmation) and unblock a member, never showing block for themselves', async () => {
    let alexBlocked = false
    const patchPayloads: Array<{ url: string; body: unknown }> = []

    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/api/rooms/MODRM1')) {
        return Promise.resolve(jsonResponse(makeRoomPayload({ is_host: true })))
      }
      if (url.endsWith('/api/rooms/MODRM1/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              {
                user_id: 1,
                user_name: 'Room Owner',
                avatar_path: null,
                role: 'host',
                joined_at: null,
                voice_blocked: false,
                voice_blocked_at: null,
              },
              {
                user_id: 2,
                user_name: 'Alex Member',
                avatar_path: null,
                role: 'member',
                joined_at: null,
                voice_blocked: alexBlocked,
                voice_blocked_at: alexBlocked ? '2026-12-30T10:00:00Z' : null,
              },
            ],
          }),
        )
      }
      if (url.endsWith('/api/rooms/MODRM1/members/2/voice') && method === 'PATCH') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { blocked: boolean }
        patchPayloads.push({ url, body: parsed })
        alexBlocked = parsed.blocked
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              user_id: 2,
              voice_blocked: alexBlocked,
              voice_blocked_at: alexBlocked ? '2026-12-30T10:00:00Z' : null,
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/MODRM1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByText('Alex Member')).toBeInTheDocument()

    // Only one owner Mute for everyone button (for Alex, never for Room Owner themselves)
    const blockButtons = screen.getAllByRole('button', { name: /mute .* for everyone/i })
    expect(blockButtons).toHaveLength(1)

    // Hovering Mute for everyone displays the clear tooltip
    fireEvent.mouseEnter(blockButtons[0])
    expect(screen.getByText('Mute for everyone')).toBeInTheDocument()
    expect(screen.getByText('Nobody can hear them')).toBeInTheDocument()

    // Clicking Mute for everyone opens confirmation before calling API
    fireEvent.click(blockButtons[0])
    expect(screen.getByText(/disable alex member/i)).toBeInTheDocument()
    expect(patchPayloads).toHaveLength(0)

    // Confirming sends PATCH { blocked: true } and shows Voice blocked + Unmute for everyone
    fireEvent.click(screen.getByRole('button', { name: /confirm mute for everyone/i }))

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(1)
    })
    expect(patchPayloads[0].body).toEqual({ blocked: true })
    expect(await screen.findByText('Voice blocked')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /unmute alex member for everyone/i }),
    ).toBeInTheDocument()

    // Clicking Unmute for everyone sends PATCH { blocked: false } and immediately updates UI
    fireEvent.click(
      screen.getByRole('button', { name: /unmute alex member for everyone/i }),
    )

    await waitFor(() => {
      expect(patchPayloads).toHaveLength(2)
    })
    expect(patchPayloads[1].body).toEqual({ blocked: false })
    await waitFor(() => {
      expect(screen.queryByText('Voice blocked')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /mute alex member for everyone/i }),
    ).toBeInTheDocument()
  })

  it('never shows moderation controls to normal members and displays the exact blocked message after reload', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(memberUser))
      if (url.endsWith('/api/rooms/MODRM1')) {
        return Promise.resolve(
          jsonResponse(
            makeRoomPayload({
              is_host: false,
              my_voice_blocked: true,
            }),
          ),
        )
      }
      if (url.endsWith('/api/rooms/MODRM1/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              {
                user_id: 1,
                user_name: 'Room Owner',
                avatar_path: null,
                role: 'host',
                joined_at: null,
                voice_blocked: false,
                voice_blocked_at: null,
              },
              {
                user_id: 2,
                user_name: 'Alex Member',
                avatar_path: null,
                role: 'member',
                joined_at: null,
                voice_blocked: true,
                voice_blocked_at: '2026-12-30T10:00:00Z',
              },
            ],
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/MODRM1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    // Exact required blocked message is shown immediately after load/refresh
    expect(
      await screen.findByText('The room owner has disabled your microphone.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Mic blocked by owner')).toBeInTheDocument()
    expect(screen.getByText('Voice blocked')).toBeInTheDocument()

    // Normal members must NEVER see room-wide owner moderation buttons or More actions
    expect(
      screen.queryByRole('button', { name: /mute .* for everyone/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /unmute .* for everyone/i }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /more actions/i }),
    ).not.toBeInTheDocument()
  })

  it('prevents mic capture while blocked (including device switching), keeps listen-only voice active, and requires manual unmute after unblock', async () => {
    const getUserMediaMock = vi.fn().mockImplementation(async () => new MockMediaStream())
    const enumerateDevicesMock = vi.fn().mockResolvedValue([
      { deviceId: 'mic-1', kind: 'audioinput', label: 'Built-in Mic' },
      { deviceId: 'mic-2', kind: 'audioinput', label: 'USB Headset Mic' },
    ])

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: getUserMediaMock,
        enumerateDevices: enumerateDevicesMock,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    vi.stubGlobal('RTCPeerConnection', MockRTCPeerConnection)

    let serverSelfBlocked = true
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(memberUser))
      if (url.endsWith('/api/rooms/MODRM1/voice/peers')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              peers: [
                { id: 1, name: 'Room Owner', avatar: null, voice_blocked: false },
                { id: 2, name: 'Alex Member', avatar: null, voice_blocked: serverSelfBlocked },
              ],
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/MODRM1/voice/signals') || url.endsWith('/api/rooms/MODRM1/voice/signal')) {
        return Promise.resolve(jsonResponse({ success: true, data: { signals: [] } }))
      }
      return Promise.resolve(jsonResponse({ success: true, data: {} }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { rerender } = render(
      <AuthProvider>
        <WebRTCProvider
          roomId="MODRM1"
          initialVoiceBlocked={true}
          blockedUserIds={[2]}
        >
          <VoiceChat />
          <VoiceUserDock userName="Alex Member" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    // Wait for AuthProvider to resolve memberUser
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/auth/user'),
        expect.anything(),
      )
    })

    // Blocked member automatically joins voice in listen-only mode without clicking Join Voice or opening microphone
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /microphone disabled by room owner/i }),
      ).toBeDisabled()
    })
    expect(screen.queryByRole('button', { name: /join voice/i })).not.toBeInTheDocument()
    expect(getUserMediaMock).not.toHaveBeenCalled()
    expect(screen.getByText('The room owner has disabled your microphone.')).toBeInTheDocument()
    expect(await screen.findAllByText('Listen only')).not.toHaveLength(0)

    // Switching microphone device while blocked must NOT open or transmit microphone
    fireEvent.click(screen.getByRole('button', { name: /input volume settings/i }))
    const usbMicBtn = await screen.findByRole('button', { name: /usb headset mic/i })
    fireEvent.click(usbMicBtn)
    expect(getUserMediaMock).not.toHaveBeenCalled()

    // Owner unblocks Alex: microphone MUST remain muted until Alex manually clicks Unmute
    serverSelfBlocked = false
    rerender(
      <AuthProvider>
        <WebRTCProvider
          roomId="MODRM1"
          initialVoiceBlocked={false}
          blockedUserIds={[]}
        >
          <VoiceChat />
          <VoiceUserDock userName="Alex Member" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.queryByText('The room owner has disabled your microphone.')).not.toBeInTheDocument()
    })
    const unmuteBtn = screen.getByRole('button', { name: /^unmute$/i })
    expect(unmuteBtn).not.toBeDisabled()
    // Still muted — getUserMedia has NOT been called automatically!
    expect(getUserMediaMock).not.toHaveBeenCalled()
    expect(
      screen.getByText(/room owner re-enabled your microphone/i),
    ).toBeInTheDocument()

    // Member manually unmutes -> now microphone is requested and unmuted
    fireEvent.click(unmuteBtn)
    await waitFor(() => {
      expect(getUserMediaMock).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByRole('button', { name: /^mute$/i })).toBeInTheDocument()
  })

  it('keeps incoming remote audio playing automatically without requiring Enable audio when owner blocks a connected member live', async () => {
    const micTrack = new MockTrack()
    const getUserMediaMock = vi.fn().mockResolvedValue(new MockMediaStream([micTrack]))
    const pcs: TrackingPC[] = []

    class TrackingPC extends MockRTCPeerConnection {
      closed = false
      constructor() {
        super()
        pcs.push(this)
      }
      override close() {
        this.closed = true
        super.close()
      }
    }

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: getUserMediaMock,
        enumerateDevices: vi.fn().mockResolvedValue([]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    vi.stubGlobal('RTCPeerConnection', TrackingPC)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)

    let serverSelfBlocked = false
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(memberUser))
      if (url.endsWith('/api/rooms/MODRM1/voice/peers')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              peers: [
                { id: 1, name: 'Room Owner', avatar: null, voice_blocked: false },
                { id: 2, name: 'Alex Member', avatar: null, voice_blocked: serverSelfBlocked },
              ],
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({ success: true, data: { messages: [] } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { rerender } = render(
      <AuthProvider>
        <WebRTCProvider
          roomId="MODRM1"
          initialVoiceBlocked={false}
          blockedUserIds={[]}
        >
          <VoiceChat />
          <VoiceUserDock userName="Alex Member" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    // Wait for Alex (id 2 > 1) to auto-connect to Room Owner (id 1)
    await waitFor(() => {
      expect(pcs).toHaveLength(1)
    })

    // Simulate incoming voice track from Room Owner (already playing)
    const ownerTrack = new MockTrack()
    pcs[0].ontrack?.({
      track: ownerTrack as unknown as MediaStreamTrack,
      streams: [new MockMediaStream([ownerTrack]) as unknown as MediaStream],
    } as unknown as RTCTrackEvent)

    const existingAudioEl = document.querySelector('audio[data-voice-peer="1"]') as HTMLAudioElement | null
    expect(existingAudioEl).not.toBeNull()
    expect(existingAudioEl?.muted).toBe(false)

    // Owner blocks Alex's voice live -> ONLY Alex's mic input stops; peer connection & incoming <audio> stay intact!
    serverSelfBlocked = true
    rerender(
      <AuthProvider>
        <WebRTCProvider
          roomId="MODRM1"
          initialVoiceBlocked={true}
          blockedUserIds={[2]}
        >
          <VoiceChat />
          <VoiceUserDock userName="Alex Member" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(micTrack.stopped).toBe(true)
      expect(screen.getByText('The room owner has disabled your microphone.')).toBeInTheDocument()
    })

    // Same peer connection and exact same incoming <audio> element remain alive and unmuted, with NO "Enable audio" prompt!
    expect(pcs[0].closed).toBe(false)
    expect(document.querySelector('audio[data-voice-peer="1"]')).toBe(existingAudioEl)
    expect(existingAudioEl?.muted).toBe(false)
    expect(screen.queryByRole('button', { name: /enable audio/i })).not.toBeInTheDocument()
  })
})
