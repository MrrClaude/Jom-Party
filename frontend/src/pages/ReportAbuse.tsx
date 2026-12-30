import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { ApiError, request } from '../api/client'

const REASONS = [
  'Inappropriate content',
  'Copyright violation',
  'Harassment',
  'Wrong room',
  'Other',
]

export default function ReportAbuse() {
  const navigate = useNavigate()
  const [roomId, setRoomId] = useState('')
  const [reason, setReason] = useState(REASONS[0])
  const [details, setDetails] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      await request('/reports', {
        method: 'POST',
        body: JSON.stringify({ room_id: roomId, reason, details }),
      })
      setSubmitted(true)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Something went wrong. Please try again.',
      )
    } finally {
      setIsLoading(false)
    }
  }

  if (submitted) {
    return (
      <PageShell title="Report submitted">
        <div className="max-w-md mx-auto">
          <Card>
            <CardHeader>
              <CardTitle>Thanks for reporting</CardTitle>
              <CardDescription>
                We will review this as soon as possible.
              </CardDescription>
            </CardHeader>
            <div className="pt-6 flex gap-3">
              <Button asChild className="flex-1">
                <Link to="/dashboard">Go to dashboard</Link>
              </Button>
            </div>
          </Card>
        </div>
      </PageShell>
    )
  }

  return (
    <PageShell
      title="Report abuse"
      subtitle="Report a room or content for review"
    >
      <div className="max-w-2xl mx-auto">
        {error && (
          <Alert type="error" title="Report failed">
            {error}
          </Alert>
        )}
        <form onSubmit={handleSubmit} className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Report details</CardTitle>
              <CardDescription>
                Your report goes to our moderation team.
              </CardDescription>
            </CardHeader>
            <div className="space-y-4">
              <Input
                label="Room ID"
                type="text"
                placeholder="room_1"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
                required
              />
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-300">
                  Reason
                </label>
                <select
                  className="h-11 w-full rounded-lg border border-slate-700 bg-slate-900 px-4 text-sm text-white focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  {REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-300">
                  Details
                </label>
                <textarea
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                  rows={5}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  maxLength={2000}
                  required
                />
              </div>
            </div>
          </Card>

          <div className="flex gap-3 justify-end">
            <Button variant="ghost" onClick={() => navigate('/dashboard')}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" isLoading={isLoading}>
              Submit report
            </Button>
          </div>
        </form>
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
    <div className="min-h-screen bg-[#0f0f13] py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {title && (
          <div className="mb-8">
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
