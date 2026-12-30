import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { request, ApiError, getApiOrigin } from '../api/client'
import { GoogleButton } from '../components/ui/GoogleButton'
import { validateEmail, validatePassword } from '../lib/validation'
import { useAuth } from '../hooks/useAuth'
import type { AuthUser } from '../hooks/useAuthContext'

function getGoogleRedirectUrl(): string {
  return `${getApiOrigin()}/api/auth/google/redirect`
}

function getSafeReturnPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/dashboard'
  }
  if (raw.startsWith('/login') || raw.startsWith('/register')) {
    return '/dashboard'
  }
  return raw
}

export default function Login() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { setUser, isAuthenticated, isLoading: authLoading } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [emailError, setEmailError] = useState<string | undefined>(undefined)
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isGoogleLoading, setIsGoogleLoading] = useState(false)

  const returnPath = getSafeReturnPath(searchParams.get('return'))

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      navigate(returnPath, { replace: true })
    }
  }, [authLoading, isAuthenticated, navigate, returnPath])

  const oauthErrorParam = searchParams.get('error')
  const oauthError =
    oauthErrorParam === 'google_failed'
      ? 'Google sign-in could not be completed. Please try again.'
      : oauthErrorParam === 'email_exists'
        ? 'An account with this email already exists. Please sign in with your email and password.'
        : undefined
  const displayError = error ?? oauthError

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(undefined)
    const eErr = validateEmail(email)
    const pErr = validatePassword(password)
    setEmailError(eErr)
    setPasswordError(pErr)
    if (eErr || pErr) {
      return
    }
    setIsSubmitting(true)
    try {
      const response = await request<{ user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      if (response.user) {
        setUser(response.user)
      }
      navigate(returnPath, { replace: true })
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('Something went wrong. Please try again.')
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white">Welcome back</h1>
          <p className="mt-2 text-sm text-slate-400">Sign in to your MovieTogether account</p>
        </div>
        {displayError && (
          <Alert type="error" title="Login failed">
            {displayError}
          </Alert>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <Card>
            <div className="p-6">
              <h2 className="text-lg font-semibold text-white mb-2">Sign in</h2>
              <p className="text-sm text-slate-400 mb-6">Enter your email and password below.</p>
              <div className="space-y-4">
                <Input
                  label="Email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  error={emailError}
                />
                <Input
                  label="Password"
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  error={passwordError}
                />
                <div className="flex items-center justify-between">
                  <label className="text-sm text-slate-400 flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="rounded-slate-700 text-purple-600 focus:ring-purple-500"
                      checked={false}
                      onChange={() => {}}
                    />
                    <span>Remember me</span>
                  </label>
                  <Link
                    to={
                      returnPath !== '/dashboard'
                        ? `/register?return=${encodeURIComponent(returnPath)}`
                        : '/register'
                    }
                    className="text-purple-400 hover:text-purple-300 text-sm"
                  >
                    Create account
                  </Link>
                </div>
                <Button type="submit" className="w-full" isLoading={isSubmitting}>
                  Sign in
                </Button>
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t border-slate-800"></span>
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-[#0f0f13] px-2 text-slate-400">Or continue with</span>
                  </div>
                </div>
                <GoogleButton
                  loading={isGoogleLoading}
                  onClick={() => {
                    setIsGoogleLoading(true)
                    window.location.assign(getGoogleRedirectUrl())
                  }}
                  className="w-full"
                >
                  Continue with Google
                </GoogleButton>
              </div>
            </div>
          </Card>
        </form>
      </div>
    </div>
  )
}