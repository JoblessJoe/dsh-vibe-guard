/** Copy for the Vibe Guard tab — the only frontend seat. */

export const NS = 'vibeGuard'

export const en: Record<string, string> = {
  'tab.title': 'Vibe Guard',
  'tier.auto': 'auto',
  'tier.ask': 'ask',
  'tier.deny': 'deny',
  'tier.failed': 'The tier could not be changed for this Session.',
  'section.ledger': 'Trust ledger',
  'section.grants': 'Active grants',
  'section.rules': 'Rules',
  'rules.hint': 'only a confirmed call writes one',
  'rule.proposed': 'proposed',
  'rule.confirmed': 'confirmed',
  'empty.rules': 'No rules yet.',
  'section.denyList': 'Secrets deny-list',
  'section.allowlist': 'Network allowlist',
  'section.decisions': 'Decision log',
  'ledger.appendOnly': 'append-only · agent-unwritable',
  'decision.reason': 'reason',
  'decision.provenance': 'provenance',
  'grant.expires': 'expires',
  'grant.never': 'no expiry',
  'grant.source.user': 'user',
  'grant.source.approval': 'approval',
  'revoke': 'revoke',
  'revoked': 'revoked',
  'revoke.failed': 'revoke failed',
  'empty.ledger': 'No decisions recorded yet.',
  'empty.grants': 'No active grants.',
  'empty.denyList': 'Deny-list is empty.',
  'empty.allowlist': 'No domains allowed.',
  'loading': 'Reading the host view…',
  'error': 'The host view is not available for this Session.',
}

export const de: Record<string, string> = {
  'tab.title': 'Vibe Guard',
  'tier.auto': 'auto',
  'tier.ask': 'ask',
  'tier.deny': 'deny',
  'tier.failed': 'Die Ebene konnte für diese Session nicht geändert werden.',
  'section.ledger': 'Trust-Ledger',
  'section.grants': 'Aktive Grants',
  'section.rules': 'Regeln',
  'rules.hint': 'nur ein bestätigter Aufruf schreibt eine',
  'rule.proposed': 'vorgeschlagen',
  'rule.confirmed': 'bestätigt',
  'empty.rules': 'Noch keine Regeln.',
  'section.denyList': 'Secrets-Deny-Liste',
  'section.allowlist': 'Netzwerk-Allowlist',
  'section.decisions': 'Entscheidungslog',
  'ledger.appendOnly': 'append-only · nicht agentenschreibbar',
  'decision.reason': 'Grund',
  'decision.provenance': 'Herkunft',
  'grant.expires': 'läuft ab',
  'grant.never': 'kein Ablauf',
  'grant.source.user': 'user',
  'grant.source.approval': 'approval',
  'revoke': 'widerrufen',
  'revoked': 'widerrufen',
  'revoke.failed': 'Widerruf fehlgeschlagen',
  'empty.ledger': 'Noch keine Entscheidungen.',
  'empty.grants': 'Keine aktiven Grants.',
  'empty.denyList': 'Deny-Liste ist leer.',
  'empty.allowlist': 'Keine Domains erlaubt.',
  'loading': 'Host-View wird gelesen…',
  'error': 'Die Host-View ist für diese Session nicht verfügbar.',
  'classes.count': 'Klassen',
  'session.current': 'aktuelle Ebene',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    vibeGuard: keyof typeof en
  }
}
