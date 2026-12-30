import { detectVideoSource, type VideoProvider } from '../providers'

export type PlaybackEngine = 'native' | 'host_share' | 'remote_browser'

export interface DeviceCapabilities {
  canHostShareOnThisDevice: boolean
  isMobileDevice: boolean
}

export interface PlaybackStrategy {
  provider: VideoProvider | null
  recommendedEngine: 'native' | 'host_share'
  activeEngine: PlaybackEngine
  supportedEngines: PlaybackEngine[]
  supportsNativeSync: boolean
  remoteBrowserEnabled: boolean
  canHostShareOnThisDevice: boolean
  isMobileDevice: boolean
  engineLabel: string
  summary: string
  deviceNote: string | null
}

const NATIVE_PROVIDERS = new Set<string>(['youtube', 'vimeo', 'file', 'hls'])

export function isNativeProvider(provider?: string | null): boolean {
  return Boolean(provider && NATIVE_PROVIDERS.has(provider))
}

export function normalizeActiveEngine(
  activeEngine?: string | null,
  screenSharingActive = false,
  remoteBrowserActive = false,
  remoteBrowserEnabled = false,
): PlaybackEngine {
  if (remoteBrowserActive && remoteBrowserEnabled) {
    return 'remote_browser'
  }

  if (
    screenSharingActive ||
    activeEngine === 'host_share' ||
    activeEngine === 'screen_share'
  ) {
    return screenSharingActive ? 'host_share' : 'native'
  }

  return 'native'
}

export function detectDeviceCapabilities(): DeviceCapabilities {
  if (typeof navigator === 'undefined') {
    return {
      canHostShareOnThisDevice: false,
      isMobileDevice: false,
    }
  }

  const ua = navigator.userAgent || ''
  const isMobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
  const canHostShareOnThisDevice =
    !isMobileDevice &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    typeof RTCPeerConnection !== 'undefined'

  return {
    canHostShareOnThisDevice,
    isMobileDevice,
  }
}

export function resolvePlaybackStrategy(options: {
  url?: string | null
  provider?: string | null
  activeEngine?: string | null
  screenSharingActive?: boolean
  remoteBrowserActive?: boolean
  remoteBrowserEnabled?: boolean
  capabilities?: DeviceCapabilities
}): PlaybackStrategy {
  const {
    url,
    provider,
    activeEngine,
    screenSharingActive = false,
    remoteBrowserActive = false,
    remoteBrowserEnabled = false,
    capabilities = detectDeviceCapabilities(),
  } = options

  let resolvedProvider: VideoProvider | null = (provider as VideoProvider) ?? null
  if (!resolvedProvider && url) {
    const detected = detectVideoSource(url)
    if (detected.ok) {
      resolvedProvider = detected.provider
    }
  }

  const supportsNativeSync = isNativeProvider(resolvedProvider)
  const recommendedEngine: 'native' | 'host_share' = supportsNativeSync
    ? 'native'
    : 'host_share'

  const supportedEngines: PlaybackEngine[] = supportsNativeSync
    ? ['native', 'host_share']
    : ['host_share']

  if (remoteBrowserEnabled) {
    supportedEngines.push('remote_browser')
  }

  const normalizedActive = normalizeActiveEngine(
    activeEngine,
    screenSharingActive,
    remoteBrowserActive,
    remoteBrowserEnabled,
  )

  let engineLabel = 'Native Player'
  if (normalizedActive === 'remote_browser') {
    engineLabel = 'Remote Browser'
  } else if (normalizedActive === 'host_share' || !supportsNativeSync) {
    engineLabel = 'Host Tab Share'
  }

  const summary = supportsNativeSync
    ? 'Native Player Engine — synced playback with low CPU usage on desktop and Android.'
    : 'Host Browser Tab Sharing — host shares a permitted browser tab with audio while members watch live (read-only).'

  let deviceNote: string | null = null
  if (!supportsNativeSync && capabilities.isMobileDevice) {
    deviceNote =
      'Android and mobile browsers can watch shared tabs smoothly in read-only mode, while a desktop browser (Chrome/Edge) is needed to host a tab share.'
  } else if (!supportsNativeSync && !capabilities.canHostShareOnThisDevice) {
    deviceNote =
      'Tab sharing requires a desktop browser with getDisplayMedia support (such as Chrome or Edge).'
  }

  return {
    provider: resolvedProvider,
    recommendedEngine,
    activeEngine: normalizedActive,
    supportedEngines,
    supportsNativeSync,
    remoteBrowserEnabled,
    canHostShareOnThisDevice: capabilities.canHostShareOnThisDevice,
    isMobileDevice: capabilities.isMobileDevice,
    engineLabel,
    summary,
    deviceNote,
  }
}
