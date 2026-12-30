import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ConnectionState,
  Room as LiveKitRoom,
  RoomEvent,
  Track,
  type RemoteTrack,
} from 'livekit-client'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Maximize,
  MonitorOff,
  Navigation,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { ApiError, request } from '../api/client'
import { Alert } from './ui/Alert'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'
import { Spinner } from './ui/Spinner'

interface RemoteBrowserStageProps {
  roomId: string
  currentUrl: string
  quality: string
  canControl: boolean
  isClosed: boolean
  controllerLabel: string
  onStopRemoteBrowser: () => void
  stopPending: boolean
}

import { normalizePointerCoordinates } from '../lib/remoteBrowser/coordinates'

type RemoteInputPayload =
  | { type: 'click' | 'dblclick' | 'move'; nx: number; ny: number }
  | { type: 'scroll'; deltaX: number; deltaY: number }
  | { type: 'key'; key: string }
  | { type: 'type'; text: string }
  | { type: 'navigate'; action: 'goto' | 'back' | 'forward' | 'reload'; url?: string }

export function RemoteBrowserStage({
  roomId,
  currentUrl,
  quality,
  canControl,
  isClosed,
  controllerLabel,
  onStopRemoteBrowser,
  stopPending,
}: RemoteBrowserStageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stageContainerRef = useRef<HTMLDivElement | null>(null)
  const lkRoomRef = useRef<LiveKitRoom | null>(null)

  const [lkState, setLkState] = useState<'connecting' | 'connected' | 'reconnecting' | 'error'>(
    'connecting',
  )
  const [hasVideo, setHasVideo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [localMuted, setLocalMuted] = useState(false)
  const [localVolume, setLocalVolume] = useState(1)

  const [urlDraft, setUrlDraft] = useState<{ base: string; value: string }>({
    base: currentUrl,
    value: currentUrl,
  })
  const [textDraft, setTextDraft] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)

  const displayedUrl = urlDraft.base === currentUrl ? urlDraft.value : currentUrl

  const sendInput = useCallback(
    async (payload: RemoteInputPayload) => {
      if (!canControl || isClosed) return
      setInputError(null)

      // Navigation goes through Laravel REST so SSRF validation + SharedNavigationUpdated broadcast run
      const useDataChannel =
        payload.type !== 'navigate' &&
        lkRoomRef.current &&
        lkRoomRef.current.state === ConnectionState.Connected &&
        lkRoomRef.current.localParticipant.permissions?.canPublishData

      if (useDataChannel && lkRoomRef.current) {
        try {
          const encoded = new TextEncoder().encode(JSON.stringify(payload))
          await lkRoomRef.current.localParticipant.publishData(encoded, {
            reliable: true,
          })
          return
        } catch {
          // Fall back to Laravel REST API below
        }
      }

      try {
        await request(`/rooms/${roomId}/remote-browser/input`, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      } catch (err) {
        setInputError(
          err instanceof ApiError ? err.message : 'Could not send remote browser input.',
        )
      }
    },
    [canControl, isClosed, roomId],
  )

  // Connect to LiveKit SFU for this room's remote browser stream
  useEffect(() => {
    if (!roomId || isClosed) return

    let cancelled = false
    let room: LiveKitRoom | null = null

    const attachTrack = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video && videoRef.current) {
        track.attach(videoRef.current)
        setHasVideo(true)
        void videoRef.current.play().catch(() => {})
      } else if (track.kind === Track.Kind.Audio && audioRef.current) {
        track.attach(audioRef.current)
        audioRef.current.volume = localVolume
        audioRef.current.muted = localMuted
        void audioRef.current.play().catch(() => {
          if (!cancelled) setAudioBlocked(true)
        })
      }
    }

    const detachTrack = (track: RemoteTrack) => {
      track.detach()
      if (track.kind === Track.Kind.Video) {
        setHasVideo(false)
      }
    }

    void (async () => {
      try {
        const res = await request<{
          data: { token: string; url: string; room_name: string }
        }>(`/rooms/${roomId}/remote-browser/token`, { method: 'POST' })

        if (cancelled) return
        const { token, url } = res.data

        room = new LiveKitRoom({
          adaptiveStream: true,
          dynacast: true,
        })
        lkRoomRef.current = room

        room
          .on(RoomEvent.TrackSubscribed, (track) => {
            if (!cancelled) attachTrack(track)
          })
          .on(RoomEvent.TrackUnsubscribed, (track) => {
            if (!cancelled) detachTrack(track)
          })
          .on(RoomEvent.ConnectionStateChanged, (state) => {
            if (cancelled) return
            if (state === ConnectionState.Connected) setLkState('connected')
            else if (state === ConnectionState.Reconnecting) setLkState('reconnecting')
          })
          .on(RoomEvent.AudioPlaybackStatusChanged, () => {
            if (!cancelled && room) {
              setAudioBlocked(!room.canPlaybackAudio)
            }
          })

        await room.connect(url, token)
        if (cancelled) {
          await room.disconnect()
          return
        }

        setLkState('connected')
        setError(null)

        // Attach any already-published tracks
        room.remoteParticipants.forEach((participant) => {
          participant.trackPublications.forEach((pub) => {
            if (pub.track && pub.isSubscribed) {
              attachTrack(pub.track)
            }
          })
        })
      } catch (err) {
        if (cancelled) return
        setLkState('error')
        setError(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Could not connect to LiveKit stream.',
        )
      }
    })()

    return () => {
      cancelled = true
      lkRoomRef.current = null
      if (room) {
        void room.disconnect()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClosed, roomId])

  // Apply local viewer volume/mute independently
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = localVolume
      audioRef.current.muted = localMuted
    }
  }, [localMuted, localVolume])

  const handleEnableAudio = async () => {
    try {
      await lkRoomRef.current?.startAudio()
      if (audioRef.current) {
        audioRef.current.muted = false
        await audioRef.current.play()
      }
      setLocalMuted(false)
      setAudioBlocked(false)
    } catch {
      // Keep button visible if blocked
    }
  }

  const handleVideoClick = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!canControl || isClosed || !videoRef.current) return
    const coords = normalizePointerCoordinates(
      e.clientX,
      e.clientY,
      videoRef.current.getBoundingClientRect(),
    )
    void sendInput({ type: 'click', ...coords })
  }

  const handleVideoDoubleClick = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!canControl || isClosed || !videoRef.current) return
    const coords = normalizePointerCoordinates(
      e.clientX,
      e.clientY,
      videoRef.current.getBoundingClientRect(),
    )
    void sendInput({ type: 'dblclick', ...coords })
  }

  const handleVideoWheel = (e: React.WheelEvent<HTMLVideoElement>) => {
    if (!canControl || isClosed) return
    e.preventDefault()
    void sendInput({ type: 'scroll', deltaX: e.deltaX, deltaY: e.deltaY })
  }

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canControl || isClosed || !displayedUrl.trim()) return
    void sendInput({ type: 'navigate', action: 'goto', url: displayedUrl.trim() })
  }

  const handleTypeSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canControl || isClosed || !textDraft.trim()) return
    const text = textDraft
    setTextDraft('')
    void sendInput({ type: 'type', text })
  }

  const handleFullscreen = () => {
    const el = stageContainerRef.current
    if (!el) return
    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else {
      void el.requestFullscreen?.()
    }
  }

  return (
    <div className="space-y-3">
      {/* Remote Browser Header & Shared Address Bar */}
      <div className="rounded-xl border border-emerald-500/35 bg-slate-900/95 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  lkState === 'connected' && hasVideo
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-amber-400'
                }`}
              />
              Remote Browser ({quality} · LiveKit SFU)
            </Badge>
            <span className="text-xs text-slate-300">
              {canControl
                ? 'You have live click, scroll & keyboard control'
                : `Watch only · Controlled by ${controllerLabel}`}
            </span>
          </div>

          {canControl && !isClosed && (
            <Button
              variant="danger"
              size="sm"
              isLoading={stopPending}
              disabled={stopPending}
              onClick={onStopRemoteBrowser}
              className="gap-1.5 text-xs"
            >
              <MonitorOff className="h-3.5 w-3.5" aria-hidden="true" />
              Stop Remote Browser
            </Button>
          )}
        </div>

        <form onSubmit={handleUrlSubmit} className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Remote Back"
            disabled={!canControl || isClosed}
            onClick={() => void sendInput({ type: 'navigate', action: 'back' })}
            className="px-2 shrink-0"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Remote Forward"
            disabled={!canControl || isClosed}
            onClick={() => void sendInput({ type: 'navigate', action: 'forward' })}
            className="px-2 shrink-0"
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Remote Reload"
            disabled={!canControl || isClosed}
            onClick={() => void sendInput({ type: 'navigate', action: 'reload' })}
            className="px-2 shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <input
            type="url"
            aria-label="Remote browser URL"
            value={displayedUrl}
            onChange={(e) => setUrlDraft({ base: currentUrl, value: e.target.value })}
            readOnly={!canControl || isClosed}
            className={`h-9 flex-1 min-w-0 rounded-lg border px-3 text-xs sm:text-sm focus:outline-none ${
              canControl && !isClosed
                ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-purple-500'
                : 'border-slate-800 bg-slate-950/60 text-slate-400 cursor-default'
            }`}
          />
          {canControl && !isClosed && (
            <Button type="submit" size="sm" className="gap-1 shrink-0">
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              Go
            </Button>
          )}
        </form>
      </div>

      {/* LiveKit Video & Audio Viewport */}
      <div
        ref={stageContainerRef}
        className="relative aspect-video w-full overflow-hidden rounded-xl border border-slate-800 bg-black"
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Shared remote browser stream"
          onClick={handleVideoClick}
          onDoubleClick={handleVideoDoubleClick}
          onWheel={handleVideoWheel}
          className={`h-full w-full bg-black object-contain select-none ${
            canControl && !isClosed ? 'cursor-pointer' : 'cursor-default'
          }`}
        />
        <audio ref={audioRef} autoPlay playsInline />

        {!hasVideo && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 p-6 text-center gap-3">
            <Spinner text="Connecting to shared remote browser stream..." />
            <p className="text-xs text-slate-400 max-w-md">
              Starting isolated Chromium session and LiveKit WebRTC video/audio stream ({lkState}).
            </p>
          </div>
        )}
      </div>

      {audioBlocked && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-500/40 bg-purple-500/10 px-4 py-3">
          <p className="text-sm text-purple-100">
            Tap to unlock synchronized audio from the shared browser.
          </p>
          <Button size="sm" onClick={() => void handleEnableAudio()} className="gap-1.5 shrink-0">
            <Volume2 className="h-4 w-4" aria-hidden="true" />
            Tap to enable audio
          </Button>
        </div>
      )}

      {/* Local Viewer Audio/Fullscreen + Controller Touch/Keyboard Quick Controls */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={localMuted ? 'Unmute local audio' : 'Mute local audio'}
              onClick={() => setLocalMuted((m) => !m)}
              className="gap-1.5 text-xs"
            >
              {localMuted ? (
                <VolumeX className="h-4 w-4 text-red-400" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              )}
              {localMuted ? 'Muted' : 'Audio'}
            </Button>
            <input
              type="range"
              aria-label="Local volume"
              min={0}
              max={1}
              step={0.05}
              value={localMuted ? 0 : localVolume}
              onChange={(e) => {
                const v = Number(e.target.value)
                setLocalVolume(v)
                if (v > 0 && localMuted) setLocalMuted(false)
              }}
              className="w-24 accent-purple-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canControl && !isClosed && (
              <>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void sendInput({ type: 'key', key: 'Space' })}
                  className="gap-1 text-xs"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Play / Pause
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void sendInput({ type: 'key', key: 'ArrowLeft' })}
                  className="gap-1 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  -10s
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void sendInput({ type: 'key', key: 'ArrowRight' })}
                  className="gap-1 text-xs"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  +10s
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Scroll up"
                  onClick={() => void sendInput({ type: 'scroll', deltaX: 0, deltaY: -350 })}
                  className="px-2"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Scroll down"
                  onClick={() => void sendInput({ type: 'scroll', deltaX: 0, deltaY: 350 })}
                  className="px-2"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Fullscreen"
              onClick={handleFullscreen}
              className="gap-1 text-xs"
            >
              <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
              Fullscreen
            </Button>
          </div>
        </div>

        {canControl && !isClosed && (
          <form onSubmit={handleTypeSubmit} className="flex items-center gap-2">
            <input
              type="text"
              aria-label="Type into remote browser"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Click a search box on the video, then type here to search..."
              maxLength={200}
              className="h-8 flex-1 min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs text-slate-100 focus:border-purple-500 focus:outline-none"
            />
            <Button type="submit" size="sm" variant="secondary" className="gap-1 text-xs shrink-0">
              <Send className="h-3 w-3" aria-hidden="true" />
              Type
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void sendInput({ type: 'key', key: 'Enter' })}
              className="text-xs shrink-0"
            >
              Enter
            </Button>
          </form>
        )}
      </div>

      {error && <Alert type="error">{error}</Alert>}
      {inputError && <Alert type="error">{inputError}</Alert>}
    </div>
  )
}
