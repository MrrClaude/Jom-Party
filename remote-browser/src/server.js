import express from 'express'
import { SessionManager } from './sessionManager.js'

const PORT = Number(process.env.PORT || 4000)
const SHARED_SECRET = process.env.REMOTE_BROWSER_SECRET || ''
const MAX_SESSIONS = Number(process.env.REMOTE_BROWSER_MAX_SESSIONS || 1)
const IDLE_TIMEOUT_MS = Number(process.env.REMOTE_BROWSER_IDLE_TIMEOUT_MS || 15 * 60 * 1000)

const app = express()
app.use(express.json({ limit: '64kb' }))

const manager = new SessionManager({
  maxSessions: MAX_SESSIONS,
  idleTimeoutMs: IDLE_TIMEOUT_MS,
})

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    active_sessions: manager.sessions.size,
    max_sessions: MAX_SESSIONS,
  })
})

// Internal-only secret authentication (Laravel backend is the sole caller)
app.use((req, res, next) => {
  if (!SHARED_SECRET) {
    return res.status(503).json({ error: 'REMOTE_BROWSER_SECRET is not configured.' })
  }
  const provided = req.header('X-Remote-Browser-Secret') || ''
  if (provided !== SHARED_SECRET) {
    return res.status(401).json({ error: 'Unauthorized internal call.' })
  }
  return next()
})

app.get('/sessions/:roomId', (req, res) => {
  const info = manager.getSessionInfo(req.params.roomId)
  if (!info) {
    return res.status(404).json({ error: 'Session not found.' })
  }
  return res.json({ session: info })
})

app.post('/sessions', async (req, res) => {
  try {
    const { roomId, url, livekitUrl, livekitToken, hostUserId, controllerUserId, quality } =
      req.body || {}
    if (!roomId || !url || !livekitUrl || !livekitToken || !hostUserId) {
      return res.status(422).json({ error: 'Missing required session parameters.' })
    }
    const info = await manager.startSession({
      roomId: String(roomId),
      url: String(url),
      livekitUrl: String(livekitUrl),
      livekitToken: String(livekitToken),
      hostUserId: Number(hostUserId),
      controllerUserId: controllerUserId ?? null,
      quality: quality || '720p',
    })
    return res.status(201).json({ session: info })
  } catch (err) {
    console.error('[remote-browser] Failed to start session:', err)
    return res.status(422).json({ error: err instanceof Error ? err.message : 'Failed to start session.' })
  }
})

app.patch('/sessions/:roomId/controller', (req, res) => {
  const info = manager.updateController(req.params.roomId, req.body?.controllerUserId ?? null)
  if (!info) {
    return res.status(404).json({ error: 'Session not found.' })
  }
  return res.json({ session: info })
})

app.post('/sessions/:roomId/input', async (req, res) => {
  try {
    const info = await manager.handleInput(req.params.roomId, req.body || {})
    return res.json({ session: info })
  } catch (err) {
    return res.status(422).json({ error: err instanceof Error ? err.message : 'Input failed.' })
  }
})

app.delete('/sessions/:roomId', async (req, res) => {
  await manager.stopSession(req.params.roomId)
  return res.json({ stopped: true })
})

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[remote-browser] listening on 0.0.0.0:${PORT} (maxSessions=${MAX_SESSIONS})`)
})

const shutdown = async () => {
  await manager.stopAll()
  server.close(() => process.exit(0))
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
