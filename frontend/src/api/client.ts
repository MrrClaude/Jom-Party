export function getApiOrigin(): string {
  const configured = import.meta.env.VITE_API_URL
  if (configured === undefined || configured === '') {
    return ''
  }

  if (typeof window !== 'undefined') {
    const pageHost = window.location.hostname
    const isPageLocal =
      pageHost === 'localhost' || pageHost === '127.0.0.1' || pageHost === '::1'
    const isConfiguredLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(
      configured.trim(),
    )

    if (!isPageLocal && isConfiguredLocal) {
      return ''
    }
  }

  return configured.replace(/\/+$/, '')
}

export class ApiError extends Error {
  status: number
  errors: Record<string, string[]>
  data?: unknown

  constructor(
    status: number,
    message: string,
    errors: Record<string, string[]> = {},
    data?: unknown,
  ) {
    super(message)
    this.status = status
    this.errors = errors
    this.data = data
  }
}

let csrfCookieFetched = false
let socketIdProvider: (() => string | null) | null = null

export function setSocketIdProvider(provider: (() => string | null) | null): void {
  socketIdProvider = provider
}

export function resetCsrfCookie(): void {
  csrfCookieFetched = false
}

export async function ensureCsrfCookie(): Promise<void> {
  if (csrfCookieFetched) return
  await fetch(`${getApiOrigin()}/sanctum/csrf-cookie`, {
    credentials: 'include',
  })
  csrfCookieFetched = true
}

function getXsrfToken(): string | null {
  const meta = (document.querySelector('meta[name="csrf-token"]') as HTMLMetaElement | null)
    ?.content
  if (meta) return meta

  const cookie = document.cookie
    .split('; ')
    .find((row) => row.startsWith('XSRF-TOKEN='))
    ?.split('=')[1]

  return cookie ? decodeURIComponent(cookie) : null
}

export async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase()
  const isMutation = method !== 'GET' && method !== 'HEAD'

  if (isMutation) {
    await ensureCsrfCookie()
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  }

  if (isMutation) {
    const xsrf = getXsrfToken()
    if (xsrf) {
      headers['X-XSRF-TOKEN'] = xsrf
      headers['X-CSRF-TOKEN'] = xsrf
    }
    const socketId = socketIdProvider?.()
    if (socketId) {
      headers['X-Socket-ID'] = socketId
    }
  }

  const response = await fetch(`${getApiOrigin()}/api${endpoint}`, {
    ...options,
    headers,
    credentials: 'include',
  })

  if (response.status === 204) {
    return {} as T
  }

  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data.message ?? 'Something went wrong.',
      data.errors ?? {},
      data.data,
    )
  }

  return data as T
}
