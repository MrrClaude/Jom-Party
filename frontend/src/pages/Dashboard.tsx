import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../components/ui/Button'

import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
} from '../components/ui/Card'

import { sampleUser, sampleRooms } from '../data/sample'

interface Room {
  id: string
  code: string
  title: string
  host_id: string
  provider: string
  source_url: string
  position_ms: number
  is_playing: boolean
  member_count: number
  last_active_at: string
}

export default function Dashboard() {
  const navigate = useNavigate()
  const [rooms] = useState<Room[]>(sampleRooms)
  const [user] = useState<{ id: string; name: string; email: string; avatar_path?: string | null }>(sampleUser)

  const handleCreate = () => navigate('/rooms/create')

  return (
    <div className="min-h-screen bg-[#0f0f13]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight text-white">Dashboard</h1>
          <p className="text-sm text-slate-400 mb-4">Welcome back, {user?.name ?? 'you'}.</p>
          <nav>
            <Button onClick={handleCreate} className="mb-2">
              Create room
            </Button>
          </nav>
        </header>

        <section className="grid gap-6 md:grid-cols-3">
          {rooms.map((room) => (
            <Card key={room.id} className="border-slate-700">
              <CardHeader>
                <CardTitle className="text-white">{room.title}</CardTitle>
                <CardDescription className="text-slate-400">{room.member_count} watching</CardDescription>
              </CardHeader>
              <div className="px-6 py-4">
                <p className="text-sm text-slate-500">Code: {room.code}</p>
                <Button
                  variant="outline"
                  className="w-full mt-3"
                  onClick={() => navigate(`/join/${room.code}`)}
                >
                  Join
                </Button>
              </div>
            </Card>
          ))}

          {rooms.length === 0 && (
            <Card className="border-slate-700 p-8 text-center">
              <p className="text-slate-500 text-sm">No rooms yet. Create one above.</p>
            </Card>
          )}
        </section>
      </div>
    </div>
  )
}
