<?php

namespace App\Services;

use App\Events\ControlStateUpdated;
use App\Events\HostChanged;
use App\Events\MemberRemoved;
use App\Events\RoomClosed;
use App\Events\RoomMembersUpdated;
use App\Events\RoomUpdated;
use App\Events\ScreenShareUpdated;
use App\Exceptions\RoomActionException;
use App\Models\Room;
use App\Models\RoomControlRequest;
use App\Models\User;
use App\Support\SafeBroadcast;
use App\Support\SafeMediaUrl;
use Illuminate\Support\Facades\DB;

class RoomService
{
    public function ensureOpen(Room $room): void
    {
        if ($room->closed_at !== null) {
            throw new RoomActionException('This room has been closed by the host.', 410);
        }
    }

    public function wasNonBannedMember(Room $room, User $user): bool
    {
        if ($user->isHostOf($room)) {
            return true;
        }

        return $room->members()
            ->where('user_id', $user->id)
            ->whereNull('banned_at')
            ->exists();
    }

    public function findRoom(string $identifier): Room
    {
        return Room::with('playback')
            ->where('public_id', $identifier)
            ->orWhere('code', strtoupper($identifier))
            ->firstOrFail();
    }

    public function create(User $user, string $title, string $sourceUrl, string $provider): Room
    {
        $room = $user->createRoom($title, $sourceUrl, $provider);
        $room->update([
            'shared_url' => $sourceUrl,
            'shared_nav_history' => [$sourceUrl],
            'shared_nav_index' => 0,
        ]);

        return $room->refresh();
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function recentFor(User $user): array
    {
        $rooms = $user->recentRooms()
            ->with('playback')
            ->orderByDesc('rooms.last_active_at')
            ->get();

        return $rooms->map(fn (Room $room) => $this->roomPayload($room, $user))->values()->all();
    }

    /**
     * @param  array<string, mixed>  $attributes
     */
    public function update(Room $room, array $attributes): Room
    {
        $this->ensureOpen($room);

        $room->fill($attributes);

        if ($room->isDirty()) {
            $room->last_active_at = now();
            $room->save();

            SafeBroadcast::toOthers(new RoomUpdated($room));
        }

        return $room->refresh();
    }

    public function delete(Room $room): void
    {
        $room->delete();
    }

    public function join(User $user, ?string $publicId, ?string $code): Room
    {
        $identifier = $publicId ?? $code;

        if (blank($identifier)) {
            throw new RoomActionException('A room code is required', 422);
        }

        $room = Room::with('playback')
            ->where('public_id', $identifier)
            ->orWhere('code', (string) $identifier)
            ->first();

        if (! $room) {
            throw new RoomActionException('Room not found', 404);
        }

        if ($room->closed_at) {
            throw new RoomActionException('Room is closed', 410);
        }

        $member = $room->members()->where('user_id', $user->id)->first();

        if ($member?->banned_at) {
            throw new RoomActionException('You are banned from this room', 403);
        }

        $isActiveMember = $member !== null && $member->left_at === null;

        if ($room->is_locked && ! $isActiveMember) {
            throw new RoomActionException('Room is locked', 403);
        }

        $user->joinRoom($room);
        $room->forceFill(['last_active_at' => now()])->save();

        $memberCount = $room->members()->whereNull('left_at')->whereNull('banned_at')->count();
        SafeBroadcast::toOthers(new RoomMembersUpdated($room, 'joined', (int) $user->id, $memberCount));

        return $room->refresh();
    }

    public function leave(Room $room, User $user): void
    {
        $isActiveMember = $room->members()
            ->where('user_id', $user->id)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->exists();

        if (! $isActiveMember) {
            throw new RoomActionException('You are not a member of this room', 403);
        }

        if ((int) $room->host_id === (int) $user->id) {
            throw new RoomActionException('The host cannot leave the room; transfer host or close the room instead', 400);
        }

        $user->leaveRoom($room);

        $this->revokeGuestControllerForUser($room, (int) $user->id);

        $memberCount = $room->members()->whereNull('left_at')->whereNull('banned_at')->count();
        SafeBroadcast::toOthers(new RoomMembersUpdated($room, 'left', (int) $user->id, $memberCount));
    }

    public function kick(Room $room, string $userId): void
    {
        $this->ensureOpen($room);

        $member = $room->members()->with('user')->where('user_id', $userId)->first();

        if (! $member) {
            throw new RoomActionException('Member not found', 404);
        }

        if ((int) $member->user_id === (int) $room->host_id) {
            throw new RoomActionException('Cannot kick the host', 400);
        }

        if ($member->banned_at) {
            throw new RoomActionException('Member is already banned', 400);
        }

        if ($member->left_at !== null) {
            throw new RoomActionException('Member is not in this room', 400);
        }

        $room->members()
            ->where('user_id', $member->user_id)
            ->update(['left_at' => now()]);

        $this->revokeGuestControllerForUser($room, (int) $member->user_id);

        if ($member->user) {
            SafeBroadcast::toOthers(new MemberRemoved($member->user, $room));
        }
    }

    public function ban(Room $room, int $targetUserId): void
    {
        $this->ensureOpen($room);

        $target = User::findOrFail($targetUserId);

        if ((int) $target->id === (int) $room->host_id) {
            throw new RoomActionException('Cannot ban the host', 400);
        }

        $member = $room->members()->where('user_id', $target->id)->first();

        if (! $member) {
            throw new RoomActionException('User is not a member of this room', 404);
        }

        $now = now();

        $room->members()
            ->where('user_id', $target->id)
            ->update([
                'banned_at' => $now,
                'left_at' => $member->left_at ?? $now,
            ]);

        $this->revokeGuestControllerForUser($room, (int) $target->id);

        SafeBroadcast::toOthers(new MemberRemoved($target, $room));
    }

    public function transferHost(Room $room, int $newHostId): Room
    {
        $this->ensureOpen($room);

        if ($newHostId === (int) $room->host_id) {
            throw new RoomActionException('User is already the host', 400);
        }

        $isActiveMember = $room->members()
            ->where('user_id', $newHostId)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->exists();

        if (! $isActiveMember) {
            throw new RoomActionException('New host must be an active member of the room', 422);
        }

        $wasSharing = (bool) $room->screen_sharing_active;

        $room->update([
            'host_id' => $newHostId,
            'controller_user_id' => null,
            'active_engine' => $room->remote_browser_active ? PlaybackEngineResolver::ENGINE_REMOTE_BROWSER : PlaybackEngineResolver::ENGINE_NATIVE,
            'screen_sharing_active' => false,
            'screen_sharing_started_at' => null,
            'screen_sharing_label' => null,
            'last_active_at' => now(),
        ]);

        // New room owner cannot remain voice-blocked
        $room->members()
            ->where('user_id', $newHostId)
            ->update([
                'voice_blocked_at' => null,
                'voice_blocked_by' => null,
            ]);

        $room->controlRequests()
            ->where('status', RoomControlRequest::STATUS_APPROVED)
            ->update([
                'status' => RoomControlRequest::STATUS_REVOKED,
                'decided_at' => now(),
            ]);

        SafeBroadcast::toOthers(new HostChanged($room, $newHostId));
        $this->broadcastControlState($room->refresh());

        if ($wasSharing) {
            SafeBroadcast::toOthers(new ScreenShareUpdated($room));
        }

        return $room->refresh();
    }

    public function close(Room $room): Room
    {
        if ($room->closed_at) {
            throw new RoomActionException('Room is already closed', 400);
        }

        $wasSharing = (bool) $room->screen_sharing_active;

        DB::transaction(function () use ($room): void {
            $now = now();

            $room->update([
                'closed_at' => $now,
                'controller_user_id' => null,
                'guest_control_enabled' => false,
                'active_engine' => 'native',
                'remote_browser_active' => false,
                'remote_browser_started_at' => null,
                'screen_sharing_active' => false,
                'screen_sharing_started_at' => null,
                'screen_sharing_label' => null,
                'last_active_at' => $now,
            ]);

            $room->controlRequests()
                ->whereIn('status', [
                    RoomControlRequest::STATUS_PENDING,
                    RoomControlRequest::STATUS_APPROVED,
                ])
                ->update([
                    'status' => RoomControlRequest::STATUS_REVOKED,
                    'decided_at' => $now,
                ]);

            $playback = $room->playback()->lockForUpdate()->first();
            if ($playback && $playback->is_playing) {
                $playback->update([
                    'is_playing' => false,
                    'anchored_at' => (int) round(microtime(true) * 1000),
                    'version' => $playback->version + 1,
                ]);
            }

            $room->members()
                ->whereNull('left_at')
                ->update(['left_at' => $now]);
        });

        $room->refresh();

        app(RemoteBrowserService::class)->notifyStop($room->public_id);

        SafeBroadcast::toOthers(new RoomClosed($room));

        if ($wasSharing) {
            SafeBroadcast::toOthers(new ScreenShareUpdated($room));
        }

        return $room;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public function members(Room $room): array
    {
        $members = $room->members()
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->with('user:id,name')
            ->orderBy('joined_at')
            ->get();

        return $members->map(function ($member) use ($room) {
            $isHost = (int) $member->user_id === (int) $room->host_id;

            return [
                'user_id' => (int) $member->user_id,
                'user_name' => $member->user?->name,
                'avatar_path' => $member->user?->avatar_path,
                'role' => $isHost ? 'host' : 'member',
                'joined_at' => $member->joined_at,
                'voice_blocked' => ! $isHost && $member->isVoiceBlocked(),
                'voice_blocked_at' => ! $isHost ? $member->voice_blocked_at?->toIso8601String() : null,
            ];
        })->values()->all();
    }

    /**
     * @return array<string, mixed>
     */
    public function roomPayload(Room $room, ?User $viewer = null): array
    {
        $room->loadMissing(['playback', 'controller:id,name']);

        $playback = $room->playback;
        $sharedUrl = $room->shared_url ?: $playback?->source_url;
        $history = is_array($room->shared_nav_history) ? $room->shared_nav_history : ($sharedUrl ? [$sharedUrl] : []);
        $navIndex = min((int) $room->shared_nav_index, max(0, count($history) - 1));

        $resolver = app(PlaybackEngineResolver::class);
        $strategy = $resolver->resolveForRoom($room);
        $activeEngine = $strategy['active_engine'];
        $remoteEnabled = (bool) $strategy['remote_browser_enabled'];
        $isHost = $viewer ? $viewer->isHostOf($room) : false;
        $canControlPlayback = $viewer
            ? ($isHost || ($room->canBeControlledBy($viewer) && $strategy['supports_native_sync'] && $activeEngine === PlaybackEngineResolver::ENGINE_NATIVE))
            : false;

        $myVoiceBlocked = false;
        if ($viewer && ! $isHost) {
            $myVoiceBlocked = $room->members()
                ->where('user_id', $viewer->id)
                ->whereNull('left_at')
                ->whereNull('banned_at')
                ->whereNotNull('voice_blocked_at')
                ->exists();
        }

        return [
            'id' => $room->public_id,
            'public_id' => $room->public_id,
            'code' => $room->code,
            'title' => $room->title,
            'host_id' => (int) $room->host_id,
            'is_locked' => (bool) $room->is_locked,
            'closed_at' => $room->closed_at,
            'last_active_at' => $room->last_active_at,
            'provider' => $playback?->provider ?? ($sharedUrl ? SafeMediaUrl::detectProvider($sharedUrl) : null),
            'source_url' => $playback?->source_url,
            'shared_url' => $sharedUrl,
            'can_go_back' => $navIndex > 0,
            'can_go_forward' => $navIndex < max(0, count($history) - 1),
            'position_ms' => $playback ? (int) $playback->position_ms : 0,
            'is_playing' => $playback ? (bool) $playback->is_playing : false,
            'playback_rate' => $playback ? (float) $playback->playback_rate : 1.0,
            'anchored_at' => $playback ? (int) $playback->anchored_at : null,
            'version' => $playback ? (int) $playback->version : 1,
            'member_count' => $room->members()->whereNull('left_at')->whereNull('banned_at')->count(),
            'is_host' => $isHost,
            'my_voice_blocked' => $myVoiceBlocked,
            'guest_control_enabled' => (bool) $room->guest_control_enabled,
            'controller_user_id' => $room->controller_user_id !== null ? (int) $room->controller_user_id : null,
            'controller_name' => $room->controller?->name,
            'can_control' => $canControlPlayback,
            'can_control_playback' => $canControlPlayback,
            'can_host_share' => $isHost,
            'can_navigate' => $isHost,
            'can_control_remote_browser' => $isHost && $remoteEnabled,
            'screen_sharing_active' => (bool) $room->screen_sharing_active,
            'screen_sharing_started_at' => $room->screen_sharing_started_at?->toIso8601String(),
            'screen_sharing_label' => $room->screen_sharing_label,
            'screen_sharing_broadcaster_id' => (int) $room->host_id,
            'active_engine' => $activeEngine,
            'recommended_engine' => $strategy['recommended_engine'],
            'playback_strategy' => $strategy,
            'remote_browser_enabled' => $remoteEnabled,
            'remote_browser_active' => $remoteEnabled && (bool) $room->remote_browser_active,
            'remote_browser_quality' => $room->remote_browser_quality ?? '720p',
            'remote_browser_started_at' => $room->remote_browser_started_at?->toIso8601String(),
        ];
    }

    private function revokeGuestControllerForUser(Room $room, int $userId): void
    {
        $now = now();

        $room->controlRequests()
            ->where('user_id', $userId)
            ->whereIn('status', [
                RoomControlRequest::STATUS_PENDING,
                RoomControlRequest::STATUS_APPROVED,
            ])
            ->update([
                'status' => RoomControlRequest::STATUS_REVOKED,
                'decided_at' => $now,
            ]);

        if ($room->controller_user_id !== null && (int) $room->controller_user_id === $userId) {
            $room->update([
                'controller_user_id' => null,
                'last_active_at' => $now,
            ]);

            $this->broadcastControlState($room->refresh());
        }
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
