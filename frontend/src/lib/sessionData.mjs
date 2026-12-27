export const RECENT = 30_000
const MAX_AGE = 120_000
const MAX_ENTRIES = 60

export function createSessionData(now = Date.now) {
  let identity = null
  let sessionRevision = 0
  const entries = new Map()

  function peek(key, maxAge = MAX_AGE) {
    const entry = entries.get(key)
    return entry && now() - entry.savedAt < maxAge ? entry.data : undefined
  }

  return {
    setIdentity(next) {
      if (identity === next) return
      identity = next
      sessionRevision++
      entries.clear()
    },
    invalidate(prefix = '') {
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key)
      }
    },
    peek,
    async read(key, load, maxAge = RECENT) {
      if (identity === null) return load()
      const previous = entries.get(key)
      if (previous?.pending) return previous.pending
      const recent = peek(key, maxAge)
      if (recent !== undefined) return recent

      const revision = sessionRevision
      const entry = { ...previous, pending: null }
      const pending = Promise.resolve().then(load).then(data => {
        if (sessionRevision !== revision) {
          throw Object.assign(new Error('The session changed. Reopen this page.'), { status: 403 })
        }
        if (entries.get(key) === entry) {
          entry.data = data
          entry.savedAt = now()
        }
        return data
      }).catch(error => {
        if (entries.get(key) === entry && [401, 403, 404].includes(error.status)) entries.delete(key)
        throw error
      }).finally(() => {
        entry.pending = null
      })
      entry.pending = pending
      entries.delete(key)
      entries.set(key, entry)
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value)
      return pending
    },
  }
}

// Data is held only in this tab and only after a session is verified.
export const clinicianData = createSessionData()
export const patientData = createSessionData()
