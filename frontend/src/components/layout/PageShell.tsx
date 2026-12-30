import { Outlet } from 'react-router-dom'

interface PageShellProps {
  title?: string
  subtitle?: string
}

export function PageShell({ title, subtitle }: PageShellProps) {
  return (
    <div className="min-h-screen bg-[#0f0f13] text-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {title && (
          <div className="mb-8">
            <h1 className="text-3xl font-bold tracking-tight text-white">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-2 text-sm text-slate-400">{subtitle}</p>
            )}
          </div>
        )}
        <Outlet />
      </div>
    </div>
  )
}
