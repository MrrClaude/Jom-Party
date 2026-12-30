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
  kind: 'video' | 'audio'
  label: string
  contentHint = ''
  enabled = true
  stopped = false
  onended: (() => void) | null = null
  private width: number
  private height: number

  constructor(kind: 'video' | 'audio', label = 'Chrome Tab', width = 1920, height = 1080) {
    this.kind = kind
    this.label = label
    this.width = width
    this.height = height
  }

  getSettings() {
    return this.kind === 'video'
      ? { width: this.width, height: this.height, frameRate: 30 }
      : { sampleRate: 48000, channelCount: 2 }
  }

  stop() {
    this.stopped = true
  }
}

class MockMediaStream {
  private tracks: MockTrack[]
  constructor(tracks: MockTrack[]) {
    this.tracks = tracks
  }
  getTracks() {
    return this.tracks
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video')
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio')
  }
}

const createdPcs: MockRTCPeerConnection[] = []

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
  senders: Array<{
    track: MockTrack | null
    params: RTCRtpSendParameters
    getParameters: () => RTCRtpSendParameters
    setParameters: ReturnType<typeof vi.fn>
    replaceTrack: ReturnType<typeof vi.fn>
  }> = []

  constructor() {
    createdPcs.push(this)
  }

  addTransceiver() {
    return { sender: null, receiver: null }
  }

  getTransceivers() {
    return []
  }

  addTrack(track: MockTrack) {
    const sender = {
      track,
      params: { encodings: [{}], codecs: [], headerExtensions: [], rtcp: {}, transactionId: '1' } as RTCRtpSendParameters,
      getParameters() {
        return this.params
      },
      setParameters: vi.fn().mockImplementation(async (next: RTCRtpSendParameters) => {
        sender.params = next
      }),
      replaceTrack: vi.fn().mockResolvedValue(undefined),
    }
    this.senders.push(sender)
    return sender
  }

  getSenders() {
    return this.senders
  }

  async createOffer() {
    return {
      type: 'offer' as const,
      sdp: [
        'v=0',
        'm=audio 9 UDP/TLS/RTP/SAVPF 111',
        'c=IN IP4 0.0.0.0',
        'a=rtpmap:111 opus/48000/2',
        'm=video 9 UDP/TLS/RTP/SAVPF 98',
        'c=IN IP4 0.0.0.0',
        'a=rtpmap:98 VP9/90000',
        'a=fmtp:98 profile-id=0',
        '',
      ].join('\r\n'),
    }
  }

  async createAnswer() {
    return {
      type: 'answer' as const,
      sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 98\r\nc=IN IP4 0.0.0.0\r\na=rtpmap:98 VP9/90000\r\n',
    }
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit) {
    this.localDescription = desc
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit) {
    this.remoteDescription = desc
  }

  async addIceCandidate() {}

  async getStats() {
    return new Map()
  }

  close() {
    this.closed = true
    this.connectionState = 'closed'
  }
}

