# MovieTogether: Product and Technical Specification (v1)

## 1. Goal
A user creates a private room, adds a video link, shares an invite, and everyone watches at the same position while chatting.

**v1 targets:** 10 people per room; playback difference under 1 second on a normal connection; works on current Chrome, Edge, Firefox and Safari, on desktop and mobile.

## 2. Scope
**In v1:** accounts, private rooms, host-controlled playback with optional host-approved guest control for native playback only (OFF by default, one guest controller at a time), intelligent hybrid playback architecture in strict priority order: (1) `native` — Native Player Engine for YouTube, Vimeo, direct MP4/WebM, and supported HLS (`.m3u8` via hls.js); (2) `host_share` — Host-only authorized browser tab video/audio sharing (WebRTC P2P, adaptive 720p–1080p @ 30 FPS, stereo audio, read-only members) for permitted websites without native sync; (3) `remote_browser` — Optional manual Docker Playwright Chromium engine streamed via LiveKit SFU (`REMOTE_BROWSER_ENABLED=false` by default, never auto-launched) — plus P2P WebRTC voice chat, chat, emoji reactions, participant list, moderation, watch history, favorites, recent rooms.

**Not in v1:** video uploads, browser extension, Netflix or other DRM bypass, scraping video out of web pages, mobile apps, payments, voice or video calls.

## 3. Roles
| Action | Host | Approved Guest Controller | Member |
|---|---|---|---|
| Native playback: Play, pause, seek, +10s, -10s, speed | Yes | Yes (when enabled & approved by host, native engine only) | No |
| Change room video / website source URL | Yes | No | No |
| Shared website URL navigation (goto, back, forward) | Yes | No | No |
| Start/stop host browser tab sharing (`host_share`) | Yes | No | No |
| Start/stop/control optional remote browser (`remote_browser`) | Yes (when server-enabled) | No | No |
| Enable/disable guest control, approve/reject/revoke | Yes | No | No |
| Request native playback guest control | No | Can release own control | Yes (when enabled) |
| Volume, fullscreen (own device only) | Yes | Yes | Yes |
| P2P voice chat (join/leave, mute, deafen), chat and react | Yes | Yes | Yes |
| Kick or ban, lock, close, transfer host | Yes | No | No |

A member who pauses locally (for example with keyboard media keys) is moved back to the room state, and a "Resync" button is shown.
If the host disconnects, playback continues. After 10 minutes, the longest-present connected member becomes host.

## 4. Pages
1. Landing
2. Register, log in, verify email, forgot and reset password
3. Dashboard: create room, join by code, recent rooms
4. Create room: name, video link, detected source type, preview
5. Invite page `/join/{code}`: log in if needed, then return to the room
6. Watch room: player, controls, participants, chat, invite button, connection status
7. Profile: name, avatar, password, history, favorites, delete account
8. Terms, Privacy, Report abuse, 404, error page

**Design:** premium dark theme, purple and blue accents, Discord-style minimal sidebar. Desktop: Discord-style sidebar left (voice channel, participants, guest control, host settings, sticky bottom user voice dock), video player right. Mobile: player on top, compact voice dock and stacked sidebar sections below. Keyboard accessible, visible focus, WCAG AA contrast.

## 5. Database
All tables have `id` and timestamps. Add foreign keys and indexes.

- `users`: name, email (unique), email_verified_at, password, avatar_path
- `rooms`: public_id (ULID, unique), code (random, unique, at least 8 characters), host_id, title, is_locked, closed_at, last_active_at, screen_sharing_active, screen_sharing_started_at, screen_sharing_label, guest_control_enabled, controller_user_id, shared_url, shared_nav_history, shared_nav_index
- `room_control_requests`: room_id, user_id, status (pending|approved|rejected|revoked), decided_by, decided_at
- `room_playback`: room_id (unique), provider (file|hls|youtube|vimeo|dailymotion|twitch|tiktok|facebook|kisskh|webpage), source_url, position_ms, is_playing, playback_rate, anchored_at (millisecond precision), version
- `room_members`: room_id, user_id (unique together), joined_at, left_at, banned_at
- `messages`: room_id, user_id, body (max 1000 characters), deleted_at; index (room_id, id)
- `watch_history`: user_id, room_id, provider, source_url, title, watched_at
- `favorites`: user_id, provider, source_url, title
- `reports`: reporter_id, room_id, reason, status

The host is `rooms.host_id` only. Do not store the role twice.

## 6. Playback synchronization (the core)

### 6.1 Server state
The server keeps one state per room. While playing, the real position is:

    position = position_ms + (server_now - anchored_at) * playback_rate

While paused, the position is `position_ms`.

### 6.2 Commands
The host sends `POST /api/rooms/{room}/playback` with `{ action: play|pause|seek|rate|change_source, position_ms?, rate?, source_url?, expected_version }`.

The server: checks the user is the host; validates the values; locks the row in a transaction; rejects an old `expected_version` with 409 and the current state; updates position, anchor and version; broadcasts the full state.

Never use client-to-client "whisper" events for playback.

### 6.3 Client
- Estimate the server clock offset with `GET /api/time`: take several samples and use the one with the lowest round trip. Repeat after reconnect.
- Ignore any state with a version older than the current one.
- On join, reconnect, or tab becoming visible: fetch the state, then apply it.
- Check drift every 2 seconds:
  - under 300 ms: do nothing
  - 300 to 1500 ms: for file and HLS, adjust speed to 0.95x or 1.05x until aligned
  - over 1500 ms: seek
  - YouTube and Vimeo: seek only when over 1500 ms
