'use client'
import { useState } from 'react'
import Link from 'next/link'
import { authApi } from '@/lib/api'
import { getPasswordChecks, validateEmail } from '@/lib/authValidation.mjs'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [sent, setSent] = useState(false)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function send(event) {
    event.preventDefault()
    const invalid = validateEmail(email)
    if (invalid) { setError(invalid); return }
    if (busy) return
    setBusy(true); setError('')
    try { await authApi.recoveryCode(email.trim()); setSent(true) }
    catch (err) { setError(err.message || 'Could not request a code.') }
    finally { setBusy(false) }
  }

  async function reset(event) {
    event.preventDefault()
    const checks = getPasswordChecks(password)
    if (!/^\d{8}$/.test(code)) { setError('Enter the 8-digit code.'); return }
    if (!Object.values(checks).every(Boolean) || password !== confirm) { setError('Use at least 12 characters, with uppercase, lowercase and a number; passwords must match.'); return }
    if (busy) return
    setBusy(true); setError('')
    try { await authApi.recover({ email: email.trim(), code, password }); setPassword(''); setConfirm(''); setDone(true) }
    catch (err) { setError(err.message || 'Could not reset your password.') }
    finally { setBusy(false) }
  }

  return <main className="auth-shell auth-entry"><section className="auth-panel"><div className="auth-form-wrap">
    <Link href="/login" className="auth-back-link">Back to sign in</Link>
    <h1 className="auth-title">Reset your password</h1>
    {done ? <div role="status"><p>Your password has been changed. Sign in again on your devices.</p><Link href="/login">Sign in</Link></div> : <>
      {!sent ? <form onSubmit={send}>
        <label className="label" htmlFor="recovery-email">Email address</label>
        <input id="recovery-email" type="email" autoComplete="email" className="input" value={email} onChange={event => setEmail(event.target.value)} required />
        <button className="btn btn-primary btn-block" disabled={busy} type="submit">{busy ? 'Sending…' : 'Send recovery code'}</button>
      </form> : <>
        <p className="helper" role="status">If an eligible account exists, a code has been sent. Check your inbox and spam folder. Existing accounts must verify their email while signed in before recovery is available.</p>
        <form onSubmit={reset}>
          <label className="label" htmlFor="recovery-code">Code for {email}</label>
          <input id="recovery-code" inputMode="numeric" autoComplete="one-time-code" className="input" value={code} maxLength={8} onChange={event => setCode(event.target.value)} required />
          <label className="label" htmlFor="recovery-password">New password</label>
          <input id="recovery-password" type="password" autoComplete="new-password" className="input" value={password} onChange={event => setPassword(event.target.value)} required />
          <label className="label" htmlFor="recovery-confirm">Confirm password</label>
          <input id="recovery-confirm" type="password" autoComplete="new-password" className="input" value={confirm} onChange={event => setConfirm(event.target.value)} required />
          <p className="helper">At least 12 characters, including uppercase, lowercase and a number.</p>
          <button className="btn btn-primary btn-block" disabled={busy} type="submit">{busy ? 'Saving…' : 'Reset password'}</button>
        </form>
        <button className="btn btn-secondary" disabled={busy} onClick={send}>Resend code</button>
        <button className="btn btn-secondary" disabled={busy} onClick={() => { setSent(false); setCode(''); setError('') }}>Change email</button>
      </>}
      {error && <div role="alert" className="notice notice-error">{error}</div>}
    </>}
  </div></section></main>
}