describe('Screen Sharing Quality, Adaptive Controls & Viewer Experience', () => {
  beforeEach(() => {
    resetCsrfCookie()
    window.localStorage.clear()
    createdPcs.length = 0
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('captures 1080p@30fps with detail contentHint, tunes WebRTC sender parameters, displays 1080p badge, and keeps voice chat active during share/stop/restart', async () => {
    const sharedVideoTrack = new MockTrack('video', 'Movie Tab', 1920, 1080)
    const sharedAudioTrack = new MockTrack('audio', 'Movie Tab Audio')
    const getDisplayMediaMock = vi.fn().mockResolvedValue(
      new MockMediaStream([sharedVideoTrack, sharedAudioTrack]),
    )
    const getUserMediaMock = vi.fn().mockResolvedValue(
      new MockMediaStream([new MockTrack('audio', 'Mic')]),
    )

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getDisplayMedia: getDisplayMediaMock,
        getUserMedia: getUserMediaMock,
        enumerateDevices: vi.fn().mockResolvedValue([]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    vi.stubGlobal('RTCPeerConnection', MockRTCPeerConnection)

    const sentOffers: string[] = []

    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(
          jsonResponse({ id: 1, name: 'Host Laptop', email: 'host@example.com', avatar_path: null }),
        )
      }
      if (url.endsWith('/api/rooms/SSHD1')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'SSHD1',
                public_id: 'SSHD1',
                code: 'SSHD0001',
                title: '1080p Share Room',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: null,
                provider: 'kisskh',
                source_url: 'https://kisskh.do/Explore?order=1',
                shared_url: 'https://kisskh.do/Explore?order=1',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 3,
                my_voice_blocked: false,
                active_engine: 'native',
                recommended_engine: 'host_share',
                remote_browser_enabled: false,
                remote_browser_active: false,
              },
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/SSHD1/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Host Laptop', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Laptop Viewer', avatar_path: null, role: 'member', joined_at: null },
              { user_id: 3, user_name: 'Android Viewer', avatar_path: null, role: 'member', joined_at: null },
            ],
          }),
        )
      }
      if (url.endsWith('/api/rooms/SSHD1/screen-share/start') && method === 'POST') {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              screen_share: {
                active: true,
                active_engine: 'host_share',
                label: 'Movie Tab',
                started_at: '2026-12-30T10:00:00Z',
                broadcaster_id: 1,
              },
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/SSHD1/screen-share/stop') && method === 'POST') {
        return Promise.resolve(jsonResponse({ success: true, data: { screen_share: { active: false } } }))
      }
      if (url.endsWith('/api/rooms/SSHD1/screen-share/peers')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: { public_id: 'SSHD1', host_id: 1 },
              screen_share: { active: true, host_id: 1, label: 'Movie Tab', started_at: null },
              peers: [
                { id: 1, name: 'Host Laptop', is_host: true },
                { id: 2, name: 'Laptop Viewer', is_host: false },
                { id: 3, name: 'Android Viewer', is_host: false },
              ],
              turn: null,
            },
          }),
        )
      }
      if (url.includes('/screen-share/signaling') && method === 'POST') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { type: string; data?: { sdp?: string } }
        if (parsed.type === 'offer' && parsed.data?.sdp) {
          sentOffers.push(parsed.data.sdp)
        }
        return Promise.resolve(jsonResponse({ success: true }))
      }
      if (url.includes('/voice/peers')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              peers: [
                { id: '1', name: 'Host Laptop', avatar: '', is_host: true, voice_blocked: false },
              ],
              turn: null,
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({ success: true, data: { messages: [] } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/SSHD1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    // Voice chat auto-joins simultaneously on room entry
    expect(await screen.findByText('Auto-connected')).toBeInTheDocument()

    // Host starts screen sharing
    const shareButtons = screen.getAllByRole('button', { name: /share chrome tab|share tab with audio/i })
    fireEvent.click(shareButtons[0])

    await waitFor(() => {
      expect(getDisplayMediaMock).toHaveBeenCalledTimes(1)
    })

    // Requested crisp 1080p @ 30 FPS with stereo audio and set detail contentHint for text clarity
    const constraints = getDisplayMediaMock.mock.calls[0][0]
    expect(constraints.video.width).toEqual({ ideal: 1920 })
    expect(constraints.video.height).toEqual({ ideal: 1080 })
    expect(constraints.video.frameRate).toEqual({ ideal: 30, max: 30 })
    expect(sharedVideoTrack.contentHint).toBe('detail')
    expect(sharedAudioTrack.contentHint).toBe('music')

    // Offers created for both viewers (multi-viewer) with tuned SDP bitrate hints
    await waitFor(() => {
      expect(sentOffers.length).toBeGreaterThanOrEqual(2)
    })
    expect(sentOffers[0]).toContain('b=AS:')
    expect(sentOffers[0]).toContain('x-google-start-bitrate=')

    // Screen-share video sender parameters configured for maintain-resolution
    const videoSenders = createdPcs.flatMap((pc) =>
      pc.senders.filter((s) => s.track?.kind === 'video'),
    )
    expect(videoSenders.length).toBeGreaterThanOrEqual(2)
    expect(videoSenders[0].params.degradationPreference).toBe('maintain-resolution')
    expect(videoSenders[0].params.encodings[0].maxFramerate).toBe(30)

    // Live 1080p quality badge is displayed, playback/guest control is hidden during screen share, and voice chat remains active
    expect(screen.getByLabelText('Screen share quality')).toHaveTextContent(/1080p/i)
    expect(screen.queryByRole('heading', { name: /guest control|playback control/i })).not.toBeInTheDocument()
    expect(screen.getByText('Auto-connected')).toBeInTheDocument()

    // Stop sharing cleans up screen tracks, restores playback/guest control, and preserves voice chat
    const stopButtons = screen.getAllByRole('button', { name: /stop (tab )?shar/i })
    fireEvent.click(stopButtons[0])

    await waitFor(() => {
      expect(sharedVideoTrack.stopped).toBe(true)
      expect(sharedAudioTrack.stopped).toBe(true)
    })
    expect(await screen.findByRole('heading', { name: /guest control/i })).toBeInTheDocument()
    expect(screen.getByText('Auto-connected')).toBeInTheDocument()
  })

  it('displays live quality badge and fullscreen controls to viewers without resetting srcObject on volume change', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(new MockMediaStream([new MockTrack('audio', 'Mic')])),
        enumerateDevices: vi.fn().mockResolvedValue([]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    })
    vi.stubGlobal('RTCPeerConnection', MockRTCPeerConnection)
    vi.stubGlobal('MediaStream', MockMediaStream)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)

    let deliveredOffer = false
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(
          jsonResponse({ id: 2, name: 'Mobile Viewer', email: 'mobile@example.com', avatar_path: null }),
        )
      }
      if (url.endsWith('/api/rooms/SSHD2')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'SSHD2',
                public_id: 'SSHD2',
                code: 'SSHD0002',
                title: 'Viewer Share Room',
                host_id: 1,
                is_host: false,
                is_locked: false,
                closed_at: null,
                provider: 'kisskh',
                source_url: 'https://kisskh.do/Explore?order=1',
                shared_url: 'https://kisskh.do/Explore?order=1',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 2,
                my_voice_blocked: false,
                screen_sharing_active: true,
                screen_sharing_label: 'Shared Movie',
                screen_sharing_broadcaster_id: 1,
                active_engine: 'host_share',
                recommended_engine: 'host_share',
                remote_browser_enabled: false,
                remote_browser_active: false,
              },
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/SSHD2/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Host Laptop', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Mobile Viewer', avatar_path: null, role: 'member', joined_at: null },
            ],
          }),
        )
      }
      if (url.includes('/screen-share/signaling?peer=1')) {
        if (!deliveredOffer) {
          deliveredOffer = true
          return Promise.resolve(
            jsonResponse({
              success: true,
              data: {
                messages: [
                  {
                    from: 1,
                    type: 'offer',
                    data: {
                      type: 'offer',
                      sdp: 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 98\r\nc=IN IP4 0.0.0.0\r\na=rtpmap:98 VP9/90000\r\n',
                    },
                  },
                ],
              },
            }),
          )
        }
        return Promise.resolve(jsonResponse({ success: true, data: { messages: [] } }))
      }
      if (url.includes('/screen-share/peers')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: { public_id: 'SSHD2', host_id: 1 },
              screen_share: { active: true, host_id: 1, label: 'Shared Movie', started_at: null },
              peers: [],
              turn: null,
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({ success: true, data: { peers: [], messages: [] } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/SSHD2']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    // Wait for viewer RTCPeerConnection to receive host offer
    await waitFor(() => {
      expect(createdPcs.some((pc) => pc.remoteDescription?.type === 'offer')).toBe(true)
    })

    const viewerPc = createdPcs.find((pc) => pc.remoteDescription?.type === 'offer')!
    const remoteStream = new MockMediaStream([new MockTrack('video', 'Remote Tab', 1920, 1080)])
    viewerPc.ontrack?.({
      track: remoteStream.getVideoTracks()[0] as unknown as MediaStreamTrack,
      streams: [remoteStream as unknown as MediaStream],
    } as unknown as RTCTrackEvent)

    const videoEl = (await screen.findByLabelText('Shared tab stream')) as HTMLVideoElement
    expect(videoEl).toBeInTheDocument()
    expect(videoEl.muted).toBe(false)
    expect(screen.queryByRole('button', { name: /tap to play & unmute/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /playback control|guest control/i })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Screen share quality')).toHaveTextContent(/1080p/i)
    expect(screen.getByRole('button', { name: /fullscreen/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^reconnect$/i })).toBeInTheDocument()

    // Single Mute / Unmute button toggles shared screen sound cleanly
    const muteStreamBtn = screen.getByRole('button', { name: /mute stream/i })
    fireEvent.click(muteStreamBtn)
    expect(videoEl.muted).toBe(true)
    const unmuteStreamBtn = screen.getByRole('button', { name: /unmute stream/i })
    fireEvent.click(unmuteStreamBtn)
    expect(videoEl.muted).toBe(false)

    // Changing stream volume must NOT re-assign srcObject (no video decoder stutter)
    let srcObjectSets = 0
    let currentSrc: MediaProvider | null = (videoEl as HTMLVideoElement).srcObject
    Object.defineProperty(videoEl, 'srcObject', {
      configurable: true,
      get: () => currentSrc,
      set: (val: MediaProvider | null) => {
        srcObjectSets += 1
        currentSrc = val
      },
    })

    fireEvent.change(screen.getByRole('slider', { name: /stream volume/i }), {
      target: { value: '0.5' },
    })
    expect(srcObjectSets).toBe(0)
  })
})
