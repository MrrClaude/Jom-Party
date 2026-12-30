import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Ban,
  Check,
  Copy,
  Crown,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  LogOut,
  Maximize,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  RefreshCw,
  ShieldAlert,
  Unlock,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Alert } from '../components/ui/Alert'
import { Avatar } from '../components/ui/Avatar'
import { Badge } from '../components/ui/Badge'
import { Card } from '../components/ui/Card'
import { Spinner } from '../components/ui/Spinner'
import {
  GuestControlPanel,
  type GuestControlState,
} from '../components/GuestControlPanel'
import { SharedWebsiteViewer } from '../components/SharedWebsiteViewer'
import { SyncedVideoPlayer } from '../components/SyncedVideoPlayer'
import { VoiceChat, VoiceUserDock } from '../components/VoiceChat'

const LazyRemoteBrowserStage = lazy(() =>
  import('../components/RemoteBrowserStage').then((m) => ({
    default: m.RemoteBrowserStage,
  })),
)
import { ApiError, request } from '../api/client'
import { useAuth } from '../hooks/useAuth'
import { usePlaybackSync } from '../hooks/usePlaybackSync'
import { useScreenShare } from '../hooks/useScreenShare'
import {
  getEcho,
  onEchoReconnect,
  subscribeEchoConnectionState,
  type EchoConnectionState,
} from '../lib/echo'
import { resolvePlaybackStrategy } from '../lib/playback/engineResolver'
import type { PlaybackState, PlayerAdapter } from '../lib/player/types'
import { detectVideoSource } from '../lib/videoSource'
import {
  DEFAULT_AUDIO_DUCKING_CONFIG,
  stepDuckingMultiplier,
} from '../lib/audio/audioDucking'
import {
  inferQualityTierFromDimensions,
  type ScreenShareQualityMetrics,
} from '../lib/webrtc/screenShareQuality'
import { useWebRTC } from '../context/WebRTCContext'
import { WebRTCProvider } from '../lib/webrtc/webrtcContext'

interface RoomDetails {
  id: string
  public_id: string
  code: string
  title: string
  host_id: number
  is_host: boolean
  is_locked: boolean
  closed_at: string | null
  provider: string | null
  source_url: string | null
  shared_url?: string | null
  can_go_back?: boolean
  can_go_forward?: boolean
  position_ms: number | null
  is_playing: boolean
  playback_rate?: number | null
  anchored_at?: number | null
  version?: number
  member_count: number
  my_voice_blocked?: boolean
  guest_control_enabled?: boolean
  controller_user_id?: number | null
  controller_name?: string | null
  can_control?: boolean
  can_control_playback?: boolean
  can_host_share?: boolean
  can_navigate?: boolean
  can_control_remote_browser?: boolean
  screen_sharing_active?: boolean
  screen_sharing_started_at?: string | null
  screen_sharing_label?: string | null
  screen_sharing_broadcaster_id?: number | null
  active_engine?: 'native' | 'host_share' | 'remote_browser' | 'screen_share' | string
  recommended_engine?: 'native' | 'host_share' | string
  remote_browser_enabled?: boolean
  remote_browser_active?: boolean
  remote_browser_quality?: string | null
  remote_browser_started_at?: string | null
}

interface RoomMember {
  user_id: number
  user_name: string | null
  avatar_path: string | null
  role: 'host' | 'member'
  joined_at: string | null
  voice_blocked?: boolean
  voice_blocked_at?: string | null
}

function PersonalVoiceBlockBadge({ userId }: { userId: number }) {
  const { isPersonallyBlocked } = useWebRTC()
  if (!isPersonallyBlocked(userId)) return null
  return (
    <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
      <VolumeX className="h-2.5 w-2.5" aria-hidden="true" />
      Blocked for me
    </span>
  )
}

function PersonalVoiceBlockButton({
  userId,
  userName,
}: {
  userId: number
  userName: string
}) {
  const { isPersonallyBlocked, blockVoiceForMe, unblockVoiceForMe } = useWebRTC()
  const blocked = isPersonallyBlocked(userId)

  return blocked ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      title={`Unblock ${userName}'s voice for you only`}
      aria-label={`Unblock ${userName} for me`}
      onClick={() => unblockVoiceForMe(userId)}
      className="h-6 px-2 gap-1 text-[11px] border-amber-500/40 text-amber-200 hover:bg-amber-500/15"
    >
      <Volume2 className="h-3 w-3" aria-hidden="true" />
      Unblock for me
    </Button>
  ) : (
    <Button
      type="button"
      variant="outline"
      size="sm"
      title={`Only blocks ${userName}'s voice for you. Others still hear them.`}
      aria-label={`Block ${userName} for me`}
      onClick={() => blockVoiceForMe(userId)}
      className="h-6 px-2 gap-1 text-[11px] border-slate-700 text-slate-300 hover:border-amber-500/40 hover:text-amber-200"
    >
      <VolumeX className="h-3 w-3" aria-hidden="true" />
      Block for me
    </Button>
  )
}

