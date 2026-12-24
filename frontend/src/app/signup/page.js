'use client'
import { useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Icon } from '../components/Icons'
import { signup } from '@/lib/auth'
import { authApi } from '@/lib/api'
import { getPasswordChecks, validateEmail, validateSignupForm } from '@/lib/authValidation.mjs'

export default function SignupPage() {
  const router = useRouter()

  const role = 'clinician'
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [touched, setTouched] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [code, setCode] = useState('')

  const validation = validateSignupForm({
    fullName,
    email,
    password,
    confirmPassword,
    role,
    acceptedTerms,
  })
  const checks = getPasswordChecks(password)
  const fieldError = (name) => ((submitted || touched[name]) ? validation.errors[name] : '')

  const handleSubmit = async (event) => {
    event.preventDefault()
    setSubmitted(true)
    setFormError('')
    if (!validation.valid || submitting) return
    if (!/^\d{8}$/.test(code)) { setFormError('Enter the 8-digit verification code.'); return }

    setSubmitting(true)
    try {
      await signup({
        fullName,
        email,
        password,
        code,
      })
      router.push('/dashboard')
    } catch (err) {
      setFormError(err?.message || 'Could not create your account. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const sendCode = async (event) => {
    event.preventDefault()
    const error = validateEmail(email)
    if (error) { setFormError(error); return }
    if (submitting) return
    setSubmitting(true)
    setFormError('')
    try {
      await authApi.signupCode(email.trim())
      setCodeSent(true)
    } catch (err) {
      setFormError(err?.message || 'Could not send a verification code.')
    } finally {
      setSubmitting(false)
    }
  }

  const checkItems = [
    ['minLength', 'At least 12 characters'],
    ['hasUpper', 'One uppercase letter'],
    ['hasLower', 'One lowercase letter'],
    ['hasNumber', 'One number'],
  ]

  return (
    <main className="auth-shell auth-entry">
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="auth-topbar">
            <Link href="/login" className="auth-back-link">
              <Icon name="arrowLeft" size={15} />
              <span>Back to sign in</span>
            </Link>
            <Link href="/" className="auth-mobile-brand">
              <span className="brand-mark brand-mark-sm" aria-hidden="true">
                <Image src="/wound-splat-logo.png" alt="" fill sizes="32px" />
              </span>
              <span>Wound-Splat</span>
            </Link>
          </div>

          <div className="eyebrow">Clinician registration</div>
          <h1 className="auth-title">Create your account</h1>
          <p className="helper" style={{ marginBottom: '22px' }}>
            Register for clinician access to manage patient records, monitor reconstructions, and compare longitudinal visits.
          </p>

          {!codeSent ? <form onSubmit={sendCode}>
            <div className="field" style={{ marginBottom: '14px' }}>
              <label className="label" htmlFor="signup-start-email">Email address</label>
              <input id="signup-start-email" type="email" autoComplete="email" className="input" value={email} onChange={event => setEmail(event.target.value)} required />
            </div>
            {formError && <div className="notice notice-error" role="alert">{formError}</div>}
            <button className="btn btn-primary btn-block" disabled={submitting} type="submit">{submitting ? 'Sending…' : 'Send verification code'}</button>
          </form> : <form noValidate onSubmit={handleSubmit}>
            <p className="helper" role="status">If this address is eligible, a code has been sent. Check your inbox and spam folder.</p>
            <div className="field" style={{ marginBottom: '14px' }}>
              <label className="label" htmlFor="signup-code">Email verification code</label>
              <input id="signup-code" className="input" inputMode="numeric" autoComplete="one-time-code" value={code} maxLength={8} onChange={event => setCode(event.target.value)} />
            </div>
            <button type="button" className="btn btn-secondary" disabled={submitting} onClick={sendCode}>Resend code</button>
            <button type="button" className="btn btn-secondary" disabled={submitting} onClick={() => { setCodeSent(false); setCode(''); setFormError('') }}>Change email</button>
            <div className="field" style={{ marginBottom: '14px' }}>
              <label className="label" htmlFor="signup-name">Full name</label>
              <input
                id="signup-name"
                name="fullName"
                type="text"
                autoComplete="name"
                className={`input ${fieldError('fullName') ? 'input-error' : ''}`}
                value={fullName}
                onChange={(e) => { setFullName(e.target.value); setFormError('') }}
                onBlur={() => setTouched(prev => ({ ...prev, fullName: true }))}
                placeholder="e.g. Dr. Elena Santos"
                aria-invalid={Boolean(fieldError('fullName'))}
                aria-describedby={fieldError('fullName') ? 'signup-name-error' : undefined}
              />
              {fieldError('fullName') && (
                <span id="signup-name-error" className="field-error">{fieldError('fullName')}</span>
              )}
            </div>

            <div className="field" style={{ marginBottom: '14px' }}>
              <label className="label" htmlFor="signup-email">Email address</label>
              <input
                id="signup-email"
                name="email"
                type="email"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="email"
                className={`input ${fieldError('email') ? 'input-error' : ''}`}
                value={email}
                readOnly
                onBlur={() => setTouched(prev => ({ ...prev, email: true }))}
                placeholder="name@clinic.ph"
                aria-invalid={Boolean(fieldError('email'))}
                aria-describedby={fieldError('email') ? 'signup-email-error' : undefined}
              />
              {fieldError('email') && (
                <span id="signup-email-error" className="field-error">{fieldError('email')}</span>
              )}
            </div>

            <div className="field" style={{ marginBottom: '12px' }}>
              <label className="label" htmlFor="signup-password">Password</label>
              <div className="password-wrap">
                <input
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  className={`input ${fieldError('password') ? 'input-error' : ''}`}
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setFormError('') }}
                  onBlur={() => setTouched(prev => ({ ...prev, password: true }))}
                  placeholder="Create a strong password"
                  aria-invalid={Boolean(fieldError('password'))}
                  aria-describedby={fieldError('password') ? 'signup-password-error' : 'signup-password-rules'}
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
                <span id="signup-password-error" className="field-error">{fieldError('password')}</span>
              )}
              <div id="signup-password-rules" className="password-checklist" aria-label="Password requirements">
                {checkItems.map(([key, label]) => (
                  <span key={key} className={`check-item ${checks[key] ? 'met' : ''}`}>
                    <Icon name="check" size={12} />
                    {label}
                  </span>
                ))}
              </div>
            </div>

            <div className="field" style={{ marginBottom: '14px' }}>
              <label className="label" htmlFor="signup-confirm">Confirm password</label>
              <div className="password-wrap">
                <input
                  id="signup-confirm"
                  name="confirmPassword"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  className={`input ${fieldError('confirmPassword') ? 'input-error' : ''}`}
                  value={confirmPassword}
                  onChange={(e) => { setConfirmPassword(e.target.value); setFormError('') }}
                  onBlur={() => setTouched(prev => ({ ...prev, confirmPassword: true }))}
                  placeholder="Re-enter your password"
                  aria-invalid={Boolean(fieldError('confirmPassword'))}
                  aria-describedby={fieldError('confirmPassword') ? 'signup-confirm-error' : undefined}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowConfirm(prev => !prev)}
                  aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                >
                  <Icon name={showConfirm ? 'eyeOff' : 'eye'} size={16} />
                </button>
              </div>
              {fieldError('confirmPassword') && (
                <span id="signup-confirm-error" className="field-error">{fieldError('confirmPassword')}</span>
              )}
            </div>

            <div style={{ marginBottom: '18px' }}>
              <label className="checkbox-field" htmlFor="signup-terms">
                <input
                  id="signup-terms"
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => {
                    setAcceptedTerms(e.target.checked)
                    setTouched(prev => ({ ...prev, acceptedTerms: true }))
                  }}
                />
                <span>
                  I understand Wound-Splat is a clinical decision-support tool and not an automated diagnosis system.
                </span>
              </label>
              {fieldError('acceptedTerms') && (
                <span className="field-error" style={{ marginTop: '6px' }}>{fieldError('acceptedTerms')}</span>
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
              <Icon name="shield" size={16} />
              {submitting ? 'Creating account…' : 'Create clinician account'}
            </button>
          </form>}

          <div className="auth-footer-links">
            <p className="helper">
              Already have an account?{' '}
              <Link href="/login" className="auth-inline-link">Sign in</Link>
            </p>
            <p className="helper">
              Patients do not need an account —{' '}
              <Link href="/patient" className="auth-inline-link">open the patient portal with an access code</Link>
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
          <div className="auth-aside-kicker">Structured care workflow</div>
          <h2>Track every wound assessment from capture to review.</h2>
          <p className="auth-aside-copy">
            Built for diabetic foot ulcer documentation with calibrated 3D views, tissue breakdowns, and visit comparisons.
          </p>
        </div>
        <div className="auth-steps">
          {[
            ['01', 'Patients', 'Organized records & upload status'],
            ['02', 'Assessments', 'Queue progress & calibration flags'],
            ['03', 'Longitudinal', 'Compare healing across visits'],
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
