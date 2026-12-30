import * as React from 'react'

interface AvatarProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  name?: string
  size?: number
}

function Avatar({ name, size = 40, className = '', ...props }: AvatarProps) {
  const initials = name
    ? name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .toUpperCase()
        .slice(0, 2)
    : '?'

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-full border border-slate-700 bg-slate-800 flex items-center justify-center font-semibold text-slate-300 ${className}`}
      style={{ width: size, height: size }}
    >
      {props.src ? (
        <img
          className="h-full w-full object-cover"
          alt={name || 'Avatar'}
          {...props}
        />
      ) : (
        initials
      )}
    </div>
  )
}

export { Avatar }
