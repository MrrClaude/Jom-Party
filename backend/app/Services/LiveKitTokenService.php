<?php

namespace App\Services;

use App\Exceptions\RoomActionException;
use App\Models\Room;
use App\Models\User;
use Firebase\JWT\JWT;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

class LiveKitTokenService
{
    public function roomName(Room $room): string
    {
        return 'room-'.$room->public_id;
    }

    public function viewerIdentity(int $userId): string
    {
        return 'user-'.$userId;
    }

    public function createViewerToken(Room $room, User $user): string
    {
        return $this->signToken(
            identity: $this->viewerIdentity((int) $user->id),
            name: $user->name ?? 'Member',
            videoGrant: [
                'roomJoin' => true,
                'room' => $this->roomName($room),
                'canSubscribe' => true,
                'canPublish' => false,
                'canPublishData' => $user->isHostOf($room),
            ],
        );
    }

    public function createPublisherToken(Room $room): string
    {
        return $this->signToken(
            identity: 'remote-browser-bot',
            name: 'Shared Browser',
            videoGrant: [
                'roomJoin' => true,
                'room' => $this->roomName($room),
                'canSubscribe' => false,
                'canPublish' => true,
                'canPublishData' => true,
            ],
            ttlSeconds: 4 * 3600,
        );
    }

    public function resolveClientUrl(Request $request): string
    {
        $configuredPublic = trim((string) config('services.livekit.public_url', ''));
        if ($configuredPublic !== '') {
            return $configuredPublic;
        }

        $scheme = $request->isSecure() ? 'wss' : 'ws';

        return "{$scheme}://{$request->getHttpHost()}/livekit";
    }

    public function syncParticipantPermissions(Room $room, int $userId, bool $canPublishData): void
    {
        $apiKey = (string) config('services.livekit.api_key', '');
        $apiSecret = (string) config('services.livekit.api_secret', '');
        $httpUrl = rtrim((string) config('services.livekit.http_url', ''), '/');

        if ($apiKey === '' || $apiSecret === '' || $httpUrl === '') {
            return;
        }

        try {
            $adminToken = $this->signToken(
                identity: 'laravel-admin',
                name: 'Laravel Admin',
                videoGrant: [
                    'roomAdmin' => true,
                    'room' => $this->roomName($room),
                ],
                ttlSeconds: 60,
            );

            Http::timeout(4)
                ->withToken($adminToken)
                ->post("{$httpUrl}/twirp/livekit.RoomService/UpdateParticipant", [
                    'room' => $this->roomName($room),
                    'identity' => $this->viewerIdentity($userId),
                    'permission' => [
                        'can_subscribe' => true,
                        'can_publish' => false,
                        'can_publish_data' => $canPublishData,
                    ],
                ]);
        } catch (Throwable $e) {
            Log::debug('LiveKit UpdateParticipant skipped', [
                'room' => $room->public_id,
                'user_id' => $userId,
                'message' => $e->getMessage(),
            ]);
        }
    }

    /**
     * @param  array<string, mixed>  $videoGrant
     */
    private function signToken(
        string $identity,
        string $name,
        array $videoGrant,
        int $ttlSeconds = 3600,
    ): string {
        $apiKey = trim((string) config('services.livekit.api_key', ''));
        $apiSecret = trim((string) config('services.livekit.api_secret', ''));

        if ($apiKey === '' || $apiSecret === '') {
            throw new RoomActionException('LiveKit credentials are not configured on the server.', 503);
        }

        $now = time();

        $payload = [
            'iss' => $apiKey,
            'sub' => $identity,
            'name' => $name,
            'nbf' => $now - 5,
            'exp' => $now + $ttlSeconds,
            'video' => $videoGrant,
        ];

        return JWT::encode($payload, $apiSecret, 'HS256');
    }
}
