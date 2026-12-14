import { BrowserRouter, Route, Routes } from 'react-router-dom'

function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-4 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/80 p-8 text-center shadow-xl">
        <span className="inline-block rounded-full bg-purple-500/15 px-3 py-1 text-xs font-medium text-purple-300">
          Phase 0 Ready
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white">
          MovieTogether
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Watch videos in sync with friends.
        </p>
      </div>
    </main>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="*" element={<Home />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
