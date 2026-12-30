import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCsrfCookie } from '../api/client'
import { VoiceChat, VoiceUserDock } from '../components/VoiceChat'
import { AuthProvider } from '../context/AuthContext'
import { WebRTCProvider } from '../context/WebRTCProvider'
import { Html5PlayerAdapter } from '../lib/player/html5Adapter'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('Automatic Audio Ducking UI & Non-Destructive Volume Control', () => {
  beforeEach(() => {
    resetCsrfCookie()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('persists Audio Ducking enabled toggle and speaking movie volume slider in Output Settings', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(
          jsonResponse({ id: 1, name: 'Listener', email: 'l@example.com', avatar_path: null }),
        )
      }
      return Promise.resolve(jsonResponse({ data: { peers: [], messages: [] } }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { unmount } = render(
      <AuthProvider>
        <WebRTCProvider roomId="DUCK1" memberIds={[1]}>
          <VoiceChat />
          <VoiceUserDock userName="Listener" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    // Open Output audio settings popover
    fireEvent.click(screen.getByRole('button', { name: /output volume settings/i }))

    const duckSwitch = screen.getByRole('switch', { name: /automatic audio ducking/i })
    expect(duckSwitch).toHaveAttribute('aria-checked', 'true')

    const speakingVolSlider = screen.getByRole('slider', {
      name: /movie volume while speaking/i,
    })
    expect(speakingVolSlider).toHaveValue('30')

    // Adjust speaking volume to 25%
    fireEvent.change(speakingVolSlider, { target: { value: '25' } })
    expect(screen.getByText('25%')).toBeInTheDocument()

    // Toggle Audio Ducking off -> slider hides cleanly
    fireEvent.click(duckSwitch)
    expect(duckSwitch).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.queryByRole('slider', { name: /movie volume while speaking/i }),
    ).not.toBeInTheDocument()

    // Remount and verify persistence
    unmount()

    render(
      <AuthProvider>
        <WebRTCProvider roomId="DUCK1" memberIds={[1]}>
          <VoiceChat />
          <VoiceUserDock userName="Listener" />
        </WebRTCProvider>
      </AuthProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /output volume settings/i }))
    const restoredSwitch = screen.getByRole('switch', {
      name: /automatic audio ducking/i,
    })
    expect(restoredSwitch).toHaveAttribute('aria-checked', 'false')

    // Re-enable and verify 25% speaking volume was preserved
    fireEvent.click(restoredSwitch)
    expect(
      screen.getByRole('slider', { name: /movie volume while speaking/i }),
    ).toHaveValue('25')
  })

  it('ducks HTML5 movie audio non-destructively and restores the user’s exact baseline volume', () => {
    const video = document.createElement('video')
    video.volume = 0.8

    const adapter = new Html5PlayerAdapter(video, 'file')

    // Duck to 30% -> effective volume is 0.8 * 0.3 = 0.24
    adapter.setDuckingMultiplier(0.3)
    expect(video.volume).toBeCloseTo(0.24, 2)

    // Repeated ducking calls MUST NOT compound (still 0.24, not 0.24 * 0.3!)
    adapter.setDuckingMultiplier(0.3)
    expect(video.volume).toBeCloseTo(0.24, 2)

    // Restoring to 1.0 restores user's exact 0.8 volume
    adapter.setDuckingMultiplier(1)
    expect(video.volume).toBeCloseTo(0.8, 2)

    adapter.destroy()
  })
})
