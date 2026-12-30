import {
  Check,
  Hand,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  X,
} from 'lucide-react'
import { Alert } from './ui/Alert'
import { Button } from './ui/Button'

export interface PendingControlRequest {
  id: number
  user_id: number
  user_name: string
  status: string
  created_at?: string | null
}

export interface GuestControlState {
  guest_control_enabled: boolean
  controller_user_id: number | null
  controller_name: string | null
  can_control: boolean
  pending_count: number
  my_request: {
    id: number
    status: 'pending' | 'approved' | 'rejected' | 'revoked' | string
    decided_at?: string | null
  } | null
  pending_requests: PendingControlRequest[]
}

interface GuestControlPanelProps {
  isHost: boolean
  isClosed: boolean
  currentUserId?: number
  controlState: GuestControlState
  busyAction: string | null
  error: string | null
  onToggleEnabled: (enabled: boolean) => void
  onRequestControl: () => void
  onApproveRequest: (requestId: number) => void
  onRejectRequest: (requestId: number) => void
  onRevokeControl: () => void
}

export function GuestControlPanel({
  isHost,
  isClosed,
  currentUserId,
  controlState,
  busyAction,
  error,
  onToggleEnabled,
  onRequestControl,
  onApproveRequest,
  onRejectRequest,
  onRevokeControl,
}: GuestControlPanelProps) {
  const hasActiveGuest =
    controlState.guest_control_enabled && controlState.controller_user_id !== null
  const isMeController =
    !isHost &&
    hasActiveGuest &&
    currentUserId !== undefined &&
    Number(controlState.controller_user_id) === Number(currentUserId)
  const myStatus = controlState.my_request?.status ?? null

  if (isHost) {
    return (
      <section aria-label="Guest control" className="space-y-2.5">
        <div className="flex items-center justify-between px-2">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Hand className="h-3.5 w-3.5 text-purple-400" aria-hidden="true" />
            Guest control
          </h2>
          {controlState.pending_requests.length > 0 ? (
            <span className="rounded-full bg-purple-500/20 px-2 py-0.5 text-[10px] font-semibold text-purple-200">
              {controlState.pending_requests.length} pending
            </span>
          ) : (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                controlState.guest_control_enabled
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {controlState.guest_control_enabled ? 'ON' : 'OFF'}
            </span>
          )}
        </div>

        <p className="px-2 text-[11px] text-slate-400 leading-relaxed">
          Approve one guest for native playback only (Play, Pause, Seek, Speed).
        </p>

        <div className="px-1 space-y-2">
          <Button
            variant={controlState.guest_control_enabled ? 'outline' : 'secondary'}
            size="sm"
            className="w-full justify-start gap-2 text-xs"
            isLoading={busyAction === 'control-toggle'}
            disabled={isClosed || busyAction !== null}
            onClick={() => onToggleEnabled(!controlState.guest_control_enabled)}
          >
            {controlState.guest_control_enabled ? (
              <>
                <ShieldOff className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Disable Guest Control
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5 text-purple-400" aria-hidden="true" />
                Allow Guest Control
              </>
            )}
          </Button>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#1b1d24] px-2.5 py-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                Controller
              </p>
              <p className="text-xs font-medium text-slate-100 flex items-center gap-1.5 truncate">
                <UserCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {hasActiveGuest
                    ? `${controlState.controller_name ?? 'Guest'} (Guest)`
                    : 'Host (You)'}
                </span>
              </p>
            </div>
            {hasActiveGuest && (
              <Button
                variant="danger"
                size="sm"
                isLoading={busyAction === 'control-revoke'}
                disabled={isClosed || busyAction !== null}
                onClick={onRevokeControl}
                className="h-7 px-2 text-[11px] shrink-0"
              >
                Take back control
              </Button>
            )}
          </div>

          {controlState.guest_control_enabled && controlState.pending_requests.length > 0 && (
            <ul className="space-y-1.5">
              {controlState.pending_requests.map((req) => (
                <li
                  key={req.id}
                  className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-2 space-y-1.5"
                >
                  <p className="text-xs text-purple-100 font-medium">
                    {req.user_name} requested control
                  </p>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      isLoading={busyAction === `control-approve-${req.id}`}
                      disabled={isClosed || busyAction !== null}
                      onClick={() => onApproveRequest(req.id)}
                      className="h-7 flex-1 gap-1 text-[11px]"
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Allow
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      isLoading={busyAction === `control-reject-${req.id}`}
                      disabled={isClosed || busyAction !== null}
                      onClick={() => onRejectRequest(req.id)}
                      className="h-7 flex-1 gap-1 text-[11px]"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {error && <Alert type="error">{error}</Alert>}
        </div>
      </section>
    )
  }

  // Ordinary Member view
  return (
    <section aria-label="Playback control" className="space-y-2">
      <div className="flex items-center justify-between px-2">
        <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <Hand className="h-3.5 w-3.5 text-purple-400" aria-hidden="true" />
          Playback control
        </h2>
        <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
          {isMeController
            ? 'You'
            : myStatus === 'pending'
              ? 'Pending'
              : hasActiveGuest
                ? (controlState.controller_name ?? 'Guest')
                : 'Host only'}
        </span>
      </div>

      <div className="px-1 space-y-2">
        {isMeController ? (
          <>
            <Alert type="success" title="Approved — You have control">
              You can control native playback (Play, Pause, Seek, Speed).
            </Alert>
            <Button
              variant="outline"
              size="sm"
              className="w-full text-xs"
              isLoading={busyAction === 'control-revoke'}
              disabled={isClosed || busyAction !== null}
              onClick={onRevokeControl}
            >
              Release control
            </Button>
          </>
        ) : (
          <>
            {myStatus === 'pending' && (
              <Alert type="info" title="Request pending">
                Waiting for the host to approve your control request.
              </Alert>
            )}
            {myStatus === 'rejected' && (
              <Alert type="error" title="Request rejected">
                The host declined your control request.
              </Alert>
            )}
            {myStatus === 'revoked' && (
              <Alert type="info" title="Control revoked">
                The host took back control of the room.
              </Alert>
            )}

            {controlState.guest_control_enabled ? (
              <Button
                size="sm"
                className="w-full gap-1.5 text-xs"
                isLoading={busyAction === 'control-request'}
                disabled={isClosed || busyAction !== null || myStatus === 'pending'}
                onClick={onRequestControl}
              >
                <Hand className="h-3.5 w-3.5" aria-hidden="true" />
                {myStatus === 'pending' ? 'Request pending...' : 'Request Control'}
              </Button>
            ) : (
              <p className="px-1 text-[11px] text-slate-500">
                Host controls playback. Request button appears if enabled by host.
              </p>
            )}
          </>
        )}

        {error && <Alert type="error">{error}</Alert>}
      </div>
    </section>
  )
}
