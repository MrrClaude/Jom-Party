import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../../context/AuthContext'
import { resetCsrfCookie } from '../../api/client'
import Login from '../../pages/Login'
import { Navbar } from './Navbar'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const mockUser = {
  id: 1,
  name: 'Alex Rivera',
  email: 'alex@example.com',
  avatar_path: null,
}

describe('Navbar auth & profile menu', () => {
  beforeEach(() => {
    resetCsrfCookie()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows Log in and Sign up when unauthenticated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: 'Unauthenticated.' }, 401)),
    )

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Navbar />
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('link', { name: /log in/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sign up/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /open profile menu/i })).not.toBeInTheDocument()
  })

  it('shows profile button and dropdown with profile info and sign out when logged in', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(jsonResponse(mockUser, 200))
      }
      if (url.endsWith('/sanctum/csrf-cookie')) {
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      if (url.endsWith('/api/auth/logout') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ message: 'Logged out successfully' }, 200))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Navbar />
        </MemoryRouter>
      </AuthProvider>,
    )

    const profileTrigger = await screen.findByRole('button', { name: /open profile menu/i })
    expect(profileTrigger).toHaveTextContent('Alex Rivera')
    expect(screen.queryByRole('link', { name: /log in/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /sign up/i })).not.toBeInTheDocument()

    // Open dropdown menu
    fireEvent.click(profileTrigger)
    expect(screen.getByRole('menu', { name: /profile menu/i })).toBeInTheDocument()
    expect(screen.getByText('alex@example.com')).toBeInTheDocument()

    const profileLink = screen.getByRole('menuitem', { name: /^profile$/i })
    expect(profileLink).toHaveAttribute('href', '/profile')

    // Escape closes the menu
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: /profile menu/i })).not.toBeInTheDocument()

    // Re-open and click Sign out
    fireEvent.click(profileTrigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /sign out/i }))

    expect(await screen.findByRole('link', { name: /log in/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sign up/i })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/logout'),
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('switches navbar from Log in/Sign up to profile menu right after login', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(jsonResponse({ message: 'Unauthenticated.' }, 401))
      }
      if (url.endsWith('/sanctum/csrf-cookie')) {
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      if (url.endsWith('/api/auth/login') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ user: mockUser }, 200))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Navbar />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/dashboard" element={<div>Dashboard Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByRole('link', { name: /log in/i })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'alex@example.com' },
    })
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'password123' },
    })
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => {
      expect(screen.getByText('Dashboard Page')).toBeInTheDocument()
    })

    const profileTrigger = screen.getByRole('button', { name: /open profile menu/i })
    expect(profileTrigger).toHaveTextContent('Alex Rivera')
    expect(screen.queryByRole('link', { name: /log in/i })).not.toBeInTheDocument()
  })
})
