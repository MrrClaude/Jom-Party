<?php

namespace App\Http\Controllers;

use App\Exceptions\RoomActionException;
use App\Http\Requests\Room\ScreenShareSignalRequest;
use App\Http\Requests\Room\StartScreenShareRequest;
use App\Services\RoomService;
use App\Services\ScreenShareService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ScreenShareController extends ApiController
{
    public function __construct(
        private readonly RoomService $rooms,
        private readonly ScreenShareService $screenShare,
    ) {}

    public function start(StartScreenShareRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('screenShare', $room);

        try {
            $state = $this->screenShare->start($room, $request->validated('label'));
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(['screen_share' => $state], 'Screen sharing started');
    }

    public function stop(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('screenShare', $room);

        $state = $this->screenShare->stop($room);

        return $this->success(['screen_share' => $state], 'Screen sharing stopped');
    }

    public function peers(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        return $this->success($this->screenShare->peers($room));
    }

    public function send(ScreenShareSignalRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $validated = $request->validated();

        try {
            $this->screenShare->sendSignal(
                $room,
                $request->user(),
                (int) $validated['to'],
                (string) $validated['type'],
                $validated['data'],
            );
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(['accepted' => true]);
    }

    public function receive(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $peer = $request->has('peer') ? $request->integer('peer') : null;

        return $this->success([
            'messages' => $this->screenShare->receiveSignals($room, $request->user(), $peer),
        ]);
    }
}
