import { chromium } from 'playwright-core'
import { LiveKitMediaPublisher } from './mediaPublisher.js'
import { isPrivateOrInternalHost, validatePublicHttpsUrl } from './ssrfGuard.js'

const QUALITY_PROFILES = {
  '720p': { width: 1280, height: 720, fps: 30 },
  '1080p': { width: 1920, height: 1080, fps: 30 },
}

const ALLOWED_KEYS = new Set([
  'Space',
  ' ',
  'Enter',
  'Backspace',
  'Delete',
  'Escape',
  'Tab',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'f',
  'F',
  'm',
  'M',
  'k',
  'K',
  'j',
  'J',
  'l',
  'L',
])

export class SessionManager {
  constructor({ maxSessions = 1, idleTimeoutMs = 15 * 60 * 1000 } = {}) {
    this.maxSessions = maxSessions
    this.idleTimeoutMs = idleTimeoutMs
    this.sessions = new Map()

    this.reaper = setInterval(() => {
      const now = Date.now()
      for (const [roomId, session] of this.sessions.entries()) {
        if (now - session.lastActivityAt > this.idleTimeoutMs) {
          console.log(`[remote-browser] Idle timeout reached for room ${roomId}; stopping session.`)
          void this.stopSession(roomId)
        }
      }
    }, 30_000)
  }

  getSessionInfo(roomId) {
    const session = this.sessions.get(roomId)
    if (!session) return null

    return {
      roomId: session.roomId,
      status: session.status,
      url: session.currentUrl,
      quality: session.quality,
      width: session.width,
      height: session.height,
      fps: session.fps,
      hostUserId: session.hostUserId,
      controllerUserId: session.controllerUserId,
      startedAt: session.startedAt,
      lastActivityAt: new Date(session.lastActivityAt).toISOString(),
    }
  }

  async startSession({
    roomId,
    url,
    livekitUrl,
    livekitToken,
    hostUserId,
    controllerUserId = null,
    quality = '720p',
  }) {
    const check = validatePublicHttpsUrl(url)
    if (!check.ok) {
      throw new Error(check.reason)
    }

    // If this room already has a session, stop and replace it cleanly
    if (this.sessions.has(roomId)) {
      await this.stopSession(roomId)
    }

    if (this.sessions.size >= this.maxSessions) {
      throw new Error(
        `Maximum concurrent remote browser sessions (${this.maxSessions}) reached. Close an existing remote browser room first.`,
      )
    }

    const profile = QUALITY_PROFILES[quality] || QUALITY_PROFILES['720p']
    const { width, height, fps } = profile

    const browser = await chromium.launch({
      headless: false,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-infobars',
        '--disable-notifications',
        '--disable-features=TranslateUI',
        '--no-first-run',
        '--no-default-browser-check',
        '--kiosk',
        '--window-position=0,0',
        `--window-size=${width},${height}`,
      ],
      env: {
        ...process.env,
        DISPLAY: process.env.DISPLAY || ':99',
        PULSE_SERVER: process.env.PULSE_SERVER || 'unix:/tmp/pulse-socket',
      },
    })

    const context = await browser.newContext({
      viewport: { width, height },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36',
    })

