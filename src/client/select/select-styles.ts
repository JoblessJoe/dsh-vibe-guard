

// The host's own trigger styling (PermissionSelect.module.css), as one scoped sheet.
export const CSS = `
.vg-trigger{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:220px;height:28px;padding:0 4px 0 8px;border:none;border-radius:var(--dsw-radius-sm);outline:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:20px;font-weight:500;cursor:pointer}
@media (hover:hover){.vg-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}}
.vg-trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.vg-trigger:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.vg-icon{display:inline-flex;flex:0 0 auto}
.vg-icon svg{width:14px;height:14px}
.vg-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vg-optlabel{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%}
.vg-badge{flex:none;color:var(--dsw-alias-label-tertiary);font-size:8px;line-height:10px;font-weight:500;letter-spacing:.2px}
.vg-chevron{display:inline-flex;flex:0 0 auto;color:var(--dsw-alias-label-caption);transition:transform 120ms ease}
.vg-chevron-open{transform:rotate(180deg)}
@container (max-width:460px){.vg-trigger:has(.vg-icon) .vg-label{display:none}}
`
