<?php

namespace App\Http\Controllers;

use App\Exceptions\RoomActionException;
use App\Http\Requests\Room\ControlSettingsRequest;
use App\Http\Requests\Room\NavigateSharedBrowserRequest;
use App\Models\RoomControlRequest;
use App\Services\RoomControlService;
use App\Services\RoomService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class RoomControlController extends ApiController
{
    public function __construct(
        private readonly RoomService $rooms,
        private readonly RoomControlService $control,
    ) {}

    public function show(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        return $this->success([
            'control' => $this->control->controlStatePayload($room, $request->user()),
            'navigation' => $this->control->navigationPayload($room),
        ]);
    }

    public function updateSettings(ControlSettingsRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('manageControl', $room);

        try {
            $state = $this->control->updateSettings(
                $room,
                $request->user(),
                (bool) $request->validated('enabled'),
            );
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(['control' => $state], 'Guest control settings updated');
    }

    public function requestControl(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('requestControl', $room);

        try {
            $payload = $this->control->requestControl($room, $request->user());
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success($payload, 'Control request submitted');
    }

    public function approve(Request $request, string $identifier, RoomControlRequest $controlRequest): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('manageControl', $room);

        try {
            $state = $this->control->approveRequest($room, $request->user(), $controlRequest);
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(['control' => $state], 'Guest control approved');
    }

    public function reject(Request $request, string $identifier, RoomControlRequest $controlRequest): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('manageControl', $room);

        try {
            $state = $this->control->rejectRequest($room, $request->user(), $controlRequest);
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(['control' => $state], 'Guest control request rejected');
    }

    public function revoke(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        try {
            $state = $this->control->revokeControl($room, $request->user());
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(['control' => $state], 'Guest control revoked');
    }

    public function navigate(NavigateSharedBrowserRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('navigateSharedBrowser', $room);

        $validated = $request->validated();

        try {
            $result = $this->control->navigate(
                $room,
                $request->user(),
                (string) $validated['action'],
                $validated['url'] ?? null,
            );
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success($result, 'Shared page updated');
    }
}
