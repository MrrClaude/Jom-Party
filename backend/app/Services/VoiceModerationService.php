<?php

namespace App\Services;

use App\Events\VoiceModerationUpdated;
use App\Exceptions\RoomActionException;
use App\Models\Room;
use App\Models\User;
use App\Support\SafeBroadcast;

class VoiceModerationService
{
    public function __construct(
        private readonly RoomService $rooms,
    ) {}

    /**
     * Block or unblock a room member's voice transmission (owner-only).
     *
     * @return array<string, mixed>
     */
    public function setVoiceBlocked(Room $room, User $actor, int $targetUserId, bool $blocked): array
    {
        $this->rooms->ensureOpen($room);

        if (! $actor->isHostOf($room)) {
            throw new RoomActionException('Only the room owner can moderate voice chat.', 403);
        }

        if ($targetUserId === (int) $room->host_id) {
            throw new RoomActionException('Room owners cannot block their own voice.', 422);
        }

        $member = $room->members()
            ->where('user_id', $targetUserId)
            ->whereNull('left_at')
            ->whereNull('banned_at')
            ->first();

        if (! $member) {
            throw new RoomActionException('Target is not an active member of this room.', 404);
        }

        $blockedAt = $blocked ? now() : null;
        $blockedById = $blocked ? (int) $actor->id : null;

        $room->members()
            ->where('user_id', $targetUserId)
            ->update([
                'voice_blocked_at' => $blockedAt,
                'voice_blocked_by' => $blockedById,
            ]);

        $room->forceFill(['last_active_at' => now()])->save();

        $blockedAtIso = $blockedAt?->toIso8601String();

        SafeBroadcast::toOthers(new VoiceModerationUpdated(
            $room,
            $targetUserId,
            $blocked,
            $blockedAtIso,
            $blockedById,
        ));

        return [
            'room_id' => $room->public_id,
            'user_id' => $targetUserId,
            'voice_blocked' => $blocked,
            'voice_blocked_at' => $blockedAtIso,
            'blocked_by_id' => $blockedById,
        ];
    }

    /**
     * Server-side SDP direction enforcement for the audio media section (RFC 4566/3264).
     *
     * - 'recvonly': forces a blocked sender's SDP to receive-only and strips outbound audio SSRC/MSID lines.
     * - 'sendonly': forces an unblocked peer's SDP toward a blocked target to send-only so the blocked
     *   member continues hearing others without being allowed to send audio back.
     */
    public function enforceSdpDirection(string $sdp, string $forcedDirection): string
    {
        if (! in_array($forcedDirection, ['recvonly', 'sendonly'], true)) {
            return $sdp;
        }

        $normalized = str_replace(["\r\n", "\r"], "\n", $sdp);
        $lines = explode("\n", $normalized);

        // Remove trailing empty element created by final newline before rebuilding
        if (end($lines) === '') {
            array_pop($lines);
        }

        $output = [];
        $inAudioSection = false;
        $sawDirectionInAudio = false;

        $flushMissingDirection = function () use (&$output, &$inAudioSection, &$sawDirectionInAudio, $forcedDirection): void {
            if ($inAudioSection && ! $sawDirectionInAudio) {
                $output[] = "a={$forcedDirection}";
                $sawDirectionInAudio = true;
            }
        };

        foreach ($lines as $line) {
            if (str_starts_with($line, 'm=')) {
                $flushMissingDirection();
                $inAudioSection = str_starts_with($line, 'm=audio');
                $sawDirectionInAudio = false;
                $output[] = $line;

                continue;
            }

            if (! $inAudioSection) {
                $output[] = $line;

                continue;
            }

            // Strip outbound audio stream identifiers when forcing receive-only on a blocked sender
            if ($forcedDirection === 'recvonly' && (str_starts_with($line, 'a=ssrc:') || str_starts_with($line, 'a=msid:'))) {
                continue;
            }

            if ($line === 'a=sendrecv') {
                $output[] = "a={$forcedDirection}";
                $sawDirectionInAudio = true;

                continue;
            }

            if ($line === 'a=sendonly') {
                $output[] = $forcedDirection === 'recvonly' ? 'a=inactive' : 'a=sendonly';
                $sawDirectionInAudio = true;

                continue;
            }

            if ($line === 'a=recvonly') {
                $output[] = $forcedDirection === 'sendonly' ? 'a=inactive' : 'a=recvonly';
                $sawDirectionInAudio = true;

                continue;
            }

            if ($line === 'a=inactive') {
                $output[] = 'a=inactive';
                $sawDirectionInAudio = true;

                continue;
            }

            $output[] = $line;
        }

        $flushMissingDirection();

        return implode("\r\n", $output)."\r\n";
    }
}
