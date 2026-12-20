import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { request, ApiError } from '../api/client'
import { validateEmail, validatePassword } from '../lib/validation'

export default function Login() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [emailError, setEmailError] = useState<string | undefined>(undefined)
  const [passwordError, setPasswordError] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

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
    try {
      await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      })
      navigate('/dashboard')
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError('Something went wrong. Please try again.')
      }
    }
  }

  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white">Welcome back</h1>
          <p className="mt-2 text-sm text-slate-400">Sign in to your MovieTogether account</p>
        </div>
        {error && (
          <Alert type="error" title="Login failed">
            {error}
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
                    to="/register"
                    className="text-purple-400 hover:text-purple-300 text-sm"
                  >
                    Create account
                  </Link>
                </div>
                <Button type="submit" className="w-full">
                  Sign in
                </Button>
              </div>
            </div>
          </Card>
        </form>
      </div>
    </div>
  )
}