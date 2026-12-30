import {
  Check,
  Hand,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  X,
} from 'lucide-react'
import { Alert } from './ui/Alert'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'
import { Card, CardDescription, CardHeader, CardTitle } from './ui/Card'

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
      <Card>
        <CardHeader className="flex-col items-start gap-1">
          <div className="flex w-full items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Hand className="h-4 w-4 text-purple-400" aria-hidden="true" />
              Guest control
            </CardTitle>
            {controlState.pending_requests.length > 0 && (
              <Badge variant="secondary">
                {controlState.pending_requests.length} pending
              </Badge>
            )}
          </div>
          <CardDescription>
            Approve one guest at a time to control native playback (Play, Pause, Seek, Speed). Tab sharing and website navigation stay host-only.
          </CardDescription>
        </CardHeader>

        <div className="mt-4 space-y-4">
          <Button
            variant={controlState.guest_control_enabled ? 'outline' : 'default'}
            className="w-full justify-start gap-2"
            isLoading={busyAction === 'control-toggle'}
            disabled={isClosed || busyAction !== null}
            onClick={() => onToggleEnabled(!controlState.guest_control_enabled)}
          >
            {controlState.guest_control_enabled ? (
              <>
                <ShieldOff className="h-4 w-4 text-amber-400" aria-hidden="true" />
                Disable Guest Control
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                Allow Guest Control
              </>
            )}
          </Button>

          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2">
            <p className="text-xs uppercase tracking-wider text-slate-400">
              Active controller
            </p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-white flex items-center gap-1.5">
                <UserCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                {hasActiveGuest
                  ? `${controlState.controller_name ?? 'Guest'} (Guest)`
                  : 'Host (You)'}
              </span>
              {hasActiveGuest && (
                <Button
                  variant="danger"
                  size="sm"
                  isLoading={busyAction === 'control-revoke'}
                  disabled={isClosed || busyAction !== null}
                  onClick={onRevokeControl}
                  className="text-xs"
                >
                  Take back control
                </Button>
              )}
            </div>
          </div>

          {controlState.guest_control_enabled && (
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Pending requests
              </p>
              {controlState.pending_requests.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No pending requests. Members can click “Request Control” to ask for permission.
                </p>
              ) : (
                <ul className="space-y-2">
                  {controlState.pending_requests.map((req) => (
                    <li
                      key={req.id}
                      className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-2.5 space-y-2"
                    >
                      <p className="text-sm text-purple-100 font-medium">
                        {req.user_name} requested control
                      </p>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          isLoading={busyAction === `control-approve-${req.id}`}
                          disabled={isClosed || busyAction !== null}
                          onClick={() => onApproveRequest(req.id)}
                          className="gap-1 text-xs"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Allow
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          isLoading={busyAction === `control-reject-${req.id}`}
                          disabled={isClosed || busyAction !== null}
                          onClick={() => onRejectRequest(req.id)}
                          className="gap-1 text-xs"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          Reject
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && <Alert type="error">{error}</Alert>}
        </div>
      </Card>
    )
  }

  // Ordinary Member view
  return (
    <Card>
      <CardHeader className="flex-col items-start gap-1">
        <div className="flex w-full items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Hand className="h-4 w-4 text-purple-400" aria-hidden="true" />
            Playback control
          </CardTitle>
          {isMeController ? (
            <Badge variant="secondary">You have control</Badge>
          ) : myStatus === 'pending' ? (
            <Badge variant="outline">Pending</Badge>
          ) : hasActiveGuest ? (
            <Badge variant="outline">
              Controlled by {controlState.controller_name ?? 'Guest'}
            </Badge>
          ) : (
            <Badge variant="outline">Host in control</Badge>
          )}
        </div>
        <CardDescription>
          {controlState.guest_control_enabled
            ? 'Request permission from the host to control native video playback (Play, Pause, Seek, Speed).'
            : 'Guest control is currently disabled by the host.'}
        </CardDescription>
      </CardHeader>

      <div className="mt-4 space-y-3">
        {isMeController ? (
          <>
            <Alert type="success" title="Approved — You have control">
              You can now control native video playback (Play, Pause, Seek, Speed). Website navigation and tab sharing remain host-only.
            </Alert>
            <Button
              variant="outline"
              size="sm"
              className="w-full"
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

            {controlState.guest_control_enabled && (
              <Button
                className="w-full gap-2"
                isLoading={busyAction === 'control-request'}
                disabled={isClosed || busyAction !== null || myStatus === 'pending'}
                onClick={onRequestControl}
              >
                <Hand className="h-4 w-4" aria-hidden="true" />
                {myStatus === 'pending' ? 'Request pending...' : 'Request Control'}
              </Button>
            )}
          </>
        )}

        {error && <Alert type="error">{error}</Alert>}
      </div>
    </Card>
  )
}
