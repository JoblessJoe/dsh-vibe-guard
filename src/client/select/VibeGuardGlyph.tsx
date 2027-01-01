import type { ReactNode } from 'react'

/** Our shield with </>, 16px like the host glyphs, in the Vibe Guard purples (not currentColor).
 *  C7: gradient ids are per-instance — two rendered instances would otherwise
 *  collide on the same document and the first definition would win. */
export const VibeGuardGlyph = ({ uid }: { uid: string }): ReactNode => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
  <defs>
    <linearGradient id={`vg-s-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#a78bfa"/><stop offset="1" stopColor="#6d28d9"/></linearGradient>
    <linearGradient id={`vg-f-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#a78bfa" stopOpacity=".28"/><stop offset="1" stopColor="#6d28d9" stopOpacity=".1"/></linearGradient>
  </defs>
  <path d="M12 2 4 5v6c0 5 3.4 8.6 8 11 4.6-2.4 8-6 8-11V5l-8-3z" fill={`url(#vg-f-${uid})`} stroke={`url(#vg-s-${uid})`} strokeWidth="1.6" strokeLinejoin="round"/>
  <path d="M8.6 8.8 5.9 11.5l2.7 2.7M15.4 8.8l2.7 2.7-2.7 2.7M13.1 8.2l-2.2 6.6" fill="none" stroke="#7c3aed" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)
