/* Client-side form validation helpers */
export type FieldErrors<T> = { [K in keyof T]?: string }

export function validateEmail(email: string): string | undefined {
  if (!email.trim()) return 'Email is required'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address'
  return undefined
}

export function validatePassword(password: string, min = 8): string | undefined {
  if (!password) return 'Password is required'
  if (password.length < min) return `Password must be at least ${min} characters`
  return undefined
}

export function validateRequired(value: string, label: string): string | undefined {
  if (!value.trim()) return `${label} is required`
  return undefined
}

export function validatePasswordMatch(
  password: string,
  confirm: string,
): string | undefined {
  if (!confirm) return 'Please confirm your password'
  if (password !== confirm) return 'Passwords do not match'
  return undefined
}

export function validateRoomCode(code: string): string | undefined {
  if (!code.trim()) return 'Room code is required'
  const cleaned = code.trim().replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z0-9]{6,12}$/.test(cleaned)) return 'Enter a valid room code'
  return undefined
}