import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('App', () => {
  it('renders the MovieTogether heading', () => {
    render(<App />)
    expect(
      screen.getByRole('heading', { name: /movietogether/i }),
    ).toBeInTheDocument()
  })
})
