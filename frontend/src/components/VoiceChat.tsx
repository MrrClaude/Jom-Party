import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  Volume2,
} from 'lucide-react'
import { useWebRTC } from '../context/WebRTCContext'
import { Alert } from './ui/Alert'
import { Avatar } from './ui/Avatar'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'
import { Card, CardDescription, CardHeader, CardTitle } from './ui/Card'

interface VoiceChatProps {
  isClosed?: boolean
}

export function VoiceChat({ isClosed = false }: VoiceChatProps) {
  const {
    participants,
    isConnected,
    connectedPeerCount,
    isMuted,
    isDeafened,
    connectionStatus,
    joined,
    micLevel,
    error,
    audioBlocked,
    isSupported,
    toggleMute,
    toggleDeafen,
    joinVoice,
    leaveVoice,
    reconnect,
    unlockAudio,
  } = useWebRTC()

  return (
    <Card className="w-full">
      <CardHeader className="flex-col items-start gap-1">
        <div className="flex w-full items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Headphones className="h-4 w-4 text-purple-400" aria-hidden="true" />
            Voice chat
          </CardTitle>
          <Badge
            variant={joined && isConnected ? 'secondary' : 'outline'}
            className="gap-1.5"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                joined && isConnected
                  ? 'bg-emerald-400 animate-pulse'
                  : connectionStatus === 'connecting'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-slate-500'
              }`}
            />
            {joined
              ? connectedPeerCount > 0
                ? `Connected (${connectedPeerCount})`
                : 'Waiting for peers'
              : 'Not joined'}
          </Badge>
        </div>
        <CardDescription>
          Lightweight peer-to-peer room audio for desktop and Android.
        </CardDescription>
      </CardHeader>

      <div className="mt-4 space-y-3">
        {!joined ? (
          <Button
            className="w-full gap-2"
            size="sm"
            disabled={isClosed || !isSupported || connectionStatus === 'connecting'}
            isLoading={connectionStatus === 'connecting'}
            onClick={() => void joinVoice()}
          >
            <PhoneCall className="h-4 w-4" aria-hidden="true" />
            Join voice
          </Button>
        ) : (
          <>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{isMuted ? 'Microphone muted' : 'Microphone input'}</span>
                <span>{isMuted ? '0%' : `${micLevel}%`}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-emerald-400 transition-all duration-100"
                  style={{ width: `${isMuted ? 0 : micLevel}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                variant={isMuted ? 'danger' : 'outline'}
                size="sm"
                onClick={toggleMute}
                className="flex-1 gap-1.5 text-xs"
              >
                {isMuted ? (
                  <>
                    <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Unmute
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    Mute
                  </>
                )}
              </Button>
              <Button
                variant={isDeafened ? 'danger' : 'outline'}
                size="sm"
                onClick={toggleDeafen}
                className="flex-1 gap-1.5 text-xs"
              >
                {isDeafened ? (
                  <>
                    <HeadphoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Undeafen
                  </>
                ) : (
                  <>
                    <Headphones className="h-3.5 w-3.5" aria-hidden="true" />
                    Deafen
                  </>
                )}
              </Button>
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void reconnect()}
                className="flex-1 gap-1.5 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reconnect
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={leaveVoice}
                className="flex-1 gap-1.5 text-xs"
              >
                <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                Leave voice
              </Button>
            </div>

            {audioBlocked && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-purple-500/40 bg-purple-500/10 p-2.5">
                <p className="text-xs text-purple-100">
                  Browser paused voice audio.
                </p>
                <Button
                  size="sm"
                  onClick={() => void unlockAudio()}
                  className="gap-1 text-xs shrink-0"
                >
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Enable audio
                </Button>
              </div>
            )}

            {participants.length > 0 && (
              <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1">
                {participants.map((participant) => (
                  <li
                    key={participant.id}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar
                        name={participant.name}
                        src={participant.avatar || undefined}
                        size={26}
                      />
                      <span className="text-xs font-medium text-slate-100 truncate">
                        {participant.name}
                        {participant.isSelf ? ' (You)' : ''}
                      </span>
                    </div>
                    <Badge
                      variant={participant.connected ? 'secondary' : 'outline'}
                      className="text-[11px] shrink-0"
                    >
                      {participant.isSelf
                        ? isMuted
                          ? 'Muted'
                          : 'Live'
                        : participant.connected
                          ? 'Connected'
                          : 'Waiting'}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {!isSupported && (
          <p className="text-xs text-slate-400">
            Voice chat requires HTTPS or localhost with WebRTC microphone support.
          </p>
        )}

        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Card>
  )
}
