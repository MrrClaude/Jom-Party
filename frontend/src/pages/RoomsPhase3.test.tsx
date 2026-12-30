import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../context/AuthContext'
import { resetCsrfCookie } from '../api/client'
import { detectVideoSource } from '../lib/videoSource'
import Dashboard from './Dashboard'
import JoinRoom from './JoinRoom'
import WatchRoom from './WatchRoom'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const hostUser = {
  id: 1,
  name: 'Alex Host',
  email: 'host@example.com',
  avatar_path: null,
}

const memberUser = {
  id: 2,
  name: 'Sam Guest',
  email: 'guest@example.com',
  avatar_path: null,
}

describe('detectVideoSource', () => {
  it('detects YouTube, Vimeo, MP4, WebM, and HLS links', () => {
    const yt = detectVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(yt.ok).toBe(true)
    if (yt.ok) {
      expect(yt.provider).toBe('youtube')
      expect(yt.embedUrl).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ')
    }

    const ytShort = detectVideoSource('https://youtu.be/dQw4w9WgXcQ')
    expect(ytShort.ok).toBe(true)

    const vimeo = detectVideoSource('https://vimeo.com/76979871')
    expect(vimeo.ok).toBe(true)
    if (vimeo.ok) {
      expect(vimeo.provider).toBe('vimeo')
      expect(vimeo.embedUrl).toBe('https://player.vimeo.com/video/76979871')
    }

    const mp4 = detectVideoSource('https://cdn.example.com/movie.mp4')
    expect(mp4.ok && mp4.provider).toBe('file')

    const hls = detectVideoSource('https://cdn.example.com/live/stream.m3u8')
    expect(hls.ok && hls.provider).toBe('hls')
  })

  it('accepts KissKH and general public https webpage links and rejects non-https, mkv, and internal links', () => {
    const kisskh = detectVideoSource('https://kisskh.do/Explore?order=1&country=2')
    expect(kisskh.ok).toBe(true)
    if (kisskh.ok) {
      expect(kisskh.provider).toBe('kisskh')
      expect(kisskh.embedUrl).toBe('https://kisskh.do/Explore?order=1&country=2')
    }

    const webpage = detectVideoSource('https://example.org/movies')
    expect(webpage.ok).toBe(true)
    if (webpage.ok) {
      expect(webpage.provider).toBe('webpage')
      expect(webpage.embedUrl).toBe('https://example.org/movies')
    }

    expect(detectVideoSource('http://example.com/video.mp4').ok).toBe(false)
    expect(detectVideoSource('https://example.com/movie.mkv').ok).toBe(false)
    expect(detectVideoSource('https://localhost:8000/admin').ok).toBe(false)
    expect(detectVideoSource('https://127.0.0.1/internal').ok).toBe(false)
  })
})

