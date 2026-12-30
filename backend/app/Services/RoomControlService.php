<?php

namespace App\Services;

use App\Events\ControlRequestUpdated;
use App\Events\ControlStateUpdated;
use App\Events\PlaybackUpdated;
use App\Events\SharedNavigationUpdated;
use App\Exceptions\RoomActionException;
use App\Models\Room;
use App\Models\RoomControlRequest;
use App\Models\User;
use App\Support\SafeBroadcast;
use App\Support\SafeMediaUrl;
use Illuminate\Support\Facades\DB;

class RoomControlService
{
    private const MAX_HISTORY_ENTRIES = 50;

    public function __construct(private readonly RoomService $rooms) {}

    /**
     * @return array<string, mixed>
     */
    public function controlStatePayload(Room $room, ?User $viewer = null): array
    {
        $room->loadMissing('controller:id,name');

        $pendingQuery = $room->controlRequests()
            ->where('status', RoomControlRequest::STATUS_PENDING)
            ->with('user:id,name')
            ->orderBy('created_at');

        $pendingRequests = $pendingQuery->get();

        $myLatestRequest = null;
        if ($viewer && ! $viewer->isHostOf($room)) {
            $latest = $room->controlRequests()
                ->where('user_id', $viewer->id)
                ->latest('id')
                ->first();

            if ($latest) {
                $myLatestRequest = [
                    'id' => (int) $latest->id,
                    'status' => $latest->status,
                    'decided_at' => $latest->decided_at?->toIso8601String(),
                ];
            }
        }

        $isHost = $viewer ? $viewer->isHostOf($room) : false;

        return [
            'guest_control_enabled' => (bool) $room->guest_control_enabled,
            'controller_user_id' => $room->controller_user_id !== null
                ? (int) $room->controller_user_id
                : null,
            'controller_name' => $room->controller?->name,
            'can_control' => $viewer ? $room->canBeControlledBy($viewer) : false,
            'pending_count' => $pendingRequests->count(),
            'my_request' => $myLatestRequest,
            'pending_requests' => $isHost
                ? $pendingRequests->map(fn (RoomControlRequest $req) => [
                    'id' => (int) $req->id,
                    'user_id' => (int) $req->user_id,
                    'user_name' => $req->user?->name ?? 'Member',
                    'status' => $req->status,
                    'created_at' => $req->created_at?->toIso8601String(),
                ])->values()->all()
                : [],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function navigationPayload(Room $room): array
    {
        $room->loadMissing('playback');
        $history = is_array($room->shared_nav_history) ? $room->shared_nav_history : [];
        $sharedUrl = $room->shared_url ?: $room->playback?->source_url;

        if ($history === [] && $sharedUrl) {
            $history = [$sharedUrl];
        }

        $index = (int) $room->shared_nav_index;
        $maxIndex = max(0, count($history) - 1);
        $index = min($index, $maxIndex);

        return [
            'shared_url' => $sharedUrl,
            'provider' => $sharedUrl ? SafeMediaUrl::detectProvider($sharedUrl) : $room->playback?->provider,
            'can_go_back' => $index > 0,
            'can_go_forward' => $index < $maxIndex,
            'history_length' => count($history),
            'nav_index' => $index,
        ];
    }

    /**
     * Host enables or disables guest control. Disabling immediately revokes active guest control.
     *
     * @return array<string, mixed>
     */
    public function updateSettings(Room $room, User $host, bool $enabled): array
    {
        $this->rooms->ensureOpen($room);

        $revokedRequests = [];

        DB::transaction(function () use ($room, $host, $enabled, &$revokedRequests): void {
            $lockedRoom = Room::whereKey($room->id)->lockForUpdate()->firstOrFail();

            if (! $enabled) {
                $now = now();

                $toUpdate = $lockedRoom->controlRequests()
                    ->whereIn('status', [
                        RoomControlRequest::STATUS_PENDING,
                        RoomControlRequest::STATUS_APPROVED,
                    ])
                    ->with('user:id,name')
                    ->get();

                foreach ($toUpdate as $req) {
                    $req->update([
                        'status' => RoomControlRequest::STATUS_REVOKED,
                        'decided_by' => $host->id,
                        'decided_at' => $now,
                    ]);
                    $revokedRequests[] = $req;
                }

                $lockedRoom->update([
                    'guest_control_enabled' => false,
                    'controller_user_id' => null,
                    'last_active_at' => $now,
                ]);
            } else {
                $lockedRoom->update([
                    'guest_control_enabled' => true,
                    'last_active_at' => now(),
                ]);
            }
        });

        $room->refresh();

        foreach ($revokedRequests as $req) {
            SafeBroadcast::toOthers(new ControlRequestUpdated($room, $req, $req->user?->name));
        }

        $this->broadcastControlState($room);

        return $this->controlStatePayload($room, $host);
    }

    /**
     * Ordinary active member requests screen control.
     *
     * @return array<string, mixed>
     */
    public function requestControl(Room $room, User $user): array
    {
        $this->rooms->ensureOpen($room);

        if ($user->isHostOf($room)) {
            throw new RoomActionException('The host already has control of the room.', 400);
        }

        if (! $room->guest_control_enabled) {
            throw new RoomActionException('Guest control is currently disabled by the host.', 403);
        }

        if ($room->controller_user_id !== null && (int) $room->controller_user_id === (int) $user->id) {
            throw new RoomActionException('You already have control of this room.', 400);
        }

        $controlRequest = DB::transaction(function () use ($room, $user): RoomControlRequest {
            $existingPending = $room->controlRequests()
                ->where('user_id', $user->id)
                ->where('status', RoomControlRequest::STATUS_PENDING)
                ->lockForUpdate()
                ->first();

            if ($existingPending) {
                return $existingPending;
            }

            return $room->controlRequests()->create([
                'user_id' => $user->id,
                'status' => RoomControlRequest::STATUS_PENDING,
            ]);
        });

        $room->refresh();

        SafeBroadcast::toOthers(new ControlRequestUpdated($room, $controlRequest, $user->name));
        $this->broadcastControlState($room);

        return [
            'request' => [
                'id' => (int) $controlRequest->id,
                'user_id' => (int) $controlRequest->user_id,
                'user_name' => $user->name,
                'status' => $controlRequest->status,
            ],
            'control' => $this->controlStatePayload($room, $user),
        ];
    }

    /**
     * Host approves a pending request (revoking any previous guest controller so only one guest controls at a time).
     *
     * @return array<string, mixed>
     */
    public function approveRequest(Room $room, User $host, RoomControlRequest $controlRequest): array
    {
        $this->rooms->ensureOpen($room);

        if ((int) $controlRequest->room_id !== (int) $room->id) {
            throw new RoomActionException('Control request not found for this room.', 404);
        }

        if (! $room->guest_control_enabled) {
            throw new RoomActionException('Enable Allow Guest Control before approving requests.', 422);
        }

        $targetActive = $room->members()
            ->where('user_id', $controlRequest->user_id)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->exists();

        if (! $targetActive) {
            throw new RoomActionException('This member is no longer in the room.', 422);
        }

        $revokedPrevious = [];

        DB::transaction(function () use ($room, $host, $controlRequest, &$revokedPrevious): void {
            $lockedRoom = Room::whereKey($room->id)->lockForUpdate()->firstOrFail();
            $lockedReq = RoomControlRequest::whereKey($controlRequest->id)->lockForUpdate()->firstOrFail();

            if ($lockedReq->status !== RoomControlRequest::STATUS_PENDING) {
                throw new RoomActionException('Only pending requests can be approved.', 422);
            }

            $now = now();

            // Enforce single guest controller: revoke any previously approved guest
            $previousApproved = $lockedRoom->controlRequests()
                ->where('status', RoomControlRequest::STATUS_APPROVED)
                ->where('id', '!=', $lockedReq->id)
                ->with('user:id,name')
                ->get();

            foreach ($previousApproved as $prev) {
                $prev->update([
                    'status' => RoomControlRequest::STATUS_REVOKED,
                    'decided_by' => $host->id,
                    'decided_at' => $now,
                ]);
                $revokedPrevious[] = $prev;
            }

            $lockedReq->update([
                'status' => RoomControlRequest::STATUS_APPROVED,
                'decided_by' => $host->id,
                'decided_at' => $now,
            ]);

            $lockedRoom->update([
                'controller_user_id' => $lockedReq->user_id,
                'last_active_at' => $now,
            ]);
        });

        $room->refresh();
        $controlRequest->refresh()->loadMissing('user:id,name');

        foreach ($revokedPrevious as $prev) {
            SafeBroadcast::toOthers(new ControlRequestUpdated($room, $prev, $prev->user?->name));
        }

        SafeBroadcast::toOthers(new ControlRequestUpdated($room, $controlRequest, $controlRequest->user?->name));
        $this->broadcastControlState($room);

        return $this->controlStatePayload($room, $host);
    }

    /**
     * Host rejects a pending control request.
     *
     * @return array<string, mixed>
     */
    public function rejectRequest(Room $room, User $host, RoomControlRequest $controlRequest): array
    {
        $this->rooms->ensureOpen($room);

        if ((int) $controlRequest->room_id !== (int) $room->id) {
            throw new RoomActionException('Control request not found for this room.', 404);
        }

        DB::transaction(function () use ($controlRequest, $host): void {
            $lockedReq = RoomControlRequest::whereKey($controlRequest->id)->lockForUpdate()->firstOrFail();

            if ($lockedReq->status !== RoomControlRequest::STATUS_PENDING) {
                throw new RoomActionException('Only pending requests can be rejected.', 422);
            }

            $lockedReq->update([
                'status' => RoomControlRequest::STATUS_REJECTED,
                'decided_by' => $host->id,
                'decided_at' => now(),
            ]);
        });

        $room->refresh();
        $controlRequest->refresh()->loadMissing('user:id,name');

        SafeBroadcast::toOthers(new ControlRequestUpdated($room, $controlRequest, $controlRequest->user?->name));
        $this->broadcastControlState($room);

        return $this->controlStatePayload($room, $host);
    }

    /**
     * Host takes back control immediately, OR the active guest controller voluntarily releases control.
     *
     * @return array<string, mixed>
     */
    public function revokeControl(Room $room, User $actor): array
    {
        $this->rooms->ensureOpen($room);

        $isHost = $actor->isHostOf($room);
        $isActiveController = $room->controller_user_id !== null
            && (int) $room->controller_user_id === (int) $actor->id;

        if (! $isHost && ! $isActiveController) {
            throw new RoomActionException('Only the host or current controller can revoke control.', 403);
        }

        $revokedRequests = [];

        DB::transaction(function () use ($room, $actor, &$revokedRequests): void {
            $lockedRoom = Room::whereKey($room->id)->lockForUpdate()->firstOrFail();
            $now = now();

            $activeApproved = $lockedRoom->controlRequests()
                ->where('status', RoomControlRequest::STATUS_APPROVED)
                ->with('user:id,name')
                ->get();

            foreach ($activeApproved as $req) {
                $req->update([
                    'status' => RoomControlRequest::STATUS_REVOKED,
                    'decided_by' => $actor->id,
                    'decided_at' => $now,
                ]);
                $revokedRequests[] = $req;
            }

            $lockedRoom->update([
                'controller_user_id' => null,
                'last_active_at' => $now,
            ]);
        });

        $room->refresh();

        foreach ($revokedRequests as $req) {
            SafeBroadcast::toOthers(new ControlRequestUpdated($room, $req, $req->user?->name));
        }

        $this->broadcastControlState($room);

        return $this->controlStatePayload($room, $actor);
    }

    /**
     * Synchronized shared website / source navigation (goto, back, forward).
     *
     * @return array<string, mixed>
     */
    public function navigate(Room $room, User $actor, string $action, ?string $url = null): array
    {
        $this->rooms->ensureOpen($room);

        $playback = null;
        $provider = 'webpage';

        DB::transaction(function () use ($room, $action, $url, &$playback, &$provider): void {
            $lockedRoom = Room::whereKey($room->id)->lockForUpdate()->firstOrFail();
            $lockedPlayback = $lockedRoom->playback()->lockForUpdate()->first();

            $history = is_array($lockedRoom->shared_nav_history) ? $lockedRoom->shared_nav_history : [];
            $currentUrl = $lockedRoom->shared_url ?: $lockedPlayback?->source_url;
            if ($history === [] && $currentUrl) {
                $history = [$currentUrl];
            }

            $index = min((int) $lockedRoom->shared_nav_index, max(0, count($history) - 1));

            if ($action === 'goto') {
                $targetUrl = trim((string) $url);
                // Truncate forward history when navigating to a new page
                $history = array_slice($history, 0, $index + 1);
                if (end($history) !== $targetUrl) {
                    $history[] = $targetUrl;
                }
                if (count($history) > self::MAX_HISTORY_ENTRIES) {
                    $history = array_slice($history, -self::MAX_HISTORY_ENTRIES);
                }
                $index = count($history) - 1;
                $nextUrl = $targetUrl;
            } elseif ($action === 'back') {
                if ($index <= 0) {
                    throw new RoomActionException('No previous page in shared history.', 422);
                }
                $index -= 1;
                $nextUrl = $history[$index];
            } else {
                if ($index >= count($history) - 1) {
                    throw new RoomActionException('No next page in shared history.', 422);
                }
                $index += 1;
                $nextUrl = $history[$index];
            }

            $provider = SafeMediaUrl::detectProvider($nextUrl);
            $nowMs = (int) round(microtime(true) * 1000);

            $lockedRoom->update([
                'shared_url' => $nextUrl,
                'shared_nav_history' => array_values($history),
                'shared_nav_index' => $index,
                'last_active_at' => now(),
            ]);

            if ($lockedPlayback) {
                $lockedPlayback->update([
                    'provider' => $provider,
                    'source_url' => $nextUrl,
                    'position_ms' => 0,
                    'is_playing' => false,
                    'anchored_at' => $nowMs,
                    'version' => $lockedPlayback->version + 1,
                ]);
                $playback = $lockedPlayback->refresh();
            }
        });

        $room->refresh();

        SafeBroadcast::toOthers(new SharedNavigationUpdated($room, $provider, (int) $actor->id, $actor->name));

        if ($playback) {
            SafeBroadcast::toOthers(new PlaybackUpdated($room, $playback));
        }

        return [
            'navigation' => $this->navigationPayload($room),
            'playback' => $playback ? [
                'room_id' => $room->id,
                'provider' => $playback->provider,
                'source_url' => $playback->source_url,
                'position_ms' => (int) $playback->position_ms,
                'is_playing' => (bool) $playback->is_playing,
                'playback_rate' => (float) $playback->playback_rate,
                'anchored_at' => (int) $playback->anchored_at,
                'version' => (int) $playback->version,
            ] : null,
        ];
    }

    private function broadcastControlState(Room $room): void
    {
        $room->loadMissing('controller:id,name');
        $pendingCount = $room->controlRequests()
            ->where('status', RoomControlRequest::STATUS_PENDING)
            ->count();

        SafeBroadcast::toOthers(new ControlStateUpdated(
            $room,
            $room->controller?->name,
            $pendingCount,
        ));
    }
}
