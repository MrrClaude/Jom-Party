import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { request, ApiError } from '../api/client'
import { validateEmail } from '../lib/validation'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [emailError, setEmailError] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(undefined)
    const err = validateEmail(email)
    setEmailError(err)
    if (err) {
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    try {
      await request('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      })
      setSent(true)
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

  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white">Forgot your password?</h1>
          <p className="mt-2 text-sm text-slate-400">We’ll send a reset link to your email</p>
        </div>
        {sent ? (
          <Card>
            <div className="p-6">
              <h2 className="text-lg font-semibold text-white mb-2">Check your email</h2>
              <p className="text-sm text-slate-400 mb-6">A password reset link has been sent if an account exists for that address.</p>
              <Button asChild className="w-full">
                <Link to="/login">Go to sign in</Link>
              </Button>
            </div>
          </Card>
        ) : (
          <>
            {error && (
              <Alert type="error" title="Request failed">
                {error}
              </Alert>
            )}
            <form onSubmit={handleSubmit} className="space-y-4">
              <Card>
                <div className="p-6">
                  <h2 className="text-lg font-semibold text-white mb-2">Reset password</h2>
                  <p className="text-sm text-slate-400 mb-6">Enter your email and we’ll send you a reset link.</p>
                  <div className="pt-6">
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
                    <Button
                      type="submit"
                      className="w-full"
                      isLoading={isLoading}
                    >
                      Send reset link
                    </Button>
                  </div>
                </div>
              </Card>
            </form>
          </>
        )}
      </div>
    </div>
  )
}