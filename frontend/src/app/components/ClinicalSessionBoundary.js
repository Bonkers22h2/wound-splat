'use client'
import { Fragment, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { authApi } from '@/lib/api'
import { acceptVerifiedSession } from '@/lib/auth'
import { isPatientPortalRoute, shouldRedirectAuthenticatedLogin, watchSession } from '@/lib/sessionGuard.mjs'
import { clinicianData } from '@/lib/sessionData.mjs'

export default function ClinicalSessionBoundary({ children }) {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()
  const isPublic = ['/', '/login', '/signup', '/forgot-password'].includes(pathname) ||
    isPatientPortalRoute(pathname, searchParams.get('returnTo'))
  const [state, setState] = useState({ phase: 'checking', doctor: null })
  const watcher = useRef(null)
  useEffect(() => {
    watcher.current = watchSession(window, authApi.me, next => {
      if (next.phase === 'ready' || next.phase === 'signed-out') acceptVerifiedSession(next.doctor)
      if (next.phase === 'error') clinicianData.setIdentity(null)
      setState(next)
    })
    return () => watcher.current.dispose()
  }, [])
  useEffect(() => {
    if (!isPublic && state.phase === 'signed-out') {
      window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)
    }
  }, [isPublic, state.phase])

  useEffect(() => {
    if (
      pathname === '/login' &&
      shouldRedirectAuthenticatedLogin(state.phase, searchParams.get('loggedOut') === '1')
    ) {
      router.replace('/dashboard')
    }
  }, [pathname, router, searchParams, state.phase])

  if (isPublic) return children
  return <>
    {state.phase !== 'ready' && (
      <div className="empty session-status-fallback" role="status">
        {state.phase === 'error' ? (
          <>
            <p>Session could not be verified.</p>
            <button type="button" className="btn btn-secondary" onClick={() => watcher.current?.check()}>
              Retry
            </button>
          </>
        ) : (
          'Checking your session…'
        )}
      </div>
    )}
    {/* Keep same-account in-progress selections during a focus check, but
        conceal them until verified. A different doctor gets a fresh subtree. */}
    {state.doctor && <div hidden={state.phase !== 'ready'}>
      <Fragment key={state.doctor.id}>{children}</Fragment>
    </div>}
  </>
}
