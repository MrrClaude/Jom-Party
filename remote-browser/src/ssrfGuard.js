const BLOCKED_HOSTS = new Set([
  'localhost',
  '0.0.0.0',
  '::1',
  'metadata.google.internal',
])

export function isPrivateOrInternalHost(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')

  if (!host) return true
  if (
    BLOCKED_HOSTS.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true
  }

  // IPv4 private/loopback/link-local ranges
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^0\./.test(host)) {
    return true
  }

  const m172 = host.match(/^172\.(\d+)\./)
  if (m172) {
    const oct = Number(m172[1])
    if (oct >= 16 && oct <= 31) return true
  }

  // IPv6 loopback / unique local / link-local
  if (host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true
  }

  return false
}

export function validatePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, reason: 'A valid https:// URL is required.' }
  }

  let parsed
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return { ok: false, reason: 'Invalid URL format.' }
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only https:// URLs are allowed.' }
  }

  if (isPrivateOrInternalHost(parsed.hostname)) {
    return { ok: false, reason: 'Local and private network addresses are blocked.' }
  }

  return { ok: true, url: parsed.toString() }
}
