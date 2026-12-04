// A save wins over any history request that started before that save.
export function createHistoryGuard() {
  let revision = 0
  return {
    capture: () => revision,
    invalidate: () => { revision += 1 },
    accepts: captured => captured === revision,
  }
}

// Own the splat before loading starts: dispose() aborts the library's downloads.
export function createSplatOwner(onError = error => console.warn('Splat cleanup failed:', error)) {
  let current = null
  let closed = false
  const release = viewer => {
    if (!viewer) return
    try {
      viewer.removeFromParent?.()
      Promise.resolve(viewer.dispose()).catch(onError)
    } catch (error) { onError(error) }
  }
  return {
    track(viewer) {
      if (closed) { release(viewer); return }
      release(current)
      current = viewer
    },
    discard(viewer) {
      if (current !== viewer) return
      current = null
      release(viewer)
    },
    dispose() {
      closed = true
      const viewer = current
      current = null
      release(viewer)
    },
  }
}
