import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { request, ApiError, getApiOrigin } from '../api/client'
import { GoogleButton } from '../components/ui/GoogleButton'
import { useAuth } from '../hooks/useAuth'
import type { AuthUser } from '../hooks/useAuthContext'
import {
  validateEmail,
  validatePassword,
  validateRequired,
  validatePasswordMatch,
} from '../lib/validation'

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

export default function Register() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { setUser, isAuthenticated, isLoading: authLoading } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [nameError, setNameError] = useState<string | undefined>(undefined)
  const [emailError, setEmailError] = useState<string | undefined>(undefined)
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined)
  const [confirmError, setConfirmError] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isGoogleLoading, setIsGoogleLoading] = useState(false)

  const returnPath = getSafeReturnPath(searchParams.get('return'))

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      navigate(returnPath, { replace: true })
    }
  }, [authLoading, isAuthenticated, navigate, returnPath])


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(undefined)
    const nErr = validateRequired(name, 'Name')
    const eErr = validateEmail(email)
    const pErr = validatePassword(password)
    const cErr = validatePasswordMatch(password, passwordConfirm)
    setNameError(nErr)
    setEmailError(eErr)
    setPasswordError(pErr)
    setConfirmError(cErr)
    if (nErr || eErr || pErr || cErr) {
      return
    }
    setIsSubmitting(true)
    try {
      const response = await request<{ user?: AuthUser }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          password_confirmation: passwordConfirm,
        }),
      })
      if (response.user) {
        setUser(response.user)
        navigate(returnPath, { replace: true })
      } else {
        navigate('/verify-email')
      }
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
          <h1 className="text-3xl font-bold tracking-tight text-white">Create account</h1>
          <p className="mt-2 text-sm text-slate-400">Join MovieTogether to start watching with friends</p>
        </div>
        {error && (
          <Alert type="error" title="Registration failed">
            {error}
          </Alert>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <Card>
            <div className="p-6">
              <h2 className="text-lg font-semibold text-white mb-2">Create account</h2>
              <p className="text-sm text-slate-400 mb-6">It only takes a minute.</p>
              <div className="space-y-4">
                <Input
                  label="Name"
                  type="text"
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoComplete="name"
                  error={nameError}
                />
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
                <Button type="submit" className="w-full" isLoading={isSubmitting}>
                  Create account
                </Button>
                <p className="text-center text-sm text-slate-400">
                  Already have an account?{' '}
                  <Link
                    to={
                      returnPath !== '/dashboard'
                        ? `/login?return=${encodeURIComponent(returnPath)}`
                        : '/login'
                    }
                    className="text-purple-400 hover:text-purple-300"
                  >
                    Sign in
                  </Link>
                </p>
                <div className="relative mt-4">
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