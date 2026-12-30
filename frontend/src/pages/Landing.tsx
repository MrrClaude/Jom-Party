import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/Card'
import { Avatar } from '../components/ui/Avatar'

export default function Landing() {
  return (
    <div className="min-h-screen bg-[#0f0f13] flex flex-col">
      <section className="flex-1 flex flex-col items-center justify-center py-24 px-4 text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs font-medium text-purple-400 mb-8">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-purple-600" />
          </span>
          Live sync · 10 people per room
        </div>
        <h1 className="text-5xl md:text-7xl font-bold tracking-tight text-white mb-6">
          MovieTogether
          <br />
          Watch in sync. Together, anywhere.
        </h1>
        <p className="text-lg md:text-xl text-slate-400 max-w-2xl mx-auto mb-10">
          Create a private room, add a video link, and watch at the same
          position while chatting with friends.
        </p>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Button size="lg" asChild>
            <Link to="/register">Get started</Link>
          </Button>
          <Button variant="outline" size="lg" asChild>
            <Link to="/login">Log in</Link>
          </Button>
        </div>
      </section>

      <section className="border-y border-slate-800 py-16 px-4">
        <div className="max-w-7xl mx-auto">
          <div className="grid md:grid-cols-3 gap-8">
            <Card padded={true}>
              <CardHeader>
                <CardTitle>Private rooms</CardTitle>
                <CardDescription>
                  Create a room and invite friends with a shareable code.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card padded={true}>
              <CardHeader>
                <CardTitle>Sync playback</CardTitle>
                <CardDescription>
                  Play, pause, seek — everyone stays in sync within 1 second.
                </CardDescription>
              </CardHeader>
            </Card>
            <Card padded={true}>
              <CardHeader>
                <CardTitle>Live chat</CardTitle>
                <CardDescription>
                  React and chat while you watch.
                </CardDescription>
              </CardHeader>
            </Card>
          </div>
        </div>
      </section>

      <section className="py-20 px-4">
        <div className="max-w-7xl mx-auto">
          <h2 className="text-3xl font-bold text-white mb-12 text-center">
            Featured rooms
          </h2>
          <div className="grid md:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <Card key={i} padded={false}>
                <div className="aspect-video rounded-xl overflow-hidden border border-slate-800 bg-slate-900 relative">
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                    <div className="flex items-center gap-2 bg-black/60 px-3 py-1 rounded-full backdrop-blur-sm">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="text-xs font-medium text-white">
                        Live
                      </span>
                    </div>
                  </div>
                </div>
                <div className="p-6">
                  <h3 className="font-semibold text-white mb-2">
                    Movie Night #{i}
                  </h3>
                  <div className="flex items-center gap-2 text-sm text-slate-400 mb-4">
                    <Avatar name="Alex Rivera" size={24} />
                    <span>4 watching</span>
                  </div>
                  <Button variant="outline" size="sm" className="w-full">
                    Join room
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-800 bg-slate-950 py-12 px-4 text-center text-sm text-slate-500">
        <p>MovieTogether. Share only videos you have the right to use.</p>
      </footer>
    </div>
  )
}
