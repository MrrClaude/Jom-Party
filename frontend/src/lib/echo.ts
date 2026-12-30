import Echo from 'laravel-echo'
import Pusher from 'pusher-js'
import { ensureCsrfCookie, getApiOrigin, setSocketIdProvider } from '../api/client'

declare global {
  interface Window {
    Pusher?: typeof Pusher
  }
}

export type EchoConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'disconnected'

let echoInstance: Echo<'reverb'> | null = null
let currentConnectionState: EchoConnectionState = 'disconnected'
let hasConnectedOnce = false

const connectionListeners = new Set<(state: EchoConnectionState) => void>()
const reconnectListeners = new Set<() => void>()

function readXsrfCookie(): string | null {
  const raw = document.cookie
    .split('; ')
    .find((row) => row.startsWith('XSRF-TOKEN='))
    ?.split('=')[1]
  return raw ? decodeURIComponent(raw) : null
}

function mapPusherState(pusherState: string): EchoConnectionState {
  if (pusherState === 'connected') return 'connected'
  if (pusherState === 'connecting' || pusherState === 'initialized') {
    return hasConnectedOnce ? 'reconnecting' : 'connecting'
  }
  return 'disconnected'
}

function notifyConnectionState(next: EchoConnectionState): void {
  currentConnectionState = next
  connectionListeners.forEach((listener) => listener(next))
}

export function subscribeEchoConnectionState(
  listener: (state: EchoConnectionState) => void,
): () => void {
  connectionListeners.add(listener)
  listener(currentConnectionState)
  return () => {
    connectionListeners.delete(listener)
  }
}

export function onEchoReconnect(listener: () => void): () => void {
  reconnectListeners.add(listener)
  return () => {
    reconnectListeners.delete(listener)
  }
}

export function getEcho(): Echo<'reverb'> | null {
  if (echoInstance) {
    return echoInstance
  }

  const key = import.meta.env.VITE_REVERB_APP_KEY
  if (!key) {
    return null
  }

  window.Pusher = Pusher

  const apiOrigin = getApiOrigin()
  const pageProtocolIsHttps = window.location.protocol === 'https:'
  const rawWsHost = import.meta.env.VITE_REVERB_HOST
  const isPageLocal =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname === '::1'
  const isConfiguredWsLocal =
    rawWsHost === 'localhost' || rawWsHost === '127.0.0.1' || rawWsHost === '::1'
  const useSameOriginWs = !rawWsHost || (!isPageLocal && isConfiguredWsLocal)

  const wsHost = useSameOriginWs ? window.location.hostname : rawWsHost
  const scheme = useSameOriginWs
    ? pageProtocolIsHttps
      ? 'https'
      : 'http'
    : (import.meta.env.VITE_REVERB_SCHEME ?? (pageProtocolIsHttps ? 'https' : 'http'))
  const defaultPort = window.location.port
    ? Number(window.location.port)
    : scheme === 'https'
      ? 443
      : 80
  const wsPort = useSameOriginWs
    ? defaultPort
    : Number(import.meta.env.VITE_REVERB_PORT ?? defaultPort)

  echoInstance = new Echo({
    broadcaster: 'reverb',
    key,
    wsHost,
    wsPort,
    wssPort: wsPort,
    forceTLS: scheme === 'https',
    enabledTransports: ['ws', 'wss'],
    authorizer: (channel: { name: string }) => ({
      authorize: (
        socketId: string,
        callback: (
          error: Error | null,
          authData: { auth: string; channel_data?: string; shared_secret?: string } | null,
        ) => void,
      ) => {
        ensureCsrfCookie()
          .catch(() => {})
          .then(() => {
            const xsrf = readXsrfCookie()
            return fetch(`${apiOrigin}/broadcasting/auth`, {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                ...(xsrf ? { 'X-XSRF-TOKEN': xsrf } : {}),
              },
              body: JSON.stringify({
                socket_id: socketId,
                channel_name: channel.name,
              }),
            })
          })
          .then(async (res) => {
            if (!res.ok) {
              throw new Error(`Broadcast auth failed (${res.status})`)
            }
            const data = (await res.json()) as {
              auth: string
              channel_data?: string
              shared_secret?: string
            }
            callback(null, data)
          })
          .catch((err) => {
            callback(
              err instanceof Error ? err : new Error('Broadcast auth failed'),
              null,
            )
          })
      },
    }),
  })

  setSocketIdProvider(() => echoInstance?.socketId() ?? null)

  const connector = echoInstance.connector as unknown as {
    pusher?: {
      connection?: {
        state?: string
        bind: (
          event: string,
          cb: (states: { previous: string; current: string }) => void,
        ) => void
      }
    }
  }

  const connection = connector?.pusher?.connection
  if (connection) {
    notifyConnectionState(mapPusherState(connection.state ?? 'connecting'))
    connection.bind('state_change', ({ previous, current }) => {
      if (current === 'connected') {
        const wasReconnect = hasConnectedOnce && previous !== 'connected'
        hasConnectedOnce = true
        notifyConnectionState('connected')
        if (wasReconnect) {
          reconnectListeners.forEach((listener) => listener())
        }
      } else {
        notifyConnectionState(mapPusherState(current))
      }
    })
  }

  return echoInstance
}
