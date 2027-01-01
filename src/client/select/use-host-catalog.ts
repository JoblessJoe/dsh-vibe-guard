import { useEffect, useState } from 'react'
import type { HostOption } from './select-types.ts'

/**
 * Load the host's permission catalog once. C4-adjacent: the loader is stable now
 * (one per client apply), but guard against a re-run anyway and never leave the
 * dropdown empty without a trace: a failed load yields an empty list and calls
 * `onLoadFailed`.
 */
export function useHostCatalog(loadCatalog: () => Promise<HostOption[]>, onLoadFailed: () => void): HostOption[] | null {
  const [options, setOptions] = useState<HostOption[] | null>(null)
  useEffect(() => {
    let live = true
    void loadCatalog()
      .then((o) => { if (live) setOptions(o) })
      .catch(() => { if (live) { setOptions([]); onLoadFailed() } })
    return () => { live = false }
  }, [loadCatalog])
  return options
}
