import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Monitor,
  Navigation,
} from 'lucide-react'
import { Alert } from './ui/Alert'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'
import type { ProviderDetectionSuccess } from '../lib/providers'

interface SharedWebsiteViewerProps {
  currentUrl: string
  detected: ProviderDetectionSuccess
  isHost: boolean
  isClosed: boolean
  canGoBack: boolean
  canGoForward: boolean
  navPending: boolean
  navError: string | null
  screenShareSupported: boolean
  screenShareError: string | null
  onNavigateGoto: (url: string) => void
  onNavigateBack: () => void
  onNavigateForward: () => void
  onStartScreenShare: () => void
}

export function SharedWebsiteViewer({
  currentUrl,
  detected,
  isHost,
  isClosed,
  canGoBack,
  canGoForward,
  navPending,
  navError,
  screenShareSupported,
  screenShareError,
  onNavigateGoto,
  onNavigateBack,
  onNavigateForward,
  onStartScreenShare,
}: SharedWebsiteViewerProps) {
  const [draftState, setDraftState] = useState<{ baseUrl: string; value: string }>({
    baseUrl: currentUrl,
    value: currentUrl,
  })
  const [noticeDismissed, setNoticeDismissed] = useState(false)

  const urlInput =
    draftState.baseUrl === currentUrl ? draftState.value : currentUrl

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!isHost || isClosed || !urlInput.trim()) return
    onNavigateGoto(urlInput.trim())
  }

  return (
    <div className="space-y-3">
      {/* Host Tab Sharing Recommendation Banner */}
      <div className="rounded-xl border border-purple-500/35 bg-purple-500/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1">
              <Monitor className="h-3 w-3 text-emerald-400" aria-hidden="true" />
              Host Tab Share Mode
            </Badge>
            <span className="text-xs text-purple-200/90">
              {isHost
                ? 'Open the site in a browser tab, then share it with tab audio.'
                : 'Read-only mode · Waiting for host to start tab sharing.'}
            </span>
          </div>
          <p className="text-xs text-slate-300">
            {isHost
              ? 'Members receive your live 720p–1080p video and audio stream and cannot click, scroll, or navigate your tab.'
              : 'When the host shares their browser tab, you will watch live synchronized video and audio here automatically (Android & desktop supported).'}
          </p>
        </div>
        {isHost && !isClosed && (
          <Button
            size="sm"
            onClick={onStartScreenShare}
            disabled={!screenShareSupported}
            className="gap-1.5 shrink-0"
          >
            <Monitor className="h-4 w-4" aria-hidden="true" />
            Share tab with audio
          </Button>
        )}
      </div>

      {/* Synchronized Shared Address Bar (Host-exclusive controls) */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1">
              <Globe className="h-3 w-3 text-purple-300" aria-hidden="true" />
              {detected.label}
            </Badge>
            <span className="text-xs text-slate-400">
              {isHost ? 'Host controls website navigation' : 'Read-only · Host controls navigation'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-slate-700 transition-colors"
            >
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
              Open in new tab
            </a>
          </div>
        </div>

        {isHost && (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Back"
              disabled={isClosed || navPending || !canGoBack}
              onClick={onNavigateBack}
              className="px-2 shrink-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Forward"
              disabled={isClosed || navPending || !canGoForward}
              onClick={onNavigateForward}
              className="px-2 shrink-0"
            >
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <input
              type="url"
              aria-label="Shared website URL"
              value={urlInput}
              onChange={(e) =>
                setDraftState({ baseUrl: currentUrl, value: e.target.value })
              }
              readOnly={isClosed}
              placeholder="https://..."
              className="h-9 flex-1 min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs sm:text-sm text-slate-100 focus:border-purple-500 focus:outline-none focus:ring-2 focus:ring-purple-500/30"
            />
            {!isClosed && (
              <Button
                type="submit"
                size="sm"
                isLoading={navPending}
                disabled={navPending || !urlInput.trim()}
                className="gap-1.5 shrink-0"
              >
                <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                Go
              </Button>
            )}
          </form>
        )}

        {navError && <Alert type="error">{navError}</Alert>}
      </div>

      {/* Shared Website Frame */}
      {detected.supportsIframe ? (
        <div className="aspect-video w-full min-h-[320px] sm:min-h-[440px] overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
          <iframe
            key={detected.embedUrl ?? currentUrl}
            src={detected.embedUrl ?? currentUrl}
            title="Embedded website viewer"
            className="h-full w-full border-0 bg-white"
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : (
        <div className="aspect-video w-full rounded-xl border border-amber-500/35 bg-slate-950 flex flex-col items-center justify-center p-6 text-center space-y-4">
          <Globe className="h-10 w-10 text-amber-400" aria-hidden="true" />
          <div className="max-w-lg space-y-1.5">
            <p className="text-base font-semibold text-white">
              {detected.label} blocks direct iframe embedding
            </p>
            <p className="text-sm text-slate-400">
              {detected.limitationNote ??
                'This website sets security headers that prevent iframe display. Open it in a Chrome tab and use Share Chrome Tab to watch together.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-700 transition-colors"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Open in new tab
            </a>
            {isHost && !isClosed && (
              <Button
                size="sm"
                onClick={onStartScreenShare}
                disabled={!screenShareSupported}
                className="gap-1.5"
              >
                <Monitor className="h-4 w-4" aria-hidden="true" />
                Share tab with audio
              </Button>
            )}
          </div>
        </div>
      )}

      {detected.supportsIframe && detected.limitationNote && !noticeDismissed && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-4 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-medium text-white flex items-center gap-2">
                <Globe className="h-4 w-4 text-purple-400" aria-hidden="true" />
                {detected.label} shared viewing note
              </p>
              <p className="text-xs text-slate-400">{detected.limitationNote}</p>
            </div>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              className="text-xs text-slate-400 hover:text-slate-200 shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {screenShareError && <Alert type="error">{screenShareError}</Alert>}
    </div>
  )
}
