import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default:
          'border-slate-700 bg-slate-800 text-slate-300 focus:ring-slate-500',
        secondary:
          'border-slate-600 bg-slate-700 text-slate-200 focus:ring-slate-400',
        destructive:
          'border-red-500 bg-red-900/30 text-red-400 focus:ring-red-400',
        outline:
          'border-slate-600 bg-transparent text-slate-400 focus:ring-slate-500',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

interface BadgeProps
  extends
    VariantProps<typeof badgeVariants>,
    React.HTMLAttributes<HTMLSpanElement> {
  children?: React.ReactNode
}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={badgeVariants({ variant, className })} {...props} />
}

export { Badge }
