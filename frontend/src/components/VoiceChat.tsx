import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  Sparkles,
  Volume2,
} from 'lucide-react'
import { useWebRTC } from '../context/WebRTCContext'
import type { NoiseSuppressionMode } from '../lib/audio/noiseSuppression'
import { Alert } from './ui/Alert'
import { Avatar } from './ui/Avatar'
import { Button } from './ui/Button'

const NOISE_MODE_OPTIONS: Array<{
  value: NoiseSuppressionMode
  label: string
  hint: string
}> = [
  { value: 'auto', label: 'Auto', hint: 'DeepFilterNet3 → DTLN fallback' },
  { value: 'deepfilternet3', label: 'DFNet3', hint: '48 kHz studio clarity' },
  { value: 'dtln', label: 'DTLN', hint: '16 kHz lightweight (mobile)' },
  { value: 'browser', label: 'Browser', hint: 'Built-in WebRTC filter' },
  { value: 'off', label: 'Off', hint: 'Echo cancel only' },
]

function formatEngineLabel(engine: string): string {
  switch (engine) {
    case 'deepfilternet3':
      return 'DeepFilterNet3'
    case 'dtln':
      return 'DTLN'
    case 'browser':
      return 'Browser NS'
    default:
      return 'Off'
  }
}

interface VoiceChatProps {
  isClosed?: boolean
}

interface VoiceUserDockProps {
  userName: string
  avatarSrc?: string
  isClosed?: boolean
}

/**
 * Discord-style Voice Channel section inside the left sidebar.
 */
