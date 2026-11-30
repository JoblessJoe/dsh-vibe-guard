/**
 * Network gating — default-deny, per-session domain allowlist.
 *
 * v0.1 is a POLICY fence on the classifier, not an OS egress proxy: a binary that
 * opens a socket directly is not caught. The design keeps the seam so a host-side
 * HTTP+SOCKS proxy (the srt pattern) can be swapped in later as an interface
 * change, not an agent rewrite.
 *
 * @module dsh-vibe-guard/network
 */

import { normalizeHost } from './classifier.ts'

export interface DomainGrant {
  domain: string
  grantedAt: number
  source: 'user' | 'approval'
}

export class NetworkGate {
  private allowlist = new Map<string, Map<string, DomainGrant>>()

  /** Whether a host is already allowed for this session. */
  allowed(session: string, host: string): boolean {
    return this.allowlist.get(session)?.has(normalizeHost(host)) === true
  }

  /** Record a domain after the first approval. */
  allow(session: string, host: string, source: 'user' | 'approval'): DomainGrant {
    const domain = normalizeHost(host)
    const per = this.allowlist.get(session) ?? new Map<string, DomainGrant>()
    this.allowlist.set(session, per)
    const grant = { domain, grantedAt: Date.now(), source }
    per.set(domain, grant)
    return grant
  }

  /** Revoke a domain for a session. */
  revoke(session: string, domain: string): boolean {
    return this.allowlist.get(session)?.delete(normalizeHost(domain)) === true
  }

  view(session: string): DomainGrant[] {
    return [...(this.allowlist.get(session)?.values() ?? [])]
  }
}

/**
 * The denial text a model should receive. A denial that names the sanctioned
 * alternative measurably improves model behaviour, so the reason and the
 * alternative are returned together.
 */
export function networkDenial(domain: string, alternative: string): string {
  return [
    `network: ${domain} is not on this session's domain allowlist (default-deny).`,
    `Sanctioned alternative: ${alternative}`,
  ].join(' ')
}

/** Alternatives worth offering, keyed by what the call was trying to do. */
export function suggestedAlternative(command: string): string {
  if (/search|google|duckduckgo/i.test(command)) return 'use the dsh web_search tool, then web_fetch a specific result'
  if (/github|raw\.githubusercontent/i.test(command)) return 'use the project-context code search, or ask the user to add github.com to the allowlist'
  return 'ask the user to add this domain to the per-session allowlist, or work from a local copy'
}
