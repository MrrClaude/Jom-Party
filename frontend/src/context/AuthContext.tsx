import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ApiError, request, resetCsrfCookie } from '../api/client'
import { AuthContext, type AuthUser } from '../hooks/useAuthContext'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const setUser = useCallback((nextUser: AuthUser | null) => {
    setUserState(nextUser)
    setIsLoading(false)
  }, [])

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const data = await request<AuthUser>('/auth/user')
      if (data && data.id !== undefined) {
        setUserState(data)
        return data
      }
      setUserState(null)
      return null
    } catch {
      setUserState(null)
      return null
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    request<AuthUser>('/auth/user')
      .then((data) => {
        if (!cancelled) {
          setUserState(data && data.id !== undefined ? data : null)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setUserState(null)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      await request('/auth/logout', { method: 'POST' })
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) {
        throw err
      }
    } finally {
      resetCsrfCookie()
    }
    setUserState(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: user !== null,
        isLoading,
        setUser,
        refreshUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
