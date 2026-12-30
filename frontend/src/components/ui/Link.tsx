import * as React from 'react'

interface LinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  children: React.ReactNode
  to?: string
}

function Link({ to, children, className = '', ...props }: LinkProps) {
  return (
    <a
      href={to ?? '#'}
      className={`text-purple-400 hover:text-purple-300 underline underline-offset-4 focus:outline-none focus:ring-2 focus:ring-purple-500 rounded ${className}`}
      {...props}
    >
      {children}
    </a>
  )
}

export { Link }
