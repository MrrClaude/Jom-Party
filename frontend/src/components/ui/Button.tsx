import { type VariantProps, cva } from 'class-variance-authority'
import * as React from 'react'

const buttonVariants = cva(
  'inline-flex items-center justify-center rounded-lg text-sm font-medium transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default:
          'bg-purple-600 text-white hover:bg-purple-700 focus:ring-purple-500 shadow-sm',
        secondary:
          'bg-slate-800 text-white hover:bg-slate-700 focus:ring-slate-500 shadow-sm',
        outline:
          'border border-slate-700 bg-transparent text-slate-200 hover:bg-slate-800 focus:ring-slate-500',
        ghost:
          'text-slate-400 hover:text-white hover:bg-slate-800 focus:ring-slate-500',
        danger:
          'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 shadow-sm',
        success:
          'bg-emerald-500 text-white hover:bg-emerald-600 focus:ring-emerald-500 shadow-sm',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-10 px-4 py-2',
        lg: 'h-12 px-6',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  },
)

interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  isLoading?: boolean
  asChild?: boolean
}

function Button({
  className,
  variant,
  size,
  isLoading,
  children,
  disabled,
  asChild,
  ...props
}: ButtonProps) {
  const merged = buttonVariants({ variant, size, className })
  if (asChild) {
    const child = React.Children.only(children) as React.ReactElement<{
      className?: string
    }>
    return React.cloneElement(child, {
      className: `${merged} ${child.props.className ?? ''}`,
    })
  }
  return (
    <button
      type="button"
      disabled={disabled || isLoading}
      className={merged}
      {...props}
    >
      {isLoading && (
        <svg
          className="animate-spin -ml-1 mr-2 h-4 w-4 shrink-0 text-white"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          />
        </svg>
      )}
      {children}
    </button>
  )
}

export { Button }
