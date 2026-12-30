import { useState, useEffect } from 'react'
import { Link } from '../components/ui/Link'
import { Alert } from '../components/ui/Alert'
import { request, ApiError } from '../api/client'

export default function VerifyEmail() {
  const [error, setError] = useState<string | null>(null)
  const [verified, setVerified] = useState(false)

  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    const token = query.get('token')
    if (token) {
      const verify = async () => {
        setError(null)
        try {
          await request(`/auth/verify-email?token=${token}`, {
            method: 'GET',
          })
          setVerified(true)
        } catch (err) {
          if (err instanceof ApiError) {
            setError(err.message)
          } else {
            setError('Something went wrong. Please try again.')
          }
        }
      }
      verify()
    }
  }, [])


  if (verified) {
    return (
      <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-md w-full text-center">
          <svg className="mx-auto mb-4 text-purple-500 w-12 h-12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.94-9.14"></path>
            <polyline points="22 4 12 14 9 10.5"></polyline>
          </svg>
          <h2 className="text-3xl font-bold tracking-tight text-white">Email verified</h2>
          <p className="text-sm text-slate-400 mb-6">Your email has been verified. You can now sign in.</p>
          <Link to="/login" className="text-sm text-purple-400 hover:text-purple-300">Go to sign in</Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-white">Verify your email</h1>
          <p className="text-sm text-slate-400 mb-6">We've sent a verification email to your address. Please click the link inside.</p>
          {error && (
            <Alert type="error" title="Verification failed">
              {error}
            </Alert>
          )}
          <div className="mt-6">
            <Link to="/login" className="text-sm text-purple-400 hover:text-purple-300">
              Continue to sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}