describe('Phase 3 room pages', () => {
  beforeEach(() => {
    resetCsrfCookie()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('Dashboard joins a room by invite code and displays recent rooms', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/rooms/recent')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              {
                id: 'ROOM1',
                code: 'ABCD1234',
                title: 'Friday Movie Night',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: null,
                provider: 'youtube',
                member_count: 2,
              },
            ],
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/join') && init?.method === 'POST') {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: { room: { id: 'ROOM2', code: 'JOIN9999', title: 'Friend Room', member_count: 3 } },
            message: 'Joined room',
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/room/:roomId" element={<div>Entered Room Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByText('Friday Movie Night')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/room code/i), {
      target: { value: 'join9999' },
    })
    fireEvent.click(screen.getByRole('button', { name: /join room/i }))

    await waitFor(() => {
      expect(screen.getByText('Entered Room Page')).toBeInTheDocument()
    })

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/rooms/join'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ code: 'JOIN9999' }),
      }),
    )
  })

  it('JoinRoom redirects unauthenticated visitors to login with return path', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: 'Unauthenticated.' }, 401)),
    )

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/join/ABCD1234']}>
          <Routes>
            <Route path="/join/:code" element={<JoinRoom />} />
            <Route path="/login" element={<div>Login Target</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByText('Login Target')).toBeInTheDocument()
  })

  it('WatchRoom displays YouTube video, participants, and host controls for the host', async () => {
    const roomPayload = {
      id: 'ULID123',
      public_id: 'ULID123',
      code: 'ABCD1234',
      title: 'Sci-Fi Night',
      host_id: 1,
      is_host: true,
      is_locked: false,
      closed_at: null,
      provider: 'youtube',
      source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      position_ms: 0,
      is_playing: false,
      member_count: 2,
    }

    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/rooms/ULID123') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(jsonResponse({ success: true, data: { room: roomPayload }, message: 'OK' }))
      }
      if (url.endsWith('/api/rooms/ULID123') && init?.method === 'PATCH') {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: { room: { ...roomPayload, is_locked: true } },
            message: 'Room updated',
          }),
        )
      }
      if (url.endsWith('/api/rooms/ULID123/members') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Alex Host', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Sam Guest', avatar_path: null, role: 'member', joined_at: null },
            ],
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/ULID123/members/2') && init?.method === 'DELETE') {
        return Promise.resolve(jsonResponse({ success: true, data: null, message: 'Member kicked' }))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/ULID123']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Sci-Fi Night' })).toBeInTheDocument()
    const iframe = screen.getByTitle('Watch room video player')
    expect(iframe).toHaveAttribute('src', 'https://www.youtube.com/embed/dQw4w9WgXcQ')
    expect(screen.getByText('Sam Guest')).toBeInTheDocument()
    expect(screen.getByText('Host controls')).toBeInTheDocument()

    // Lock room shows the locked banner and disables invites
    fireEvent.click(screen.getByRole('button', { name: /lock room/i }))
    expect(await screen.findByRole('button', { name: /unlock room/i })).toBeInTheDocument()
    expect(screen.getByText('Room locked')).toBeInTheDocument()
    expect(
      screen.getByText('This room has been locked by the host. No new members can join.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /invites locked/i })).toBeDisabled()

    // Open More actions on member card, verify Ban confirmation exists, then Kick member
    fireEvent.click(screen.getByRole('button', { name: /more actions/i }))
    fireEvent.click(screen.getByRole('button', { name: /ban.*remove and block/i }))
    expect(screen.getByText('Ban Sam Guest?')).toBeInTheDocument()
    expect(
      screen.getByText('They leave the room now and cannot join again unless unbanned.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))

    fireEvent.click(screen.getByRole('button', { name: /kick.*remove now/i }))
    await waitFor(() => {
      expect(screen.queryByText('Sam Guest')).not.toBeInTheDocument()
    })
  })

  it('WatchRoom hides host controls and lets a regular member leave the room', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(memberUser))
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/rooms/ULID123')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'ULID123',
                public_id: 'ULID123',
                code: 'ABCD1234',
                title: 'Sci-Fi Night',
                host_id: 1,
                is_host: false,
                is_locked: false,
                closed_at: null,
                provider: 'file',
                source_url: 'https://cdn.example.com/movie.mp4',
                position_ms: 0,
                is_playing: false,
                member_count: 2,
              },
            },
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/ULID123/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Alex Host', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Sam Guest', avatar_path: null, role: 'member', joined_at: null },
            ],
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/ULID123/leave') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ success: true, data: null, message: 'Left room' }))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/ULID123']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
            <Route path="/dashboard" element={<div>Back On Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Sci-Fi Night' })).toBeInTheDocument()
    expect(screen.queryByText('Host controls')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^kick$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^ban$/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /leave room/i }))
    expect(await screen.findByText('Back On Dashboard')).toBeInTheDocument()
  })

  it('WatchRoom renders webpage iframe with Open in new tab fallback and host-only Share Chrome tab controls', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/api/rooms/WEB123')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'WEB123',
                public_id: 'WEB123',
                code: 'WEB12345',
                title: 'Drama Watch',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: null,
                provider: 'webpage',
                source_url: 'https://kisskh.do/Explore?order=1&country=2',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 1,
                screen_sharing_active: false,
              },
            },
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/WEB123/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Alex Host', avatar_path: null, role: 'host', joined_at: null },
            ],
            message: 'OK',
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/WEB123']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    const iframe = await screen.findByTitle('Embedded website viewer')
    expect(iframe).toHaveAttribute('src', 'https://kisskh.do/Explore?order=1&country=2')
    expect(screen.getByRole('link', { name: /open in new tab/i })).toHaveAttribute(
      'href',
      'https://kisskh.do/Explore?order=1&country=2',
    )
    expect(screen.getByRole('button', { name: /^share chrome tab$/i })).toBeInTheDocument()
  })

  it('WatchRoom shows live shared-tab banner for regular member when host is screen sharing', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(memberUser))
      if (url.endsWith('/api/rooms/SHARE1')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'SHARE1',
                public_id: 'SHARE1',
                code: 'SHARE123',
                title: 'Shared Drama Night',
                host_id: 1,
                is_host: false,
                is_locked: false,
                closed_at: null,
                provider: 'webpage',
                source_url: 'https://kisskh.do/Explore?order=1&country=2',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 2,
                screen_sharing_active: true,
                screen_sharing_label: 'Chrome Drama Tab',
              },
            },
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/SHARE1/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Alex Host', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Sam Guest', avatar_path: null, role: 'member', joined_at: null },
            ],
            message: 'OK',
          }),
        )
      }
      if (url.includes('/screen-share/signaling')) {
        return Promise.resolve(jsonResponse({ success: true, data: { messages: [] }, message: 'OK' }))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/SHARE1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(
      await screen.findByText(/host is sharing a tab: chrome drama tab/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /share chrome tab/i })).not.toBeInTheDocument()
  })

  it('WatchRoom closes the whole room and redirects host to dashboard with confirmation', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/rooms/CLOSE1') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'CLOSE1',
                public_id: 'CLOSE1',
                code: 'CLOSE123',
                title: 'Friday Movie',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: null,
                provider: 'youtube',
                source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                position_ms: 0,
                is_playing: false,
                member_count: 1,
              },
            },
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/CLOSE1/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Alex Host', avatar_path: null, role: 'host', joined_at: null },
            ],
            message: 'OK',
          }),
        )
      }
      if (url.endsWith('/api/rooms/CLOSE1/close') && init?.method === 'POST') {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'CLOSE1',
                public_id: 'CLOSE1',
                code: 'CLOSE123',
                title: 'Friday Movie',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: '2026-12-29T15:00:00Z',
                member_count: 0,
              },
            },
            message: 'Room closed',
          }),
        )
      }
      if (url.endsWith('/api/rooms/recent')) {
        return Promise.resolve(jsonResponse({ success: true, data: [], message: 'OK' }))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/CLOSE1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
            <Route path="/dashboard" element={<Dashboard />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Friday Movie' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^close room$/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm close/i }))

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(
      screen.getByText(/room "friday movie" has been closed for everyone/i),
    ).toBeInTheDocument()
    expect(screen.queryByTitle('Watch room video player')).not.toBeInTheDocument()
  })

  it('WatchRoom shows full-screen closed state without player when opening a closed room', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(memberUser))
      if (url.endsWith('/api/rooms/GONE1')) {
        return Promise.resolve(
          jsonResponse({ success: false, message: 'This room has been closed by the host.' }, 410),
        )
      }
      if (url.endsWith('/api/rooms/GONE1/members')) {
        return Promise.resolve(
          jsonResponse({ success: false, message: 'This room has been closed by the host.' }, 410),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/GONE1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
            <Route path="/dashboard" element={<div>Back On Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Room closed' })).toBeInTheDocument()
    expect(screen.getByText('This room has been closed by the host.')).toBeInTheDocument()
    expect(screen.queryByTitle('Watch room video player')).not.toBeInTheDocument()
    expect(screen.queryByText('Host controls')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /back to dashboard/i }))
    expect(await screen.findByText('Back On Dashboard')).toBeInTheDocument()
  })
})
