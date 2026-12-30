import * as React from 'react'
import { AlertCircle } from 'lucide-react'

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  hint?: string
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, id, className = '', ...props },
  ref,
) {
  const inputId =
    id ??
    (label ? `input-${label.replace(/\s+/g, '-').toLowerCase()}` : undefined)
  const errorId = inputId ? `${inputId}-error` : undefined

  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={inputId}
          className="mb-1.5 block text-sm font-medium text-slate-300"
        >
          {label}
        </label>
      )}
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          className={`h-11 w-full rounded-lg border bg-slate-900 px-4 text-sm text-white placeholder-slate-500 shadow-sm transition-colors focus:outline-none focus:ring-2 ${
            error
              ? 'border-red-500 focus:border-red-500 focus:ring-red-500/50'
              : 'border-slate-700 focus:border-purple-500 focus:ring-purple-500/40'
          } ${className}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          {...props}
        />
        {error && (
          <AlertCircle
            className="pointer-events-none absolute right-3 top-3 h-5 w-5 text-red-500"
            aria-hidden="true"
          />
        )}
      </div>
      {hint && !error && (
        <p className="mt-1.5 text-xs text-slate-400">{hint}</p>
      )}
      {error && (
        <p id={errorId} className="mt-1.5 text-xs text-red-400" role="alert">
          {error}
        </p>
      )}
    </div>
  )
})

export { Input }
