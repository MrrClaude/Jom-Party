import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, request } from '../api/client'
import {
  AutoplayBlockedError,
  calculateExpectedPositionMs,
  type PlaybackState,
  type PlayerAdapter,
  type PlayerState,
} from '../lib/player/types'

interface UsePlaybackSyncOptions {
  roomId?: string
  isHost: boolean
  isClosed: boolean
  enabled: boolean
  initialState: PlaybackState | null
  adapter: PlayerAdapter | null
  onStateAccepted?: (state: PlaybackState) => void
}

const DRIFT_IGNORE_MS = 300
const DRIFT_SEEK_MS = 1500
const LOOP_GUARD_MS = 1400

export async function estimateServerClockOffset(): Promise<number> {
  let bestRtt = Number.POSITIVE_INFINITY
  let bestOffset = 0

  for (let i = 0; i < 3; i += 1) {
    const t0 = Date.now()
    try {
      const res = await request<{ data: { server_time_ms: number } }>('/time')
      const t1 = Date.now()
      const serverTime = res.data?.server_time_ms
      if (typeof serverTime === 'number' && Number.isFinite(serverTime)) {
        const rtt = t1 - t0
        if (rtt < bestRtt) {
          bestRtt = rtt
          bestOffset = Math.round(serverTime - (t0 + rtt / 2))
        }
      }
    } catch {
      // Ignore transient sample failures
    }
  }

  return bestOffset
}

