import { cva } from 'class-variance-authority'

export const buttonVariants = cva(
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
