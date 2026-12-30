import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCsrfCookie } from '../api/client'
import { AuthProvider } from '../context/AuthContext'
import WatchRoom from './WatchRoom'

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

const pcsByOrder: MockRTCPeerConnection[] = []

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
  remoteTracks: MockTrack[] = []

  constructor() {
    pcsByOrder.push(this)
  }

  addTransceiver() {
    return { kind: 'audio', direction: 'sendrecv' }
  }

  getTransceivers() {
    return []
  }

  addTrack(track: MockTrack) {
    return { track, replaceTrack: vi.fn().mockResolvedValue(undefined) }
  }

  getSenders() {
    return []
  }

  getReceivers() {
    return this.remoteTracks.map((track) => ({ track }))
  }

  async createOffer() {
    return {
      type: 'offer' as const,
      sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n',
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

const memberA = { id: 10, name: 'Member A', email: 'a@example.com', avatar_path: null }
const memberC = { id: 3, name: 'Member C', email: 'c@example.com', avatar_path: null }

function buildFetchMock(options: {
  user: typeof memberA
  roomId: string
  bOwnerBlocked?: boolean
  onVoiceModerationCalled?: () => void
}) {
  return vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()

    if (url.endsWith('/sanctum/csrf-cookie')) {
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    if (url.endsWith('/api/auth/user')) {
      return Promise.resolve(jsonResponse(options.user))
    }
    if (url.includes('/members/') && url.endsWith('/voice') && method === 'PATCH') {
      options.onVoiceModerationCalled?.()
      return Promise.resolve(jsonResponse({ success: false }, 403))
    }
    if (url.endsWith(`/api/rooms/${options.roomId}`)) {
      return Promise.resolve(
        jsonResponse({
          success: true,
          data: {
            room: {
              id: options.roomId,
              public_id: options.roomId,
              code: 'PBLOCK01',
              title: 'Three Friend Watch Party',
              host_id: 1,
              is_host: false,
              is_locked: false,
              closed_at: null,
              provider: 'youtube',
              source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
              shared_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
              position_ms: 0,
              is_playing: false,
              version: 1,
              member_count: 3,
              my_voice_blocked: false,
              active_engine: 'native',
              recommended_engine: 'native',
              remote_browser_enabled: false,
              remote_browser_active: false,
            },
          },
        }),
      )
    }
    if (url.endsWith(`/api/rooms/${options.roomId}/members`)) {
      return Promise.resolve(
        jsonResponse({
          success: true,
          data: [
            {
              user_id: 1,
              user_name: 'Member B',
              avatar_path: null,
              role: 'host',
              joined_at: null,
              voice_blocked: Boolean(options.bOwnerBlocked),
            },
            {
              user_id: 3,
              user_name: 'Member C',
              avatar_path: null,
              role: 'member',
              joined_at: null,
              voice_blocked: false,
            },
            {
              user_id: 10,
              user_name: 'Member A',
              avatar_path: null,
              role: 'member',
              joined_at: null,
              voice_blocked: false,
            },
          ],
        }),
      )
    }
    if (url.endsWith(`/api/rooms/${options.roomId}/voice/peers`)) {
      return Promise.resolve(
        jsonResponse({
          success: true,
          data: {
            peers: [
              { id: '1', name: 'Member B', avatar: '', is_host: true, voice_blocked: Boolean(options.bOwnerBlocked) },
              { id: '3', name: 'Member C', avatar: '', is_host: false, voice_blocked: false },
              { id: '10', name: 'Member A', avatar: '', is_host: false, voice_blocked: false },
            ],
            turn: null,
          },
        }),
      )
    }
    return Promise.resolve(jsonResponse({ success: true, data: { messages: [] } }))
  })
}

describe('Personal Voice Blocking (receiver-side per-user & per-room)', () => {
  beforeEach(() => {
    resetCsrfCookie()
    window.localStorage.clear()
    pcsByOrder.length = 0
    vi.restoreAllMocks()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(new MockMediaStream()),
        enumerateDevices: vi.fn().mockResolvedValue([]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    vi.stubGlobal('RTCPeerConnection', MockRTCPeerConnection)
    vi.stubGlobal('MediaStream', MockMediaStream)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    document.querySelectorAll('audio[data-voice-peer]').forEach((el) => el.remove())
  })

  it('lets normal member A personally block/unblock B without affecting C, self, or server moderation, and persists per user+room', async () => {
    const serverModSpy = vi.fn()
    vi.stubGlobal(
      'fetch',
      buildFetchMock({
        user: memberA,
        roomId: 'ROOM1',
        onVoiceModerationCalled: serverModSpy,
      }),
    )

    const { unmount } = render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/ROOM1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    // Wait for A (id 10) to auto-connect to B (id 1) and C (id 3)
    await waitFor(() => {
      expect(pcsByOrder).toHaveLength(2)
    })

    // Deliver incoming voice tracks from Member B (pc[0]) and Member C (pc[1])
    const trackFromB = new MockTrack()
    pcsByOrder[0].remoteTracks.push(trackFromB)
    pcsByOrder[0].ontrack?.({
      track: trackFromB as unknown as MediaStreamTrack,
      streams: [new MockMediaStream([trackFromB]) as unknown as MediaStream],
    } as unknown as RTCTrackEvent)

    const trackFromC = new MockTrack()
    pcsByOrder[1].remoteTracks.push(trackFromC)
    pcsByOrder[1].ontrack?.({
      track: trackFromC as unknown as MediaStreamTrack,
      streams: [new MockMediaStream([trackFromC]) as unknown as MediaStream],
    } as unknown as RTCTrackEvent)

    const audioB = document.querySelector('audio[data-voice-peer="1"]') as HTMLAudioElement
    const audioC = document.querySelector('audio[data-voice-peer="3"]') as HTMLAudioElement
    expect(audioB.muted).toBe(false)
    expect(audioC.muted).toBe(false)

    // A can mute B and C for themselves, NEVER themselves, and NEVER sees owner-only "Mute for everyone" or "More actions"
    expect(screen.queryByRole('button', { name: /mute member a for me/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /mute .* for everyone/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /more actions/i })).not.toBeInTheDocument()

    // Hovering Mute for me displays tooltip "Mute for me / Only you stop hearing them"
    const muteBForMe = screen.getByRole('button', { name: /mute member b for me/i })
    fireEvent.mouseEnter(muteBForMe)
    expect(screen.getByText('Mute for me')).toBeInTheDocument()
    expect(screen.getByText('Only you stop hearing them')).toBeInTheDocument()

    // A clicks "Mute for me" on Member B
    fireEvent.click(muteBForMe)

    // Immediately silences B's incoming track & audio element on A's device ONLY; C remains audible; B is NOT disconnected
    expect(audioB.muted).toBe(true)
    expect(trackFromB.enabled).toBe(false)
    expect(pcsByOrder[0].closed).toBe(false)

    expect(audioC.muted).toBe(false)
    expect(trackFromC.enabled).toBe(true)
    expect(serverModSpy).not.toHaveBeenCalled()

    // Clear muted indicator & separate "Blocked by me" list are displayed
    expect(screen.getByText('Muted for me')).toBeInTheDocument()
    expect(screen.getByText('Blocked by me (1)')).toBeInTheDocument()
    expect(
      screen.getByText(/only affects what you hear\. other members can still hear them\./i),
    ).toBeInTheDocument()

    // Deafening and undeafening must NOT accidentally unmute personally blocked Member B
    fireEvent.click(screen.getByRole('button', { name: /^deafen$/i }))
    expect(audioC.muted).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^undeafen$/i }))
    expect(audioC.muted).toBe(false)
    expect(audioB.muted).toBe(true)

    // Refresh/rejoin ROOM1 as Member A -> personal block of B persists automatically!
    unmount()
    pcsByOrder.length = 0
    document.querySelectorAll('audio[data-voice-peer]').forEach((el) => el.remove())

    const r2 = render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/ROOM1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(pcsByOrder).toHaveLength(2)
    })

    // Incoming track from B on reconnect is immediately muted before playing
    const rejoinedTrackB = new MockTrack()
    pcsByOrder[0].remoteTracks.push(rejoinedTrackB)
    pcsByOrder[0].ontrack?.({
      track: rejoinedTrackB as unknown as MediaStreamTrack,
      streams: [new MockMediaStream([rejoinedTrackB]) as unknown as MediaStream],
    } as unknown as RTCTrackEvent)

    const rejoinedAudioB = document.querySelector('audio[data-voice-peer="1"]') as HTMLAudioElement
    expect(rejoinedAudioB.muted).toBe(true)
    expect(rejoinedTrackB.enabled).toBe(false)
    expect(screen.getByText('Blocked by me (1)')).toBeInTheDocument()

    // A unmutes B for themselves -> immediately restores B's voice without refresh!
    fireEvent.click(screen.getByRole('button', { name: /unmute member b for me/i }))
    expect(rejoinedAudioB.muted).toBe(false)
    expect(rejoinedTrackB.enabled).toBe(true)
    expect(screen.queryByText('Blocked by me (1)')).not.toBeInTheDocument()

    // Re-mute B in ROOM1, then verify Member C in ROOM1 and Member A in ROOM2 are NOT affected!
    fireEvent.click(screen.getByRole('button', { name: /mute member b for me/i }))
    r2.unmount()
    pcsByOrder.length = 0
    document.querySelectorAll('audio[data-voice-peer]').forEach((el) => el.remove())

    // Member C in ROOM1 still hears B normally
    vi.stubGlobal('fetch', buildFetchMock({ user: memberC, roomId: 'ROOM1' }))
    const rC = render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/ROOM1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(pcsByOrder.length).toBeGreaterThanOrEqual(1)
    })
    const cTrackB = new MockTrack()
    pcsByOrder[0].ontrack?.({
      track: cTrackB as unknown as MediaStreamTrack,
      streams: [new MockMediaStream([cTrackB]) as unknown as MediaStream],
    } as unknown as RTCTrackEvent)
    const cAudioB = document.querySelector('audio[data-voice-peer="1"]') as HTMLAudioElement
    expect(cAudioB.muted).toBe(false)
    expect(cTrackB.enabled).toBe(true)
    expect(screen.queryByText(/blocked by me/i)).not.toBeInTheDocument()
    rC.unmount()

    // Member A in ROOM2 does NOT have B blocked (per-room isolation)
    pcsByOrder.length = 0
    vi.stubGlobal('fetch', buildFetchMock({ user: memberA, roomId: 'ROOM2' }))
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/ROOM2']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    expect(await screen.findByText('Three Friend Watch Party')).toBeInTheDocument()
    expect(screen.queryByText(/blocked by me/i)).not.toBeInTheDocument()
  })
})