    // Strict SSRF + protocol protection inside Playwright
    await context.route('**/*', (route) => {
      const reqUrl = route.request().url()
      if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        return route.continue()
      }
      try {
        const parsed = new URL(reqUrl)
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return route.abort('blockedbyclient')
        }
        if (isPrivateOrInternalHost(parsed.hostname)) {
          return route.abort('blockedbyclient')
        }
      } catch {
        return route.abort('blockedbyclient')
      }
      return route.continue()
    })

    const page = await context.newPage()

    // Keep popups/new tabs inside the same isolated page so viewers always see what opens
    context.on('page', async (popup) => {
      try {
        const targetUrl = popup.url()
        await popup.close()
        if (targetUrl && targetUrl.startsWith('https://')) {
          const valid = validatePublicHttpsUrl(targetUrl)
          if (valid.ok) {
            await page.goto(valid.url, { waitUntil: 'domcontentloaded', timeout: 20_000 })
          }
        }
      } catch {}
    })

    const session = {
      roomId,
      status: 'running',
      quality: quality in QUALITY_PROFILES ? quality : '720p',
      width,
      height,
      fps,
      hostUserId: Number(hostUserId),
      controllerUserId: controllerUserId !== null ? Number(controllerUserId) : null,
      currentUrl: check.url,
      startedAt: new Date().toISOString(),
      lastActivityAt: Date.now(),
      browser,
      context,
      page,
      publisher: null,
    }

    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        session.currentUrl = frame.url()
        session.lastActivityAt = Date.now()
      }
    })

    try {
      await page.goto(check.url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
    } catch (err) {
      console.warn(`[remote-browser] Initial navigation warning for ${roomId}:`, err.message)
    }

    const publisher = new LiveKitMediaPublisher({
      width,
      height,
      fps,
      onControlData: (senderIdentity, payload) => {
        // Verify sender matches active controller (host or approved guest controller)
        const expectedIdentity =
          session.controllerUserId !== null
            ? `user-${session.controllerUserId}`
            : `user-${session.hostUserId}`
        const hostIdentity = `user-${session.hostUserId}`

        if (senderIdentity !== expectedIdentity && senderIdentity !== hostIdentity) {
          return
        }

        void this.handleInput(roomId, payload).catch((err) => {
          console.warn(`[remote-browser] Input error (${roomId}):`, err.message)
        })
      },
    })

    try {
      await publisher.start(livekitUrl, livekitToken)
    } catch (err) {
      await context.close().catch(() => {})
      await browser.close().catch(() => {})
      throw err
    }

    session.publisher = publisher
    this.sessions.set(roomId, session)

    return this.getSessionInfo(roomId)
  }

  updateController(roomId, controllerUserId) {
    const session = this.sessions.get(roomId)
    if (!session) return null
    session.controllerUserId = controllerUserId !== null ? Number(controllerUserId) : null
    session.lastActivityAt = Date.now()
    return this.getSessionInfo(roomId)
  }

  async handleInput(roomId, input) {
    const session = this.sessions.get(roomId)
    if (!session || !session.page) {
      throw new Error('Remote browser session is not running.')
    }

    session.lastActivityAt = Date.now()
    const { page, width, height } = session
    const type = String(input?.type || '')

    const clampCoord = (nx, ny) => ({
      x: Math.round(Math.min(1, Math.max(0, Number(nx) || 0)) * width),
      y: Math.round(Math.min(1, Math.max(0, Number(ny) || 0)) * height),
    })

    if (type === 'click') {
      const { x, y } = clampCoord(input.nx, input.ny)
      await page.mouse.click(x, y, { button: 'left' })
    } else if (type === 'dblclick') {
      const { x, y } = clampCoord(input.nx, input.ny)
      await page.mouse.dblclick(x, y)
    } else if (type === 'move') {
      const { x, y } = clampCoord(input.nx, input.ny)
      await page.mouse.move(x, y)
    } else if (type === 'scroll') {
      const dx = Math.max(-1200, Math.min(1200, Number(input.deltaX) || 0))
      const dy = Math.max(-1200, Math.min(1200, Number(input.deltaY) || 0))
      await page.mouse.wheel(dx, dy)
    } else if (type === 'key') {
      const key = String(input.key || '')
      if (ALLOWED_KEYS.has(key)) {
        await page.keyboard.press(key === ' ' ? 'Space' : key)
      }
    } else if (type === 'type') {
      const text = String(input.text || '').slice(0, 200)
      if (text) {
        await page.keyboard.type(text, { delay: 15 })
      }
    } else if (type === 'navigate') {
      const action = String(input.action || 'goto')
      if (action === 'back') {
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {})
      } else if (action === 'forward') {
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {})
      } else if (action === 'reload') {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {})
      } else if (action === 'goto' && input.url) {
        const valid = validatePublicHttpsUrl(input.url)
        if (!valid.ok) throw new Error(valid.reason)
        await page.goto(valid.url, { waitUntil: 'domcontentloaded', timeout: 25_000 })
      }
    }

    session.currentUrl = page.url()
    return this.getSessionInfo(roomId)
  }

  async stopSession(roomId) {
    const session = this.sessions.get(roomId)
    if (!session) return false

    this.sessions.delete(roomId)

    try {
      await session.publisher?.stop()
    } catch {}
    try {
      await session.context?.close()
    } catch {}
    try {
      await session.browser?.close()
    } catch {}

    return true
  }

  async stopAll() {
    clearInterval(this.reaper)
    const ids = [...this.sessions.keys()]
    await Promise.all(ids.map((id) => this.stopSession(id)))
  }
}