export function usePlaybackSync({
  roomId,
  isHost,
  isClosed,
  enabled,
  initialState,
  adapter,
  onStateAccepted,
}: UsePlaybackSyncOptions) {
  const [playbackState, setPlaybackState] = useState<PlaybackState | null>(initialState)
  const [readyAdapter, setReadyAdapter] = useState<PlayerAdapter | null>(null)
  const [playerError, setPlayerError] = useState<string | null>(null)
  const playerReady = Boolean(adapter && enabled && readyAdapter === adapter)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [needsResync, setNeedsResync] = useState(false)
  const [commandPending, setCommandPending] = useState(false)
  const [commandError, setCommandError] = useState<string | null>(null)
  const [displayPositionMs, setDisplayPositionMs] = useState(
    initialState?.position_ms ?? 0,
  )
  const [durationMs, setDurationMs] = useState(0)

  const clockOffsetRef = useRef(0)
  const stateRef = useRef<PlaybackState | null>(initialState)
  const adapterRef = useRef<PlayerAdapter | null>(adapter)
  const playerReadyRef = useRef(false)
  const applyingUntilRef = useRef(0)
  const isHostRef = useRef(isHost)
  const enabledRef = useRef(enabled)

  useEffect(() => {
    adapterRef.current = adapter
  }, [adapter])

  useEffect(() => {
    isHostRef.current = isHost
  }, [isHost])

  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  const getServerNowMs = useCallback(() => Date.now() + clockOffsetRef.current, [])

  const markApplying = useCallback((duration = LOOP_GUARD_MS) => {
    applyingUntilRef.current = Date.now() + duration
  }, [])

  const applyStateToAdapter = useCallback(
    async (state: PlaybackState, forceSeek = false) => {
      const currentAdapter = adapterRef.current
      if (!currentAdapter || !playerReadyRef.current || !enabledRef.current) {
        return
      }

      markApplying()

      const expectedMs = calculateExpectedPositionMs(state, getServerNowMs())
      setDisplayPositionMs(expectedMs)

      try {
        await currentAdapter.setRate(state.playback_rate || 1)
        const actualMs = await currentAdapter.getPosition()
        if (forceSeek || Math.abs(expectedMs - actualMs) > DRIFT_IGNORE_MS) {
          await currentAdapter.seek(expectedMs)
        }

        if (state.is_playing) {
          try {
            await currentAdapter.play()
            setAutoplayBlocked(false)
          } catch (err) {
            if (err instanceof AutoplayBlockedError) {
              setAutoplayBlocked(true)
            }
          }
        } else {
          await currentAdapter.pause()
          setAutoplayBlocked(false)
        }
        setNeedsResync(false)
      } catch {
        // Adapter errors are surfaced via onError
      }
    },
    [getServerNowMs, markApplying],
  )

  const acceptServerState = useCallback(
    (incoming: PlaybackState, options?: { forceApply?: boolean; forceSeek?: boolean }) => {
      const current = stateRef.current
      if (
        !options?.forceApply &&
        current &&
        incoming.version < current.version
      ) {
        return false
      }

      const sourceChanged =
        Boolean(current?.source_url) &&
        Boolean(incoming.source_url) &&
        current?.source_url !== incoming.source_url

      stateRef.current = incoming
      setPlaybackState(incoming)
      setDisplayPositionMs(calculateExpectedPositionMs(incoming, getServerNowMs()))
      onStateAccepted?.(incoming)

      // When source_url changes, wait for the adapter to load the new URL and fire onReady
      // so we play the new video cleanly from 00:00 instead of playing the old video first.
      if (!sourceChanged && playerReadyRef.current && enabledRef.current) {
        void applyStateToAdapter(incoming, Boolean(options?.forceSeek))
      }

      return true
    },
    [applyStateToAdapter, getServerNowMs, onStateAccepted],
  )

  // Seed initial state when room loads
  useEffect(() => {
    if (!initialState) return
    const current = stateRef.current
    if (!current || initialState.version > current.version) {
      acceptServerState(initialState, { forceSeek: true })
    }
  }, [acceptServerState, initialState])

  const syncClock = useCallback(async () => {
    clockOffsetRef.current = await estimateServerClockOffset()
  }, [])

  const fetchLatestPlayback = useCallback(async () => {
    if (!roomId || isClosed) return
    try {
      const res = await request<{ data: PlaybackState }>(
        `/rooms/${roomId}/playback`,
      )
      if (res.data) {
        acceptServerState(res.data, { forceApply: true, forceSeek: true })
      }
    } catch {
      // Room-level errors are handled by WatchRoom
    }
  }, [acceptServerState, isClosed, roomId])

  // Initial clock estimation
  useEffect(() => {
    if (!roomId || isClosed || !enabled) return
    void syncClock()
  }, [enabled, isClosed, roomId, syncClock])

  const sendHostCommand = useCallback(
    async (
      action: 'play' | 'pause' | 'seek' | 'rate',
      payload: { position_ms?: number; rate?: number } = {},
    ) => {
      if (!roomId || !isHostRef.current || isClosed) return
      setCommandError(null)
      setCommandPending(true)

      const currentVersion = stateRef.current?.version
      try {
        const res = await request<{ data: PlaybackState }>(
          `/rooms/${roomId}/playback`,
          {
            method: 'POST',
            body: JSON.stringify({
              action,
              ...payload,
              ...(currentVersion ? { expected_version: currentVersion } : {}),
            }),
          },
        )
        if (res.data) {
          acceptServerState(res.data, {
            forceApply: true,
            forceSeek: action === 'seek',
          })
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.data) {
          acceptServerState(err.data as PlaybackState, {
            forceApply: true,
            forceSeek: true,
          })
          return
        }
        setCommandError(
          err instanceof ApiError
            ? err.message
            : 'Could not update playback state.',
        )
      } finally {
        setCommandPending(false)
      }
    },
    [acceptServerState, isClosed, roomId],
  )

  // Wire adapter lifecycle events (ready, stateChange, error)
  useEffect(() => {
    if (!adapter || !enabled) {
      playerReadyRef.current = false
      return
    }

    playerReadyRef.current = false

    const offReady = adapter.onReady(() => {
      playerReadyRef.current = true
      setReadyAdapter(adapter)
      setPlayerError(null)
      void adapter.getDuration().then((d) => {
        if (d > 0) setDurationMs(d)
      })
      if (stateRef.current) {
        void applyStateToAdapter(stateRef.current, true)
      }
    })

    const offError = adapter.onError((msg) => {
      setPlayerError(msg)
    })

    const offState = adapter.onStateChange((nextState: PlayerState) => {
      if (!enabledRef.current || Date.now() < applyingUntilRef.current) {
        return
      }

      const current = stateRef.current
      if (!current) return

      if (isHostRef.current) {
        if (nextState === 'playing' && !current.is_playing) {
          void adapter.getPosition().then((pos) => {
            void sendHostCommand('play', { position_ms: pos })
          })
        } else if (nextState === 'paused' && current.is_playing) {
          void adapter.getPosition().then((pos) => {
            void sendHostCommand('pause', { position_ms: pos })
          })
        }
      } else {
        // Non-host member paused/played locally -> move back to server state & offer Resync
        if (
          (nextState === 'paused' && current.is_playing) ||
          (nextState === 'playing' && !current.is_playing)
        ) {
          setNeedsResync(true)
          void applyStateToAdapter(current, true)
        }
      }
    })

    return () => {
      offReady()
      offError()
      offState()
    }
  }, [adapter, applyStateToAdapter, enabled, sendHostCommand])

  // 2-second drift check (per docs/PROJECT_SPEC.md Section 6.3)
  useEffect(() => {
    if (!adapter || !playerReady || !enabled || isClosed) return

    const timer = window.setInterval(() => {
      const current = stateRef.current
      if (!current || !current.is_playing || Date.now() < applyingUntilRef.current) {
        return
      }

      void (async () => {
        const expectedMs = calculateExpectedPositionMs(current, getServerNowMs())
        const actualMs = await adapter.getPosition()
        const driftMs = expectedMs - actualMs
        const absDrift = Math.abs(driftMs)
        const baseRate = current.playback_rate || 1

        if (absDrift < DRIFT_IGNORE_MS) {
          await adapter.setRate(baseRate)
          return
        }

        if (absDrift <= DRIFT_SEEK_MS) {
          if (adapter.provider === 'file' || adapter.provider === 'hls') {
            const nudged = driftMs > 0 ? baseRate * 1.05 : baseRate * 0.95
            await adapter.setRate(nudged)
          }
          return
        }

        // > 1500ms drift -> seek directly to expected position
        markApplying()
        await adapter.setRate(baseRate)
        await adapter.seek(expectedMs)
      })()
    }, 2000)

    return () => {
      window.clearInterval(timer)
    }
  }, [adapter, enabled, getServerNowMs, isClosed, markApplying, playerReady])

  // Live UI timestamp & duration ticker
  useEffect(() => {
    if (!enabled || isClosed) return

    const timer = window.setInterval(() => {
      const current = stateRef.current
      if (current) {
        setDisplayPositionMs(calculateExpectedPositionMs(current, getServerNowMs()))
      }
      if (adapterRef.current && playerReadyRef.current) {
        void adapterRef.current.getDuration().then((d) => {
          if (d > 0) setDurationMs(d)
        })
      }
    }, 500)

    return () => {
      window.clearInterval(timer)
    }
  }, [enabled, getServerNowMs, isClosed])

  // Resync on tab becoming visible (crucial for mobile Safari / Chrome)
  useEffect(() => {
    if (!roomId || !enabled || isClosed) return

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncClock().then(() => fetchLatestPlayback())
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, fetchLatestPlayback, isClosed, roomId, syncClock])

  const unlockPlayback = useCallback(() => {
    if (adapterRef.current && playerReadyRef.current) {
      adapterRef.current.unlockAndPlay?.()
    }
  }, [])

  const hostPlay = useCallback(async () => {
    // Synchronously unlock & unmute inside the tap/click event before any await (required on iOS Safari)
    if (adapterRef.current && playerReadyRef.current) {
      markApplying()
      adapterRef.current.unlockAndPlay?.()
    }
    const pos =
      adapterRef.current && playerReadyRef.current
        ? await adapterRef.current.getPosition()
        : stateRef.current?.position_ms ?? 0
    await sendHostCommand('play', { position_ms: pos })
  }, [markApplying, sendHostCommand])

  const hostPause = useCallback(async () => {
    const pos =
      adapterRef.current && playerReadyRef.current
        ? await adapterRef.current.getPosition()
        : stateRef.current?.position_ms ?? 0
    await sendHostCommand('pause', { position_ms: pos })
  }, [sendHostCommand])

  const hostSeek = useCallback(
    async (positionMs: number) => {
      const clamped = Math.max(0, Math.round(positionMs))
      await sendHostCommand('seek', { position_ms: clamped })
    },
    [sendHostCommand],
  )

  const hostSeekBy = useCallback(
    async (deltaMs: number) => {
      const current = stateRef.current
      const baseMs = current
        ? calculateExpectedPositionMs(current, getServerNowMs())
        : 0
      const maxMs = durationMs > 0 ? durationMs : Number.MAX_SAFE_INTEGER
      const target = Math.min(maxMs, Math.max(0, baseMs + deltaMs))
      await sendHostCommand('seek', { position_ms: target })
    },
    [durationMs, getServerNowMs, sendHostCommand],
  )

  const hostSetRate = useCallback(
    async (rate: number) => {
      await sendHostCommand('rate', { rate })
    },
    [sendHostCommand],
  )

  const resync = useCallback(async () => {
    await syncClock()
    await fetchLatestPlayback()
    if (stateRef.current) {
      await applyStateToAdapter(stateRef.current, true)
    }
  }, [applyStateToAdapter, fetchLatestPlayback, syncClock])

  const handleTapToJoinPlayback = useCallback(async () => {
    const currentAdapter = adapterRef.current
    const current = stateRef.current
    if (!currentAdapter || !current) return

    markApplying()
    // Call synchronously inside user gesture before any await so iOS Safari unlocks unmuted sound
    currentAdapter.unlockAndPlay?.()

    try {
      const expectedMs = calculateExpectedPositionMs(current, getServerNowMs())
      await currentAdapter.seek(expectedMs)
      await currentAdapter.setRate(current.playback_rate || 1)
      await currentAdapter.play()
      setAutoplayBlocked(false)
      setNeedsResync(false)
    } catch {
      // Keep banner visible if still blocked
    }
  }, [getServerNowMs, markApplying])

  // Automatically unlock & unmute playback on the user's very first tap/click/key anywhere
  // when mobile Safari/Chrome blocked unmuted autoplay on initial load
  useEffect(() => {
    if (!autoplayBlocked || !enabled || isClosed) return

    const handleFirstInteraction = () => {
      void handleTapToJoinPlayback()
    }

    window.addEventListener('pointerdown', handleFirstInteraction, { passive: true })
    window.addEventListener('touchstart', handleFirstInteraction, { passive: true })
    window.addEventListener('keydown', handleFirstInteraction, { passive: true })

    return () => {
      window.removeEventListener('pointerdown', handleFirstInteraction)
      window.removeEventListener('touchstart', handleFirstInteraction)
      window.removeEventListener('keydown', handleFirstInteraction)
    }
  }, [autoplayBlocked, enabled, handleTapToJoinPlayback, isClosed])

  return {
    playbackState,
    playerReady,
    playerError,
    autoplayBlocked,
    needsResync,
    commandPending,
    commandError,
    displayPositionMs,
    durationMs,
    acceptServerState,
    fetchLatestPlayback,
    syncClock,
    unlockPlayback,
    hostPlay,
    hostPause,
    hostSeek,
    hostSeekBy,
    hostSetRate,
    resync,
    handleTapToJoinPlayback,
  }
}
