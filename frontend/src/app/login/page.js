'use client'
import { Suspense, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import { Icon } from '../components/Icons'
import { login } from '@/lib/auth'
import { sanitizeNextPath, validateLoginForm } from '@/lib/authValidation.mjs'

function LoginContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const reason = searchParams.get('reason')
  const loggedOut = searchParams.get('loggedOut') === '1'
  const nextPath = sanitizeNextPath(searchParams.get('next'))

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [touched, setTouched] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')

  const validation = validateLoginForm({ email, password })
  const fieldError = (name) => ((submitted || touched[name]) ? validation.errors[name] : '')

  const handleSubmit = async (event) => {
    event.preventDefault()
    setSubmitted(true)
    setFormError('')
    if (!validation.valid || submitting) return

    setSubmitting(true)
    try {
      await login({ email, password })
      router.push(nextPath)
    } catch (err) {
      setFormError(err?.message || 'Unable to sign in right now. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-shell auth-entry">
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-topbar">
            {/* <Link href="/" className="auth-back-link">
              <Icon name="arrowLeft" size={15} />
              <span>Back to home</span>
            </Link> */}
            <Link href="/" className="auth-mobile-brand">
              <span className="brand-mark brand-mark-sm" aria-hidden="true">
                <Image src="/wound-splat-logo.png" alt="" fill sizes="32px" />
              </span>
              <span>Wound-Splat</span>
            </Link>
          </div>

          <div className="eyebrow">Clinician sign in</div>
          <h1 className="auth-title">Welcome back</h1>
          <p className="helper" style={{ marginBottom: '22px' }}>
            Sign in with your clinician account to review wound reconstructions, measurements, and longitudinal progress.
          </p>

          {reason === 'expired' && (
            <div className="notice notice-warning" role="status" style={{ marginBottom: '16px' }}>
              Your session has expired. Please sign in again.
            </div>
          )}

          {loggedOut && (
            <div className="notice notice-success" role="status" style={{ marginBottom: '16px' }}>
              You have been signed out safely.
            </div>
          )}

          <form noValidate onSubmit={handleSubmit}>
            <div className="field" style={{ marginBottom: '14px' }}>
              <label className="label" htmlFor="login-email">Email address</label>
              <input
                id="login-email"
                name="email"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="email"
                className={`input ${fieldError('email') ? 'input-error' : ''}`}
                value={email}
                onChange={(e) => { setEmail(e.target.value); setFormError('') }}
                onBlur={() => setTouched(prev => ({ ...prev, email: true }))}
                placeholder="dr.santos@metrocare.ph"
                aria-invalid={Boolean(fieldError('email'))}
                aria-describedby={fieldError('email') ? 'login-email-error' : undefined}
              />
              {fieldError('email') && (
                <span id="login-email-error" className="field-error">{fieldError('email')}</span>
              )}
            </div>

            <div className="field" style={{ marginBottom: '18px' }}>
              <label className="label" htmlFor="login-password">Password</label>
              <div className="password-wrap">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className={`input ${fieldError('password') ? 'input-error' : ''}`}
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setFormError('') }}
                  onBlur={() => setTouched(prev => ({ ...prev, password: true }))}
                  placeholder="Enter your password"
                  aria-invalid={Boolean(fieldError('password'))}
                  aria-describedby={fieldError('password') ? 'login-password-error' : undefined}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword(prev => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  <Icon name={showPassword ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              {fieldError('password') && (
                <span id="login-password-error" className="field-error">{fieldError('password')}</span>
              )}
            </div>

            {formError && (
              <div className="notice notice-error" role="alert" style={{ marginBottom: '16px' }}>
                {formError}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={submitting}
            >
              <Icon name="lock" size={16} />
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <div className="auth-meta-note">
            <Icon name="shield" size={15} />
            <span>Authenticated via secure HttpOnly clinician session (12-hour limit).</span>
          </div>

          <div className="auth-footer-links">
            <p className="helper"><Link href="/forgot-password" className="auth-inline-link">Forgot password?</Link></p>
            <p className="helper">
              Need a clinician account?{' '}
              <Link href="/signup" className="auth-inline-link">Create an account</Link>
            </p>
            <p className="helper">
              Checking scans as a patient?{' '}
              <Link href="/patient" className="auth-inline-link">Enter one-time access code</Link>
            </p>
          </div>
        </div>
      </section>

      <aside className="auth-aside">
        <Link href="/" className="auth-aside-brand">
          <span className="brand-mark">
            <Image src="/wound-splat-logo.png" alt="" fill sizes="38px" />
          </span>
          <span>Wound-Splat</span>
        </Link>
        <div>
          <div className="auth-aside-kicker">Clinical 3D monitoring</div>
          <h2>Calibrated wound review built for clinical teams.</h2>
          <p className="auth-aside-copy">
            Review 3D reconstructions, calibrated geometry, tissue composition, and visit-over-visit progress from one workspace.
          </p>
        </div>
        <div className="auth-steps">
          {[
            ['01', 'Capture', 'Smartphone video with scale reference'],
            ['02', 'Reconstruct', 'COLMAP + 3D Gaussian Splatting'],
            ['03', 'Assess', 'Measurements, tissue & trends'],
          ].map(([num, title, desc]) => (
            <div key={num} className="auth-step-item">
              <span>{num}</span>
              <strong>{title}</strong>
              <p>{desc}</p>
            </div>
          ))}
        </div>
      </aside>
    </main>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <main className="auth-shell">
        <section className="auth-panel">
          <div className="empty">Loading sign-in form…</div>
        </section>
      </main>
    }>
      <LoginContent />
    </Suspense>
  )
}
