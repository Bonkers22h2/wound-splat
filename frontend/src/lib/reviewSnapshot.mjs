// One request owns all review sections. An edit invalidates in-flight snapshots.
export function createSnapshotLoader(load, onData, onError) {
  let etag = null, revision = 0, active = null, rerun = false, closed = false
  const check = () => {
    if (closed) return Promise.resolve()
    if (active) return active
    active = (async () => {
      do {
        rerun = false
        const captured = revision
        try {
          const result = await load(etag)
          if (closed || captured !== revision) continue
          if (!result.notModified) {
            etag = result.etag
            onData(result.data)
          }
          onError(null)
        } catch (error) {
          if (closed || captured !== revision) continue
          etag = null
          onError(error)
        }
      } while (rerun && !closed)
    })().finally(() => { active = null })
    return active
  }
  return {
    check,
    refresh() { revision++; etag = null; rerun = true; return check() },
    dispose() { closed = true; revision++ },
  }
}
