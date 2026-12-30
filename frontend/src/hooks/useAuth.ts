import { useContext } from 'react'
import { AuthContext } from '../hooks/useAuthContext'

// Helper function to extract auth context
export function useAuthFromContext() {
  const context = useContext(AuthContext)
  if (!context) {
    return null
  }
  return context
}

// Single export for useAuth
export function useAuth() {
  const context = useAuthFromContext()
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}