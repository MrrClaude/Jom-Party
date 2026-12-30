import { cva } from 'class-variance-authority'

const badgeVariants = cva(
  'inline-flex items-center justify-center rounded-full px-2 py-1 text-xs font-medium transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2',
  {
    variants: {
      variant: {
        default:
          'bg-blue-500 text-white',
        secondary:
          'bg-slate-700 text-white',
        outline:
          'border border-slate-700 text-slate-700 bg-transparent',
      },
      size: {
        sm: 'px-1 py-0.5',
        md: 'px-2 py-1',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  },
)

export { badgeVariants }
