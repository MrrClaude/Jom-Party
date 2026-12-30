import * as React from 'react'

interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  type?: 'error' | 'info' | 'success'
  title?: string
}

function Alert({
  className = '',
  type = 'error',
  title,
  children,
  ...props
}: AlertProps) {
  const styles = {
    error: 'border-red-500/30 bg-red-500/5 text-red-400',
    info: 'border-purple-500/30 bg-purple-500/5 text-purple-400',
    success: 'border-emerald-500/30 bg-emerald-500/5 text-emerald-400',
  }

  return (
    <div
      role="alert"
      className={`rounded-lg border p-4 ${styles[type]} ${className}`}
      {...props}
    >
      {title && <h3 className="mb-1 font-semibold">{title}</h3>}
      {children && <p className="text-sm">{children}</p>}
    </div>
  )
}

export { Alert }
