import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { Badge } from '../components/ui/Badge'
import { request, ApiError } from '../api/client'
import { useAuth } from '../hooks/useAuth'
import { detectVideoSource } from '../lib/videoSource'
import { resolvePlaybackStrategy } from '../lib/playback/engineResolver'

export default function CreateRoom() {
  const navigate = useNavigate()
  const { isAuthenticated, isLoading: authLoading } = useAuth()
  const [title, setTitle] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      navigate('/login?return=/rooms/create', { replace: true })
    }
  }, [authLoading, isAuthenticated, navigate])

  const detected = videoUrl.trim() ? detectVideoSource(videoUrl) : null
  const strategy =
    detected && detected.ok
      ? resolvePlaybackStrategy({
          url: videoUrl.trim(),
          provider: detected.provider,
          remoteBrowserEnabled: false,
        })
      : null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!title.trim()) {
      setError('Please enter a room name.')
      return
    }

    const result = detectVideoSource(videoUrl)
    if (!result.ok) {
      setError(result.reason)
      return
    }

    setIsLoading(true)
    try {
      const data = await request<{ data: { room: { id: string } } }>('/rooms', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          source_url: videoUrl.trim(),
          provider: result.provider,
        }),
      })
      navigate(`/room/${data.data.room.id}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create room.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#0f0f13] py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-white">
            Create room
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Add a video or HTTPS website link and your private room will be ready to share
          </p>
        </div>

        <div className="max-w-2xl mx-auto space-y-6">
          {error && (
            <Alert type="error" title="Could not create room">
              {error}
            </Alert>
          )}
          <form onSubmit={handleSubmit} className="space-y-6">
            <Card>
              <CardHeader className="flex-col items-start gap-1">
                <CardTitle>Room details</CardTitle>
                <CardDescription>
                  Give your room a clear name for your friends.
                </CardDescription>
              </CardHeader>
              <div className="mt-4 space-y-4">
                <Input
                  label="Room name"
                  type="text"
                  placeholder="Movie Night"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  maxLength={120}
                />
              </div>
            </Card>

            <Card>
              <CardHeader className="flex-col items-start gap-1">
                <CardTitle>Video or website link</CardTitle>
                <CardDescription>
                  Supports YouTube, Vimeo, Dailymotion, Twitch, TikTok, Facebook Watch, KissKH, .mp4, .webm, .m3u8, and general https:// websites.
                </CardDescription>
              </CardHeader>
              <div className="mt-4 space-y-4">
                <Input
                  label="Video or Website URL"
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=... or https://kisskh.do/Explore?order=1&country=2"
                  value={videoUrl}
                  onChange={(e) => {
                    setVideoUrl(e.target.value)
                    if (error) setError(null)
                  }}
                  required
                  autoComplete="off"
                />

                {detected && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-slate-400">Detected:</span>
                    {detected.ok ? (
                      <>
                        <Badge>{detected.label}</Badge>
                        {strategy?.recommendedEngine === 'native' ? (
                          <Badge variant="secondary">
                            Native Player Engine · Desktop &amp; Android synced
                          </Badge>
                        ) : (
                          <Badge variant="outline">
                            Host Tab Share · Read-only live stream for members
                          </Badge>
                        )}
                      </>
                    ) : (
                      <Badge variant="destructive">Unsupported format</Badge>
                    )}
                  </div>
                )}

                {strategy?.deviceNote && (
                  <Alert type="info" title="Device compatibility">
                    {strategy.deviceNote}
                  </Alert>
                )}

                {detected && !detected.ok && (
                  <Alert
                    type="error"
                    title={
                      detected.provider === 'invalid' ? 'Invalid URL' : 'Unsupported link'
                    }
                  >
                    {detected.reason}
                  </Alert>
                )}

                {detected && detected.ok && detected.limitationNote && (
                  <Alert type="info" title={`${detected.label} compatibility`}>
                    {detected.limitationNote}
                  </Alert>
                )}

                {detected && detected.ok && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                        Preview
                      </p>
                      <a
                        href={videoUrl.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-purple-400 hover:text-purple-300"
                      >
                        Open in new tab
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                    {detected.embedUrl ? (
                      <div className="aspect-video w-full min-h-[200px] overflow-hidden rounded-lg bg-black">
                        <iframe
                          src={detected.embedUrl}
                          title="Video preview"
                          className="h-full w-full border-0"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                    ) : detected.provider === 'file' ? (
                      <video
                        controls
                        preload="metadata"
                        src={videoUrl.trim()}
                        className="aspect-video w-full rounded-lg bg-black"
                      />
                    ) : (
                      <p className="text-sm text-slate-300 break-all">
                        HLS stream ready: <span className="text-purple-300">{videoUrl.trim()}</span>
                      </p>
                    )}
                  </div>
                )}
              </div>
            </Card>

            <div className="flex gap-3 justify-end">
              <Button variant="ghost" onClick={() => navigate('/dashboard')}>
                Cancel
              </Button>
              <Button type="submit" isLoading={isLoading}>
                Create room
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}