- Events caused by applying server state must not send new commands (prevent loops).
- If autoplay is blocked, show a "Tap to join playback" button.
- While the host is buffering, do not pause the room. Each client catches up by itself.

### 6.4 Player adapter
All providers implement one interface: `load, play, pause, seek, getPosition, getDuration, setRate, destroy, onReady, onStateChange, onError`. The sync hook uses only this interface.

## 7. Video sources & Universal Website Support
- Accept public `https` links only (block private/internal hosts).
- Detect the provider: YouTube, Vimeo, Dailymotion, Twitch, TikTok, Facebook Watch, KissKH, .mp4, .webm, .m3u8, or general HTTPS `webpage`. Reject non-HTTPS, private/internal URLs, and unsupported file extensions (such as MKV) with a clear message.
- For `kisskh` and general `webpage` embeds: attempt iframe display when the site permits embedding, synchronize the room's Shared Address Bar (URL, Back, Forward) across all members for the active controller, show an "Open in new tab" fallback and clear notice about cross-origin browser restrictions, and offer WebRTC tab screen sharing (`getDisplayMedia`) so the active controller can share live scrolling, clicking, drama selection, and video/audio from a desktop browser tab.
- Show useful errors: link expired, format not supported (for example MKV), server blocks cross-origin access, embedding disabled by the video owner, or screen sharing denied/unsupported.
- The backend must not download, scrape, or proxy videos, nor bypass DRM or website security headers. If it ever fetches a user URL, block private and internal addresses (SSRF).
- YouTube: use the official IFrame API. Player at least 200x200 px. Do not draw anything over the player, do not block ads, do not send `no-referrer`. Put custom controls outside the player.
- Vimeo: use the official player SDK.

## 8. API
- Auth: register, login, logout, email verification, forgot and reset password
- `GET /api/user`, `PATCH /api/user`, `POST /api/user/avatar`, `DELETE /api/user`
- `POST /api/rooms`, `GET /api/rooms/recent`, `GET /api/rooms/{room}`, `PATCH /api/rooms/{room}`, `DELETE /api/rooms/{room}`
- `POST /api/rooms/join`, `POST /api/rooms/{room}/leave`
- `DELETE /api/rooms/{room}/members/{user}`, `POST /api/rooms/{room}/transfer`
- `GET|POST /api/rooms/{room}/playback`, `GET /api/time`
- `POST /api/rooms/{room}/screen-share/start`, `POST /api/rooms/{room}/screen-share/stop`, `GET /api/rooms/{room}/screen-share/peers`, `GET|POST /api/rooms/{room}/screen-share/signaling`
- `GET /api/rooms/{room}/control`, `PATCH /api/rooms/{room}/control/settings`, `POST /api/rooms/{room}/control/request`, `POST /api/rooms/{room}/control/requests/{controlRequest}/approve`, `POST /api/rooms/{room}/control/requests/{controlRequest}/reject`, `POST /api/rooms/{room}/control/revoke`
- `POST /api/rooms/{room}/browser/navigate`
- `GET|POST /api/rooms/{room}/messages` (cursor pagination), `DELETE /api/rooms/{room}/messages/{message}`
- `POST /api/rooms/{room}/reactions` (not stored)
- `GET /api/history`, `GET|POST|DELETE /api/favorites`, `POST /api/reports`

Use one consistent JSON error format.

## 9. Real time
- One presence channel per room. Authorize only current, non-banned members of an open room.
- Events: PlaybackUpdated, ScreenShareUpdated, ControlStateUpdated, ControlRequestUpdated, SharedNavigationUpdated, RoomMembersUpdated, MessageSent, MessageDeleted, ReactionSent, HostChanged, RoomUpdated, MemberRemoved, RoomClosed. Use the presence channel for join and leave.
- A kicked user must stop receiving events immediately, not only see a redirect. Implement this on the server and prove it with a test.

## 10. Security and privacy
- Sanctum SPA cookies, CSRF protection, exact CORS origins
- Strong password rules; rate limits; generic login and reset messages
- Avatars: check type and size, re-encode, rename
- Content Security Policy that allows the YouTube and Vimeo players and https media
- Account deletion removes personal data
- Terms must say users may only share videos they have the right to use. Provide report and takedown handling.

## 11. Production
- One Linux server to start: Nginx, PHP-FPM, MySQL, Redis, Reverb and queue workers kept alive by Supervisor, scheduler by cron
- HTTPS and WSS. Frontend and API on the same parent domain so cookies work
- Real email provider for verification and reset
- CI on every change: tests, lint, build
- Error tracking, uptime check, health endpoint, log rotation
- Daily off-server database backup, with a tested restore
- Deployment and rollback steps written in `docs/DEPLOY.md`
- Scheduled cleanup of rooms inactive for 30 days

## 12. Launch checklist
- [ ] Two browsers stay within 1 second after play, pause, seek and source change
- [ ] Late join and reconnect land on the correct position
- [ ] A member cannot control playback by calling the API directly
- [ ] A non-member or kicked user cannot read messages or receive events
- [ ] Works on a real iPhone (Safari) and a real Android phone
- [ ] Load test with 5 rooms of 10 users
- [ ] Backup restored successfully
- [ ] `APP_DEBUG=false`, no secrets in the repository
