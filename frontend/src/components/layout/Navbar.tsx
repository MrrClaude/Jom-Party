import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ChevronDown, LayoutDashboard, LogOut, PlusCircle, User } from 'lucide-react'
import { Button } from '../ui/Button'
import { Avatar } from '../ui/Avatar'
import { useAuth } from '../../hooks/useAuth'
import { ApiError } from '../../api/client'

export function Navbar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, isLoading, logout } = useAuth()
  const [openedAtPath, setOpenedAtPath] = useState<string | null>(null)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuOpen = openedAtPath === location.pathname

  useEffect(() => {
    if (
      !isLoading &&
      !isSigningOut &&
      !user &&
      (location.pathname === '/dashboard' || location.pathname === '/profile')
    ) {
      navigate('/login', { replace: true })
    }
  }, [isLoading, isSigningOut, user, location.pathname, navigate])

  useEffect(() => {
    if (!menuOpen) return

    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpenedAtPath(null)
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenedAtPath(null)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  const handleLogout = async () => {
    setLogoutError(null)
    setIsSigningOut(true)
    try {
      await logout()
      setOpenedAtPath(null)
      navigate('/')
    } catch (err) {
      setLogoutError(
        err instanceof ApiError ? err.message : 'Could not sign out. Please try again.',
      )
    } finally {
      setIsSigningOut(false)
    }
  }

  return (
    <nav className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/80 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to={user ? '/dashboard' : '/'}
              className="text-xl font-bold text-purple-400 hover:text-purple-300 tracking-tight transition-colors rounded-md focus:outline-none focus:ring-2 focus:ring-purple-500"
            >
              MovieTogether
            </Link>
          </div>

          {user && (
            <div className="hidden md:flex items-center gap-6">
              <Link
                to="/dashboard"
                className="text-sm font-medium text-slate-300 hover:text-white transition-colors rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                Dashboard
              </Link>
              <Link
                to="/rooms/create"
                className="text-sm font-medium text-slate-300 hover:text-white transition-colors rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                Create Room
              </Link>
            </div>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {isLoading ? (
              <div
                className="h-9 w-28 rounded-lg bg-slate-800/80 animate-pulse"
                aria-label="Loading account"
              />
            ) : user ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setLogoutError(null)
                    setOpenedAtPath((prev) =>
                      prev === location.pathname ? null : location.pathname,
                    )
                  }}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="Open profile menu"
                  className="flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/90 pl-1.5 pr-3 py-1 text-sm font-medium text-slate-200 hover:bg-slate-800 hover:border-slate-600 hover:text-white transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500"
                >
                  <Avatar
                    name={user.name}
                    src={user.avatar_path ?? undefined}
                    size={28}
                  />
                  <span className="max-w-[96px] sm:max-w-[140px] truncate">
                    {user.name || 'Profile'}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-slate-400 transition-transform duration-150 ${
                      menuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    aria-label="Profile menu"
                    className="absolute right-0 mt-2 w-64 origin-top-right rounded-xl border border-slate-700/80 bg-slate-900 shadow-2xl shadow-black/70 py-1.5 z-50"
                  >
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800">
                      <Avatar
                        name={user.name}
                        src={user.avatar_path ?? undefined}
                        size={36}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {user.name || 'User'}
                        </p>
                        <p className="text-xs text-slate-400 truncate">
                          {user.email}
                        </p>
                      </div>
                    </div>

                    <div className="py-1">
                      <Link
                        to="/profile"
                        role="menuitem"
                        onClick={() => setOpenedAtPath(null)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 hover:text-white transition-colors focus:outline-none focus:bg-slate-800"
                      >
                        <User className="h-4 w-4 text-purple-400" aria-hidden="true" />
                        <span>Profile</span>
                      </Link>
                      <Link
                        to="/dashboard"
                        role="menuitem"
                        onClick={() => setOpenedAtPath(null)}
                        className="flex md:hidden items-center gap-2.5 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 hover:text-white transition-colors focus:outline-none focus:bg-slate-800"
                      >
                        <LayoutDashboard
                          className="h-4 w-4 text-slate-400"
                          aria-hidden="true"
                        />
                        <span>Dashboard</span>
                      </Link>
                      <Link
                        to="/rooms/create"
                        role="menuitem"
                        onClick={() => setOpenedAtPath(null)}
                        className="flex md:hidden items-center gap-2.5 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 hover:text-white transition-colors focus:outline-none focus:bg-slate-800"
                      >
                        <PlusCircle
                          className="h-4 w-4 text-slate-400"
                          aria-hidden="true"
                        />
                        <span>Create Room</span>
                      </Link>
                    </div>

                    <div className="border-t border-slate-800 pt-1">
                      {logoutError && (
                        <p
                          role="alert"
                          className="px-4 py-1.5 text-xs text-red-400"
                        >
                          {logoutError}
                        </p>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isSigningOut}
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm text-red-400 hover:bg-red-500/10 hover:text-red-300 transition-colors disabled:opacity-50 focus:outline-none focus:bg-red-500/10"
                      >
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        <span>{isSigningOut ? 'Signing out…' : 'Sign out'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <Link
                  to="/login"
                  className="text-sm font-medium text-slate-300 hover:text-white transition-colors px-2 py-1 rounded-md focus:outline-none focus:ring-2 focus:ring-purple-500"
                >
                  Log in
                </Link>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate('/register')}
                >
                  Sign up
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </nav>
  )
}
