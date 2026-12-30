<?php

namespace App\Http\Controllers;

use App\Exceptions\RoomActionException;
use App\Http\Requests\Room\BanMemberRequest;
use App\Http\Requests\Room\JoinRoomRequest;
use App\Http\Requests\Room\StoreRoomRequest;
use App\Http\Requests\Room\TransferHostRequest;
use App\Http\Requests\Room\UpdateRoomRequest;
use App\Models\Room;
use App\Services\RoomService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class RoomController extends ApiController
{
    public function __construct(private readonly RoomService $rooms) {}

    public function store(StoreRoomRequest $request): JsonResponse
    {
        $this->authorize('create', Room::class);

        $validated = $request->validated();

        $room = $this->rooms->create(
            $request->user(),
            $validated['title'],
            $validated['source_url'],
            $validated['provider'],
        );

        return $this->success([
            'room' => $this->rooms->roomPayload($room, $request->user()),
        ], 'Room created');
    }

    public function recent(Request $request): JsonResponse
    {
        return $this->success($this->rooms->recentFor($request->user()));
    }

    public function show(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);
        $user = $request->user();

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $user)) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        $isHost = $user->isHostOf($room);

        return $this->success([
            'room' => array_merge($this->rooms->roomPayload($room, $user), [
                'is_host' => $isHost,
                'can_view' => true,
                'is_locked' => (bool) $room->is_locked,
            ]),
            'is_host' => $isHost,
            'can_view' => true,
            'is_locked' => (bool) $room->is_locked,
        ]);
    }

    public function update(UpdateRoomRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('update', $room);

        $validated = $request->validated();

        if (array_key_exists('is_locked', $validated)) {
            $this->authorize('lock', $room);
        }

        try {
            $room = $this->rooms->update($room, $validated);
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success([
            'room' => $this->rooms->roomPayload($room, $request->user()),
        ], 'Room updated');
    }

    public function destroy(string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('delete', $room);

        $this->rooms->delete($room);

        return $this->success(null, 'Room deleted');
    }

    public function join(JoinRoomRequest $request): JsonResponse
    {
        $validated = $request->validated();

        try {
            $room = $this->rooms->join(
                $request->user(),
                $validated['public_id'] ?? null,
                $validated['code'] ?? null,
            );
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success([
            'room' => $this->rooms->roomPayload($room, $request->user()),
        ], 'Joined room');
    }

    public function leave(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        try {
            $this->rooms->leave($room, $request->user());
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(null, 'Left room');
    }

    public function kick(Request $request, string $identifier, string $userId): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('kick', $room);

        try {
            $this->rooms->kick($room, $userId);
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(null, 'Member kicked');
    }

    public function ban(BanMemberRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('ban', $room);

        try {
            $this->rooms->ban($room, (int) $request->validated('user_id'));
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success(null, 'Member banned');
    }

    public function transfer(TransferHostRequest $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('transfer', $room);

        try {
            $room = $this->rooms->transferHost($room, (int) $request->validated('user_id'));
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success([
            'room' => $this->rooms->roomPayload($room, $request->user()),
        ], 'Host transferred');
    }

    public function members(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        if ($room->closed_at && $this->rooms->wasNonBannedMember($room, $request->user())) {
            return $this->error('This room has been closed by the host.', 410);
        }

        $this->authorize('view', $room);

        return $this->success($this->rooms->members($room));
    }

    public function close(Request $request, string $identifier): JsonResponse
    {
        $room = $this->rooms->findRoom($identifier);

        $this->authorize('close', $room);

        try {
            $room = $this->rooms->close($room);
        } catch (RoomActionException $e) {
            return $this->error($e->getMessage(), $e->status);
        }

        return $this->success([
            'room' => $this->rooms->roomPayload($room, $request->user()),
        ], 'Room closed');
    }
}
