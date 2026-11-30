/** Copy for the Vibe Guard tab and the /permission picker. */

export const NS = 'vibeGuard'

export const en: Record<string, string> = {
  'tab.title': 'Vibe Guard',
  'tier.auto': 'auto',
  'tier.ask': 'ask',
  'tier.deny': 'deny',
  'tier.current': 'current',
  'picker.group.tier': 'Outcome tier',
  'picker.group.session': 'Session state',
  'picker.state': 'Trust state',
  'picker.readonly': 'The host exposes no knob for this Session — the picker is read-only.',
  'section.ledger': 'Trust ledger',
  'section.grants': 'Active grants',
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
  'classes.count': 'classes',
  'session.current': 'current tier',
}

export const de: Record<string, string> = {
  'tab.title': 'Vibe Guard',
  'tier.auto': 'auto',
  'tier.ask': 'ask',
  'tier.deny': 'deny',
  'tier.current': 'aktuell',
  'picker.group.tier': 'Entscheidungsebene',
  'picker.group.session': 'Session-Status',
  'picker.state': 'Trust-Status',
  'picker.readonly': 'Der Host stellt keinen Schalter bereit — der Picker ist schreibgeschützt.',
  'section.ledger': 'Trust-Ledger',
  'section.grants': 'Aktive Grants',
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
