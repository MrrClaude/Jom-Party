import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

const hostUser = {
  id: 1,
  name: 'Windows Host',
  email: 'host@example.com',
  avatar_path: null,
}

const guestUser = {
  id: 2,
  name: 'Android Viewer',
  email: 'viewer@example.com',
  avatar_path: null,
}

describe('WatchRoom lightweight hybrid architecture', () => {
  beforeEach(() => {
    resetCsrfCookie()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('hides Remote Browser controls by default when remote_browser_enabled is false and renders Voice Chat', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/api/rooms/HYBRID1')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'HYBRID1',
                public_id: 'HYBRID1',
                code: 'HYBRID01',
                title: 'Lightweight Watch Night',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: null,
                provider: 'kisskh',
                source_url: 'https://kisskh.do/Explore?order=1&country=2',
                shared_url: 'https://kisskh.do/Explore?order=1&country=2',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 2,
                active_engine: 'native',
                recommended_engine: 'host_share',
                remote_browser_enabled: false,
                remote_browser_active: false,
              },
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/HYBRID1/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Windows Host', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Android Viewer', avatar_path: null, role: 'member', joined_at: null },
            ],
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/HYBRID1']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Lightweight Watch Night' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /launch remote browser/i })).not.toBeInTheDocument()
    expect(screen.getByText(/host tab share mode/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /voice chat/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /join voice/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^mute$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^deafen$/i })).toBeInTheDocument()

    // Discord-style Input & Output volume + AI Noise Suppression popovers
    fireEvent.click(screen.getByRole('button', { name: /input volume settings/i }))
    const inputSlider = screen.getByRole('slider', { name: /^input volume$/i }) as HTMLInputElement
    expect(inputSlider).toBeInTheDocument()
    fireEvent.change(inputSlider, { target: { value: '150' } })
    expect(screen.getByText('150%')).toBeInTheDocument()

    // Default AI noise suppression mode is Auto and lazy-loaded until voice joins
    expect(screen.getByRole('radio', { name: /^auto$/i })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText(/loads when voice starts/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: /^dtln$/i }))
    expect(screen.getByRole('radio', { name: /^dtln$/i })).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(screen.getByRole('button', { name: /output volume settings/i }))
    const outputSlider = screen.getByRole('slider', { name: /^output volume$/i }) as HTMLInputElement
    expect(outputSlider).toBeInTheDocument()
    fireEvent.change(outputSlider, { target: { value: '75' } })
    expect(screen.getByText('75%')).toBeInTheDocument()
  })

  it('keeps an approved guest read-only on non-native websites (no tab share or website navigation buttons)', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(guestUser))
      if (url.endsWith('/api/rooms/HYBRID2')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'HYBRID2',
                public_id: 'HYBRID2',
                code: 'HYBRID02',
                title: 'Host Exclusive Site Room',
                host_id: 1,
                is_host: false,
                is_locked: false,
                closed_at: null,
                provider: 'kisskh',
                source_url: 'https://kisskh.do/Explore?order=1&country=2',
                shared_url: 'https://kisskh.do/Explore?order=1&country=2',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 2,
                guest_control_enabled: true,
                controller_user_id: 2,
                controller_name: 'Android Viewer',
                remote_browser_enabled: true,
                remote_browser_active: false,
              },
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/HYBRID2/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Windows Host', avatar_path: null, role: 'host', joined_at: null },
              { user_id: 2, user_name: 'Android Viewer', avatar_path: null, role: 'member', joined_at: null },
            ],
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/HYBRID2']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Host Exclusive Site Room' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /share chrome tab/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /launch remote browser/i })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/shared website url/i)).not.toBeInTheDocument()
    expect(screen.getByText(/read-only mode/i)).toBeInTheDocument()
  })

  it('automatically plays a newly pasted native video link when host clicks Update link', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const loadSpy = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    const changeSourceBodies: Array<Record<string, unknown>> = []

    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.endsWith('/sanctum/csrf-cookie')) return Promise.resolve(new Response(null, { status: 204 }))
      if (url.endsWith('/api/auth/user')) return Promise.resolve(jsonResponse(hostUser))
      if (url.endsWith('/api/time')) {
        return Promise.resolve(jsonResponse({ success: true, data: { server_time_ms: Date.now() } }))
      }
      if (url.endsWith('/api/rooms/AUTOPLAYLINK')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              room: {
                id: 'AUTOPLAYLINK',
                public_id: 'AUTOPLAYLINK',
                code: 'AUTOPLAY',
                title: 'Auto Play Link Room',
                host_id: 1,
                is_host: true,
                is_locked: false,
                closed_at: null,
                provider: 'file',
                source_url: 'https://example.com/first.mp4',
                shared_url: 'https://example.com/first.mp4',
                position_ms: 0,
                is_playing: false,
                version: 1,
                member_count: 1,
                active_engine: 'native',
                recommended_engine: 'native',
                remote_browser_enabled: false,
                remote_browser_active: false,
              },
            },
          }),
        )
      }
      if (url.endsWith('/api/rooms/AUTOPLAYLINK/members')) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: [
              { user_id: 1, user_name: 'Windows Host', avatar_path: null, role: 'host', joined_at: null },
            ],
          }),
        )
      }
      if (url.endsWith('/api/rooms/AUTOPLAYLINK/playback') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        changeSourceBodies.push(body)
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: {
              provider: 'file',
              source_url: body.source_url,
              position_ms: 0,
              is_playing: true,
              playback_rate: 1,
              anchored_at: Date.now(),
              version: 2,
            },
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/room/AUTOPLAYLINK']}>
          <Routes>
            <Route path="/room/:roomId" element={<WatchRoom />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Auto Play Link Room' })).toBeInTheDocument()

    // Host pastes a new video link and clicks Update link
    const linkInput = screen.getByLabelText(/video or website link/i)
    fireEvent.change(linkInput, { target: { value: 'https://example.com/second.mp4' } })
    fireEvent.click(screen.getByRole('button', { name: /update link/i }))

    expect(await screen.findByText(/video link updated — playing now\./i)).toBeInTheDocument()
    expect(changeSourceBodies).toHaveLength(1)
    expect(changeSourceBodies[0]).toMatchObject({
      action: 'change_source',
      source_url: 'https://example.com/second.mp4',
      auto_play: true,
    })

    // Video element loads the new source smoothly and plays automatically once metadata is ready
    const videoEl = document.querySelector('video') as HTMLVideoElement
    expect(loadSpy).toHaveBeenCalled()
    fireEvent(videoEl, new Event('loadedmetadata'))
    await vi.waitFor(() => {
      expect(playSpy).toHaveBeenCalled()
    })
  })
})
