import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../context/AuthContext'
import { resetCsrfCookie } from '../api/client'
import Login from './Login'
import Register from './Register'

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

describe('Login and Register Google OAuth & authenticated redirects', () => {
  beforeEach(() => {
    resetCsrfCookie()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('redirects already authenticated user from /login to /dashboard', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(mockUser, 200)))

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/dashboard" element={<div>Dashboard Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Dashboard Page')).toBeInTheDocument()
    })
  })

  it('redirects already authenticated user from /register to /dashboard', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(mockUser, 200)))

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/register']}>
          <Routes>
            <Route path="/register" element={<Register />} />
            <Route path="/dashboard" element={<div>Dashboard Page</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    await waitFor(() => {
      expect(screen.getByText('Dashboard Page')).toBeInTheDocument()
    })
  })

  it('shows a clear alert on /login when redirected with ?error=google_failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: 'Unauthenticated.' }, 401)),
    )

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login?error=google_failed']}>
          <Routes>
            <Route path="/login" element={<Login />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(
      await screen.findByText(/google sign-in could not be completed/i),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /continue with google/i }),
    ).toBeInTheDocument()
  })

  it('shows Continue with Google button on /register when unauthenticated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: 'Unauthenticated.' }, 401)),
    )

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/register']}>
          <Routes>
            <Route path="/register" element={<Register />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(
      await screen.findByRole('button', { name: /continue with google/i }),
    ).toBeInTheDocument()
  })

  it('registers a new user and redirects back to the invited room path', async () => {
    const fetchMock = vi.fn().mockImplementation((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/auth/user')) {
        return Promise.resolve(jsonResponse({ message: 'Unauthenticated.' }, 401))
      }
      if (url.endsWith('/sanctum/csrf-cookie')) {
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      if (url.endsWith('/api/auth/register') && init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ user: mockUser }, 201))
      }
      return Promise.resolve(jsonResponse({}, 404))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/register?return=%2Fjoin%2FABCD1234']}>
          <Routes>
            <Route path="/register" element={<Register />} />
            <Route path="/join/:code" element={<div>Joining Invite Room</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    fireEvent.change(await screen.findByLabelText(/^name$/i), {
      target: { value: 'Alex Rivera' },
    })
    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: 'alex@example.com' },
    })
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.change(screen.getByLabelText(/confirm password/i), {
      target: { value: 'Password123!' },
    })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText('Joining Invite Room')).toBeInTheDocument()
  })
})
