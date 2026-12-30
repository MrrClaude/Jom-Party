import { useEffect, useRef, useState } from 'react'
import {
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Volume2,
} from 'lucide-react'
import { Alert } from './ui/Alert'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'
import { useWebRTC } from '../context/WebRTCContext'
import {
  DEFAULT_AUDIO_DUCKING_CONFIG,
  stepDuckingMultiplier,
} from '../lib/audio/audioDucking'
import { Html5PlayerAdapter } from '../lib/player/html5Adapter'
import { VimeoPlayerAdapter } from '../lib/player/vimeoAdapter'
import { YouTubePlayerAdapter } from '../lib/player/youtubeAdapter'
import {
  formatTimeMs,
  type PlaybackState,
  type PlayerAdapter,
} from '../lib/player/types'

interface SyncedVideoPlayerProps {
  sourceUrl: string
  provider: 'file' | 'hls' | 'youtube' | 'vimeo'
  embedUrl: string | null
  sourceLabel: string
  isHost: boolean
  isClosed: boolean
  playbackState: PlaybackState | null
  playerError: string | null
  commandError: string | null
  commandPending: boolean
  autoplayBlocked: boolean
  needsResync: boolean
  displayPositionMs: number
  durationMs: number
  onAdapterChange: (adapter: PlayerAdapter | null) => void
  onHostPlay: () => void
  onHostPause: () => void
  onHostSeek: (positionMs: number) => void
  onHostSeekBy: (deltaMs: number) => void
  onHostSetRate: (rate: number) => void
  onResync: () => void
  onTapToJoinPlayback: () => void
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2]

