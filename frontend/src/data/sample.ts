export const sampleUser = {
  id: 'user_1',
  name: 'Alex Rivera',
  email: 'alex@example.com',
  avatar_path: null,
};

export const sampleRooms = [
  {
    id: 'room_1',
    code: 'ALPHA-B1',
    title: 'Movie Night #1',
    host_id: 'user_1',
    provider: 'file',
    source_url: 'https://example.com/videos/sample.mp4',
    position_ms: 123000,
    is_playing: true,
    member_count: 4,
    last_active_at: '2026-12-20T14:30:00Z',
  },
  {
    id: 'room_2',
    code: 'BRAVO-C2',
    title: 'Sci-Fi Marathon',
    host_id: 'user_1',
    provider: 'youtube',
    source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    position_ms: 45000,
    is_playing: false,
    member_count: 7,
    last_active_at: '2026-12-20T13:15:00Z',
  },
  {
    id: 'room_3',
    code: 'CHARLIE-D3',
    title: 'Documentary Club',
    host_id: 'user_2',
    provider: 'hls',
    source_url: 'https://example.com/streams/stream.m3u8',
    position_ms: 300000,
    is_playing: true,
    member_count: 10,
    last_active_at: '2026-12-20T14:45:00Z',
  },
];

export const sampleMessages = [
  {
    id: 'msg_1',
    room_id: 'room_1',
    user_id: 'user_1',
    body: 'Hey everyone, ready to start?',
    created_at: '2026-12-20T14:28:00Z',
  },
  {
    id: 'msg_2',
    room_id: 'room_1',
    user_id: 'user_2',
    body: 'Yes! Can’t wait.',
    created_at: '2026-12-20T14:28:30Z',
  },
];

export const sampleParticipants = [
  {
    id: 'user_1',
    name: 'Alex Rivera',
    is_host: true,
    joined_at: '2026-12-20T14:20:00Z',
  },
  {
    id: 'user_2',
    name: 'Sam Chen',
    is_host: false,
    joined_at: '2026-12-20T14:21:00Z',
  },
  {
    id: 'user_3',
    name: 'Jordan Lee',
    is_host: false,
    joined_at: '2026-12-20T14:22:00Z',
  },
];

export const sampleHistory = [
  {
    id: 'hist_1',
    title: 'Movie Night #1',
    room_title: 'Movie Night #1',
    provider: 'file',
    source_url: 'https://example.com/videos/sample.mp4',
    watched_at: '2026-12-19T20:00:00Z',
  },
  {
    id: 'hist_2',
    title: 'Sci-Fi Marathon',
    room_title: 'Sci-Fi Marathon',
    provider: 'youtube',
    source_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    watched_at: '2026-12-18T21:30:00Z',
  },
];

export const sampleFavorites = [
  {
    id: 'fav_1',
    title: 'Movie Night #1',
    source_url: 'https://example.com/videos/sample.mp4',
    provider: 'file',
  },
];
