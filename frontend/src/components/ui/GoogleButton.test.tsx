import { render, screen, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GoogleButton } from './GoogleButton'

afterEach(() => {
  cleanup()
})

describe('GoogleButton', () => {
  it('renders the Google icon and default text', () => {
    render(<GoogleButton />)
    expect(
      screen.getByRole('button', { name: 'Continue with Google' }),
    ).toBeInTheDocument()
  })

  it('accepts custom text prop', () => {
    render(<GoogleButton text="Sign up with Google" />)
    expect(
      screen.getByRole('button', { name: 'Sign up with Google' }),
    ).toBeInTheDocument()
  })

  it('renders children as accessible label when provided', () => {
    render(<GoogleButton>Sign in with Google</GoogleButton>)
    expect(
      screen.getByRole('button', { name: 'Sign in with Google' }),
    ).toBeInTheDocument()
  })

  it('is disabled and aria-busy when loading', () => {
    render(<GoogleButton loading />)
    const button = screen.getByRole('button', {
      name: 'Continue with Google',
    })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
  })

  it('shows the spinner SVG while loading', () => {
    render(<GoogleButton loading />)
    const spinner = document.querySelector('svg.animate-spin')
    expect(spinner).toBeTruthy()
  })

  it('onClick is not called when loading', () => {
    const onClick = vi.fn()
    render(<GoogleButton loading onClick={onClick} />)
    const button = screen.getByRole('button')
    button.click()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('onClick is called once when not loading', () => {
    const onClick = vi.fn()
    render(<GoogleButton onClick={onClick} />)
    const button = screen.getByRole('button')
    button.click()
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})