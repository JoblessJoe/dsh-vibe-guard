import { useState } from 'react'

/**
 * Revoke one grant or rule at a time. Tracks the fingerprints whose revoke
 * failed, and which one is in flight (C5: a double click used to fire two POSTs).
 */
export function useRevoke(revoke: (fingerprint: string) => Promise<boolean>) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)

  const doRevoke = async (fingerprint: string): Promise<void> => {
    if (busy !== null) return
    setBusy(fingerprint)
    try {
      const ok = await revoke(fingerprint)
      // C5: clear the failure on success — the old `failed` set was never
      // cleared, so a retry that worked still showed "revoke failed".
      setFailed(prev => {
        if (!prev.has(fingerprint)) return prev
        const next = new Set(prev)
        next.delete(fingerprint)
        return next
      })
      if (!ok) setFailed(prev => new Set(prev).add(fingerprint))
    } finally {
      setBusy(null)
    }
  }
  return { failed, busy, doRevoke }
}
