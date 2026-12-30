import { useState } from 'react'
import {
  Ban,
  ChevronDown,
  ChevronUp,
  Crown,
  Mic,
  MicOff,
  UserMinus,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useWebRTC } from '../context/WebRTCContext'
import { Avatar } from './ui/Avatar'
import { Button } from './ui/Button'

export interface MemberCardMember {
  user_id: number
  user_name: string | null
  avatar_path: string | null
  role: 'host' | 'member'
  joined_at: string | null
  voice_blocked?: boolean
  voice_blocked_at?: string | null
}

interface MemberCardProps {
  member: MemberCardMember
  isSelf: boolean
  isOnline: boolean
  canModerate: boolean
  isClosed: boolean
  busyAction: string | null
  onSetVoiceBlocked: (member: MemberCardMember, blocked: boolean) => Promise<void>
  onTransferHost: (member: MemberCardMember) => Promise<void>
  onKick: (member: MemberCardMember) => Promise<void>
  onBan: (member: MemberCardMember) => Promise<void>
}

export function MemberCard({
  member,
  isSelf,
  isOnline,
  canModerate,
  isClosed,
  busyAction,
  onSetVoiceBlocked,
  onTransferHost,
  onKick,
  onBan,
}: MemberCardProps) {
  const { isPersonallyBlocked, blockVoiceForMe, unblockVoiceForMe } = useWebRTC()
  const [moreOpen, setMoreOpen] = useState(false)
  const [confirmingBan, setConfirmingBan] = useState(false)
  const [confirmingRoomMute, setConfirmingRoomMute] = useState(false)
  const [hoveredTip, setHoveredTip] = useState<'me' | 'everyone' | null>(null)

  const displayName = member.user_name ?? 'Member'
  const isPersonallyMuted = !isSelf && isPersonallyBlocked(member.user_id)
  const isMutedForEveryone = Boolean(member.voice_blocked)
  const isBusy = busyAction !== null

  const handleToggleMuteForMe = () => {
    if (isPersonallyMuted) {
      unblockVoiceForMe(member.user_id)
    } else {
      blockVoiceForMe(member.user_id)
    }
  }

  const handleClickMuteForEveryone = () => {
    if (isMutedForEveryone) {
      setConfirmingRoomMute(false)
      void onSetVoiceBlocked(member, false)
    } else {
      setConfirmingBan(false)
      setMoreOpen(false)
      setConfirmingRoomMute((prev) => !prev)
    }
  }

  const handleConfirmRoomMute = async () => {
    await onSetVoiceBlocked(member, true)
    setConfirmingRoomMute(false)
  }

  const handleConfirmBan = async () => {
    await onBan(member)
    setConfirmingBan(false)
    setMoreOpen(false)
  }

  return (
    <li className="rounded-2xl border border-slate-700/70 bg-[#181a22] transition-colors">
      {/* Top row: Avatar, Name + Role pill, and Mute icon controls */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative shrink-0">
            <Avatar
              name={displayName}
              src={member.avatar_path ?? undefined}
              size={36}
            />
            <span
              title={isOnline ? 'Online' : 'In room'}
              aria-label={isOnline ? 'Online' : 'In room'}
              className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#181a22] ${
                isOnline ? 'bg-emerald-400' : 'bg-slate-400'
              }`}
            />
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[13px] font-semibold text-white truncate">
              {displayName}
              {isSelf ? ' (You)' : ''}
            </p>
            <div className="flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-700/60 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                {member.role === 'host' && (
                  <Crown
                    className="h-2.5 w-2.5 text-amber-400"
                    aria-hidden="true"
                  />
                )}
                {member.role === 'host' ? 'Host' : 'Member'}
              </span>
              {isMutedForEveryone && (
                <span className="inline-flex items-center gap-1 rounded-md bg-red-500/20 px-1.5 py-0.5 text-[10px] font-medium text-red-300">
                  <MicOff className="h-2.5 w-2.5" aria-hidden="true" />
                  Voice blocked
                </span>
              )}
              {isPersonallyMuted && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                  <VolumeX className="h-2.5 w-2.5" aria-hidden="true" />
                  Muted for me
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right icon buttons: Speaker (all members) + Mic (room owner only) */}
        {!isSelf && !isClosed && (
          <div className="flex items-center gap-1.5 shrink-0">
            {/* 1. Personal Mute for me (every member) */}
            <div className="relative">
              <button
                type="button"
                aria-label={
                  isPersonallyMuted
                    ? `Unmute ${displayName} for me`
                    : `Mute ${displayName} for me`
                }
                aria-pressed={isPersonallyMuted}
                onClick={handleToggleMuteForMe}
                onMouseEnter={() => setHoveredTip('me')}
                onMouseLeave={() =>
                  setHoveredTip((cur) => (cur === 'me' ? null : cur))
                }
                onFocus={() => setHoveredTip('me')}
                onBlur={() =>
                  setHoveredTip((cur) => (cur === 'me' ? null : cur))
                }
                className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  isPersonallyMuted
                    ? 'border-red-500 bg-red-600 text-white hover:bg-red-500'
                    : 'border-slate-700/90 bg-[#1f222d] text-slate-200 hover:bg-slate-700/80 hover:text-white'
                }`}
              >
                {isPersonallyMuted ? (
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>

              {hoveredTip === 'me' && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute right-0 top-full z-50 mt-2 w-44 rounded-lg bg-white px-3 py-2 text-center shadow-xl"
                >
                  <p className="text-xs font-semibold text-slate-900">
                    {isPersonallyMuted ? 'Unmute for me' : 'Mute for me'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {isPersonallyMuted
                      ? 'Hear them again'
                      : 'Only you stop hearing them'}
                  </p>
                </div>
              )}
            </div>

            {/* 2. Room-wide Mute for everyone (ROOM OWNER ONLY) */}
            {canModerate && (
              <div className="relative">
                <button
                  type="button"
                  disabled={isBusy}
                  aria-label={
                    isMutedForEveryone
                      ? `Unmute ${displayName} for everyone`
                      : `Mute ${displayName} for everyone`
                  }
                  aria-pressed={isMutedForEveryone}
                  onClick={handleClickMuteForEveryone}
                  onMouseEnter={() => setHoveredTip('everyone')}
                  onMouseLeave={() =>
                    setHoveredTip((cur) => (cur === 'everyone' ? null : cur))
                  }
                  onFocus={() => setHoveredTip('everyone')}
                  onBlur={() =>
                    setHoveredTip((cur) => (cur === 'everyone' ? null : cur))
                  }
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:opacity-50 ${
                    isMutedForEveryone
                      ? 'border-red-500 bg-red-600 text-white hover:bg-red-500'
                      : 'border-slate-700/90 bg-[#1f222d] text-slate-200 hover:bg-slate-700/80 hover:text-white'
                  }`}
                >
                  {isMutedForEveryone ? (
                    <MicOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>

                {hoveredTip === 'everyone' && (
                  <div
                    role="tooltip"
                    className="pointer-events-none absolute right-0 top-full z-50 mt-2 w-44 rounded-lg bg-white px-3 py-2 text-center shadow-xl"
                  >
                    <p className="text-xs font-semibold text-slate-900">
                      {isMutedForEveryone
                        ? 'Unmute for everyone'
                        : 'Mute for everyone'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {isMutedForEveryone
                        ? 'Let them unmute their mic'
                        : 'Nobody can hear them'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inline confirmation before owner mutes a member for everyone */}
      {canModerate && confirmingRoomMute && !isMutedForEveryone && (
        <div className="border-t border-slate-700/60 px-3 py-3 space-y-2.5">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-white">
              Mute {displayName} for everyone?
            </p>
            <p className="text-[11px] text-slate-400">
              Disable {displayName}&rsquo;s microphone? Nobody can hear them, but they can still hear everyone.
            </p>
          </div>
          <div className="space-y-1.5">
            <Button
              type="button"
              variant="danger"
              size="sm"
              isLoading={busyAction === `voice-block-${member.user_id}`}
              disabled={isBusy}
              onClick={() => void handleConfirmRoomMute()}
              className="w-full justify-center h-8 text-xs font-semibold"
            >
              Confirm mute for everyone
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              onClick={() => setConfirmingRoomMute(false)}
              className="w-full justify-center h-8 text-xs font-semibold border-slate-700 bg-[#1f222d] text-slate-200 hover:bg-slate-800"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Owner-only lower section: Confirm before Ban OR More actions accordion */}
      {canModerate && !confirmingRoomMute && (
        <div className="border-t border-slate-700/60 px-2.5 py-2.5">
          {confirmingBan ? (
            <div className="space-y-3 px-0.5 py-0.5">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-white">
                  Ban {displayName}?
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  They leave the room now and cannot join again unless unbanned.
                </p>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleConfirmBan()}
                  className="w-full rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500 transition-colors disabled:opacity-50"
                >
                  {busyAction === `ban-${member.user_id}`
                    ? 'Banning...'
                    : 'Ban member'}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmingBan(false)}
                  className="w-full rounded-lg border border-slate-700 bg-[#1f222d] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((prev) => !prev)}
                className="flex w-full items-center justify-between rounded-xl border border-slate-700/70 bg-[#1f222d]/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800/90 transition-colors"
              >
                <span>More actions</span>
                {moreOpen ? (
                  <ChevronUp
                    className="h-3.5 w-3.5 text-slate-400"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronDown
                    className="h-3.5 w-3.5 text-slate-400"
                    aria-hidden="true"
                  />
                )}
              </button>

              {moreOpen && (
                <div className="space-y-1 pt-0.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onTransferHost(member)}
                    className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[#232634] transition-colors disabled:opacity-50"
                  >
                    <Crown
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-white">
                        Make host
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        Give them control of the room
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onKick(member)}
                    className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-[#232634] transition-colors disabled:opacity-50"
                  >
                    <UserMinus
                      className="mt-0.5 h-4 w-4 shrink-0 text-slate-300"
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-white">
                        Kick
                      </span>
                      <span className="block text-[11px] text-slate-400">
                        Remove now, they can rejoin
                      </span>
                    </span>
                  </button>

                  <div className="border-t border-slate-700/60 my-1" />

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmingBan(true)}
                    className="flex w-full items-start gap-2.5 rounded-xl border border-red-900/40 bg-red-950/45 px-2.5 py-2 text-left hover:bg-red-950/70 transition-colors disabled:opacity-50"
                  >
                    <Ban
                      className="mt-0.5 h-4 w-4 shrink-0 text-red-400"
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-red-300">
                        Ban
                      </span>
                      <span className="block text-[11px] text-red-300/75">
                        Remove and block from rejoining
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  )
}
