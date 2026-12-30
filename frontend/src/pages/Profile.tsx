import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'
import { Avatar } from '../components/ui/Avatar'
import { Badge } from '../components/ui/Badge'
import { request, ApiError } from '../api/client'
import { useAuth } from '../hooks/useAuth'

interface ProfileUser {
  id: string | number
  name: string
  email: string
  avatar_path?: string | null
  watch_history?: HistoryItem[]
  favorites?: FavoriteItem[]
}

interface HistoryItem {
  id: string
  title: string
  room_title: string
  provider: string
  source_url: string
  watched_at: string
}

interface FavoriteItem {
  id: string
  title: string
  source_url: string
  provider: string
}

export default function Profile() {
  const navigate = useNavigate()
  const { setUser: setAuthUser } = useAuth()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isFetching, setIsFetching] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [tab, setTab] = useState<'history' | 'favorites'>('history')
  const [me, setMe] = useState<ProfileUser | null>(null)

  useEffect(() => {
    let cancelled = false
    request<ProfileUser>('/auth/user')
      .then((profile) => {
        if (!cancelled) {
          setMe(profile)
          setName(profile.name ?? '')
          setEmail(profile.email ?? '')
          setLoadError(null)
          setIsFetching(false)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof ApiError ? err.message : 'Could not load profile')
          setIsFetching(false)
        }
      })
    return () => { cancelled = true }
  }, [])

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccess(null)
    setIsSaving(true)
    try {
      const updated = await request<ProfileUser>('/auth/user', {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      })
      setSuccess('Profile updated.')
      setMe((m) => (m ? { ...m, ...updated, name: updated.name ?? name } : null))
      if (me) {
        setAuthUser({
          id: updated.id ?? me.id,
          name: updated.name ?? name,
          email: updated.email ?? me.email,
          avatar_path: updated.avatar_path ?? me.avatar_path,
        })
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update profile.')
    } finally {
      setIsSaving(false)
    }
  }

  const handlePasswordSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSuccess(null)
    setIsSaving(true)
    try {
      await request('/auth/user/password', {
        method: 'PATCH',
        body: JSON.stringify({
          current_password: currentPassword,
          password: newPassword,
        }),
      })
      setCurrentPassword('')
      setNewPassword('')
      setSuccess('Password updated.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update password.')
    } finally {
      setIsSaving(false)
    }
  }

  if (isFetching) {
    return (
      <div className="min-h-screen bg-[#0f0f13] py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-center h-96 text-sm text-slate-400">
            Loading profile…
          </div>
        </div>
      </div>
    )
  }

  if (loadError || me == null) {
    return (
      <div className="min-h-screen bg-[#0f0f13] py-8">
        <div className="max-w-xl mx-auto px-4 sm:px-6 lg:px-8">
          <Alert type="error" title="Could not load profile">
            {loadError ?? 'Please sign in to view your profile.'}
          </Alert>
        </div>
      </div>
    )
  }

  const watchHistory: HistoryItem[] = me.watch_history ?? []
  const favorites: FavoriteItem[] = me.favorites ?? []

  return (
    <div className="min-h-screen bg-[#0f0f13]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid lg:grid-cols-2 gap-6">
          <Card>
            <div className="p-6">
              <h2 className="text-lg font-semibold text-white mb-2">Account info</h2>
              <p className="text-sm text-slate-400 mb-6">Update your name.</p>
              <div className="flex items-center gap-3 mb-4">
                <Avatar name={name} src={me.avatar_path ?? undefined} size={56} />
                <div>
                  <p className="text-sm font-medium text-white">{name}</p>
                  <p className="text-sm text-slate-400">{email}</p>
                </div>
                <Badge>Member</Badge>
              </div>
              <form onSubmit={handleProfileSave} className="space-y-4">
                <Input
                  label="Name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                {error && <Alert type="error">{error}</Alert>}
                {success && <Alert type="success">{success}</Alert>}
                <Button type="submit" isLoading={isSaving}>
                  Save changes
                </Button>
              </form>
            </div>
          </Card>

          <Card>
            <div className="p-6">
              <h2 className="text-lg font-semibold text-white mb-2">Change password</h2>
              <p className="text-sm text-slate-400 mb-6">Update your account password.</p>
              <form onSubmit={handlePasswordSave} className="space-y-4">
                <Input
                  label="Current password"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <Input
                  label="New password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                  hint="At least 8 characters"
                />
                {error && <Alert type="error">{error}</Alert>}
                {success && <Alert type="success">{success}</Alert>}
                <Button type="submit" variant="secondary">
                  Update password
                </Button>
              </form>
            </div>
          </Card>
        </div>

        <div className="mt-10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold text-white">
              {tab === 'history' ? 'Watch history' : 'Favorites'}
            </h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setTab(tab === 'history' ? 'favorites' : 'history')}
            >
              Switch to {tab === 'history' ? 'favorites' : 'history'}
            </Button>
          </div>

          {tab === 'history' ? (
            watchHistory.length === 0 ? (
              <Card>
                <div className="py-12 text-center text-slate-400">
                  No watch history yet. Your watched rooms will appear here.
                </div>
              </Card>
            ) : (
              <div className="grid gap-4">
                {watchHistory.map((item) => (
                  <Card key={item.id} padded={false}>
                    <div className="p-6">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <h3 className="font-semibold text-white">{item.title}</h3>
                          <p className="text-sm text-slate-400">
                            {item.room_title} · {new Date(item.watched_at).toLocaleDateString()}
                          </p>
                        </div>
                        <Badge>{item.provider}</Badge>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )
          ) : (
            favorites.length === 0 ? (
              <Card>
                <div className="py-12 text-center text-slate-400">
                  No favorites yet. Add videos you want to watch again.
                </div>
              </Card>
            ) : (
              <div className="grid gap-4">
                {favorites.map((item) => (
                  <Card key={item.id} padded={false}>
                    <div className="p-6">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <h3 className="font-semibold text-white">{item.title}</h3>
                          <p className="text-sm text-slate-400">{item.source_url}</p>
                        </div>
                        <Badge>{item.provider}</Badge>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )
          )}
        </div>

        <div className="mt-10">
          <Card>
            <div className="p-6">
              <h2 className="text-lg font-semibold text-white">Delete account</h2>
              <p className="text-sm text-slate-400 mb-6">This permanently removes your data.</p>
              <Button
                variant="danger"
                onClick={() => navigate('/profile/delete-confirm')}
              >
                Delete account
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}