function PersonallyBlockedList({ members }: { members: RoomMember[] }) {
  const { personallyBlockedUserIds, unblockVoiceForMe } = useWebRTC()
  if (personallyBlockedUserIds.length === 0) return null

  const memberNameById = new Map(
    members.map((m) => [m.user_id, m.user_name ?? `Member #${m.user_id}`]),
  )

  return (
    <div
      aria-label="Voices I blocked"
      className="mx-1 mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-2"
    >
      <div className="space-y-0.5">
        <p className="text-[11px] font-semibold text-amber-200">
          Blocked by me ({personallyBlockedUserIds.length})
        </p>
        <p className="text-[10px] text-amber-100/75">
          Only affects what you hear. Other members can still hear them.
        </p>
      </div>
      <ul className="space-y-1">
        {personallyBlockedUserIds.map((uid) => {
          const name = memberNameById.get(uid) ?? `Member #${uid}`
          return (
            <li
              key={uid}
              className="flex items-center justify-between gap-2 text-xs text-amber-100"
            >
              <span className="truncate">{name}</span>
              <button
                type="button"
                onClick={() => unblockVoiceForMe(uid)}
                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/20 hover:text-white transition-colors"
              >
                Unblock
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function formatQualityBadgeLabel(
  metrics: ScreenShareQualityMetrics | undefined,
  videoSize: { width: number; height: number } | null,
): string {
  const width = metrics?.width ?? videoSize?.width ?? null
  const height = metrics?.height ?? videoSize?.height ?? null
  const tier =
    width || height
      ? inferQualityTierFromDimensions(width, height)
      : (metrics?.tier ?? '1080p')
  const fpsPart = metrics?.fps && metrics.fps > 0 ? ` · ${metrics.fps} FPS` : ''
  return `${tier}${fpsPart}`
}

function StreamVideo({
  stream,
  muted,
  label,
  qualityMetrics,
}: {
  stream: MediaStream
  muted: boolean
  label: string
  qualityMetrics?: ScreenShareQualityMetrics
}) {
  const { duckingTargetMultiplier, isMovieDucked, selectedOutputId } =
    useWebRTC()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [viewerMuted, setViewerMuted] = useState(false)
  const [viewerVolume, setViewerVolume] = useState(1)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(
    null,
  )

  const viewerMutedRef = useRef(viewerMuted)
  const viewerVolumeRef = useRef(viewerVolume)
  const appliedDuckRef = useRef(1)
  const awaitingGestureUnlockRef = useRef(false)

  useEffect(() => {
    viewerMutedRef.current = viewerMuted
    viewerVolumeRef.current = viewerVolume
  }, [viewerMuted, viewerVolume])

  // Attach MediaStream ONLY when `stream` or `muted` changes (never on volume drag or ducking!)
  // Automatically plays sound unmuted; if a browser enforces strict cold-load autoplay policy,
  // plays video immediately and automatically unmutes on the user's first tap/click/keypress anywhere.
  useEffect(() => {
    const el = videoRef.current as
      | (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> })
      | null
    if (!el) return

    let disposed = false
    awaitingGestureUnlockRef.current = false

    const applyUnmutedPlay = () => {
      if (disposed) return
      el.muted = muted ? true : viewerMutedRef.current
      el.volume = Math.max(
        0,
        Math.min(1, viewerVolumeRef.current * appliedDuckRef.current),
      )
      const playPromise = el.play()
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise
          .then(() => {
            awaitingGestureUnlockRef.current = false
          })
          .catch((err: unknown) => {
            if (disposed || muted) return
            const name = err instanceof DOMException ? err.name : ''
            // Transient AbortError while WebRTC audio/video tracks finish attaching: retry on canplay
            if (name === 'AbortError') return
            // Strict browser autoplay gate (e.g. cold page refresh with no prior gesture):
            // keep video playing and auto-unmute silently on the very first interaction anywhere
            awaitingGestureUnlockRef.current = true
            el.muted = true
            void el.play().catch(() => {})
          })
      }
    }

    el.srcObject = stream
    applyUnmutedPlay()

    const handleDimensions = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setVideoSize({ width: el.videoWidth, height: el.videoHeight })
      }
    }

    const handleCanPlay = () => {
      handleDimensions()
      if (!muted && !viewerMutedRef.current && (el.paused || el.muted)) {
        applyUnmutedPlay()
      }
    }

    const handleFirstUserInteraction = () => {
      if (disposed || muted || viewerMutedRef.current) return
      if (awaitingGestureUnlockRef.current || el.muted || el.paused) {
        applyUnmutedPlay()
      }
    }

    el.addEventListener('loadedmetadata', handleDimensions)
    el.addEventListener('resize', handleDimensions)
    el.addEventListener('canplay', handleCanPlay)
    window.addEventListener('pointerdown', handleFirstUserInteraction, {
      passive: true,
    })
    window.addEventListener('touchstart', handleFirstUserInteraction, {
      passive: true,
    })
    window.addEventListener('keydown', handleFirstUserInteraction, {
      passive: true,
    })

    return () => {
      disposed = true
      el.removeEventListener('loadedmetadata', handleDimensions)
      el.removeEventListener('resize', handleDimensions)
      el.removeEventListener('canplay', handleCanPlay)
      window.removeEventListener('pointerdown', handleFirstUserInteraction)
      window.removeEventListener('touchstart', handleFirstUserInteraction)
      window.removeEventListener('keydown', handleFirstUserInteraction)
    }
  }, [muted, stream])

  // Apply selected speaker output device without interrupting video playback
  useEffect(() => {
    if (muted || !selectedOutputId) return
    const el = videoRef.current as
      | (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> })
      | null
    if (el && typeof el.setSinkId === 'function') {
      void el.setSinkId(selectedOutputId).catch(() => {})
    }
  }, [muted, selectedOutputId])

  // Sync mute & user volume immediately (always scaled by active ducking multiplier,
  // never overwriting the user's slider value)
  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.muted = muted ? true : viewerMuted
    el.volume = Math.max(
      0,
      Math.min(1, viewerVolume * appliedDuckRef.current),
    )
  }, [muted, viewerMuted, viewerVolume])

  // Smooth fade-down (~150 ms) and fade-up (~500 ms) for Automatic Audio Ducking
  useEffect(() => {
    if (muted) return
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
      if (videoRef.current) {
        videoRef.current.volume = Math.max(
          0,
          Math.min(1, viewerVolumeRef.current * next),
        )
      }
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
  }, [duckingTargetMultiplier, muted])

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange)
    }
  }, [])

  const handleToggleViewerMute = () => {
    const el = videoRef.current
    const next = !viewerMuted
    setViewerMuted(next)
    if (el) {
      el.muted = next
      if (!next) {
        awaitingGestureUnlockRef.current = false
        el.volume = Math.max(
          0,
          Math.min(
            1,
            (viewerVolume > 0 ? viewerVolume : 1) * appliedDuckRef.current,
          ),
        )
        void el.play().catch(() => {})
      }
    }
  }

  const handleFullscreen = () => {
    const container = containerRef.current
    const videoEl = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null
    if (!container && !videoEl) return
    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else if (container && typeof container.requestFullscreen === 'function') {
      void container.requestFullscreen()
    } else if (videoEl && typeof videoEl.requestFullscreen === 'function') {
      void videoEl.requestFullscreen()
    } else if (videoEl && typeof videoEl.webkitEnterFullscreen === 'function') {
      // iOS Safari native video fullscreen fallback
      videoEl.webkitEnterFullscreen()
    }
  }

  const qualityLabel = formatQualityBadgeLabel(qualityMetrics, videoSize)
  const qualityTone =
    qualityMetrics?.connectionQuality === 'poor'
      ? 'bg-red-500/20 text-red-200 border-red-500/40'
      : qualityMetrics?.connectionQuality === 'fair'
        ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
        : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        className={`relative w-full overflow-hidden bg-black flex items-center justify-center ${
          isFullscreen
            ? 'h-screen w-screen rounded-none border-0'
            : 'aspect-video rounded-xl border border-slate-800'
        }`}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={muted || viewerMuted}
          aria-label={label}
          className="max-h-full max-w-full h-full w-full bg-black object-contain select-none pointer-events-none"
        />
        <span
          aria-label="Screen share quality"
          className={`pointer-events-none absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur-sm ${qualityTone}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {qualityLabel}
        </span>
      </div>

      {!muted && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={viewerMuted ? 'Unmute stream' : 'Mute stream'}
              onClick={handleToggleViewerMute}
              className="gap-1.5 text-xs"
            >
              {viewerMuted ? (
                <VolumeX className="h-4 w-4 text-red-400" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              )}
              {viewerMuted ? 'Unmute' : 'Mute'}
            </Button>
            <input
              type="range"
              aria-label="Stream volume"
              min={0}
              max={1}
              step={0.05}
              value={viewerMuted ? 0 : viewerVolume}
              onChange={(e) => {
                const v = Number(e.target.value)
                setViewerVolume(v)
                if (v > 0 && viewerMuted) setViewerMuted(false)
                if (videoRef.current) {
                  videoRef.current.volume = Math.max(
                    0,
                    Math.min(1, v * appliedDuckRef.current),
                  )
                  videoRef.current.muted = v === 0
                }
              }}
              className="w-24 accent-purple-500"
            />
            {isMovieDucked && !viewerMuted && (
              <span
                aria-label="Audio ducking active"
                className="rounded-full border border-indigo-400/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200"
              >
                Ducked
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">
              {qualityLabel} · Read-only
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              onClick={handleFullscreen}
              className="gap-1 text-xs"
            >
              <Maximize className="h-3.5 w-3.5" aria-hidden="true" />
              {isFullscreen ? 'Exit' : 'Fullscreen'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function VideoStage({
  roomId,
  sourceUrl,
  isHost,
  canControlPlayback,
  isClosed,
  remoteBrowserEnabled,
  remoteBrowserActive,
  remoteBrowserQuality,
  remoteBrowserStopPending,
  onStopRemoteBrowser,
  canGoBack,
  canGoForward,
  navPending,
  navError,
  onNavigateGoto,
  onNavigateBack,
  onNavigateForward,
  screenShareActive,
  screenShareLabel,
  isSharingLocally,
  hasShareAudioTrack,
  localStream,
  remoteStream,
  screenShareStatus,
  screenShareError,
  screenShareQuality,
  connectedViewerCount,
  screenShareSupported,
  onStartScreenShare,
  onStopScreenShare,
  onReconnectScreenShare,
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
}: {
  roomId: string
  sourceUrl: string | null
  isHost: boolean
  canControlPlayback: boolean
  isClosed: boolean
  remoteBrowserEnabled: boolean
  remoteBrowserActive: boolean
  remoteBrowserQuality: string
  remoteBrowserStopPending: boolean
  onStopRemoteBrowser: () => void
  canGoBack: boolean
  canGoForward: boolean
  navPending: boolean
  navError: string | null
  onNavigateGoto: (url: string) => void
  onNavigateBack: () => void
  onNavigateForward: () => void
  screenShareActive: boolean
  screenShareLabel: string | null
  isSharingLocally: boolean
  hasShareAudioTrack: boolean
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  screenShareStatus: string
  screenShareError: string | null
  screenShareQuality?: ScreenShareQualityMetrics
  connectedViewerCount: number
  screenShareSupported: boolean
  onStartScreenShare: () => void
  onStopScreenShare: () => void
  onReconnectScreenShare?: () => void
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
}) {
  // Optional Priority 3: Remote Browser Engine (lazy-loaded only when explicitly enabled on server)
  if (remoteBrowserEnabled && remoteBrowserActive && !isClosed) {
    return (
      <Suspense
        fallback={
          <div className="aspect-video w-full rounded-xl border border-slate-800 bg-slate-950 flex items-center justify-center p-6">
            <Spinner text="Loading remote browser..." />
          </div>
        }
      >
        <LazyRemoteBrowserStage
          roomId={roomId}
          currentUrl={sourceUrl ?? ''}
          quality={remoteBrowserQuality}
          canControl={isHost}
          isClosed={isClosed}
          controllerLabel="Host"
          onStopRemoteBrowser={onStopRemoteBrowser}
          stopPending={remoteBrowserStopPending}
        />
      </Suspense>
    )
  }

  // Priority 2 (Active Host Broadcast): Host is sharing an authorized browser tab locally
  if (isHost && isSharingLocally && localStream) {
    const bitrateSummary = screenShareQuality?.bitrateKbps
      ? ` · ${(screenShareQuality.bitrateKbps / 1000).toFixed(1)} Mbps`
      : ''
    const tierSummary = `${screenShareQuality?.tier ?? '1080p'}${
      screenShareQuality?.fps ? ` ${screenShareQuality.fps} FPS` : ''
    }${bitrateSummary}`

    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-emerald-200 min-w-0 flex-1">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-medium break-words [overflow-wrap:anywhere] min-w-0">
              Sharing tab: {screenShareLabel ?? 'Shared tab'}
            </span>
            <span className="text-xs text-emerald-300/80">
              ({connectedViewerCount} {connectedViewerCount === 1 ? 'viewer' : 'viewers'} connected · {tierSummary})
            </span>
          </div>
          <Button
            variant="danger"
            size="sm"
            onClick={onStopScreenShare}
            className="gap-1.5"
          >
            <MonitorOff className="h-4 w-4" aria-hidden="true" />
            Stop sharing
          </Button>
        </div>
        {!hasShareAudioTrack && (
          <Alert type="info" title="No tab audio detected">
            You shared this tab without audio. Stop sharing and pick a Chrome/Edge tab with “Share tab audio” checked so viewers hear sound.
          </Alert>
        )}
        <StreamVideo
          stream={localStream}
          muted={true}
          label="Local shared tab preview"
          qualityMetrics={screenShareQuality}
        />
        <p className="text-xs text-slate-400">
          Your local preview is muted to prevent echo. Adaptive clarity automatically scales between 1080p, 720p, and 480p per viewer to keep text crisp without freezing.
        </p>
      </div>
    )
  }

  // Priority 2 (Active Viewer): Member watching host's live shared tab (read-only)
  if (!isSharingLocally && screenShareActive && !isClosed) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-purple-500/40 bg-purple-500/10 px-4 py-2.5">
          <div className="flex items-center gap-2 text-sm text-purple-100 min-w-0 flex-1">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-purple-400 animate-pulse" />
            <span className="font-medium break-words [overflow-wrap:anywhere] min-w-0">
              Host is sharing a tab: {screenShareLabel ?? 'Shared tab'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">
              {screenShareQuality?.tier ?? '1080p'} · Live
            </Badge>
            {onReconnectScreenShare && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onReconnectScreenShare}
                className="h-7 px-2 text-xs gap-1"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Reconnect
              </Button>
            )}
          </div>
        </div>

        {remoteStream ? (
          <StreamVideo
            stream={remoteStream}
            muted={false}
            label="Shared tab stream"
            qualityMetrics={screenShareQuality}
          />
        ) : (
          <div className="aspect-video w-full rounded-xl border border-slate-800 bg-slate-950 flex flex-col items-center justify-center p-6 text-center gap-3">
            <Spinner text="Connecting to shared tab..." />
            <p className="text-xs text-slate-400 max-w-md">
              Establishing a direct WebRTC stream from Host. Status: {screenShareStatus}.
            </p>
          </div>
        )}

        {screenShareError && <Alert type="error">{screenShareError}</Alert>}
      </div>
    )
  }

  if (!sourceUrl) {
    return (
      <div className="aspect-video w-full rounded-xl border border-slate-800 bg-slate-900 flex flex-col items-center justify-center p-6 text-center">
        <p className="text-slate-300 font-medium">No video or website link has been set for this room yet.</p>
        <p className="text-sm text-slate-400 mt-1">
          The host can add a link or start Host Tab Sharing.
        </p>
      </div>
    )
  }

  const detected = detectVideoSource(sourceUrl)

  if (!detected.ok) {
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-6 space-y-3">
        <p className="text-amber-200 font-medium">This link cannot be loaded.</p>
        <p className="text-sm text-amber-100/80">{detected.reason}</p>
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-white underline"
        >
          Open link in a new tab
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
    )
  }

  // Priority 2 (Non-native URLs): Host Tab Share recommended + optional read-only preview
  if (detected.mode === 'website_embed') {
    return (
      <SharedWebsiteViewer
        currentUrl={sourceUrl}
        detected={detected}
        isHost={isHost}
        isClosed={isClosed}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        navPending={navPending}
        navError={navError}
        screenShareSupported={screenShareSupported}
        screenShareError={screenShareError}
        onNavigateGoto={onNavigateGoto}
        onNavigateBack={onNavigateBack}
        onNavigateForward={onNavigateForward}
        onStartScreenShare={onStartScreenShare}
      />
    )
  }

  // Priority 1: Native Player Engine (YouTube, Vimeo, MP4, WebM, HLS) with server-clock sync
  const resolvedProvider =
    detected.provider === 'youtube' ||
    detected.provider === 'vimeo' ||
    detected.provider === 'hls'
      ? detected.provider
      : 'file'

  return (
    <div className="space-y-3">
      <SyncedVideoPlayer
        sourceUrl={sourceUrl}
        provider={resolvedProvider}
        embedUrl={detected.embedUrl ?? null}
        sourceLabel={detected.label}
        isHost={canControlPlayback}
        isClosed={isClosed}
        playbackState={playbackState}
        playerError={playerError}
        commandError={commandError}
        commandPending={commandPending}
        autoplayBlocked={autoplayBlocked}
        needsResync={needsResync}
        displayPositionMs={displayPositionMs}
        durationMs={durationMs}
        onAdapterChange={onAdapterChange}
        onHostPlay={onHostPlay}
        onHostPause={onHostPause}
        onHostSeek={onHostSeek}
        onHostSeekBy={onHostSeekBy}
        onHostSetRate={onHostSetRate}
        onResync={onResync}
        onTapToJoinPlayback={onTapToJoinPlayback}
      />
      {screenShareError && <Alert type="error">{screenShareError}</Alert>}
    </div>
  )
}

export function WatchRoom() {
  const { roomId } = useParams<{ roomId: string }>()
  const navigate = useNavigate()
  const { user, isAuthenticated, isLoading: authLoading } = useAuth()

  const [room, setRoom] = useState<RoomDetails | null>(null)
  const [members, setMembers] = useState<RoomMember[]>([])
  const [onlineUserIds, setOnlineUserIds] = useState<number[]>([])
  const [connectionState, setConnectionState] = useState<EchoConnectionState>(() =>
    import.meta.env.VITE_REVERB_APP_KEY ? 'connecting' : 'disconnected',
  )
  const [playerAdapter, setPlayerAdapter] = useState<PlayerAdapter | null>(null)
  const [loading, setLoading] = useState(true)
  const [membersLoading, setMembersLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [closedNotice, setClosedNotice] = useState<string | null>(null)
  const [membersError, setMembersError] = useState<string | null>(null)

  const [copied, setCopied] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [sourceDraft, setSourceDraft] = useState('')
  const [confirmClose, setConfirmClose] = useState(false)
  const [confirmBlockVoiceUserId, setConfirmBlockVoiceUserId] = useState<number | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [controlState, setControlState] = useState<GuestControlState>({
    guest_control_enabled: false,
    controller_user_id: null,
    controller_name: null,
    can_control: false,
    pending_count: 0,
    my_request: null,
    pending_requests: [],
  })
  const [controlError, setControlError] = useState<string | null>(null)
  const [navPending, setNavPending] = useState(false)
  const [navError, setNavError] = useState<string | null>(null)
  const [remoteQuality, setRemoteQuality] = useState<'720p' | '1080p'>('720p')
  const [screenShareSignalTrigger, setScreenShareSignalTrigger] = useState(0)
  const [voiceSignalTrigger, setVoiceSignalTrigger] = useState(0)

  const loadControlState = useCallback(async () => {
    if (!roomId) return
    try {
      const res = await request<{
        data: {
          control: GuestControlState
          navigation?: {
            shared_url: string | null
            provider: string | null
            can_go_back: boolean
            can_go_forward: boolean
          }
        }
      }>(`/rooms/${roomId}/control`)
      if (res.data?.control) {
        setControlState(res.data.control)
      }
      if (res.data?.navigation) {
        const nav = res.data.navigation
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                shared_url: nav.shared_url ?? prev.shared_url,
                source_url: nav.shared_url ?? prev.source_url,
                provider: nav.provider ?? prev.provider,
                can_go_back: nav.can_go_back,
                can_go_forward: nav.can_go_forward,
              }
            : prev,
        )
      }
    } catch {
      // Ignore if control endpoint is not available in older mock tests
    }
  }, [roomId])

  useEffect(() => {
    if (!authLoading && !isAuthenticated && roomId) {
      navigate(`/login?return=${encodeURIComponent(`/room/${roomId}`)}`, {
        replace: true,
      })
    }
  }, [authLoading, isAuthenticated, roomId, navigate])

  const loadMembers = useCallback(async () => {
    if (!roomId) return
    setMembersLoading(true)
    setMembersError(null)
    try {
      const res = await request<{ data: RoomMember[] }>(`/rooms/${roomId}/members`)
      setMembers(res.data ?? [])
    } catch (err) {
      setMembersError(
        err instanceof ApiError ? err.message : 'Could not load participants.',
      )
    } finally {
      setMembersLoading(false)
    }
  }, [roomId])

  useEffect(() => {
    if (authLoading || !isAuthenticated || !roomId) return
    let cancelled = false

    request<{ data: { room: RoomDetails } }>(`/rooms/${roomId}`)
      .then((res) => {
        if (!cancelled) {
          const loaded = res.data?.room ?? null
          if (loaded?.closed_at) {
            setRoom(null)
            setMembers([])
            setClosedNotice('This room has been closed by the host.')
            setError(null)
            return
          }
          setRoom(loaded)
          setTitleDraft(loaded?.title ?? '')
          setSourceDraft(loaded?.shared_url ?? loaded?.source_url ?? '')
          if (loaded) {
            setControlState((prev) => ({
              ...prev,
              guest_control_enabled: Boolean(loaded.guest_control_enabled),
              controller_user_id: loaded.controller_user_id ?? null,
              controller_name: loaded.controller_name ?? null,
              can_control: Boolean(loaded.can_control ?? loaded.is_host),
            }))
          }
          setClosedNotice(null)
          setError(null)
        }
      })
      .catch((err) => {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 401) {
          navigate(`/login?return=${encodeURIComponent(`/room/${roomId}`)}`, {
            replace: true,
          })
          return
        }
        if (err instanceof ApiError && err.status === 410) {
          setRoom(null)
          setMembers([])
          setClosedNotice(err.message || 'This room has been closed by the host.')
          setError(null)
          return
        }
        setError(err instanceof ApiError ? err.message : 'Failed to load this room.')
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    request<{ data: RoomMember[] }>(`/rooms/${roomId}/members`)
      .then((res) => {
        if (!cancelled) {
          setMembers(res.data ?? [])
          setMembersError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          if (err instanceof ApiError && err.status === 410) {
            setMembers([])
            return
          }
          setMembersError(
            err instanceof ApiError ? err.message : 'Could not load participants.',
          )
        }
      })

    request<{
      data: {
        control: GuestControlState
        navigation?: {
          shared_url: string | null
          provider: string | null
          can_go_back: boolean
          can_go_forward: boolean
        }
      }
    }>(`/rooms/${roomId}/control`)
      .then((res) => {
        if (cancelled) return
        if (res.data?.control) {
          setControlState(res.data.control)
        }
        if (res.data?.navigation) {
          const nav = res.data.navigation
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  shared_url: nav.shared_url ?? prev.shared_url,
                  source_url: nav.shared_url ?? prev.source_url,
                  provider: nav.provider ?? prev.provider,
                  can_go_back: nav.can_go_back,
                  can_go_forward: nav.can_go_forward,
                }
              : prev,
          )
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [authLoading, isAuthenticated, roomId, navigate])

  const isHost = Boolean(room && !room.closed_at && !closedNotice && room.is_host)
  const remoteBrowserEnabled = Boolean(room?.remote_browser_enabled)

  const activeUrl = room?.shared_url || room?.source_url || null
  const activeDetected = useMemo(
    () => (activeUrl ? detectVideoSource(activeUrl) : null),
    [activeUrl],
  )

  const playbackStrategy = useMemo(
    () =>
      resolvePlaybackStrategy({
        url: activeUrl,
        provider: room?.provider,
        activeEngine: room?.active_engine,
        screenSharingActive: Boolean(room?.screen_sharing_active),
        remoteBrowserActive: Boolean(room?.remote_browser_active),
        remoteBrowserEnabled,
      }),
    [
      activeUrl,
      remoteBrowserEnabled,
      room?.active_engine,
      room?.provider,
      room?.remote_browser_active,
      room?.screen_sharing_active,
    ],
  )

  const canControlPlayback = Boolean(
    room &&
      !room.closed_at &&
      !closedNotice &&
      (room.is_host ||
        (controlState.guest_control_enabled &&
          controlState.controller_user_id !== null &&
          user?.id !== undefined &&
          Number(controlState.controller_user_id) === Number(user.id) &&
          activeDetected?.ok &&
          activeDetected.mode === 'synced_player' &&
          !room.screen_sharing_active &&
          !(remoteBrowserEnabled && room.remote_browser_active))),
  )

  const initialPlaybackState = useMemo<PlaybackState | null>(() => {
    if (
      !room ||
      !activeUrl ||
      !activeDetected ||
      !activeDetected.ok ||
      activeDetected.mode !== 'synced_player'
    ) {
      return null
    }
    return {
      provider: activeDetected.provider,
      source_url: activeUrl,
      position_ms: room.position_ms ?? 0,
      is_playing: Boolean(room.is_playing),
      playback_rate: room.playback_rate ?? 1,
      anchored_at: room.anchored_at ?? 0,
      version: room.version ?? 1,
    }
  }, [activeDetected, activeUrl, room])

  const handlePlaybackStateAccepted = useCallback((next: PlaybackState) => {
    setRoom((prev) =>
      prev
        ? {
            ...prev,
            provider: next.provider,
            source_url: next.source_url,
            shared_url: next.source_url,
            position_ms: next.position_ms,
            is_playing: next.is_playing,
            playback_rate: next.playback_rate,
            anchored_at: next.anchored_at,
            version: next.version,
          }
        : prev,
    )
  }, [])

  const playbackSync = usePlaybackSync({
    roomId,
    isHost: canControlPlayback,
    isClosed: Boolean(room?.closed_at || closedNotice),
    enabled: Boolean(
      room &&
        !room.closed_at &&
        !closedNotice &&
        activeDetected?.ok &&
        activeDetected.mode === 'synced_player' &&
        !room.screen_sharing_active &&
        !(remoteBrowserEnabled && room.remote_browser_active),
    ),
    initialState: initialPlaybackState,
    adapter: playerAdapter,
    onStateAccepted: handlePlaybackStateAccepted,
  })

  const acceptPlaybackRef = useRef(playbackSync.acceptServerState)
  const fetchPlaybackRef = useRef(playbackSync.fetchLatestPlayback)
  const syncClockRef = useRef(playbackSync.syncClock)

  useEffect(() => {
    acceptPlaybackRef.current = playbackSync.acceptServerState
    fetchPlaybackRef.current = playbackSync.fetchLatestPlayback
    syncClockRef.current = playbackSync.syncClock
  }, [
    playbackSync.acceptServerState,
    playbackSync.fetchLatestPlayback,
    playbackSync.syncClock,
  ])

  // Real-time room, presence, playback & screen-sharing synchronization (Echo/Reverb + fallback polling)
  useEffect(() => {
    if (authLoading || !isAuthenticated || !roomId || closedNotice) return

    let cancelled = false
    const echo = getEcho()

    if (echo) {
      const offConnection = subscribeEchoConnectionState((state) => {
        if (!cancelled) setConnectionState(state)
      })
      const offReconnect = onEchoReconnect(() => {
        if (cancelled) return
        void loadMembers()
        void loadControlState()
        void syncClockRef.current().then(() => fetchPlaybackRef.current())
      })

      const channel = echo.join(`room.${roomId}`)
      channel
        .here((present: Array<{ id: number; name?: string }>) => {
          if (cancelled) return
          setOnlineUserIds(present.map((m) => Number(m.id)))
          void loadMembers()
        })
        .joining((joiningMember: { id: number; name?: string }) => {
          if (cancelled) return
          const joinedId = Number(joiningMember.id)
          setOnlineUserIds((prev) =>
            prev.includes(joinedId) ? prev : [...prev, joinedId],
          )
          void loadMembers()
        })
        .leaving((leavingMember: { id: number; name?: string }) => {
          if (cancelled) return
          const leftId = Number(leavingMember.id)
          setOnlineUserIds((prev) => prev.filter((id) => id !== leftId))
          void loadMembers()
        })
        .listen('RoomMembersUpdated', () => {
          if (!cancelled) {
            void loadMembers()
          }
        })
        .listen('RoomUpdated', (payload: { title?: string; is_locked?: boolean }) => {
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  title: payload.title ?? prev.title,
                  is_locked:
                    payload.is_locked !== undefined ? payload.is_locked : prev.is_locked,
                }
              : prev,
          )
        })
        .listen('RoomClosed', () => {
          echo.leave(`room.${roomId}`)
          setRoom(null)
          setMembers([])
          setOnlineUserIds([])
          setClosedNotice('This room has been closed by the host.')
        })
        .listen('HostChanged', (payload: { host_id: number }) => {
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  host_id: payload.host_id,
                  is_host: Number(user?.id) === Number(payload.host_id),
                  screen_sharing_active: false,
                  screen_sharing_label: null,
                }
              : prev,
          )
          void loadMembers()
        })
        .listen('MemberRemoved', (payload: { user_id: number }) => {
          if (Number(user?.id) === Number(payload.user_id)) {
            setError('You were removed from this room by the host.')
            setRoom(null)
          } else {
            setOnlineUserIds((prev) =>
              prev.filter((id) => id !== Number(payload.user_id)),
            )
            void loadMembers()
          }
        })
        .listen(
          'ScreenShareUpdated',
          (payload: {
            active: boolean
            active_engine?: string
            broadcaster_id?: number
            label?: string | null
            started_at?: string | null
          }) => {
            setRoom((prev) =>
              prev
                ? {
                    ...prev,
                    active_engine:
                      payload.active_engine ?? (payload.active ? 'host_share' : 'native'),
                    screen_sharing_active: payload.active,
                    screen_sharing_broadcaster_id:
                      payload.broadcaster_id ?? prev.host_id,
                    screen_sharing_label: payload.label ?? null,
                    screen_sharing_started_at: payload.started_at ?? null,
                  }
                : prev,
            )
          },
        )
        .listen(
          'ScreenShareSignalSent',
          (payload: { to?: number }) => {
            if (
              !cancelled &&
              user?.id !== undefined &&
              Number(payload.to) === Number(user.id)
            ) {
              setScreenShareSignalTrigger((n) => n + 1)
            }
          },
        )
        .listen(
          'VoiceSignalSent',
          (payload: { to?: number }) => {
            if (
              !cancelled &&
              user?.id !== undefined &&
              Number(payload.to) === Number(user.id)
            ) {
              setVoiceSignalTrigger((n) => n + 1)
            }
          },
        )
        .listen(
          'VoiceModerationUpdated',
          (payload: {
            user_id: number
            voice_blocked: boolean
            voice_blocked_at?: string | null
          }) => {
            if (cancelled) return
            const targetId = Number(payload.user_id)
            setMembers((prev) =>
              prev.map((m) =>
                m.user_id === targetId
                  ? {
                      ...m,
                      voice_blocked: Boolean(payload.voice_blocked),
                      voice_blocked_at: payload.voice_blocked_at ?? null,
                    }
                  : m,
              ),
            )
            if (user?.id !== undefined && Number(user.id) === targetId) {
              setRoom((prev) =>
                prev
                  ? { ...prev, my_voice_blocked: Boolean(payload.voice_blocked) }
                  : prev,
              )
            }
          },
        )
        .listen(
          'ControlStateUpdated',
          (payload: {
            guest_control_enabled: boolean
            controller_user_id: number | null
            controller_name: string | null
            pending_count: number
          }) => {
            if (cancelled) return
            setControlState((prev) => ({
              ...prev,
              guest_control_enabled: payload.guest_control_enabled,
              controller_user_id: payload.controller_user_id,
              controller_name: payload.controller_name,
              pending_count: payload.pending_count,
            }))
            void loadControlState()
          },
        )
        .listen(
          'ControlRequestUpdated',
          (payload: {
            request_id: number
            user_id: number
            user_name?: string | null
            status: string
          }) => {
            if (cancelled) return
            if (payload.status === 'pending' && Number(user?.id) !== Number(payload.user_id)) {
              setActionSuccess(
                `${payload.user_name ?? 'A guest'} requested screen control.`,
              )
            }
            void loadControlState()
          },
        )
        .listen(
          'SharedNavigationUpdated',
          (payload: {
            shared_url: string | null
            provider: string
            can_go_back: boolean
            can_go_forward: boolean
          }) => {
            if (cancelled) return
            setRoom((prev) =>
              prev
                ? {
                    ...prev,
                    shared_url: payload.shared_url,
                    source_url: payload.shared_url ?? prev.source_url,
                    provider: payload.provider,
                    can_go_back: payload.can_go_back,
                    can_go_forward: payload.can_go_forward,
                  }
                : prev,
            )
            if (payload.shared_url) {
              setSourceDraft(payload.shared_url)
            }
          },
        )
        .listen(
          'RemoteBrowserStateUpdated',
          (payload: {
            active_engine?: string
            remote_browser_active?: boolean
            remote_browser_quality?: string
            remote_browser_started_at?: string | null
            shared_url?: string | null
          }) => {
            if (cancelled) return
            setRoom((prev) =>
              prev
                ? {
                    ...prev,
                    active_engine: payload.active_engine ?? prev.active_engine,
                    remote_browser_active:
                      payload.remote_browser_active !== undefined
                        ? payload.remote_browser_active
                        : prev.remote_browser_active,
                    remote_browser_quality:
                      payload.remote_browser_quality ?? prev.remote_browser_quality,
                    remote_browser_started_at:
                      payload.remote_browser_started_at ?? prev.remote_browser_started_at,
                    shared_url: payload.shared_url ?? prev.shared_url,
                    source_url: payload.shared_url ?? prev.source_url,
                  }
                : prev,
            )
          },
        )
        .listen('PlaybackUpdated', (payload: PlaybackState) => {
          if (!cancelled && payload && typeof payload.version === 'number') {
            acceptPlaybackRef.current(payload)
          }
        })

      const handleVisibility = () => {
        if (!cancelled && document.visibilityState === 'visible') {
          void loadMembers()
          void loadControlState()
        }
      }
      document.addEventListener('visibilitychange', handleVisibility)

      return () => {
        cancelled = true
        offConnection()
        offReconnect()
        document.removeEventListener('visibilitychange', handleVisibility)
        echo.leave(`room.${roomId}`)
      }
    }

    // Fallback polling when Reverb is not configured so room, member & playback state still syncs
    const interval = window.setInterval(() => {
      void request<{ data: { room: RoomDetails } }>(`/rooms/${roomId}`)
        .then((res) => {
          if (!cancelled && res.data?.room) {
            if (res.data.room.closed_at) {
              setRoom(null)
              setMembers([])
              setClosedNotice('This room has been closed by the host.')
            } else {
              setRoom(res.data.room)
            }
          }
        })
        .catch((err) => {
          if (cancelled || !(err instanceof ApiError)) return
          if (err.status === 410) {
            setRoom(null)
            setMembers([])
            setClosedNotice(err.message || 'This room has been closed by the host.')
          } else if (err.status === 403) {
            setError('You no longer have access to this room.')
            setRoom(null)
          }
        })

      void request<{ data: RoomMember[] }>(`/rooms/${roomId}/members`)
        .then((res) => {
          if (!cancelled && res.data) {
            setMembers(res.data)
          }
        })
        .catch(() => {})
    }, 4000)

    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [authLoading, closedNotice, isAuthenticated, loadControlState, loadMembers, roomId, user?.id])

  const memberIds = useMemo(() => members.map((m) => m.user_id), [members])
  const blockedVoiceUserIds = useMemo(
    () => members.filter((m) => m.voice_blocked).map((m) => m.user_id),
    [members],
  )

  const handleScreenShareStateChange = useCallback(
    (state: {
      active: boolean
      active_engine?: 'native' | 'host_share' | 'remote_browser'
      label: string | null
      started_at: string | null
      broadcaster_id?: number
    }) => {
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              active_engine:
                state.active_engine ?? (state.active ? 'host_share' : 'native'),
              screen_sharing_active: state.active,
              screen_sharing_label: state.label,
              screen_sharing_started_at: state.started_at,
              screen_sharing_broadcaster_id:
                state.broadcaster_id ?? prev.host_id,
            }
          : prev,
      )
    },
    [],
  )

  const screenShare = useScreenShare({
    roomId,
    currentUserId: user?.id !== undefined ? Number(user.id) : undefined,
    isHost,
    isClosed: Boolean(room?.closed_at || closedNotice),
    screenSharingActive: Boolean(room?.screen_sharing_active),
    screenSharingBroadcasterId: room?.screen_sharing_broadcaster_id ?? room?.host_id,
    memberIds,
    reverbConnected: connectionState === 'connected',
    signalTrigger: screenShareSignalTrigger,
    onServerStateChange: handleScreenShareStateChange,
  })

  const handleToggleGuestControl = async (enabled: boolean) => {
    if (!roomId) return
    setControlError(null)
    setActionSuccess(null)
    setBusyAction('control-toggle')
    try {
      const res = await request<{ data: { control: GuestControlState } }>(
        `/rooms/${roomId}/control/settings`,
        {
          method: 'PATCH',
          body: JSON.stringify({ enabled }),
        },
      )
      if (res.data?.control) {
        setControlState(res.data.control)
      }
      setActionSuccess(
        enabled
          ? 'Guest control enabled. Members can now request control.'
          : 'Guest control disabled. Host has full control.',
      )
    } catch (err) {
      setControlError(
        err instanceof ApiError ? err.message : 'Could not update guest control.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleRequestControl = async () => {
    if (!roomId) return
    setControlError(null)
    setBusyAction('control-request')
    try {
      const res = await request<{ data: { control: GuestControlState } }>(
        `/rooms/${roomId}/control/request`,
        { method: 'POST' },
      )
      if (res.data?.control) {
        setControlState(res.data.control)
      }
    } catch (err) {
      setControlError(
        err instanceof ApiError ? err.message : 'Could not submit control request.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleApproveControl = async (requestId: number) => {
    if (!roomId) return
    setControlError(null)
    setActionSuccess(null)
    setBusyAction(`control-approve-${requestId}`)
    try {
      const res = await request<{ data: { control: GuestControlState } }>(
        `/rooms/${roomId}/control/requests/${requestId}/approve`,
        { method: 'POST' },
      )
      if (res.data?.control) {
        setControlState(res.data.control)
      }
      setActionSuccess('Guest control approved.')
    } catch (err) {
      setControlError(
        err instanceof ApiError ? err.message : 'Could not approve request.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleRejectControl = async (requestId: number) => {
    if (!roomId) return
    setControlError(null)
    setBusyAction(`control-reject-${requestId}`)
    try {
      const res = await request<{ data: { control: GuestControlState } }>(
        `/rooms/${roomId}/control/requests/${requestId}/reject`,
        { method: 'POST' },
      )
      if (res.data?.control) {
        setControlState(res.data.control)
      }
    } catch (err) {
      setControlError(
        err instanceof ApiError ? err.message : 'Could not reject request.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleRevokeControl = async () => {
    if (!roomId) return
    setControlError(null)
    setActionSuccess(null)
    setBusyAction('control-revoke')
    try {
      const res = await request<{ data: { control: GuestControlState } }>(
        `/rooms/${roomId}/control/revoke`,
        { method: 'POST' },
      )
      if (res.data?.control) {
        setControlState(res.data.control)
      }
      setActionSuccess(
        room?.is_host ? 'You took back control of the room.' : 'You released screen control.',
      )
    } catch (err) {
      setControlError(
        err instanceof ApiError ? err.message : 'Could not revoke control.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleSharedNavigate = async (
    action: 'goto' | 'back' | 'forward',
    url?: string,
  ) => {
    if (!roomId || !isHost) return
    setNavError(null)
    if (action === 'goto' && url) {
      const check = detectVideoSource(url)
      if (!check.ok) {
        setNavError(check.reason)
        return
      }
    }
    setNavPending(true)
    try {
      const res = await request<{
        data: {
          navigation: {
            shared_url: string | null
            provider: string | null
            can_go_back: boolean
            can_go_forward: boolean
          }
          playback: PlaybackState | null
        }
      }>(`/rooms/${roomId}/browser/navigate`, {
        method: 'POST',
        body: JSON.stringify({ action, ...(url ? { url } : {}) }),
      })
      if (res.data?.navigation) {
        const nav = res.data.navigation
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                shared_url: nav.shared_url,
                source_url: nav.shared_url ?? prev.source_url,
                provider: nav.provider ?? prev.provider,
                can_go_back: nav.can_go_back,
                can_go_forward: nav.can_go_forward,
              }
            : prev,
        )
        if (nav.shared_url) {
          setSourceDraft(nav.shared_url)
        }
      }
      if (res.data?.playback) {
        playbackSync.acceptServerState(res.data.playback, {
          forceApply: true,
          forceSeek: true,
        })
      }
    } catch (err) {
      setNavError(
        err instanceof ApiError ? err.message : 'Could not navigate shared page.',
      )
    } finally {
      setNavPending(false)
    }
  }

  const handleStartRemoteBrowser = async () => {
    if (!roomId || !isHost || !remoteBrowserEnabled) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction('remote-start')
    try {
      const res = await request<{
        data: {
          remote_browser: {
            active_engine: string
            active: boolean
            quality: string
            started_at: string | null
            shared_url: string | null
          }
        }
      }>(`/rooms/${roomId}/remote-browser/start`, {
        method: 'POST',
        body: JSON.stringify({
          url: activeUrl,
          quality: remoteQuality,
        }),
      })
      if (res.data?.remote_browser) {
        const rb = res.data.remote_browser
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                active_engine: rb.active_engine,
                remote_browser_active: rb.active,
                remote_browser_quality: rb.quality,
                remote_browser_started_at: rb.started_at,
                shared_url: rb.shared_url ?? prev.shared_url,
                screen_sharing_active: false,
              }
            : prev,
        )
      }
      setActionSuccess(`Shared Remote Browser started (${remoteQuality}).`)
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Could not start Remote Browser.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleStopRemoteBrowser = async () => {
    if (!roomId || !isHost) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction('remote-stop')
    try {
      const res = await request<{
        data: {
          remote_browser: {
            active_engine: string
            active: boolean
          }
        }
      }>(`/rooms/${roomId}/remote-browser/stop`, { method: 'POST' })
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              active_engine: res.data?.remote_browser?.active_engine ?? 'native',
              remote_browser_active: false,
              remote_browser_started_at: null,
            }
          : prev,
      )
      setActionSuccess('Remote Browser stopped.')
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : 'Could not stop Remote Browser.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleCopyInvite = async () => {
    if (!room) return
    const inviteUrl = `${window.location.origin}/join/${room.code}`
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setActionError(`Copy this invite link: ${inviteUrl}`)
    }
  }

  const handleLeave = async () => {
    if (!roomId) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction('leave')
    try {
      await request(`/rooms/${roomId}/leave`, { method: 'POST' })
      navigate('/dashboard')
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not leave room.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!roomId || !titleDraft.trim()) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction('rename')
    try {
      const res = await request<{ data: { room: RoomDetails } }>(`/rooms/${roomId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: titleDraft.trim() }),
      })
      if (res.data?.room) {
        setRoom(res.data.room)
        setTitleDraft(res.data.room.title)
      }
      setActionSuccess('Room name updated.')
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not rename room.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleChangeSource = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!roomId || !room) return
    setActionError(null)
    setActionSuccess(null)

    const detected = detectVideoSource(sourceDraft)
    if (!detected.ok) {
      setActionError(detected.reason)
      return
    }

    setBusyAction('source')
    try {
      const res = await request<{ data: PlaybackState }>(
        `/rooms/${roomId}/playback`,
        {
          method: 'POST',
          body: JSON.stringify({
            action: 'change_source',
            source_url: sourceDraft.trim(),
            ...(room.version ? { expected_version: room.version } : {}),
          }),
        },
      )
      if (res.data) {
        playbackSync.acceptServerState(res.data, {
          forceApply: true,
          forceSeek: true,
        })
      }
      setActionSuccess('Room link updated.')
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not update room link.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleToggleLock = async () => {
    if (!roomId || !room) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction('lock')
    try {
      const nextLocked = !room.is_locked
      const res = await request<{ data: { room: RoomDetails } }>(`/rooms/${roomId}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_locked: nextLocked }),
      })
      if (res.data?.room) {
        setRoom(res.data.room)
      }
      setActionSuccess(nextLocked ? 'Room locked. New guests cannot join.' : 'Room unlocked.')
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not update room lock.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleCloseRoom = async () => {
    if (!roomId) return
    const closingTitle = room?.title
    setActionError(null)
    setActionSuccess(null)
    setBusyAction('close')
    try {
      if (screenShare.isSharingLocally) {
        await screenShare.stopSharing()
      }
      await request<{ data: { room: RoomDetails } }>(`/rooms/${roomId}/close`, {
        method: 'POST',
      })
      getEcho()?.leave(`room.${roomId}`)
      setConfirmClose(false)
      setRoom(null)
      setMembers([])
      navigate('/dashboard', {
        replace: true,
        state: {
          notice: closingTitle
            ? `Room "${closingTitle}" has been closed for everyone.`
            : 'Room has been closed for everyone.',
        },
      })
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not close room.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleSetVoiceBlocked = async (target: RoomMember, blocked: boolean) => {
    if (!roomId || !room?.is_host) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction(`voice-${blocked ? 'block' : 'unblock'}-${target.user_id}`)
    try {
      const res = await request<{
        data: {
          user_id: number
          voice_blocked: boolean
          voice_blocked_at: string | null
        }
      }>(`/rooms/${roomId}/members/${target.user_id}/voice`, {
        method: 'PATCH',
        body: JSON.stringify({ blocked }),
      })
      const nextBlocked = res.data?.voice_blocked ?? blocked
      setMembers((prev) =>
        prev.map((m) =>
          m.user_id === target.user_id
            ? {
                ...m,
                voice_blocked: nextBlocked,
                voice_blocked_at: res.data?.voice_blocked_at ?? null,
              }
            : m,
        ),
      )
      setConfirmBlockVoiceUserId(null)
      setActionSuccess(
        nextBlocked
          ? `Disabled microphone for ${target.user_name ?? 'member'}.`
          : `Re-enabled voice permission for ${target.user_name ?? 'member'}.`,
      )
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'Could not update voice moderation.',
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleKick = async (target: RoomMember) => {
    if (!roomId) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction(`kick-${target.user_id}`)
    try {
      await request(`/rooms/${roomId}/members/${target.user_id}`, {
        method: 'DELETE',
      })
      setMembers((prev) => prev.filter((m) => m.user_id !== target.user_id))
      setRoom((prev) =>
        prev ? { ...prev, member_count: Math.max(0, prev.member_count - 1) } : prev,
      )
      setActionSuccess(`${target.user_name ?? 'Member'} was kicked from the room.`)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not kick member.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleBan = async (target: RoomMember) => {
    if (!roomId) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction(`ban-${target.user_id}`)
    try {
      await request(`/rooms/${roomId}/ban`, {
        method: 'POST',
        body: JSON.stringify({ user_id: target.user_id }),
      })
      setMembers((prev) => prev.filter((m) => m.user_id !== target.user_id))
      setRoom((prev) =>
        prev ? { ...prev, member_count: Math.max(0, prev.member_count - 1) } : prev,
      )
      setActionSuccess(`${target.user_name ?? 'Member'} was banned from the room.`)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not ban member.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleTransferHost = async (target: RoomMember) => {
    if (!roomId) return
    setActionError(null)
    setActionSuccess(null)
    setBusyAction(`transfer-${target.user_id}`)
    try {
      if (screenShare.isSharingLocally) {
        await screenShare.stopSharing()
      }
      const res = await request<{ data: { room: RoomDetails } }>(
        `/rooms/${roomId}/transfer`,
        {
          method: 'POST',
          body: JSON.stringify({ user_id: target.user_id }),
        },
      )
      if (res.data?.room) {
        setRoom(res.data.room)
      }
      await loadMembers()
      setActionSuccess(`Transferred host role to ${target.user_name ?? 'member'}.`)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not transfer host.')
    } finally {
      setBusyAction(null)
    }
  }

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center p-8">
        <Spinner text="Loading room..." />
      </div>
    )
  }

  if (closedNotice) {
    return (
      <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-16 px-4">
        <Card className="max-w-md w-full text-center space-y-5 border-slate-800">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10 border border-red-500/30">
            <XCircle className="h-6 w-6 text-red-400" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-white">Room closed</h1>
            <p className="text-sm text-slate-300">{closedNotice}</p>
            <p className="text-xs text-slate-400">
              Playback, screen sharing, and participation for this room have ended.
            </p>
          </div>
          <Button className="w-full" onClick={() => navigate('/dashboard', { replace: true })}>
            Back to dashboard
          </Button>
        </Card>
      </div>
    )
  }

  if (error || !room) {
    return (
      <div className="min-h-screen bg-[#0f0f13] py-16 px-4">
        <div className="max-w-md mx-auto text-center space-y-6">
          <Alert type="error" title="Could not open room">
            {error ?? 'Room not found.'}
          </Alert>
          <Button variant="outline" onClick={() => navigate('/dashboard')}>
            Back to dashboard
          </Button>
        </div>
      </div>
    )
  }

  const isClosed = Boolean(room.closed_at)

  return (
    <WebRTCProvider
      key={room.public_id}
      roomId={room.public_id}
      isClosed={isClosed}
      reverbConnected={connectionState === 'connected'}
      signalTrigger={voiceSignalTrigger}
      memberIds={memberIds}
      initialVoiceBlocked={Boolean(room.my_voice_blocked)}
      blockedUserIds={blockedVoiceUserIds}
    >
    <div className="min-h-screen bg-[#0f0f13] py-3 lg:py-4">
      <div className="w-full px-3 sm:px-4 lg:px-5 space-y-4">
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-800 pb-3.5">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white break-words">
                {room.title}
              </h1>
              {room.is_host ? (
                <Badge variant="secondary" className="gap-1">
                  <Crown className="h-3 w-3 text-amber-400" aria-hidden="true" />
                  Host
                </Badge>
              ) : (
                <Badge variant="outline">Member</Badge>
              )}
              <Badge variant="outline" className="gap-1">
                {playbackStrategy.engineLabel}
              </Badge>
              {room.is_locked && (
                <Badge variant="outline" className="gap-1">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Locked
                </Badge>
              )}
              {room.screen_sharing_active && !isClosed && (
                <Badge variant="secondary" className="gap-1">
                  <Monitor className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  Tab Shared
                </Badge>
              )}
              {connectionState === 'connected' ? (
                <Badge variant="outline" className="gap-1 text-emerald-300 border-emerald-500/40">
                  <Wifi className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  Live
                </Badge>
              ) : connectionState === 'reconnecting' ? (
                <Badge variant="outline" className="gap-1 text-amber-300 border-amber-500/40">
                  <Wifi className="h-3 w-3 text-amber-400 animate-pulse" aria-hidden="true" />
                  Reconnecting
                </Badge>
              ) : connectionState === 'disconnected' ? (
                <Badge variant="outline" className="gap-1 text-slate-400">
                  <WifiOff className="h-3 w-3" aria-hidden="true" />
                  Sync polling
                </Badge>
              ) : null}
              {isClosed && <Badge variant="destructive">Closed</Badge>}
            </div>
            <p className="text-sm text-slate-400">
              Invite code:{' '}
              <span className="font-mono text-slate-200 bg-slate-800/90 px-2 py-0.5 rounded">
                {room.code}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isHost && remoteBrowserEnabled && !isClosed && (
              room.remote_browser_active ? (
                <Button
                  variant="danger"
                  size="sm"
                  isLoading={busyAction === 'remote-stop'}
                  disabled={busyAction !== null}
                  onClick={() => void handleStopRemoteBrowser()}
                  className="gap-1.5"
                >
                  <MonitorOff className="h-4 w-4" aria-hidden="true" />
                  Stop Remote Browser
                </Button>
              ) : (
                <div className="inline-flex items-center gap-1.5">
                  <select
                    aria-label="Remote browser quality"
                    value={remoteQuality}
                    onChange={(e) => setRemoteQuality(e.target.value as '720p' | '1080p')}
                    disabled={busyAction !== null}
                    className="h-8 rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-200"
                  >
                    <option value="720p">720p</option>
                    <option value="1080p">1080p</option>
                  </select>
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={busyAction === 'remote-start'}
                    disabled={busyAction !== null || !activeUrl}
                    onClick={() => void handleStartRemoteBrowser()}
                    className="gap-1.5"
                  >
                    <Globe className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    Launch Remote Browser
                  </Button>
                </div>
              )
            )}

            {isHost && !isClosed && !(remoteBrowserEnabled && room.remote_browser_active) && (
              screenShare.isSharingLocally ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void screenShare.stopSharing()}
                  className="gap-1.5"
                >
                  <MonitorOff className="h-4 w-4" aria-hidden="true" />
                  Stop tab share
                </Button>
              ) : (
                <Button
                  size="sm"
                  isLoading={screenShare.status === 'starting'}
                  onClick={() => void screenShare.startSharing()}
                  className="gap-1.5"
                >
                  <Monitor className="h-4 w-4" aria-hidden="true" />
                  Share Chrome tab
                </Button>
              )
            )}

            <Button
              variant="outline"
              size="sm"
              disabled={room.is_locked}
              title={
                room.is_locked
                  ? 'Unlock the room before inviting new guests'
                  : 'Copy invite link'
              }
              onClick={() => void handleCopyInvite()}
              className="gap-1.5"
            >
              {room.is_locked ? (
                <>
                  <Lock className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  Invites locked
                </>
              ) : copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  Copied invite link
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy invite link
                </>
              )}
            </Button>

            {!room.is_host && !isClosed && (
              <Button
                variant="outline"
                size="sm"
                isLoading={busyAction === 'leave'}
                onClick={() => void handleLeave()}
                className="gap-1.5 text-red-300 border-red-900/60 hover:bg-red-950/50"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Leave room
              </Button>
            )}
          </div>
        </header>

        {room.is_locked && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 p-4 text-amber-200"
          >
            <div className="flex items-start gap-3">
              <Lock className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="font-semibold text-amber-100">Room locked</h2>
                <p className="text-sm text-amber-200/90">
                  This room has been locked by the host. No new members can join.
                </p>
              </div>
            </div>
            {room.is_host && (
              <Button
                variant="outline"
                size="sm"
                isLoading={busyAction === 'lock'}
                disabled={busyAction !== null}
                onClick={() => void handleToggleLock()}
                className="gap-1.5 shrink-0 border-amber-500/40 text-amber-100 hover:bg-amber-500/20"
              >
                <Unlock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                Unlock
              </Button>
            )}
          </div>
        )}

        {actionError && <Alert type="error">{actionError}</Alert>}
        {actionSuccess && <Alert type="success">{actionSuccess}</Alert>}

        {/* Discord-style full-width layout: Left Sidebar (hidden scrollbar) + Right Video Stage (Mobile: Video Stage on top) */}
        <div className="flex flex-col lg:flex-row gap-4 items-start">
          <aside className="order-2 lg:order-1 w-full lg:w-[290px] xl:w-[300px] lg:shrink-0 lg:sticky lg:top-20 rounded-2xl border border-slate-800/90 bg-[#14151a] flex flex-col lg:h-[calc(100vh-11.5rem)] lg:min-h-[460px]">
            <div className="flex-1 overflow-y-auto scrollbar-none rounded-t-2xl p-3 space-y-5">
              {/* 1. Discord-style Voice Channel */}
              <VoiceChat isClosed={isClosed} />

              {/* 2. Discord-style Participants List */}
              <section
                aria-label="Participants"
                className="border-t border-slate-800/80 pt-4 space-y-2"
              >
                <div className="flex items-center justify-between px-2">
                  <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <Users className="h-3.5 w-3.5 text-purple-400" aria-hidden="true" />
                    Participants — {members.length}
                  </h2>
                  <button
                    type="button"
                    aria-label="Refresh participants"
                    disabled={membersLoading}
                    onClick={() => void loadMembers()}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${membersLoading ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </div>

                {membersError && (
                  <div className="px-1">
                    <Alert type="error">{membersError}</Alert>
                  </div>
                )}

                {membersLoading && members.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-slate-500">
                    Loading participants...
                  </p>
                ) : members.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-slate-500">
                    No active participants yet.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {members.map((member) => {
                      const isSelf = Number(user?.id) === member.user_id
                      const isOnline =
                        onlineUserIds.length > 0 &&
                        onlineUserIds.includes(member.user_id)
                      const canModerate =
                        room.is_host && !isClosed && member.role !== 'host' && !isSelf

                      return (
                        <li
                          key={member.user_id}
                          className="rounded-lg px-2 py-1.5 hover:bg-[#1e2028] transition-colors space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="relative shrink-0">
                                <Avatar
                                  name={member.user_name ?? 'User'}
                                  src={member.avatar_path ?? undefined}
                                  size={32}
                                />
                                <span
                                  title={isOnline ? 'Online' : 'In room'}
                                  aria-label={isOnline ? 'Online' : 'In room'}
                                  className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#14151a] ${
                                    isOnline
                                      ? 'bg-emerald-400'
                                      : 'bg-slate-600 border-2 border-[#14151a]'
                                  }`}
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-100 truncate">
                                  {member.user_name ?? 'Member'}
                                  {isSelf ? ' (You)' : ''}
                                </p>
                                <p className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5">
                                  <span>{member.role === 'host' ? 'Host' : 'Member'}</span>
                                  {member.voice_blocked && (
                                    <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-300">
                                      <MicOff className="h-2.5 w-2.5" aria-hidden="true" />
                                      Voice blocked
                                    </span>
                                  )}
                                  {!isSelf && (
                                    <PersonalVoiceBlockBadge userId={member.user_id} />
                                  )}
                                </p>
                              </div>
                            </div>
                            {member.role === 'host' ? (
                              <Crown
                                className="h-3.5 w-3.5 text-amber-400 shrink-0"
                                aria-hidden="true"
                              />
                            ) : member.voice_blocked ? (
                              <MicOff
                                className="h-3.5 w-3.5 text-red-400 shrink-0"
                                aria-label="Voice blocked"
                              />
                            ) : null}
                          </div>

                          {!isSelf && !isClosed && (
                            <div className="space-y-1.5 pl-10">
                              <div className="flex flex-wrap gap-1">
                                <PersonalVoiceBlockButton
                                  userId={member.user_id}
                                  userName={member.user_name ?? 'Member'}
                                />
                                {canModerate && (
                                  <>
                                    {member.voice_blocked ? (
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        isLoading={busyAction === `voice-unblock-${member.user_id}`}
                                        disabled={busyAction !== null}
                                        onClick={() => void handleSetVoiceBlocked(member, false)}
                                        className="h-6 px-2 gap-1 text-[11px] border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/15"
                                      >
                                        <Mic className="h-3 w-3" aria-hidden="true" />
                                        Unblock Voice
                                      </Button>
                                    ) : (
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={busyAction !== null}
                                        onClick={() =>
                                          setConfirmBlockVoiceUserId((prev) =>
                                            prev === member.user_id ? null : member.user_id,
                                          )
                                        }
                                        className="h-6 px-2 gap-1 text-[11px] border-red-500/40 text-red-300 hover:bg-red-500/15"
                                      >
                                        <MicOff className="h-3 w-3" aria-hidden="true" />
                                        Block Voice
                                      </Button>
                                    )}
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      isLoading={busyAction === `transfer-${member.user_id}`}
                                      disabled={busyAction !== null}
                                      onClick={() => void handleTransferHost(member)}
                                      className="h-6 px-2 gap-1 text-[11px]"
                                    >
                                      <Crown className="h-3 w-3 text-amber-400" aria-hidden="true" />
                                      Make host
                                    </Button>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      isLoading={busyAction === `kick-${member.user_id}`}
                                      disabled={busyAction !== null}
                                      onClick={() => void handleKick(member)}
                                      className="h-6 px-2 gap-1 text-[11px]"
                                    >
                                      <UserMinus className="h-3 w-3" aria-hidden="true" />
                                      Kick
                                    </Button>
                                    <Button
                                      variant="danger"
                                      size="sm"
                                      isLoading={busyAction === `ban-${member.user_id}`}
                                      disabled={busyAction !== null}
                                      onClick={() => void handleBan(member)}
                                      className="h-6 px-2 gap-1 text-[11px]"
                                    >
                                      <Ban className="h-3 w-3" aria-hidden="true" />
                                      Ban
                                    </Button>
                                  </>
                                )}
                              </div>

                              {canModerate &&
                                confirmBlockVoiceUserId === member.user_id &&
                                !member.voice_blocked && (
                                <div className="rounded-lg border border-red-900/60 bg-red-950/35 p-2 space-y-1.5">
                                  <p className="text-[11px] text-red-200">
                                    Disable {member.user_name ?? 'this member'}&rsquo;s microphone? They will stay connected and still hear everyone.
                                  </p>
                                  <div className="flex gap-1.5">
                                    <Button
                                      variant="danger"
                                      size="sm"
                                      isLoading={busyAction === `voice-block-${member.user_id}`}
                                      disabled={busyAction !== null}
                                      onClick={() => void handleSetVoiceBlocked(member, true)}
                                      className="h-6 px-2 text-[11px]"
                                    >
                                      Confirm block
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      disabled={busyAction !== null}
                                      onClick={() => setConfirmBlockVoiceUserId(null)}
                                      className="h-6 px-2 text-[11px]"
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
                {!isClosed && <PersonallyBlockedList members={members} />}
              </section>

              {/* 3. Discord-style Guest Control (only relevant for native synced playback, hidden during screen share) */}
              {!room.screen_sharing_active && !screenShare.isSharingLocally && (
                <div className="border-t border-slate-800/80 pt-4">
                  <GuestControlPanel
                    isHost={room.is_host}
                    isClosed={isClosed}
                    currentUserId={user?.id !== undefined ? Number(user.id) : undefined}
                    controlState={controlState}
                    busyAction={busyAction}
                    error={controlError}
                    onToggleEnabled={(enabled) => void handleToggleGuestControl(enabled)}
                    onRequestControl={() => void handleRequestControl()}
                    onApproveRequest={(id) => void handleApproveControl(id)}
                    onRejectRequest={(id) => void handleRejectControl(id)}
                    onRevokeControl={() => void handleRevokeControl()}
                  />
                </div>
              )}

              {/* 4. Discord-style Host Controls */}
              {room.is_host && (
                <section
                  aria-label="Host controls"
                  className="border-t border-slate-800/80 pt-4 space-y-3"
                >
                  <h2 className="flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <ShieldAlert className="h-3.5 w-3.5 text-purple-400" aria-hidden="true" />
                    Host controls
                  </h2>

                  <div className="px-1 space-y-4">
                    <form onSubmit={handleChangeSource} className="space-y-2">
                      <Input
                        label="Video or website link"
                        type="url"
                        placeholder="https://..."
                        value={sourceDraft}
                        onChange={(e) => setSourceDraft(e.target.value)}
                        disabled={isClosed || busyAction !== null}
                        required
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="secondary"
                        isLoading={busyAction === 'source'}
                        disabled={isClosed || busyAction !== null}
                        className="w-full justify-center gap-1.5 text-xs"
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Update link
                      </Button>
                    </form>

                    <form
                      onSubmit={handleRename}
                      className="border-t border-slate-800/70 pt-3 space-y-2"
                    >
                      <Input
                        label="Room title"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                        maxLength={120}
                        disabled={isClosed || busyAction !== null}
                        required
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="secondary"
                        isLoading={busyAction === 'rename'}
                        disabled={isClosed || busyAction !== null}
                        className="w-full justify-center text-xs"
                      >
                        Save title
                      </Button>
                    </form>

                    <div className="border-t border-slate-800/70 pt-3 space-y-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full justify-start gap-2 text-xs"
                        isLoading={busyAction === 'lock'}
                        disabled={isClosed || busyAction !== null}
                        onClick={() => void handleToggleLock()}
                      >
                        {room.is_locked ? (
                          <>
                            <Unlock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                            Unlock room
                          </>
                        ) : (
                          <>
                            <Lock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                            Lock room
                          </>
                        )}
                      </Button>

                      {!isClosed &&
                        (confirmClose ? (
                          <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-2.5 space-y-2">
                            <p className="text-[11px] text-red-200">
                              Close this room for everyone? Playback and tab sharing will stop immediately.
                            </p>
                            <div className="flex gap-1.5">
                              <Button
                                variant="danger"
                                size="sm"
                                isLoading={busyAction === 'close'}
                                disabled={busyAction !== null}
                                onClick={() => void handleCloseRoom()}
                                className="flex-1 text-xs"
                              >
                                Confirm close
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyAction !== null}
                                onClick={() => setConfirmClose(false)}
                                className="text-xs"
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            variant="danger"
                            size="sm"
                            className="w-full justify-start gap-2 text-xs"
                            disabled={busyAction !== null}
                            onClick={() => setConfirmClose(true)}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Close room
                          </Button>
                        ))}
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* Pinned Discord-style bottom user voice dock */}
            <VoiceUserDock
              userName={user?.name ?? 'You'}
              avatarSrc={user?.avatar_path ?? undefined}
              isClosed={isClosed}
            />
          </aside>

          {/* Main Video Stage (Right on desktop, Top on mobile) */}
          <div className="order-1 lg:order-2 flex-1 min-w-0 w-full space-y-4">
            <VideoStage
              roomId={room.public_id}
              sourceUrl={activeUrl}
              isHost={isHost}
              canControlPlayback={canControlPlayback}
              isClosed={isClosed}
              remoteBrowserEnabled={remoteBrowserEnabled}
              remoteBrowserActive={Boolean(room.remote_browser_active)}
              remoteBrowserQuality={room.remote_browser_quality ?? '720p'}
              remoteBrowserStopPending={busyAction === 'remote-stop'}
              onStopRemoteBrowser={() => void handleStopRemoteBrowser()}
              canGoBack={Boolean(room.can_go_back)}
              canGoForward={Boolean(room.can_go_forward)}
              navPending={navPending}
              navError={navError}
              onNavigateGoto={(url) => void handleSharedNavigate('goto', url)}
              onNavigateBack={() => void handleSharedNavigate('back')}
              onNavigateForward={() => void handleSharedNavigate('forward')}
              screenShareActive={Boolean(room.screen_sharing_active)}
              screenShareLabel={room.screen_sharing_label ?? null}
              isSharingLocally={screenShare.isSharingLocally}
              hasShareAudioTrack={screenShare.hasAudioTrack}
              localStream={screenShare.localStream}
              remoteStream={screenShare.remoteStream}
              screenShareStatus={screenShare.status}
              screenShareError={screenShare.error}
              screenShareQuality={screenShare.qualityMetrics}
              connectedViewerCount={screenShare.connectedViewerCount}
              screenShareSupported={screenShare.isSupported}
              onStartScreenShare={() => void screenShare.startSharing()}
              onStopScreenShare={() => void screenShare.stopSharing()}
              onReconnectScreenShare={() => screenShare.reconnectViewer()}
              playbackState={playbackSync.playbackState}
              playerError={playbackSync.playerError}
              commandError={playbackSync.commandError}
              commandPending={playbackSync.commandPending}
              autoplayBlocked={playbackSync.autoplayBlocked}
              needsResync={playbackSync.needsResync}
              displayPositionMs={playbackSync.displayPositionMs}
              durationMs={playbackSync.durationMs}
              onAdapterChange={setPlayerAdapter}
              onHostPlay={() => void playbackSync.hostPlay()}
              onHostPause={() => void playbackSync.hostPause()}
              onHostSeek={(pos) => void playbackSync.hostSeek(pos)}
              onHostSeekBy={(delta) => void playbackSync.hostSeekBy(delta)}
              onHostSetRate={(rate) => void playbackSync.hostSetRate(rate)}
              onResync={() => void playbackSync.resync()}
              onTapToJoinPlayback={() => void playbackSync.handleTapToJoinPlayback()}
            />
          </div>
        </div>
      </div>
    </div>
    </WebRTCProvider>
  )
}

export default WatchRoom