export function VoiceChat({ isClosed = false }: VoiceChatProps) {
  const {
    participants,
    connectedPeerCount,
    isMuted,
    isVoiceBlocked,
    voiceUnblockedNotice,
    connectionStatus,
    joined,
    micLevel,
    audioDiagnostics,
    error,
    audioBlocked,
    isSupported,
    dismissVoiceUnblockedNotice,
    joinVoice,
    unlockAudio,
  } = useWebRTC()

  return (
    <section aria-label="Voice channel" className="space-y-2">
      <div className="flex items-center justify-between px-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Voice chat
        </h2>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            joined && connectedPeerCount > 0
              ? 'bg-emerald-500/15 text-emerald-300'
              : joined
                ? 'bg-amber-500/15 text-amber-300'
                : 'bg-slate-800 text-slate-400'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              joined && connectedPeerCount > 0
                ? 'bg-emerald-400 animate-pulse'
                : joined || connectionStatus === 'connecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-500'
            }`}
          />
          {joined
            ? connectedPeerCount > 0
              ? `Live (${connectedPeerCount})`
              : 'Waiting'
            : 'Off'}
        </span>
      </div>

      {/* Discord-style Voice Channel row */}
      <button
        type="button"
        disabled={isClosed || !isSupported || joined || connectionStatus === 'connecting'}
        onClick={() => void joinVoice()}
        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${
          joined
            ? 'bg-[#23252f] text-white cursor-default'
            : 'text-slate-300 hover:bg-[#1e2028] hover:text-white disabled:opacity-50'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Volume2
            className={`h-4 w-4 shrink-0 ${
              joined ? 'text-emerald-400' : 'text-slate-400'
            }`}
            aria-hidden="true"
          />
          <span className="font-medium truncate">Room Voice</span>
        </span>
        {!joined && (
          <span className="rounded-full bg-purple-600/20 px-2 py-0.5 text-[11px] font-medium text-purple-300">
            {connectionStatus === 'connecting' ? 'Joining...' : 'Join'}
          </span>
        )}
      </button>

      {/* Active voice channel members (indented under channel like Discord) */}
      {joined && (
        <div className="pl-3 space-y-2">
          <div className="px-2 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>
                {isVoiceBlocked
                  ? 'Microphone blocked'
                  : isMuted
                    ? 'Mic muted'
                    : 'Mic input'}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[10px] ${
                  isVoiceBlocked ? 'text-red-400' : 'text-purple-300'
                }`}
              >
                {isVoiceBlocked ? (
                  <>
                    <MicOff className="h-2.5 w-2.5" aria-hidden="true" />
                    Listen only
                  </>
                ) : (
                  <>
                    <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                    {audioDiagnostics.status === 'loading'
                      ? 'Loading AI...'
                      : formatEngineLabel(audioDiagnostics.activeEngine)}
                  </>
                )}
              </span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all duration-100 ${
                  isVoiceBlocked ? 'bg-red-500/40' : 'bg-emerald-400'
                }`}
                style={{ width: `${isMuted || isVoiceBlocked ? 0 : micLevel}%` }}
              />
            </div>
          </div>

          {participants.length > 0 && (
            <ul className="space-y-1">
              {participants.map((participant) => (
                <li
                  key={participant.id}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-[#1e2028]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="relative shrink-0">
                      <Avatar
                        name={participant.name}
                        src={participant.avatar || undefined}
                        size={24}
                      />
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#14151a] ${
                          participant.voiceBlocked
                            ? 'bg-red-500'
                            : participant.connected
                              ? 'bg-emerald-400'
                              : 'bg-slate-500'
                        }`}
                      />
                    </div>
                    <span className="text-slate-200 truncate">
                      {participant.name}
                      {participant.isSelf ? ' (You)' : ''}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] shrink-0 ${
                      participant.voiceBlocked
                        ? 'text-red-400'
                        : participant.isSelf && isMuted
                          ? 'text-red-400'
                          : participant.connected
                            ? 'text-emerald-400'
                            : 'text-slate-500'
                    }`}
                  >
                    {participant.voiceBlocked ? (
                      <>
                        <MicOff className="h-3 w-3" aria-hidden="true" />
                        Blocked
                      </>
                    ) : participant.isSelf ? (
                      isMuted ? (
                        'Muted'
                      ) : (
                        'Live'
                      )
                    ) : participant.connected ? (
                      'Connected'
                    ) : (
                      'Waiting'
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {isVoiceBlocked && (
        <div className="px-1">
          <Alert type="error" title="Microphone blocked">
            The room owner has disabled your microphone.
          </Alert>
        </div>
      )}

      {!isVoiceBlocked && voiceUnblockedNotice && (
        <div className="mx-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-2 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] text-emerald-100">{voiceUnblockedNotice}</p>
            <button
              type="button"
              onClick={dismissVoiceUnblockedNotice}
              className="text-[10px] text-emerald-300 hover:text-white shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {audioBlocked && (
        <div className="mx-1 flex items-center justify-between gap-2 rounded-lg border border-purple-500/40 bg-purple-500/10 p-2">
          <p className="text-[11px] text-purple-100">Tap to hear voice.</p>
          <Button
            size="sm"
            onClick={() => void unlockAudio()}
            className="h-7 px-2 text-[11px] gap-1 shrink-0"
          >
            <Volume2 className="h-3 w-3" aria-hidden="true" />
            Enable audio
          </Button>
        </div>
      )}

      {!isSupported && (
        <p className="px-2 text-[11px] text-slate-500">
          Voice requires HTTPS or localhost with mic access.
        </p>
      )}

      {error && (
        <div className="px-1">
          <Alert type="error">{error}</Alert>
        </div>
      )}
    </section>
  )
}

/**
 * Sticky Discord-style bottom user voice dock with Input & Output volume/device popovers.
 */
export function VoiceUserDock({
  userName,
  avatarSrc,
  isClosed = false,
}: VoiceUserDockProps) {
  const {
    connectedPeerCount,
    isMuted,
    isDeafened,
    isVoiceBlocked,
    connectionStatus,
    joined,
    inputVolume,
    outputVolume,
    inputDevices,
    outputDevices,
    selectedInputId,
    selectedOutputId,
    supportsOutputDeviceSelection,
    noiseSuppressionMode,
    audioDiagnostics,
    isSupported,
    toggleMute,
    toggleDeafen,
    setInputVolume,
    setOutputVolume,
    setNoiseSuppressionMode,
    selectInputDevice,
    selectOutputDevice,
    refreshAudioDevices,
    joinVoice,
    leaveVoice,
    reconnect,
  } = useWebRTC()

  const [openMenu, setOpenMenu] = useState<'input' | 'output' | null>(null)
  const dockRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!openMenu) return
    void refreshAudioDevices()

    const handlePointerDown = (e: MouseEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setOpenMenu(null)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openMenu, refreshAudioDevices])

  const statusText = isVoiceBlocked
    ? 'Mic blocked by owner'
    : !joined
      ? 'Online'
      : isMuted
        ? 'Muted'
        : connectedPeerCount > 0
          ? `Voice · ${connectedPeerCount} connected`
          : 'Waiting for peers'

  return (
    <div
      ref={dockRef}
      className="relative rounded-b-2xl border-t border-slate-800/90 bg-[#101116] px-2.5 py-2.5"
    >
      {/* Discord-style Input / Output Volume & Device Popover */}
      {openMenu === 'input' && (
        <div
          role="dialog"
          aria-label="Input audio settings"
          className="absolute bottom-full left-2 right-2 mb-2 z-50 rounded-xl border border-slate-700/90 bg-[#181920] p-3 shadow-2xl space-y-3"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span>Input Volume</span>
              <span className="font-mono text-[11px] text-slate-300">
                {inputVolume}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Input Volume"
              min={0}
              max={200}
              step={5}
              value={inputVolume}
              onChange={(e) => setInputVolume(Number(e.target.value))}
              className="w-full accent-indigo-500 cursor-pointer"
            />
          </div>

          {/* AI Noise Suppression Mode Selector & Audio Diagnostics */}
          <div className="border-t border-slate-800 pt-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Sparkles className="h-3 w-3 text-purple-400" aria-hidden="true" />
                Noise Suppression
              </span>
              <span className="text-[10px] font-medium text-emerald-300">
                {!joined
                  ? `${noiseSuppressionMode.toUpperCase()} (lazy)`
                  : audioDiagnostics.status === 'loading'
                    ? 'Loading...'
                    : formatEngineLabel(audioDiagnostics.activeEngine)}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Noise suppression mode"
              className="grid grid-cols-3 gap-1"
            >
              {NOISE_MODE_OPTIONS.map((opt) => {
                const active = noiseSuppressionMode === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={opt.hint}
                    onClick={() => void setNoiseSuppressionMode(opt.value)}
                    className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-indigo-500 text-white'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>

            <div className="rounded-lg bg-[#111218] px-2.5 py-2 text-[10px] text-slate-400 space-y-1">
              <div className="flex items-center justify-between">
                <span>Engine</span>
                <span className="text-slate-200 font-medium">
                  {joined
                    ? `${formatEngineLabel(audioDiagnostics.activeEngine)}${audioDiagnostics.sampleRate ? ` · ${Math.round(audioDiagnostics.sampleRate / 1000)} kHz` : ''}`
                    : 'Loads when voice starts'}
                </span>
              </div>
              {joined && (
                <>
                  <div className="flex items-center justify-between">
                    <span>Latency / Load</span>
                    <span className="font-mono text-slate-200">
                      {audioDiagnostics.estimatedLatencyMs !== null
                        ? `~${audioDiagnostics.estimatedLatencyMs} ms`
                        : '—'}
                      {audioDiagnostics.loadTimeMs !== null
                        ? ` · ${audioDiagnostics.loadTimeMs} ms`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Worklet CPU</span>
                    <span className="font-mono text-slate-200">
                      {audioDiagnostics.medianCpuLoad !== null
                        ? `${Math.round(audioDiagnostics.medianCpuLoad * 100)}% med / ${Math.round((audioDiagnostics.p95CpuLoad ?? 0) * 100)}% p95`
                        : audioDiagnostics.activeEngine === 'deepfilternet3'
                          ? 'Measuring...'
                          : 'Low'}
                    </span>
                  </div>
                </>
              )}
              <p className="text-[10px] text-slate-500">
                Echo cancellation ON · Single-stage filter (no double NS)
              </p>
              {audioDiagnostics.fallbackReason && (
                <p className="text-[10px] text-amber-300">
                  {audioDiagnostics.fallbackReason}
                </p>
              )}
            </div>
          </div>

          <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Input Device
            </p>
            {inputDevices.length === 0 ? (
              <p className="text-xs text-slate-400">System Default Microphone</p>
            ) : (
              <ul className="max-h-36 overflow-y-auto scrollbar-none space-y-1">
                {inputDevices.map((device) => {
                  const active = selectedInputId === device.deviceId
                  return (
                    <li key={device.deviceId}>
                      <button
                        type="button"
                        onClick={() => void selectInputDevice(device.deviceId)}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-indigo-500/15 text-white'
                            : 'text-slate-300 hover:bg-slate-800/80'
                        }`}
                      >
                        <span className="truncate">{device.label}</span>
                        <span
                          className={`h-4 w-4 shrink-0 rounded-full border flex items-center justify-center ${
                            active
                              ? 'border-indigo-400 bg-indigo-500'
                              : 'border-slate-500'
                          }`}
                        >
                          {active && (
                            <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          )}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {openMenu === 'output' && (
        <div
          role="dialog"
          aria-label="Output audio settings"
          className="absolute bottom-full left-2 right-2 mb-2 z-50 rounded-xl border border-slate-700/90 bg-[#181920] p-3 shadow-2xl space-y-3"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span>Output Volume</span>
              <span className="font-mono text-[11px] text-slate-300">
                {outputVolume}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Output Volume"
              min={0}
              max={100}
              step={5}
              value={outputVolume}
              onChange={(e) => setOutputVolume(Number(e.target.value))}
              className="w-full accent-indigo-500 cursor-pointer"
            />
          </div>

          <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Output Device
            </p>
            {!supportsOutputDeviceSelection || outputDevices.length === 0 ? (
              <p className="text-xs text-slate-400">System Default Speakers</p>
            ) : (
              <ul className="max-h-36 overflow-y-auto scrollbar-none space-y-1">
                {outputDevices.map((device) => {
                  const active = selectedOutputId === device.deviceId
                  return (
                    <li key={device.deviceId}>
                      <button
                        type="button"
                        onClick={() => void selectOutputDevice(device.deviceId)}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-indigo-500/15 text-white'
                            : 'text-slate-300 hover:bg-slate-800/80'
                        }`}
                      >
                        <span className="truncate">{device.label}</span>
                        <span
                          className={`h-4 w-4 shrink-0 rounded-full border flex items-center justify-center ${
                            active
                              ? 'border-indigo-400 bg-indigo-500'
                              : 'border-slate-500'
                          }`}
                        >
                          {active && (
                            <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          )}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative shrink-0">
            <Avatar name={userName} src={avatarSrc} size={32} />
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#101116] ${
                joined && connectedPeerCount > 0
                  ? 'bg-emerald-400'
                  : joined
                    ? 'bg-amber-400'
                    : 'bg-emerald-500'
              }`}
            />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">
              {userName}
            </p>
            <p className="text-[11px] text-slate-400 truncate">{statusText}</p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!joined ? (
            <>
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((prev) => (prev === 'input' ? null : 'input'))
                }
                title="Input volume & microphone"
                aria-label="Input volume settings"
                className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  openMenu === 'input'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Mic className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((prev) => (prev === 'output' ? null : 'output'))
                }
                title="Output volume & speakers"
                aria-label="Output volume settings"
                className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  openMenu === 'output'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Headphones className="h-4 w-4" aria-hidden="true" />
              </button>
              <Button
                size="sm"
                disabled={isClosed || !isSupported || connectionStatus === 'connecting'}
                isLoading={connectionStatus === 'connecting'}
                onClick={() => void joinVoice()}
                className="h-8 px-2.5 text-xs gap-1"
              >
                <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                Join voice
              </Button>
            </>
          ) : (
            <>
              {/* Split Discord Mic + Input Volume Chevron */}
              <div className="inline-flex items-center rounded-md bg-[#181920]">
                <button
                  type="button"
                  disabled={isVoiceBlocked}
                  onClick={toggleMute}
                  title={
                    isVoiceBlocked
                      ? 'The room owner has disabled your microphone.'
                      : isMuted
                        ? 'Unmute microphone'
                        : 'Mute microphone'
                  }
                  aria-label={
                    isVoiceBlocked
                      ? 'Microphone disabled by room owner'
                      : isMuted
                        ? 'Unmute'
                        : 'Mute'
                  }
                  className={`flex h-8 w-7 items-center justify-center rounded-l-md transition-colors ${
                    isVoiceBlocked
                      ? 'bg-red-500/25 text-red-400 cursor-not-allowed opacity-80'
                      : isMuted
                        ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {isVoiceBlocked || isMuted ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((prev) => (prev === 'input' ? null : 'input'))
                  }
                  title="Input volume & microphone"
                  aria-label="Input volume settings"
                  className={`flex h-8 w-5 items-center justify-center rounded-r-md transition-colors ${
                    openMenu === 'input'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {openMenu === 'input' ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              {/* Split Discord Headphone + Output Volume Chevron */}
              <div className="inline-flex items-center rounded-md bg-[#181920]">
                <button
                  type="button"
                  onClick={toggleDeafen}
                  title={isDeafened ? 'Undeafen voice chat' : 'Deafen voice chat'}
                  aria-label={isDeafened ? 'Undeafen' : 'Deafen'}
                  className={`flex h-8 w-7 items-center justify-center rounded-l-md transition-colors ${
                    isDeafened
                      ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {isDeafened ? (
                    <HeadphoneOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Headphones className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((prev) => (prev === 'output' ? null : 'output'))
                  }
                  title="Output volume & speakers"
                  aria-label="Output volume settings"
                  className={`flex h-8 w-5 items-center justify-center rounded-r-md transition-colors ${
                    openMenu === 'output'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {openMenu === 'output' ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => void reconnect()}
                title="Reconnect voice"
                aria-label="Reconnect voice"
                className="flex h-8 w-7 items-center justify-center rounded-md text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={leaveVoice}
                title="Leave voice"
                aria-label="Leave voice"
                className="flex h-8 w-7 items-center justify-center rounded-md bg-red-500/15 text-red-400 hover:bg-red-500/30 transition-colors"
              >
                <PhoneOff className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
