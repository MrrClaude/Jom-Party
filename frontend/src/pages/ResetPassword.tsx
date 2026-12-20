import { useState, useEffect } from 'react'
import { Button } from '../components/ui/Button'
import { Link } from '../components/ui/Link'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { request, ApiError } from '../api/client'
import { validatePassword, validatePasswordMatch } from '../lib/validation'

export default function ResetPassword() {
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined)
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [isLoading, setIsLoading] = useState(false)
  const [completed, setCompleted] = useState(false)

  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    setToken(query.get('token') ?? null)
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(undefined)
    const pErr = validatePassword(password)
    const cErr = validatePasswordMatch(password, passwordConfirm)
    setPasswordError(pErr)
    setConfirmError(cErr)
    if (pErr || cErr) {
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    try {
      await request('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token,
          password,
          password_confirmation: passwordConfirm,
        }),
      })
      setCompleted(true)
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('Something went wrong. Please try again.')
      }
    } finally {
      setIsLoading(false)
    }
  }

  if (completed) {
    return (
      <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-md w-full text-center">
          <div className="mb-6">
            <svg className="mx-auto mb-4 text-purple-500 w-12 h-12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.94-9.14"></path>
              <polyline points="22 4 12 14 9 10.5"></polyline>
            </svg>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-white">Reset complete</h2>
          <p className="text-sm text-slate-400 mb-6">Your password has been updated. Please sign in with your new password.</p>
          <Link to="/login" className="text-sm text-purple-400 hover:text-purple-300">Go to sign in</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white">Reset your password</h1>
          <p className="text-sm text-slate-400 mb-6">Enter a new password below.</p>
        </div>
        {error && (
          <Alert type="error" title="Request failed">
            {error}
          </Alert>
        )}
        {completed || token == null ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Card>
              <div className="p-6">
                <h2 className="text-lg font-semibold text-white mb-2">New password</h2>
                <p className="text-sm text-slate-400 mb-6">Choose a new password for your account.</p>
                <div className="space-y-4">
                  <Input
                    label="Password"
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                    hint="At least 8 characters"
                    error={passwordError}
                  />
                  <Input
                    label="Confirm password"
                    type="password"
                    placeholder="••••••••"
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    required
                    autoComplete="new-password"
                    error={confirmError}
                  />
                  <Button type="submit" className="w-full" isLoading={isLoading}>
                    Reset password
                  </Button>
                </div>
              </div>
            </Card>
          </form>
        ) : null}
      </div>
    </div>
  )
}