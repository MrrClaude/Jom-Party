import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { KeyRound, Lock, Plus, RefreshCw, Users } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Alert } from '../components/ui/Alert'
import { Badge } from '../components/ui/Badge'
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from '../components/ui/Card'
import { ApiError, request } from '../api/client'
import { useAuth } from '../hooks/useAuth'

interface Room {
  id: string
  public_id?: string
  code: string
  title: string
  host_id: number
  provider?: string | null
  source_url?: string | null
  is_locked: boolean
  is_host: boolean
  closed_at?: string | null
  member_count: number
  last_active_at?: string | null
}

export default function Dashboard() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const [rooms, setRooms] = useState<Room[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [statusNotice, setStatusNotice] = useState<string | null>(() => {
    const state = location.state as { notice?: string } | null
    return state?.notice ?? null
  })

  useEffect(() => {
    const state = location.state as { notice?: string } | null
    if (state?.notice) {
      navigate(location.pathname, { replace: true, state: null })
    }
  }, [location.pathname, location.state, navigate])

  const [joinCode, setJoinCode] = useState('')
  const [joinError, setJoinError] = useState<string | null>(null)
  const [isJoining, setIsJoining] = useState(false)

  const fetchRecentRooms = useCallback(async () => {
    const res = await request<{ success: boolean; data: Room[]; message: string }>(
      '/rooms/recent',
    )
    return res.data ?? []
  }, [])

  const handleRefreshRooms = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const next = await fetchRecentRooms()
      setRooms(next)
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'Could not load your recent rooms.',
      )
      setRooms([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    fetchRecentRooms()
      .then((next) => {
        if (!cancelled) {
          setRooms(next)
          setLoadError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof ApiError ? err.message : 'Could not load your recent rooms.',
          )
          setRooms([])
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [fetchRecentRooms])

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault()
    setJoinError(null)

    const cleaned = joinCode.trim().toUpperCase()
    if (!cleaned) {
      setJoinError('Please enter a room code.')
      return
    }

    setIsJoining(true)
    try {
      const res = await request<{ data: { room: { id: string } } }>('/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ code: cleaned }),
      })
      const targetId = res.data?.room?.id
      if (targetId) {
        navigate(`/room/${targetId}`)
      } else {
        setJoinError('Could not open the room. Please try again.')
      }
    } catch (err) {
      setJoinError(
        err instanceof ApiError ? err.message : 'Could not join room. Check the code and try again.',
      )
    } finally {
      setIsJoining(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#0f0f13] py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-white">Dashboard</h1>
            <p className="mt-1 text-sm text-slate-400">
              Welcome back, {user?.name ?? 'friend'}. Create a watch room or join one with a code.
            </p>
          </div>
          <Button onClick={() => navigate('/rooms/create')} className="gap-2 self-start sm:self-auto">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create room
          </Button>
        </header>

        {statusNotice && (
          <Alert type="success" title="Room closed">
            <span className="flex items-center justify-between gap-3">
              <span>{statusNotice}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-xs text-emerald-300 hover:text-emerald-100 underline shrink-0"
              >
                Dismiss
              </button>
            </span>
          </Alert>
        )}

        <Card>
          <CardHeader className="flex-col items-start gap-1">
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-purple-400" aria-hidden="true" />
              Join by code
            </CardTitle>
            <CardDescription>
              Paste an 8-character invite code from a friend to jump straight into their room.
            </CardDescription>
          </CardHeader>
          <form onSubmit={handleJoinByCode} className="mt-4 flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <Input
                aria-label="Room code"
                placeholder="e.g. ABCD1234"
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value)
                  if (joinError) setJoinError(null)
                }}
                maxLength={80}
                autoComplete="off"
                className="uppercase tracking-wider"
              />
            </div>
            <Button type="submit" isLoading={isJoining} className="sm:w-auto w-full">
              Join room
            </Button>
          </form>
          {joinError && (
            <div className="mt-3">
              <Alert type="error">{joinError}</Alert>
            </div>
          )}
        </Card>

        <section>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold text-white">Recent rooms</h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleRefreshRooms()}
              disabled={loading}
              className="gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </Button>
          </div>

          {loadError && (
            <Alert type="error" title="Could not load rooms">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>{loadError}</span>
                <Button variant="outline" size="sm" onClick={() => void handleRefreshRooms()}>
                  Try again
                </Button>
              </div>
            </Alert>
          )}

          {loading ? (
            <div className="grid gap-6 md:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <Card key={i} className="border-slate-800">
                  <div className="space-y-3 animate-pulse">
                    <div className="h-5 w-2/3 rounded bg-slate-800" />
                    <div className="h-4 w-1/3 rounded bg-slate-800" />
                    <div className="h-9 w-full rounded bg-slate-800 mt-4" />
                  </div>
                </Card>
              ))}
            </div>
          ) : !loadError && rooms.length === 0 ? (
            <Card className="border-slate-800 text-center py-10">
              <p className="text-slate-300 font-medium">No recent rooms yet</p>
              <p className="text-slate-400 text-sm mt-1">
                Create your first room above or join a friend using their invite code.
              </p>
              <div className="mt-5">
                <Button onClick={() => navigate('/rooms/create')}>Create a room</Button>
              </div>
            </Card>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {rooms.map((room) => {
                const isClosed = Boolean(room.closed_at)
                return (
                  <Card key={room.id} className="border-slate-800 flex flex-col justify-between gap-4">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-lg font-semibold text-white break-words">
                          {room.title}
                        </h3>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {room.is_host && <Badge variant="secondary">Host</Badge>}
                          {room.is_locked && (
                            <Badge variant="outline" className="gap-1">
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              Locked
                            </Badge>
                          )}
                          {isClosed && <Badge variant="destructive">Closed</Badge>}
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-400">
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="h-4 w-4 text-slate-500" aria-hidden="true" />
                          {room.member_count} {room.member_count === 1 ? 'member' : 'members'}
                        </span>
                        <span className="font-mono text-xs text-slate-300 bg-slate-800/80 px-2 py-0.5 rounded">
                          {room.code}
                        </span>
                        {room.provider && (
                          <span className="text-xs uppercase text-slate-500">
                            {room.provider}
                          </span>
                        )}
                      </div>
                    </div>

                    <Button
                      variant={isClosed ? 'secondary' : 'outline'}
                      className="w-full"
                      disabled={isClosed}
                      onClick={() => navigate(`/room/${room.id}`)}
                    >
                      {isClosed ? 'Room closed' : 'Open room'}
                    </Button>
                  </Card>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