export function SyncedVideoPlayer({
  sourceUrl,
  provider,
  embedUrl,
  sourceLabel,
  isHost,
  isClosed,
  playbackState,
  playerError,
  commandError,
  commandPending,
  autoplayBlocked,
  needsResync,
  displayPositionMs,
  durationMs,
  onAdapterChange,
  onHostPlay,
  onHostPause,
  onHostSeek,
  onHostSeekBy,
  onHostSetRate,
  onResync,
  onTapToJoinPlayback,
}: SyncedVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const embedContainerRef = useRef<HTMLDivElement | null>(null)
  const adapterRef = useRef<PlayerAdapter | null>(null)
  const appliedDuckRef = useRef(1)
  const [scrubValueMs, setScrubValueMs] = useState<number | null>(null)
  const [readyProvider, setReadyProvider] = useState<string | null>(null)
  const { duckingTargetMultiplier } = useWebRTC()
  const sdkReady = readyProvider === provider

  // Create/destroy the underlying player adapter ONLY when `provider` changes
  // so switching between two links of the same provider (e.g. YouTube -> YouTube)
  // loads smoothly in-place without flashing or losing autoplay readiness.
  useEffect(() => {
    let adapter: PlayerAdapter | null = null
    let offReady: (() => void) | null = null

    if (provider === 'file' || provider === 'hls') {
      if (videoRef.current) {
        adapter = new Html5PlayerAdapter(videoRef.current, provider)
      }
    } else if (provider === 'youtube') {
      if (embedContainerRef.current) {
        adapter = new YouTubePlayerAdapter(embedContainerRef.current)
      }
    } else if (provider === 'vimeo') {
      if (embedContainerRef.current) {
        adapter = new VimeoPlayerAdapter(embedContainerRef.current)
      }
    }

    if (adapter) {
      offReady = adapter.onReady(() => setReadyProvider(provider))
    }

    adapterRef.current = adapter
    onAdapterChange(adapter)

    return () => {
      offReady?.()
      adapterRef.current = null
      onAdapterChange(null)
      adapter?.destroy()
    }
  }, [onAdapterChange, provider])

  // Load new video URL smoothly into the active adapter whenever sourceUrl changes
  useEffect(() => {
    if (adapterRef.current && sourceUrl) {
      void adapterRef.current.load(sourceUrl)
    }
  }, [provider, sourceUrl])

  // Smooth non-destructive audio ducking on native synced movie players
  useEffect(() => {
    let rafId: number | null = null
    let lastTs = performance.now()

    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(100, now - lastTs))
      lastTs = now
      const next = stepDuckingMultiplier(
        appliedDuckRef.current,
        duckingTargetMultiplier,
        dt,
        DEFAULT_AUDIO_DUCKING_CONFIG,
      )
      appliedDuckRef.current = next
      adapterRef.current?.setDuckingMultiplier?.(next)

      if (Math.abs(next - duckingTargetMultiplier) >= 0.003) {
        rafId = window.requestAnimationFrame(tick)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [duckingTargetMultiplier])

  const isPlaying = Boolean(playbackState?.is_playing)
  const currentRate = playbackState?.playback_rate ?? 1
  const shownPositionMs = scrubValueMs ?? displayPositionMs
  const sliderMaxMs = Math.max(durationMs, shownPositionMs, 1000)
  const progressPercent =
    durationMs > 0 ? Math.min(100, Math.max(0, (shownPositionMs / durationMs) * 100)) : 0

  return (
    <div className="space-y-3">
      {provider === 'youtube' || provider === 'vimeo' ? (
        <div className="relative aspect-video w-full min-h-[200px] overflow-hidden rounded-xl border border-slate-800 bg-black">
          <div ref={embedContainerRef} className="h-full w-full" />
          {!sdkReady && embedUrl && (
            <iframe
              src={embedUrl}
              title="Watch room video player"
              className="absolute inset-0 h-full w-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          )}
        </div>
      ) : (
        <div className="w-full overflow-hidden rounded-xl border border-slate-800 bg-black">
          <video
            ref={videoRef}
            controls
            playsInline
            className="aspect-video w-full bg-black"
          >
            Your browser does not support HTML5 video playback.
          </video>
        </div>
      )}

      {autoplayBlocked && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-500/40 bg-purple-500/10 px-4 py-3">
          <p className="text-sm text-purple-100">
            Your browser paused automatic playback. Tap to join the room in sync.
          </p>
          <Button
            size="sm"
            onClick={onTapToJoinPlayback}
            className="gap-1.5 shrink-0"
          >
            <Volume2 className="h-4 w-4" aria-hidden="true" />
            Tap to join playback
          </Button>
        </div>
      )}

      {!isHost && needsResync && !autoplayBlocked && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5">
          <p className="text-xs sm:text-sm text-amber-100">
            Only the host controls room playback. Your player was moved back to the room state.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={onResync}
            className="gap-1.5 shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Resync
          </Button>
        </div>
      )}

      {/* Synced Playback Control Bar (placed outside the player frame per spec) */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isHost ? (
              <>
                <Button
                  size="sm"
                  disabled={isClosed || commandPending}
                  onClick={isPlaying ? onHostPause : onHostPlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="gap-1.5"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-4 w-4" aria-hidden="true" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" />
                      Play
                    </>
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isClosed || commandPending}
                  onClick={() => onHostSeekBy(-10000)}
                  aria-label="Seek back 10 seconds"
                  className="gap-1"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  -10s
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isClosed || commandPending}
                  onClick={() => onHostSeekBy(10000)}
                  aria-label="Seek forward 10 seconds"
                  className="gap-1"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  +10s
                </Button>
              </>
            ) : (
              <Badge variant={isPlaying ? 'secondary' : 'outline'} className="gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`}
                />
                {isPlaying ? 'Playing in sync' : 'Paused by host'}
              </Badge>
            )}

            <span className="font-mono text-xs text-slate-300 tabular-nums">
              {formatTimeMs(shownPositionMs)}
              {durationMs > 0 ? ` / ${formatTimeMs(durationMs)}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isHost ? (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                <span className="sr-only">Playback speed</span>
                <select
                  aria-label="Playback speed"
                  value={currentRate}
                  disabled={isClosed || commandPending}
                  onChange={(e) => onHostSetRate(Number(e.target.value))}
                  className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                >
                  {SPEED_OPTIONS.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}x
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              currentRate !== 1 && (
                <Badge variant="outline" className="text-xs">
                  {currentRate}x
                </Badge>
              )
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={onResync}
              className="gap-1.5 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Resync
            </Button>
          </div>
        </div>

        {isHost ? (
          <div className="flex items-center gap-3">
            <input
              type="range"
              aria-label="Seek timeline"
              min={0}
              max={sliderMaxMs}
              step={500}
              value={Math.min(shownPositionMs, sliderMaxMs)}
              disabled={isClosed || commandPending}
              onChange={(e) => setScrubValueMs(Number(e.target.value))}
              onMouseUp={(e) => {
                const target = Number((e.target as HTMLInputElement).value)
                setScrubValueMs(null)
                onHostSeek(target)
              }}
              onTouchEnd={(e) => {
                const target = Number((e.target as HTMLInputElement).value)
                setScrubValueMs(null)
                onHostSeek(target)
              }}
              onKeyUp={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  const target = Number((e.target as HTMLInputElement).value)
                  setScrubValueMs(null)
                  onHostSeek(target)
                }
              }}
              className="w-full accent-purple-500 cursor-pointer"
            />
          </div>
        ) : (
          <div className="space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-gradient-to-r from-purple-500 to-blue-500 transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <p className="text-xs text-slate-500">
              Host controls playback. Volume and fullscreen are yours.
            </p>
          </div>
        )}
      </div>

      {playerError && <Alert type="error">{playerError}</Alert>}
      {commandError && <Alert type="error">{commandError}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <Badge variant="outline">{sourceLabel}</Badge>
          <span className="text-slate-500">
            Synced via server clock ({isHost ? 'you control playback' : 'host controls playback'})
          </span>
        </div>
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-purple-400 hover:text-purple-300 transition-colors"
        >
          Open source in new tab
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  )
}
