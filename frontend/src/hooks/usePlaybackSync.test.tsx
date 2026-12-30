import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetCsrfCookie } from '../api/client'
import {
  AutoplayBlockedError,
  calculateExpectedPositionMs,
  type PlaybackState,
  type PlayerAdapter,
  type PlayerState,
} from '../lib/player/types'
import { usePlaybackSync } from './usePlaybackSync'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createMockAdapter(options?: { failAutoplay?: boolean }) {
  let positionMs = 0
  let rate = 1
  const readyCbs = new Set<() => void>()
  const stateCbs = new Set<(state: PlayerState) => void>()
  const errorCbs = new Set<(msg: string) => void>()

  const unlockAndPlayMock = vi.fn()
  let shouldFailAutoplay = Boolean(options?.failAutoplay)

  const playMock = vi.fn<() => Promise<void>>(async () => {
    if (shouldFailAutoplay) {
      throw new AutoplayBlockedError()
    }
  })
  const pauseMock = vi.fn<() => Promise<void>>(async () => {})
  const seekMock = vi.fn<(ms: number) => Promise<void>>(async (ms: number) => {
    positionMs = ms
  })
  const rateMock = vi.fn<(nextRate: number) => Promise<void>>(async (nextRate: number) => {
    rate = nextRate
  })

  const adapter: PlayerAdapter & {
    triggerReady: () => void
    triggerState: (state: PlayerState) => void
    setLocalPosition: (ms: number) => void
    playMock: typeof playMock
    pauseMock: typeof pauseMock
    seekMock: typeof seekMock
    rateMock: typeof rateMock
    unlockAndPlayMock: typeof unlockAndPlayMock
    setFailAutoplay: (fail: boolean) => void
  } = {
    provider: 'file',
    playMock,
    pauseMock,
    seekMock,
    rateMock,
    unlockAndPlayMock,
    setFailAutoplay(fail: boolean) {
      shouldFailAutoplay = fail
    },
    load: vi.fn(async () => {}),
    play: () => playMock(),
    unlockAndPlay: () => unlockAndPlayMock(),
    pause: () => pauseMock(),
    seek: (ms: number) => seekMock(ms),
    getPosition: vi.fn(async () => positionMs),
    getDuration: vi.fn(async () => 120000),
    setRate: (nextRate: number) => rateMock(nextRate),
    destroy: vi.fn(),
    onReady(cb) {
      readyCbs.add(cb)
      return () => readyCbs.delete(cb)
    },
    onStateChange(cb) {
      stateCbs.add(cb)
      return () => stateCbs.delete(cb)
    },
    onError(cb) {
      errorCbs.add(cb)
      return () => errorCbs.delete(cb)
    },
    triggerReady() {
      readyCbs.forEach((cb) => cb())
    },
    triggerState(state) {
      stateCbs.forEach((cb) => cb(state))
    },
    setLocalPosition(ms) {
      positionMs = ms
    },
  }

  void rate
  return adapter
}

describe('calculateExpectedPositionMs', () => {
  it('returns anchored position when paused and advances by rate when playing', () => {
    const paused: PlaybackState = {
      provider: 'file',
      source_url: 'https://example.com/video.mp4',
      position_ms: 10000,
      is_playing: false,
      playback_rate: 1.5,
      anchored_at: 1000,
      version: 1,
    }
    expect(calculateExpectedPositionMs(paused, 5000)).toBe(10000)

    const playing: PlaybackState = { ...paused, is_playing: true }
    expect(calculateExpectedPositionMs(playing, 5000)).toBe(16000)
  })
})

describe('usePlaybackSync', () => {
  beforeEach(() => {
    resetCsrfCookie()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ignores older versions, sends host commands, and recovers from 409 conflicts', async () => {
    const now = Date.now()
    const initial: PlaybackState = {
      provider: 'file',
      source_url: 'https://example.com/video.mp4',
      position_ms: 5000,
      is_playing: false,
      playback_rate: 1,
      anchored_at: now,
      version: 2,
    }

    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/sanctum/csrf-cookie')) {
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      if (url.endsWith('/api/time')) {
        return Promise.resolve(jsonResponse({ success: true, data: { server_time_ms: Date.now() } }))
      }
      if (url.endsWith('/api/rooms/ROOM1/playback') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { action: string; position_ms?: number }
        if (body.action === 'seek') {
          return Promise.resolve(
            jsonResponse(
              {
                success: false,
                message: 'Version conflict',
                data: { ...initial, position_ms: 42000, is_playing: true, version: 5 },
              },
              409,
            ),
          )
        }
        return Promise.resolve(
          jsonResponse({
            success: true,
            data: { ...initial, is_playing: true, position_ms: body.position_ms ?? 5000, version: 3 },
          }),
        )
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    const adapter = createMockAdapter()

    const { result } = renderHook(() =>
      usePlaybackSync({
        roomId: 'ROOM1',
        isHost: true,
        isClosed: false,
        enabled: true,
        initialState: initial,
        adapter,
      }),
    )

    act(() => {
      adapter.triggerReady()
    })

    // Older version is ignored
    let accepted = true
    act(() => {
      accepted = result.current.acceptServerState({ ...initial, version: 1, position_ms: 999 })
    })
    expect(accepted).toBe(false)
    expect(result.current.playbackState?.version).toBe(2)

    // Host play sends POST and advances version to 3
    await act(async () => {
      await result.current.hostPlay()
    })
    expect(result.current.playbackState?.version).toBe(3)
    expect(result.current.playbackState?.is_playing).toBe(true)

    // 409 conflict adopts latest server state (version 5, 42000ms)
    await act(async () => {
      await result.current.hostSeek(30000)
    })
    expect(result.current.playbackState?.version).toBe(5)
    expect(result.current.playbackState?.position_ms).toBe(42000)
  })

  it('surfaces autoplayBlocked when browser blocks automatic playback', async () => {
    const now = Date.now()
    const playing: PlaybackState = {
      provider: 'file',
      source_url: 'https://example.com/video.mp4',
      position_ms: 1000,
      is_playing: true,
      playback_rate: 1,
      anchored_at: now,
      version: 1,
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ success: true, data: { server_time_ms: Date.now() } }),
      ),
    )

    const adapter = createMockAdapter({ failAutoplay: true })

    const { result } = renderHook(() =>
      usePlaybackSync({
        roomId: 'ROOM1',
        isHost: false,
        isClosed: false,
        enabled: true,
        initialState: playing,
        adapter,
      }),
    )

    act(() => {
      adapter.triggerReady()
    })

    await waitFor(() => {
      expect(result.current.autoplayBlocked).toBe(true)
    })

    // First user tap anywhere on the screen synchronously unlocks & unmutes playback
    adapter.setFailAutoplay(false)
    act(() => {
      window.dispatchEvent(new Event('pointerdown'))
    })

    await waitFor(() => {
      expect(adapter.unlockAndPlayMock).toHaveBeenCalledTimes(1)
      expect(result.current.autoplayBlocked).toBe(false)
    })
  })
})
