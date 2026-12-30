import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GuestControlPanel, type GuestControlState } from './GuestControlPanel'

const baseControl: GuestControlState = {
  guest_control_enabled: false,
  controller_user_id: null,
  controller_name: null,
  can_control: false,
  pending_count: 0,
  my_request: null,
  pending_requests: [],
}

describe('GuestControlPanel', () => {
  afterEach(() => {
    cleanup()
  })

  it('allows the host to toggle Allow Guest Control, approve/reject requests, and take back control', () => {
    const onToggle = vi.fn()
    const onApprove = vi.fn()
    const onReject = vi.fn()
    const onRevoke = vi.fn()

    const { rerender } = render(
      <GuestControlPanel
        isHost={true}
        isClosed={false}
        currentUserId={1}
        controlState={baseControl}
        busyAction={null}
        error={null}
        onToggleEnabled={onToggle}
        onRequestControl={vi.fn()}
        onApproveRequest={onApprove}
        onRejectRequest={onReject}
        onRevokeControl={onRevoke}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /allow guest control/i }))
    expect(onToggle).toHaveBeenCalledWith(true)

    rerender(
      <GuestControlPanel
        isHost={true}
        isClosed={false}
        currentUserId={1}
        controlState={{
          ...baseControl,
          guest_control_enabled: true,
          controller_user_id: 2,
          controller_name: 'Sam Guest',
          pending_count: 1,
          pending_requests: [
            { id: 10, user_id: 3, user_name: 'Mia Guest', status: 'pending' },
          ],
        }}
        busyAction={null}
        error={null}
        onToggleEnabled={onToggle}
        onRequestControl={vi.fn()}
        onApproveRequest={onApprove}
        onRejectRequest={onReject}
        onRevokeControl={onRevoke}
      />,
    )

    expect(screen.getByText(/mia guest requested control/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^allow$/i }))
    expect(onApprove).toHaveBeenCalledWith(10)

    fireEvent.click(screen.getByRole('button', { name: /^reject$/i }))
    expect(onReject).toHaveBeenCalledWith(10)

    fireEvent.click(screen.getByRole('button', { name: /take back control/i }))
    expect(onRevoke).toHaveBeenCalled()
  })

  it('lets a guest request control and reflects pending, approved, and rejected states', () => {
    const onRequest = vi.fn()
    const onRevoke = vi.fn()

    const { rerender } = render(
      <GuestControlPanel
        isHost={false}
        isClosed={false}
        currentUserId={2}
        controlState={{
          ...baseControl,
          guest_control_enabled: true,
        }}
        busyAction={null}
        error={null}
        onToggleEnabled={vi.fn()}
        onRequestControl={onRequest}
        onApproveRequest={vi.fn()}
        onRejectRequest={vi.fn()}
        onRevokeControl={onRevoke}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /request control/i }))
    expect(onRequest).toHaveBeenCalled()

    rerender(
      <GuestControlPanel
        isHost={false}
        isClosed={false}
        currentUserId={2}
        controlState={{
          ...baseControl,
          guest_control_enabled: true,
          my_request: { id: 11, status: 'pending' },
        }}
        busyAction={null}
        error={null}
        onToggleEnabled={vi.fn()}
        onRequestControl={onRequest}
        onApproveRequest={vi.fn()}
        onRejectRequest={vi.fn()}
        onRevokeControl={onRevoke}
      />,
    )
    expect(screen.getByText(/waiting for the host to approve/i)).toBeInTheDocument()

    rerender(
      <GuestControlPanel
        isHost={false}
        isClosed={false}
        currentUserId={2}
        controlState={{
          ...baseControl,
          guest_control_enabled: true,
          controller_user_id: 2,
          controller_name: 'Sam Guest',
          can_control: true,
          my_request: { id: 11, status: 'approved' },
        }}
        busyAction={null}
        error={null}
        onToggleEnabled={vi.fn()}
        onRequestControl={onRequest}
        onApproveRequest={vi.fn()}
        onRejectRequest={vi.fn()}
        onRevokeControl={onRevoke}
      />,
    )
    expect(screen.getByText(/approved — you have control/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /release control/i }))
    expect(onRevoke).toHaveBeenCalled()
  })
})
