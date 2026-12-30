import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { Spinner } from '../components/ui/Spinner'
import { request, ApiError } from '../api/client'
import { useAuth } from '../hooks/useAuth'

interface JoinedRoom {
  id: string
  code: string
  title: string
  member_count: number
}

export default function JoinRoom() {
  const navigate = useNavigate()
  const { code } = useParams<{ code: string }>()
  const { isAuthenticated, isLoading: authLoading } = useAuth()
  const [room, setRoom] = useState<JoinedRoom | null>(null)
  const [isJoining, setIsJoining] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (authLoading) return
    if (!code) {
      return
    }

    if (!isAuthenticated) {
      navigate(`/login?return=${encodeURIComponent(`/join/${code}`)}`, {
        replace: true,
      })
      return
    }

    let cancelled = false
    request<{ data: { room: JoinedRoom } }>('/rooms/join', {
      method: 'POST',
      body: JSON.stringify({ code: code.trim().toUpperCase() }),
    })
      .then((res) => {
        if (!cancelled) {
          setRoom(res.data?.room ?? null)
          setIsJoining(false)
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 401) {
          navigate(`/login?return=${encodeURIComponent(`/join/${code}`)}`, {
            replace: true,
          })
          return
        }
        setError(
          err instanceof ApiError
            ? err.message
            : 'Room not found or you are not allowed to join.',
        )
        setIsJoining(false)
      })

    return () => {
      cancelled = true
    }
  }, [authLoading, isAuthenticated, code, navigate])

  if (!code) {
    return (
      <PageShell title="Invalid invite link">
        <div className="max-w-md mx-auto text-center space-y-6">
          <Alert type="error" title="Missing room code">
            This invite link does not contain a room code.
          </Alert>
          <Button variant="outline" onClick={() => navigate('/dashboard')}>
            Back to dashboard
          </Button>
        </div>
      </PageShell>
    )
  }

  if (authLoading || isJoining) {
    return (
      <PageShell title="Joining room…">
        <div className="flex justify-center py-8">
          <Spinner text="Loading room..." />
        </div>
      </PageShell>
    )
  }

  if (error || !room) {
    return (
      <PageShell title="Could not join room">
        <div className="max-w-md mx-auto text-center space-y-6">
          <Alert type="error" title="Join failed">
            {error ?? 'Could not join this room.'}
          </Alert>
          <div className="flex gap-3 justify-center">
            <Button variant="outline" onClick={() => navigate('/dashboard')}>
              Back to dashboard
            </Button>
          </div>
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell
      title={`Room ${room.code}`}
      subtitle={`You joined ${room.title}`}
    >
      <div className="max-w-md mx-auto">
        <Card>
          <CardHeader className="flex-col items-start gap-1">
            <CardTitle>{room.title}</CardTitle>
            <CardDescription>
              {room.member_count} {room.member_count === 1 ? 'person' : 'people'} in room
            </CardDescription>
          </CardHeader>
          <div className="pt-6 flex gap-3">
            <Button
              className="flex-1"
              onClick={() => navigate(`/room/${room.id}`)}
            >
              Enter room
            </Button>
            <Button variant="outline" onClick={() => navigate('/dashboard')}>
              Dashboard
            </Button>
          </div>
        </Card>
      </div>
    </PageShell>
  )
}

function PageShell({
  children,
  title,
  subtitle,
}: {
  children: React.ReactNode
  title?: string
  subtitle?: string
}) {
  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full">
        {title && (
          <div className="mb-8 text-center">
            <h1 className="text-3xl font-bold tracking-tight text-white">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-2 text-sm text-slate-400">{subtitle}</p>
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  )
}
