<?php

namespace App\Http\Controllers;

use App\Exceptions\RoomActionException;
use App\Http\Requests\Room\RemoteBrowserInputRequest;
use App\Http\Requests\Room\StartRemoteBrowserRequest;
use App\Services\LiveKitTokenService;
use App\Services\RemoteBrowserService;
use App\Services\RoomService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class RemoteBrowserController extends ApiController
{
    public function __construct(
        private readonly RoomService $rooms,
        private readonly RemoteBrowserService $remoteBrowser,
        private readonly LiveKitTokenService $livekit,
    ) {}

    public function start(StartRemoteBrowserRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('controlRemoteBrowser', $room);

        $validated = $request->validated();

        try {
            $result = $this->remoteBrowser->start(
                $room,
                $request->user(),
                $validated['url'] ?? null,
                (string) ($validated['quality'] ?? '720p'),
            );
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success($result, 'Remote browser started');
    }

    public function stop(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('controlRemoteBrowser', $room);

        return $this->success(
            $this->remoteBrowser->stop($room),
            'Remote browser stopped',
        );
    }

    public function token(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        if (! config('services.remote_browser.enabled', false)) {
            return $this->error('Remote browser engine is disabled on this server.', 503);
        }

        try {
            $token = $this->livekit->createViewerToken($room, $request->user());
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success([
            'token' => $token,
            'url' => $this->livekit->resolveClientUrl($request),
            'room_name' => $this->livekit->roomName($room),
            'identity' => $this->livekit->viewerIdentity((int) $request->user()->id),
            'can_control' => $request->user()->isHostOf($room),
        ]);
    }

    public function input(RemoteBrowserInputRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('controlRemoteBrowser', $room);

        if (! config('services.remote_browser.enabled', false)) {
            return $this->error('Remote browser engine is disabled on this server.', 503);
        }

        try {
            $result = $this->remoteBrowser->sendInput($room, $request->user(), $request->validated());
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success($result);
    }
}
