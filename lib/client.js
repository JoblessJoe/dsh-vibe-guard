// dsh-vibe-guard client bundle (esbuild CJS + __ModuleLoader__ banner). Do not edit.
window.__ModuleLoader__.load({id:"dsh-vibe-guard",factory:Pt=>{
var module={exports:{}},exports=module.exports,require=Pt;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.tsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(index_exports);

// src/client/locales.ts
var NS = "vibeGuard";
var en = {
  "tab.title": "Vibe Guard",
  "mode": "Access mode, current: {name}",
  "close": "Close",
  "preset.readOnly": "Read Only",
  "preset.workspaceWrite": "Workspace Write",
  "preset.fullAccess": "Full access",
  "confirm.title": "Enable Full access?",
  "confirm.description": "Full access reduces confirmation steps and lets the agent perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust the current task.",
  "confirm.acknowledge": "I understand the risks and want to continue",
  "confirm.cancel": "Cancel",
  "confirm.enable": "Enable Full access",
  "auto.label": "Auto review",
  "auto.badge": "EXP",
  "auto.description": "Run without a sandbox after an experimental same-model review of every native tool call and PTC inner call.",
  "auto.confirm.title": "Enable Auto review (experimental)?",
  "auto.confirm.description": "Auto review runs without a sandbox. Before every native tool call and PTC inner call, the same model as the current agent reviews whether to allow it; you approve or reject each call it denies. This feature is experimental, can falsely allow or deny actions, and uses additional tokens.",
  "auto.confirm.acknowledge": "I understand these risks and want to continue",
  "auto.confirm.enable": "Enable Auto review",
  "tier.auto": "auto",
  "tier.ask": "ask",
  "tier.failed": "The tier could not be changed for this Session.",
  "load.failed": "The access presets could not be loaded, or the last change failed.",
  "section.ledger": "Trust ledger",
  "section.grants": "Active grants",
  "section.rules": "Rules",
  "rules.hint": "only a confirmed call writes one",
  "rule.proposed": "proposed",
  "rule.confirmed": "confirmed",
  "empty.rules": "No rules yet.",
  "section.rulesheet": "Rulesheet",
  "rulesheet.hint": "standing rules for the reviewer \xB7 editable",
  "rulesheet.allow": "Allow (standing authorizations)",
  "rulesheet.deny": "Deny (standing refusals)",
  "rulesheet.environment": "Environment (facts about this setup)",
  "rulesheet.placeholder": "one rule per line",
  "rulesheet.save": "save",
  "rulesheet.saved": "saved",
  "rulesheet.failed": "save failed",
  "rulesheet.empty": "No user rules \u2014 the built-in safety floor still applies.",
  "section.denyList": "Secrets deny-list",
  "section.allowlist": "Network allowlist",
  "section.decisions": "Decision log",
  "ledger.appendOnly": "append-only \xB7 agent-unwritable",
  "decision.reason": "reason",
  "decision.provenance": "provenance",
  "grant.expires": "expires",
  "grant.never": "no expiry",
  "grant.source.user": "user",
  "grant.source.approval": "approval",
  "revoke": "revoke",
  "revoke.failed": "revoke failed",
  "empty.ledger": "No decisions recorded yet.",
  "empty.decisions": "No audit entries yet.",
  "showing": "showing {shown} of {total}",
  "empty.grants": "No active grants.",
  "empty.denyList": "Deny-list is empty.",
  "empty.allowlist": "No domains allowed.",
  "loading": "Reading the host view\u2026",
  "error": "The host view is not available for this Session.",
  "persist.title": "Persistent decision log",
  "persist.hint": "from telemetry \xB7 survives restarts \xB7 secrets masked",
  "persist.all": "all",
  "persist.outcome": "outcome",
  "persist.cls": "class",
  "persist.reload": "reload",
  "persist.export": "export JSONL",
  "persist.off": "Telemetry is off \u2014 nothing is stored.",
  "persist.empty": "No stored decisions match.",
  "persist.review": "reviewer saw",
  "persist.failed": "could not load",
  "reviewer.title": "Reviewer status",
  "reviewer.streak": "failures in a row",
  "reviewer.cap": "reviews used",
  "reviewer.tripped": "tripped \u2014 retries in {s}s",
  "reviewer.ok": "available",
  "reviewer.reset": "reset backstop",
  "reviewer.none": "No reviewer is configured.",
  "explain.title": "Why would this be blocked?",
  "explain.hint": "dry run \xB7 nothing is executed or reviewed",
  "explain.placeholder": "paste a command",
  "explain.run": "explain",
  "explain.class": "class",
  "explain.outcome": "outcome",
  "explain.failed": "could not explain",
  "suggest.title": "Suggested rules",
  "suggest.hint": "commands you approved by click \u22653 times",
  "suggest.empty": "No suggestions yet.",
  "suggest.accept": "add allow rule",
  "suggest.times": "{n}\xD7 approved"
};
var de = {
  "tab.title": "Vibe Guard",
  "mode": "Zugriffsmodus, aktuell: {name}",
  "close": "Schlie\xDFen",
  "preset.readOnly": "Nur lesen",
  "preset.workspaceWrite": "Arbeitsbereich schreiben",
  "preset.fullAccess": "Voller Zugriff",
  "confirm.title": "Voller Zugriff aktivieren?",
  "confirm.description": "Voller Zugriff reduziert Best\xE4tigungsschritte und l\xE4sst den Agenten mehr direkt tun, auch sensible Vorg\xE4nge, Datei\xE4nderungen oder externe Befehle. Nur nutzen, wenn du der aktuellen Aufgabe vertraust.",
  "confirm.acknowledge": "Ich verstehe die Risiken und m\xF6chte fortfahren",
  "confirm.cancel": "Abbrechen",
  "confirm.enable": "Voller Zugriff aktivieren",
  "auto.label": "Automatische Pr\xFCfung",
  "auto.badge": "EXP",
  "auto.description": "L\xE4uft ohne Sandbox nach einer experimentellen Pr\xFCfung jedes Tool-Aufrufs durch dasselbe Modell.",
  "auto.confirm.title": "Automatische Pr\xFCfung aktivieren (experimentell)?",
  "auto.confirm.description": "Die automatische Pr\xFCfung l\xE4uft ohne Sandbox. Vor jedem Tool-Aufruf pr\xFCft dasselbe Modell, ob er erlaubt wird; abgelehnte Aufrufe best\xE4tigst oder verwirfst du. Experimentell, kann Aktionen falsch erlauben oder ablehnen und verbraucht zus\xE4tzliche Tokens.",
  "auto.confirm.acknowledge": "Ich verstehe die Risiken und m\xF6chte fortfahren",
  "auto.confirm.enable": "Automatische Pr\xFCfung aktivieren",
  "tier.auto": "auto",
  "tier.ask": "ask",
  "tier.failed": "Die Ebene konnte f\xFCr diese Session nicht ge\xE4ndert werden.",
  "load.failed": "Die Zugriffspresets konnten nicht geladen werden, oder die letzte \xC4nderung ist fehlgeschlagen.",
  "section.ledger": "Trust-Ledger",
  "section.grants": "Aktive Grants",
  "section.rules": "Regeln",
  "rules.hint": "nur ein best\xE4tigter Aufruf schreibt eine",
  "rule.proposed": "vorgeschlagen",
  "rule.confirmed": "best\xE4tigt",
  "empty.rules": "Noch keine Regeln.",
  "section.rulesheet": "Rulesheet",
  "rulesheet.hint": "stehende Regeln f\xFCr den Pr\xFCfer \xB7 editierbar",
  "rulesheet.allow": "Allow (stehende Erlaubnisse)",
  "rulesheet.deny": "Deny (stehende Verbote)",
  "rulesheet.environment": "Environment (Fakten zu diesem Setup)",
  "rulesheet.placeholder": "eine Regel pro Zeile",
  "rulesheet.save": "speichern",
  "rulesheet.saved": "gespeichert",
  "rulesheet.failed": "Speichern fehlgeschlagen",
  "rulesheet.empty": "Keine eigenen Regeln \u2014 die eingebaute Sicherheits-Grundlage gilt weiter.",
  "section.denyList": "Secrets-Deny-Liste",
  "section.allowlist": "Netzwerk-Allowlist",
  "section.decisions": "Entscheidungslog",
  "ledger.appendOnly": "append-only \xB7 nicht agentenschreibbar",
  "decision.reason": "Grund",
  "decision.provenance": "Herkunft",
  "grant.expires": "l\xE4uft ab",
  "grant.never": "kein Ablauf",
  "grant.source.user": "user",
  "grant.source.approval": "approval",
  "revoke": "widerrufen",
  "revoke.failed": "Widerruf fehlgeschlagen",
  "empty.ledger": "Noch keine Entscheidungen.",
  "empty.decisions": "Noch keine Audit-Eintr\xE4ge.",
  "showing": "zeige {shown} von {total}",
  "empty.grants": "Keine aktiven Grants.",
  "empty.denyList": "Deny-Liste ist leer.",
  "empty.allowlist": "Keine Domains erlaubt.",
  "loading": "Host-View wird gelesen\u2026",
  "error": "Die Host-View ist f\xFCr diese Session nicht verf\xFCgbar.",
  "persist.title": "Gespeichertes Entscheidungslog",
  "persist.hint": "aus der Telemetrie \xB7 \xFCbersteht Neustarts \xB7 Secrets maskiert",
  "persist.all": "alle",
  "persist.outcome": "Ergebnis",
  "persist.cls": "Klasse",
  "persist.reload": "neu laden",
  "persist.export": "JSONL exportieren",
  "persist.off": "Telemetrie ist aus \u2014 nichts wird gespeichert.",
  "persist.empty": "Keine passenden gespeicherten Entscheidungen.",
  "persist.review": "Reviewer sah",
  "persist.failed": "konnte nicht geladen werden",
  "reviewer.title": "Reviewer-Status",
  "reviewer.streak": "Fehler in Folge",
  "reviewer.cap": "Reviews verbraucht",
  "reviewer.tripped": "ausgel\xF6st \u2014 neuer Versuch in {s}s",
  "reviewer.ok": "verf\xFCgbar",
  "reviewer.reset": "Backstop zur\xFCcksetzen",
  "reviewer.none": "Kein Reviewer konfiguriert.",
  "explain.title": "Warum w\xFCrde das blockiert?",
  "explain.hint": "Trockenlauf \xB7 nichts wird ausgef\xFChrt oder gepr\xFCft",
  "explain.placeholder": "Befehl einf\xFCgen",
  "explain.run": "erkl\xE4ren",
  "explain.class": "Klasse",
  "explain.outcome": "Ergebnis",
  "explain.failed": "konnte nicht erkl\xE4rt werden",
  "suggest.title": "Regelvorschl\xE4ge",
  "suggest.hint": "Befehle, die du \u22653-mal per Klick genehmigt hast",
  "suggest.empty": "Noch keine Vorschl\xE4ge.",
  "suggest.accept": "Allow-Regel hinzuf\xFCgen",
  "suggest.times": "{n}\xD7 genehmigt"
};

// src/client/select/VibeGuardSelect.tsx
var import_react2 = require("react");
var import_dsh_client_ui_primitives3 = require("@deepseek-ai/dsh-client-ui-primitives");

// src/client/select/select-styles.ts
var CSS = `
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
`;

// src/client/select/menu-constants.ts
var PRESET_KEYS = {
  "read-only": "preset.readOnly",
  "workspace-write": "preset.workspaceWrite",
  "danger-full-access": "preset.fullAccess"
};
var PRESET_EN = {
  "read-only": "Read Only",
  "workspace-write": "Workspace Write",
  "danger-full-access": "Full access"
};
var FULL_ACCESS = "danger-full-access";
var AUTO_REVIEW = "auto";
var TIER_PREFIX = "vg:";
var VG_ID = TIER_PREFIX + "auto";

// src/client/select/preset-labels.ts
function presetLabel(o, t) {
  if (o.value === AUTO_REVIEW) return t("auto.label");
  const key = PRESET_KEYS[o.value];
  if (key !== void 0 && (o.name === o.value || o.name === PRESET_EN[o.value])) return t(key);
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(o.name) ? o.name.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : o.name;
}

// src/client/select/menu-items.tsx
var import_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");

// src/client/select/VibeGuardGlyph.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var VibeGuardGlyph = ({ uid }) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { viewBox: "0 0 24 24", width: "16", height: "16", "aria-hidden": true, children: [
  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("defs", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("linearGradient", { id: `vg-s-${uid}`, x1: "12", y1: "2", x2: "12", y2: "22", gradientUnits: "userSpaceOnUse", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("stop", { offset: "0", stopColor: "#a78bfa" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("stop", { offset: "1", stopColor: "#6d28d9" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("linearGradient", { id: `vg-f-${uid}`, x1: "12", y1: "2", x2: "12", y2: "22", gradientUnits: "userSpaceOnUse", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("stop", { offset: "0", stopColor: "#a78bfa", stopOpacity: ".28" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("stop", { offset: "1", stopColor: "#6d28d9", stopOpacity: ".1" })
    ] })
  ] }),
  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M12 2 4 5v6c0 5 3.4 8.6 8 11 4.6-2.4 8-6 8-11V5l-8-3z", fill: `url(#vg-f-${uid})`, stroke: `url(#vg-s-${uid})`, strokeWidth: "1.6", strokeLinejoin: "round" }),
  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M8.6 8.8 5.9 11.5l2.7 2.7M15.4 8.8l2.7 2.7-2.7 2.7M13.1 8.2l-2.2 6.6", fill: "none", stroke: "#7c3aed", strokeWidth: "1.5", strokeLinecap: "round", strokeLinejoin: "round" })
] });

// src/client/select/menu-items.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var hostGlyphs = /* @__PURE__ */ new Map([
  ["read-only", /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_dsh_client_ui_primitives.PermissionIconReadOnlyRegular, {})],
  ["workspace-write", /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_dsh_client_ui_primitives.PermissionIconWorkspaceWriteRegular, {})],
  [FULL_ACCESS, /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_dsh_client_ui_primitives.PermissionIconFullAccessRegular, {})],
  [AUTO_REVIEW, /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(import_dsh_client_ui_primitives.PermissionIconAutoReviewRegular, {})]
]);
function glyphsFor(uid) {
  const glyphs = new Map(hostGlyphs);
  glyphs.set(VG_ID, /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(VibeGuardGlyph, { uid }));
  return glyphs;
}
function buildMenuItems(options, glyphs, vgLabel, t) {
  return [
    ...options.filter((o) => o.value !== "custom").map((o) => {
      const text = presetLabel(o, t);
      const icon2 = glyphs.get(o.value);
      return {
        id: o.value,
        label: o.value === AUTO_REVIEW ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "vg-optlabel", "aria-label": `${text} ${t("auto.badge")}`, children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "vg-label", children: text }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "vg-badge", children: t("auto.badge") })
        ] }) : text,
        ...icon2 === void 0 ? {} : { icon: icon2 }
      };
    }),
    { id: VG_ID, label: vgLabel, icon: glyphs.get(VG_ID) }
  ];
}

// src/client/select/use-host-catalog.ts
var import_react = require("react");
function useHostCatalog(loadCatalog, onLoadFailed) {
  const [options, setOptions] = (0, import_react.useState)(null);
  (0, import_react.useEffect)(() => {
    let live = true;
    void loadCatalog().then((o) => {
      if (live) setOptions(o);
    }).catch(() => {
      if (live) {
        setOptions([]);
        onLoadFailed();
      }
    });
    return () => {
      live = false;
    };
  }, [loadCatalog]);
  return options;
}

// src/client/select/HostRiskDialog.tsx
var import_dsh_client_ui_primitives2 = require("@deepseek-ai/dsh-client-ui-primitives");
var import_jsx_runtime3 = require("react/jsx-runtime");
function HostRiskDialog({ confirm, acknowledged, locked, onAcknowledgedChange, onCancel, onConfirm, t }) {
  const auto = confirm === AUTO_REVIEW;
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
    import_dsh_client_ui_primitives2.RiskConfirmation,
    {
      open: true,
      title: auto ? t("auto.confirm.title") : t("confirm.title"),
      description: auto ? t("auto.confirm.description") : t("confirm.description"),
      acknowledgeLabel: auto ? t("auto.confirm.acknowledge") : t("confirm.acknowledge"),
      cancelLabel: t("confirm.cancel"),
      closeLabel: t("close"),
      confirmLabel: auto ? t("auto.confirm.enable") : t("confirm.enable"),
      acknowledged,
      disabled: locked,
      onAcknowledgedChange,
      onCancel,
      onConfirm
    }
  );
}

// src/client/select/VibeGuardSelect.tsx
var import_jsx_runtime4 = require("react/jsx-runtime");
function VibeGuardSelect({ locked, loadCatalog, selectHost, setTier, useProjection, useVibeGuard, t }) {
  const selection = useProjection("permissions");
  const view = useVibeGuard((s) => s.view);
  const [open, setOpen] = (0, import_react2.useState)(false);
  const [busy, setBusy] = (0, import_react2.useState)(false);
  const [confirm, setConfirm] = (0, import_react2.useState)(null);
  const [ack, setAck] = (0, import_react2.useState)(false);
  const [failed, setFailed] = (0, import_react2.useState)(null);
  const uid = (0, import_react2.useId)().replace(/[^a-zA-Z0-9_-]/g, "");
  const glyphs = glyphsFor(uid);
  const options = useHostCatalog(loadCatalog, () => setFailed("load"));
  if (selection === void 0 || options === null) return null;
  const hostValue = selection.currentValue;
  const vgOn = (view == null ? void 0 : view.mode) === "auto";
  const vgLabel = t("tab.title");
  const currentValue = vgOn ? VG_ID : hostValue;
  const current = options.find((o) => o.value === hostValue);
  const label = vgOn ? vgLabel : current === void 0 ? hostValue : presetLabel(current, t);
  const items = buildMenuItems(options, glyphs, vgLabel, t);
  const selectedId = currentValue;
  const run = (p) => {
    setBusy(true);
    setFailed(null);
    void p.then((ok) => {
      if (!ok) setFailed("change");
    }).catch(() => setFailed("change")).then(() => setBusy(false));
  };
  const apply2 = (id) => {
    run(id.startsWith(TIER_PREFIX) ? setTier("auto") : selectHost(id).then((hostOk) => hostOk ? setTier("ask") : false));
  };
  const choose = (id) => {
    setOpen(false);
    if (id === selectedId || id === VG_ID && vgOn) return;
    if (id === FULL_ACCESS || id === AUTO_REVIEW) {
      setAck(false);
      setConfirm(id);
      return;
    }
    apply2(id);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(import_jsx_runtime4.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("style", { children: CSS }),
    failed !== null && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { role: "status", style: { fontSize: 11, color: "#e5484d" }, children: t(failed === "load" ? "load.failed" : "tier.failed") }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      import_dsh_client_ui_primitives3.Menu,
      {
        open,
        items,
        selectedId,
        onSelect: choose,
        onClose: () => {
          setOpen(false);
        },
        side: "top",
        portal: true,
        anchor: /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(
          "button",
          {
            type: "button",
            className: "vg-trigger",
            "aria-label": t("mode", { name: label }),
            disabled: locked || busy,
            onClick: () => {
              setOpen(!open);
            },
            children: [
              glyphs.get(currentValue) !== void 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "vg-icon", "aria-hidden": true, children: glyphs.get(currentValue) }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "vg-label", children: label }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: open ? "vg-chevron vg-chevron-open" : "vg-chevron", "aria-hidden": true, children: /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(import_dsh_client_ui_primitives3.IconChevronDownOutlineRegular, {}) })
            ]
          }
        )
      }
    ),
    confirm !== null && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      HostRiskDialog,
      {
        confirm,
        acknowledged: ack,
        locked,
        onAcknowledgedChange: setAck,
        onCancel: () => {
          setConfirm(null);
        },
        onConfirm: () => {
          const id = confirm;
          setConfirm(null);
          apply2(id);
        },
        t
      }
    )
  ] });
}

// src/client/tab/tab-styles.ts
var S = {
  page: { display: "flex", flexDirection: "column", gap: 12, padding: 12 },
  head: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  tierRow: { display: "flex", gap: 6 },
  tierBtn: {
    fontSize: 12,
    fontWeight: 600,
    padding: "4px 10px",
    borderRadius: 8,
    cursor: "pointer",
    border: "1px solid var(--color-border, #444)",
    background: "var(--color-surface, #1e1e1e)",
    color: "var(--color-text, inherit)"
  },
  tierActive: {
    fontSize: 12,
    fontWeight: 600,
    padding: "4px 10px",
    borderRadius: 8,
    cursor: "pointer",
    border: "1px solid var(--color-accent, #7c3aed)",
    background: "var(--color-accent-soft, rgba(124,58,237,0.15))",
    color: "var(--color-accent, #7c3aed)"
  },
  title: { fontSize: 13, fontWeight: 600 },
  h2: { fontSize: 13, fontWeight: 600, margin: 0 },
  section: {
    border: "1px solid var(--color-border, #333)",
    borderRadius: 10,
    padding: 12,
    display: "flex",
    flexDirection: "column",
    gap: 8,
    background: "var(--color-surface, #1e1e1e)"
  },
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 },
  line: { display: "flex", alignItems: "center", gap: 8, fontSize: 12, flexWrap: "wrap" },
  outcome: {
    fontSize: 11,
    fontWeight: 600,
    textTransform: "uppercase",
    letterSpacing: "0.04em",
    padding: "2px 6px",
    borderRadius: 6,
    border: "1px solid var(--color-border, #444)"
  },
  command: { flex: 1, minWidth: 160 },
  code: { fontFamily: "var(--font-mono, monospace)", fontSize: 12 },
  meta: { fontSize: 12, color: "var(--color-text-secondary, #999)" },
  muted: { margin: 0, fontSize: 12, color: "var(--color-text-secondary, #999)" },
  hint: { fontWeight: 400, color: "var(--color-text-secondary, #999)" },
  dangerBtn: {
    background: "transparent",
    color: "#e5484d",
    border: "1px solid rgba(229,72,77,0.4)",
    borderRadius: 6,
    padding: "4px 10px",
    cursor: "pointer",
    fontSize: 12
  },
  errText: { color: "#e5484d", fontSize: 12 },
  rsBlock: { display: "flex", flexDirection: "column", gap: 4 },
  rsLabel: { fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary, #999)" },
  rsArea: {
    width: "100%",
    boxSizing: "border-box",
    resize: "vertical",
    fontSize: 12,
    fontFamily: "var(--font-mono, monospace)",
    padding: 6,
    borderRadius: 6,
    border: "1px solid var(--color-border, #444)",
    background: "transparent",
    color: "var(--color-text, inherit)"
  },
  saveBtn: {
    background: "transparent",
    color: "var(--color-text, inherit)",
    border: "1px solid var(--color-border, #444)",
    borderRadius: 6,
    padding: "4px 10px",
    cursor: "pointer",
    fontSize: 12
  }
};

// src/client/tab/formatting.ts
var TIER_ORDER = ["auto", "ask"];
var LIST_LIMIT = 40;
function fmtTime(at) {
  return new Date(at).toLocaleString();
}
function expiryOf(g, t) {
  if (g.expiresAt === null) return t("grant.never");
  return `${t("grant.expires")} ${fmtTime(g.expiresAt)}`;
}

// src/client/tab/use-revoke.ts
var import_react3 = require("react");
function useRevoke(revoke) {
  const [failed, setFailed] = (0, import_react3.useState)(/* @__PURE__ */ new Set());
  const [busy, setBusy] = (0, import_react3.useState)(null);
  const doRevoke = async (fingerprint) => {
    if (busy !== null) return;
    setBusy(fingerprint);
    try {
      const ok = await revoke(fingerprint);
      setFailed((prev) => {
        if (!prev.has(fingerprint)) return prev;
        const next = new Set(prev);
        next.delete(fingerprint);
        return next;
      });
      if (!ok) setFailed((prev) => new Set(prev).add(fingerprint));
    } finally {
      setBusy(null);
    }
  };
  return { failed, busy, doRevoke };
}

// src/client/tab/Section.tsx
var import_jsx_runtime5 = require("react/jsx-runtime");
function Section({ title, hint, children }) {
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("section", { style: S.section, children: [
    /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("h2", { style: S.h2, children: [
      title,
      hint ? /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { style: S.hint, children: [
        " \xB7 ",
        hint
      ] }) : null
    ] }),
    children
  ] });
}

// src/client/tab/DecisionLine.tsx
var import_jsx_runtime6 = require("react/jsx-runtime");
function DecisionLine({ e, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { style: S.outcome, children: e.outcome }),
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { style: S.command, children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("code", { style: S.code, children: e.tool }),
      " ",
      e.command
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { style: S.meta, children: [
      t("decision.reason"),
      ": ",
      e.reason,
      " \xB7 ",
      t("decision.provenance"),
      ": ",
      e.provenance
    ] })
  ] });
}

// src/client/tab/LedgerSection.tsx
var import_jsx_runtime7 = require("react/jsx-runtime");
function LedgerSection({ view, liveGrantCount, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(Section, { title: t("section.ledger"), hint: t("ledger.appendOnly"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("p", { style: S.meta, children: [
      view.ledger.length,
      " ",
      t("section.ledger").toLowerCase(),
      " \xB7 ",
      liveGrantCount,
      " ",
      t("section.grants").toLowerCase(),
      " \xB7 ",
      view.networkAllowlist.length,
      " ",
      t("section.allowlist").toLowerCase()
    ] }),
    view.ledger.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("p", { style: S.muted, children: t("empty.ledger") }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("ul", { style: S.list, children: view.ledger.slice(0, LIST_LIMIT).map((e) => /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(DecisionLine, { e, t }, e.id)) }),
    view.ledger.length > LIST_LIMIT && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("p", { style: S.muted, children: t("showing", { shown: String(LIST_LIMIT), total: String(view.ledger.length) }) })
  ] });
}

// src/client/tab/GrantsSection.tsx
var import_jsx_runtime8 = require("react/jsx-runtime");
function GrantsSection({ live, busy, failed, onRevoke, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(Section, { title: t("section.grants"), children: live.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("p", { style: S.muted, children: t("empty.grants") }) : /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("ul", { style: S.list, children: live.map((g) => /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("span", { style: S.command, children: [
      /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("code", { style: S.code, children: g.fingerprint }),
      " ",
      g.scope
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("span", { style: S.meta, children: [
      expiryOf(g, t),
      " \xB7 ",
      g.source === "user" ? t("grant.source.user") : t("grant.source.approval")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("button", { type: "button", style: S.dangerBtn, "aria-label": `${t("revoke")} ${g.fingerprint}`, disabled: busy !== null, onClick: () => {
      onRevoke(g.fingerprint);
    }, children: t("revoke") }),
    failed.has(g.fingerprint) ? /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { style: S.errText, children: t("revoke.failed") }) : null
  ] }, g.fingerprint)) }) });
}

// src/client/tab/RulesSection.tsx
var import_jsx_runtime9 = require("react/jsx-runtime");
function RulesSection({ rules, busy, failed, onRevoke, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Section, { title: t("section.rules"), hint: t("rules.hint"), children: rules.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("p", { style: S.muted, children: t("empty.rules") }) : /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("ul", { style: S.list, children: rules.map((r) => /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("span", { style: S.outcome, children: r.confirmed ? t("rule.confirmed") : t("rule.proposed") }),
    /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("span", { style: S.command, children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("code", { style: S.code, children: r.effect }),
      " ",
      r.text,
      r.target !== null ? /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("span", { style: S.meta, children: [
        " \xB7 ",
        r.target
      ] }) : null
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("span", { style: S.meta, children: [
      r.scope,
      " \xB7 ",
      t("decision.provenance"),
      ": ",
      r.provenance,
      r.expiresAt !== null ? ` \xB7 ${t("grant.expires")} ${fmtTime(r.expiresAt)}` : ` \xB7 ${t("grant.never")}`
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("button", { type: "button", style: S.dangerBtn, "aria-label": `${t("revoke")} ${r.text}`, disabled: busy !== null, onClick: () => {
      onRevoke(r.id);
    }, children: t("revoke") }),
    failed.has(r.id) ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("span", { style: S.errText, children: t("revoke.failed") }) : null
  ] }, r.id)) }) });
}

// src/client/tab/RulesheetSection.tsx
var import_react4 = require("react");
var import_jsx_runtime10 = require("react/jsx-runtime");
var SECTIONS = [
  { key: "allow", label: "rulesheet.allow" },
  { key: "deny", label: "rulesheet.deny" },
  { key: "environment", label: "rulesheet.environment" }
];
function RulesheetSection({ saved, saveRulesheet, t }) {
  const [draft, setDraft] = (0, import_react4.useState)({
    allow: saved.allow.join("\n"),
    deny: saved.deny.join("\n"),
    environment: saved.environment.join("\n")
  });
  const [status, setStatus] = (0, import_react4.useState)("idle");
  const parse = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const onSave = async () => {
    if (status === "saving") return;
    setStatus("saving");
    const ok = await saveRulesheet({
      allow: parse(draft.allow),
      deny: parse(draft.deny),
      environment: parse(draft.environment)
    });
    setStatus(ok ? "saved" : "failed");
  };
  const isEmpty = saved.allow.length === 0 && saved.deny.length === 0 && saved.environment.length === 0;
  return /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)(Section, { title: t("section.rulesheet"), hint: t("rulesheet.hint"), children: [
    isEmpty && /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("p", { style: S.muted, children: t("rulesheet.empty") }),
    SECTIONS.map(({ key, label }) => /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("div", { style: S.rsBlock, children: [
      /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("label", { style: S.rsLabel, htmlFor: `vibe-rulesheet-${key}`, children: t(label) }),
      /* @__PURE__ */ (0, import_jsx_runtime10.jsx)(
        "textarea",
        {
          id: `vibe-rulesheet-${key}`,
          style: S.rsArea,
          rows: 3,
          placeholder: t("rulesheet.placeholder"),
          value: draft[key],
          onChange: (e) => {
            setDraft((d) => ({ ...d, [key]: e.target.value }));
            setStatus("idle");
          }
        }
      )
    ] }, key)),
    /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("div", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("button", { type: "button", style: S.saveBtn, disabled: status === "saving", onClick: () => {
        void onSave();
      }, children: t("rulesheet.save") }),
      status === "saved" && /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("span", { style: S.meta, children: t("rulesheet.saved") }),
      status === "failed" && /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("span", { style: S.errText, children: t("rulesheet.failed") })
    ] })
  ] });
}

// src/client/tab/DenyListSection.tsx
var import_jsx_runtime11 = require("react/jsx-runtime");
function DenyListSection({ denyList, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime11.jsx)(Section, { title: t("section.denyList"), children: denyList.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("p", { style: S.muted, children: t("empty.denyList") }) : /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("ul", { style: S.list, children: denyList.map((d) => /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("li", { style: S.line, children: /* @__PURE__ */ (0, import_jsx_runtime11.jsx)("code", { style: S.code, children: d }) }, d)) }) });
}

// src/client/tab/NetworkAllowlistSection.tsx
var import_jsx_runtime12 = require("react/jsx-runtime");
function NetworkAllowlistSection({ allowlist, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime12.jsx)(Section, { title: t("section.allowlist"), children: allowlist.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("p", { style: S.muted, children: t("empty.allowlist") }) : /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("ul", { style: S.list, children: allowlist.map((a) => /* @__PURE__ */ (0, import_jsx_runtime12.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime12.jsx)("code", { style: S.code, children: a.domain }),
    /* @__PURE__ */ (0, import_jsx_runtime12.jsxs)("span", { style: S.meta, children: [
      fmtTime(a.grantedAt),
      " \xB7 ",
      a.source === "user" ? t("grant.source.user") : t("grant.source.approval")
    ] })
  ] }, a.domain)) }) });
}

// src/client/tab/ReviewerCard.tsx
var import_react5 = require("react");
var import_jsx_runtime13 = require("react/jsx-runtime");
function ReviewerCard({ host, t }) {
  const [r, setR] = (0, import_react5.useState)(void 0);
  const load = () => {
    host.get(`reviewer?session=${encodeURIComponent(host.session)}`).then((b) => setR(b.reviewer)).catch(() => setR(null));
  };
  (0, import_react5.useEffect)(load, [host.session]);
  const reset = () => {
    host.post("reviewer/reset", { session: host.session }).then((b) => {
      var _a;
      return setR((_a = b.reviewer) != null ? _a : r);
    }).catch(() => {
    });
  };
  return /* @__PURE__ */ (0, import_jsx_runtime13.jsx)(Section, { title: t("reviewer.title"), children: !r ? /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("p", { style: S.muted, children: t("reviewer.none") }) : /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("div", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime13.jsxs)("span", { style: S.meta, children: [
      r.failures,
      "/",
      r.maxFailures,
      " ",
      t("reviewer.streak"),
      " \xB7 ",
      r.used,
      "/",
      r.cap,
      " ",
      t("reviewer.cap"),
      " \xB7 ",
      r.tripped ? t("reviewer.tripped", { s: String(Math.ceil(r.halfOpenInMs / 1e3)) }) : t("reviewer.ok")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime13.jsx)("button", { type: "button", style: S.dangerBtn, onClick: reset, children: t("reviewer.reset") })
  ] }) });
}

// src/client/tab/Explain.tsx
var import_react6 = require("react");
var import_jsx_runtime14 = require("react/jsx-runtime");
function Explain({ host, t }) {
  const [cmd, setCmd] = (0, import_react6.useState)("");
  const [res, setRes] = (0, import_react6.useState)(null);
  const [failed, setFailed] = (0, import_react6.useState)(false);
  const run = () => {
    setFailed(false);
    host.post("explain", { command: cmd, session: host.session }).then((b) => {
      if (b.ok) setRes(b);
      else {
        setRes(null);
        setFailed(true);
      }
    }).catch(() => setFailed(true));
  };
  return /* @__PURE__ */ (0, import_jsx_runtime14.jsxs)(Section, { title: t("explain.title"), hint: t("explain.hint"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("textarea", { style: S.rsArea, rows: 2, placeholder: t("explain.placeholder"), value: cmd, onChange: (e) => setCmd(e.target.value) }),
    /* @__PURE__ */ (0, import_jsx_runtime14.jsxs)("div", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("button", { type: "button", style: S.saveBtn, disabled: cmd.trim() === "", onClick: run, children: t("explain.run") }),
      failed && /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("span", { style: S.errText, children: t("explain.failed") })
    ] }),
    res && /* @__PURE__ */ (0, import_jsx_runtime14.jsxs)("p", { style: S.meta, children: [
      t("explain.class"),
      ": ",
      /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("code", { style: S.code, children: res.cls }),
      " \xB7 ",
      t("explain.outcome"),
      ": ",
      /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("span", { style: S.outcome, children: res.mode }),
      " \xB7 ",
      t("decision.provenance"),
      ": ",
      res.provenance,
      /* @__PURE__ */ (0, import_jsx_runtime14.jsx)("br", {}),
      res.reason
    ] })
  ] });
}

// src/client/tab/Suggestions.tsx
var import_react7 = require("react");
var import_jsx_runtime15 = require("react/jsx-runtime");
function Suggestions({ host, t }) {
  const [list, setList] = (0, import_react7.useState)([]);
  const load = () => {
    host.get("suggestions").then((b) => {
      var _a;
      return setList((_a = b.suggestions) != null ? _a : []);
    }).catch(() => setList([]));
  };
  (0, import_react7.useEffect)(load, [host.session]);
  const accept = (fingerprint) => {
    host.post("suggestions/accept", { fingerprint }).then(load).catch(() => {
    });
  };
  return /* @__PURE__ */ (0, import_jsx_runtime15.jsx)(Section, { title: t("suggest.title"), hint: t("suggest.hint"), children: list.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("p", { style: S.muted, children: t("suggest.empty") }) : /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("ul", { style: S.list, children: list.map((s) => /* @__PURE__ */ (0, import_jsx_runtime15.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime15.jsxs)("span", { style: S.command, children: [
      /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("code", { style: S.code, children: s.command }),
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("span", { style: S.meta, children: t("suggest.times", { n: String(s.n) }) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime15.jsx)("button", { type: "button", style: S.saveBtn, onClick: () => accept(s.fingerprint), children: t("suggest.accept") })
  ] }, s.fingerprint)) }) });
}

// src/client/tab/PersistedLog.tsx
var import_react8 = require("react");
var import_jsx_runtime16 = require("react/jsx-runtime");
var OUTCOMES = ["auto", "ask", "deny"];
function PersistedLog({ host, t }) {
  const [outcome, setOutcome] = (0, import_react8.useState)("");
  const [cls, setCls] = (0, import_react8.useState)("");
  const [rows, setRows] = (0, import_react8.useState)(null);
  const [state, setState] = (0, import_react8.useState)("idle");
  const [open, setOpen] = (0, import_react8.useState)(null);
  const qs = (extra = "") => `decisions?persisted=1&session=${encodeURIComponent(host.session)}${outcome ? `&outcome=${outcome}` : ""}${cls ? `&cls=${encodeURIComponent(cls)}` : ""}${extra}`;
  const load = () => {
    host.get(qs("&limit=100&review=1")).then((b) => {
      var _a;
      setRows((_a = b.decisions) != null ? _a : []);
      setState(b.telemetry === false ? "off" : "idle");
    }).catch(() => setState("failed"));
  };
  (0, import_react8.useEffect)(load, [host.session, outcome, cls]);
  return /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)(Section, { title: t("persist.title"), hint: t("persist.hint"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("div", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("select", { "aria-label": t("persist.outcome"), value: outcome, onChange: (e) => setOutcome(e.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("option", { value: "", children: [
          t("persist.outcome"),
          ": ",
          t("persist.all")
        ] }),
        OUTCOMES.map((o) => /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("option", { value: o, children: o }, o))
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("input", { "aria-label": t("persist.cls"), placeholder: t("persist.cls"), value: cls, onChange: (e) => setCls(e.target.value), style: S.rsArea, size: 10 }),
      /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("button", { type: "button", style: S.saveBtn, onClick: load, children: t("persist.reload") }),
      /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("a", { style: S.meta, href: host.url(qs("&format=jsonl&limit=5000")), download: true, children: t("persist.export") })
    ] }),
    state === "failed" && /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("span", { style: S.errText, children: t("persist.failed") }),
    state === "off" && /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("p", { style: S.muted, children: t("persist.off") }),
    rows !== null && rows.length === 0 && state === "idle" && /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("p", { style: S.muted, children: t("persist.empty") }),
    /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("ul", { style: S.list, children: (rows != null ? rows : []).map((r) => {
      var _a, _b, _c, _d;
      return /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("li", { style: S.line, children: [
        /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("button", { type: "button", style: S.saveBtn, "aria-expanded": open === r.id, onClick: () => setOpen(open === r.id ? null : r.id), children: [
          /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("span", { style: S.outcome, children: r.outcome }),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("code", { style: S.code, children: r.cls }),
          " ",
          fmtTime(r.at)
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("span", { style: S.command, children: /* @__PURE__ */ (0, import_jsx_runtime16.jsx)("code", { style: S.code, children: open === r.id ? r.command : String((_a = r.command) != null ? _a : "").slice(0, 80) }) }),
        open === r.id && /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("span", { style: S.meta, children: [
          t("decision.reason"),
          ": ",
          r.reason,
          " \xB7 ",
          t("decision.provenance"),
          ": ",
          r.provenance,
          r.review ? /* @__PURE__ */ (0, import_jsx_runtime16.jsxs)("pre", { style: S.code, children: [
            t("persist.review"),
            ":",
            "\n",
            String((_c = (_b = r.review.prompt) != null ? _b : r.review.error) != null ? _c : ""),
            "\n\u2192 ",
            String((_d = r.review.answer) != null ? _d : "")
          ] }) : null
        ] })
      ] }, r.id);
    }) })
  ] });
}

// src/client/tab/VibeGuardTools.tsx
var import_jsx_runtime17 = require("react/jsx-runtime");
function VibeGuardTools({ host, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime17.jsxs)(import_jsx_runtime17.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime17.jsx)(ReviewerCard, { host, t }),
    /* @__PURE__ */ (0, import_jsx_runtime17.jsx)(Explain, { host, t }),
    /* @__PURE__ */ (0, import_jsx_runtime17.jsx)(Suggestions, { host, t }),
    /* @__PURE__ */ (0, import_jsx_runtime17.jsx)(PersistedLog, { host, t })
  ] });
}

// src/client/tab/DecisionsSection.tsx
var import_jsx_runtime18 = require("react/jsx-runtime");
function DecisionsSection({ decisions, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime18.jsxs)(Section, { title: t("section.decisions"), children: [
    decisions.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime18.jsx)("p", { style: S.muted, children: t("empty.decisions") }) : /* @__PURE__ */ (0, import_jsx_runtime18.jsx)("ul", { style: S.list, children: decisions.slice(0, LIST_LIMIT).map((e) => /* @__PURE__ */ (0, import_jsx_runtime18.jsx)(DecisionLine, { e, t }, e.id)) }),
    decisions.length > LIST_LIMIT && /* @__PURE__ */ (0, import_jsx_runtime18.jsx)("p", { style: S.muted, children: t("showing", { shown: String(LIST_LIMIT), total: String(decisions.length) }) })
  ] });
}

// src/client/tab/VibeGuardTab.tsx
var import_jsx_runtime19 = require("react/jsx-runtime");
function countClassTiers(view) {
  var _a;
  const counts = {};
  for (const tier of TIER_ORDER) counts[tier] = 0;
  for (const tier of Object.values(view.classes)) counts[tier] = ((_a = counts[tier]) != null ? _a : 0) + 1;
  return counts;
}
function VibeGuardTab({ useVibeGuard, revoke, saveRulesheet, host, t }) {
  var _a;
  const state = useVibeGuard((s) => s);
  const view = state.view;
  const { failed, busy, doRevoke } = useRevoke(revoke);
  if (state.error !== null) return /* @__PURE__ */ (0, import_jsx_runtime19.jsx)("p", { style: S.muted, children: state.error });
  if (view === null) return /* @__PURE__ */ (0, import_jsx_runtime19.jsx)("p", { style: S.muted, children: t("loading") });
  const counts = countClassTiers(view);
  const live = view.grants.filter((g) => g.expiresAt === null || g.expiresAt > Date.now());
  const onRevoke = (fingerprint) => {
    void doRevoke(fingerprint);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime19.jsxs)("div", { style: S.page, children: [
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)("div", { style: S.head, children: /* @__PURE__ */ (0, import_jsx_runtime19.jsx)("span", { style: S.meta, children: TIER_ORDER.map((k) => {
      var _a2;
      return `${(_a2 = counts[k]) != null ? _a2 : 0} ${k}`;
    }).join(" \xB7 ") }) }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(LedgerSection, { view, liveGrantCount: live.length, t }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(GrantsSection, { live, busy, failed, onRevoke, t }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(RulesSection, { rules: view.rules, busy, failed, onRevoke, t }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(
      RulesheetSection,
      {
        saved: (_a = view.rulesheet) != null ? _a : { allow: [], deny: [], environment: [] },
        saveRulesheet,
        t
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(DenyListSection, { denyList: view.denyList, t }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(NetworkAllowlistSection, { allowlist: view.networkAllowlist, t }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(VibeGuardTools, { host, t }),
    /* @__PURE__ */ (0, import_jsx_runtime19.jsx)(DecisionsSection, { decisions: view.decisions, t })
  ] });
}

// src/client/tab/VibeGuardTitle.tsx
var import_jsx_runtime20 = require("react/jsx-runtime");
function VibeGuardTitle({ t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime20.jsx)("span", { style: S.title, children: t("tab.title") });
}

// src/client/session-stores.ts
var import_dsh_client_store = require("@deepseek-ai/dsh-client-store");

// src/client/host-api.ts
var api = (p) => "/api/dsh-vibe-guard/" + p;
async function getJson(path) {
  const res = await fetch(api(path), { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.json();
}
async function postJson(path, body) {
  const res = await fetch(api(path), {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`POST ${path}: HTTP ${res.status}`);
  return res.json();
}

// src/client/session-stores.ts
var stores = /* @__PURE__ */ new Map();
var TOUCH_WINDOW_MS = 10 * 60 * 1e3;
var lastTouched = /* @__PURE__ */ new Map();
function touch(sessionId) {
  lastTouched.set(sessionId, Date.now());
}
function recentlyTouched(sessionId) {
  const at = lastTouched.get(sessionId);
  return at !== void 0 && Date.now() - at <= TOUCH_WINDOW_MS;
}
function isView(x) {
  return typeof x === "object" && x !== null && typeof x.mode === "string" && typeof x.classes === "object" && Array.isArray(x.ledger);
}
async function viewOf(sessionId) {
  var _a;
  try {
    const body = await getJson(`state?session=${encodeURIComponent(sessionId)}`);
    const view = (_a = body == null ? void 0 : body.view) != null ? _a : body;
    return isView(view) ? view : null;
  } catch {
    return null;
  }
}
async function refresh(sessionId, t) {
  const store = stores.get(sessionId);
  if (store === void 0) return;
  const view = await viewOf(sessionId);
  store.set(view === null ? { view: null, error: t("error") } : { view, error: null });
}
function storeFor(sessionId, t) {
  touch(sessionId);
  let store = stores.get(sessionId);
  if (store === void 0) {
    store = (0, import_dsh_client_store.createSnapshotStore)({ view: null, error: null });
    stores.set(sessionId, store);
    void refresh(sessionId, t);
  }
  return store;
}
function refreshAllStores(t) {
  for (const sessionId of stores.keys()) void refresh(sessionId, t);
}
function refreshRecentlyTouchedStores(t) {
  for (const sessionId of stores.keys()) {
    if (!recentlyTouched(sessionId)) continue;
    void refresh(sessionId, t);
  }
}
function clearStores() {
  stores.clear();
  lastTouched.clear();
}

// src/client/tab-injection.ts
async function postThenRefresh(sessionId, t, path, body) {
  try {
    const reply = await postJson(path, body);
    if ((reply == null ? void 0 : reply.ok) === true) await refresh(sessionId, t);
    return (reply == null ? void 0 : reply.ok) === true;
  } catch {
    return false;
  }
}
function tabInjectFor(sessionId, t) {
  return {
    hooks: { vibeGuard: storeFor(sessionId, t) },
    host: { session: sessionId, get: getJson, post: postJson, url: api },
    revoke: (fingerprint) => postThenRefresh(sessionId, t, "revoke", { session: sessionId, fingerprint }),
    setTier: (tier) => postThenRefresh(sessionId, t, "tier", { session: sessionId, tier }),
    // The editable rulesheet: POST replaces all stored user sections; a non-2xx
    // (sanitization reject) resolves to false, never throws.
    saveRulesheet: (next) => postThenRefresh(sessionId, t, "rulesheet", next)
  };
}

// node_modules/dsh-update-kit/src/api.js
function createApi(getManager, newId = () => globalThis.crypto.randomUUID()) {
  return {
    /** Newest stable update for `name`: { installed, registry, target, blocked } or null when none/not updatable. */
    async latest(name2) {
      var _a;
      const manager = getManager();
      if (!manager) return null;
      const answer = await manager.listVersions(name2, {});
      if (!answer.ok || answer.value.status !== "listed") return null;
      const { installed, registry, versions } = answer.value;
      const stable = versions.filter((v) => !v.prerelease && v.bundle && !v.deprecated);
      if (stable.length === 0) return null;
      const usable = stable.find((v) => !v.incompatible);
      return { installed, registry, target: (_a = usable == null ? void 0 : usable.version) != null ? _a : null, newest: stable[0].version, blocked: usable === void 0 };
    },
    /** Install `version` over the installed copy. Resolves { ok, restart, message }; never throws. */
    async update(name2, version, registry) {
      var _a;
      const manager = getManager();
      if (!manager) return { ok: false, message: "dsh is not ready, reload and try again" };
      try {
        const answer = await manager.updateBundle(name2, version, { registry, requestId: newId() });
        if (!answer.ok) return { ok: false, message: answer.error.message };
        const { step, result } = answer.value;
        const failed = result.application === "failed" || result.application === "cancelled";
        if (step !== "install" || failed) return { ok: false, message: `Update ${(_a = result.application) != null ? _a : "failed"} (${step})` };
        return { ok: true, restart: result.application === "restart-required" };
      } catch (e) {
        return { ok: false, message: `Update failed (${e.message})` };
      }
    }
  };
}

// node_modules/dsh-update-kit/src/css.js
var STYLE_ID = "dsk2-style";
var CSS2 = `
.dsk2-root { --dsk2-line: color-mix(in srgb, var(--dsw-alias-label-primary, #888) 12%, transparent);
  position: fixed; right: 16px; bottom: 16px; z-index: 9999;
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
.dsk2-pill { display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px 7px 10px; border-radius: 999px; font: inherit; font-size: 12.5px; font-weight: 550;
  color: var(--dsw-alias-label-primary, #111); background: var(--dsw-alias-bg-base, #fff); border: 1px solid var(--dsk2-line); cursor: pointer;
  box-shadow: 0 6px 20px rgba(0,0,0,.16); transition: background 120ms ease; }
.dsk2-pill:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); }
.dsk2-pill:focus-visible { outline: 2px solid var(--dsw-alias-label-secondary, #666); outline-offset: 2px; }
.dsk2-card { box-sizing: border-box; width: 348px; max-width: calc(100vw - 32px);
  max-height: min(60vh, 520px); overflow: auto; padding: 6px; border-radius: 16px; font: 13px/1.4 inherit; font-family: inherit;
  color: var(--dsw-alias-label-primary, #111); background: var(--dsw-alias-bg-base, #fff);
  border: 1px solid var(--dsk2-line); box-shadow: 0 12px 40px rgba(0,0,0,.22), 0 2px 8px rgba(0,0,0,.08);
  }
.dsk2-enter { animation: dsk2-in 220ms cubic-bezier(.2,.8,.2,1); }
@keyframes dsk2-in { from { opacity: 0; transform: translateY(8px) scale(.98); } }
@media (prefers-reduced-motion: reduce) { .dsk2-enter, .dsk2-spin, .dsk2-bar::after { animation: none !important; } }
.dsk2-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px 6px; font-weight: 600; font-size: 13px; }
.dsk2-head svg { flex: none; color: var(--dsw-alias-label-secondary, #666); }
.dsk2-count { margin-left: auto; min-width: 18px; padding: 0 6px; border-radius: 9px; text-align: center; font-size: 11.5px; font-weight: 600;
  background: var(--dsw-alias-bg-skeleton, rgba(127,127,127,.15)); color: var(--dsw-alias-label-secondary, #666); }
.dsk2-close { margin-left: 4px; padding: 4px 6px; }
.dsk2-summary { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 2px 10px 10px; min-height: 28px; }
.dsk2-summary .dsk2-note { white-space: normal; }
.dsk2-list { border-top: 1px solid var(--dsk2-line); }
.dsk2-foot { display: flex; justify-content: center; padding: 6px 0 2px; border-top: 1px solid var(--dsk2-line); }
.dsk2-row { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 12px; }
.dsk2-row + .dsk2-row { border-top: 1px solid var(--dsk2-line); border-radius: 0; }
.dsk2-main { display: flex; align-items: center; gap: 10px; min-width: 0; }
.dsk2-icon { flex: none; display: inline-flex; color: var(--dsw-alias-label-secondary, #666); }
.dsk2-ok { color: var(--dsw-alias-state-success-primary, #1a9d55); }
.dsk2-warn { color: var(--dsw-alias-state-warning-primary, #c77d0a); }
.dsk2-err { color: var(--dsw-alias-state-error-primary, #d33); }
.dsk2-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.dsk2-name { font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsk2-sub { font-size: 12px; color: var(--dsw-alias-label-caption, #888); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsk2-sub b { font-weight: 550; color: var(--dsw-alias-label-secondary, #666); font-variant-numeric: tabular-nums; }
.dsk2-actions { display: flex; justify-content: flex-end; gap: 6px; }
.dsk2-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 6px 12px; border-radius: 9px; border: 1px solid transparent;
  font: inherit; font-size: 12.5px; font-weight: 550; line-height: 1.2; cursor: pointer; white-space: nowrap;
  transition: background 120ms ease, opacity 120ms ease, color 120ms ease; }
.dsk2-btn:focus-visible { outline: 2px solid var(--dsw-alias-label-secondary, #666); outline-offset: 2px; }
.dsk2-btn:disabled { opacity: .4; cursor: default; }
.dsk2-primary { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #111)); color: var(--dsw-alias-label-primary-inverted, var(--dsw-alias-bg-base, #fff)); }
.dsk2-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-label-primary, #111)); opacity: .88; }
.dsk2-ghost { background: transparent; color: var(--dsw-alias-label-secondary, #666); }
.dsk2-ghost:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); color: var(--dsw-alias-label-primary, #111); }
.dsk2-bar-actions { padding: 0 10px 8px; }
.dsk2-bar { position: relative; height: 3px; border-radius: 2px; overflow: hidden; background: var(--dsw-alias-bg-skeleton, rgba(127,127,127,.15)); }
.dsk2-bar::after { content: ''; position: absolute; inset: 0 auto 0 0; width: 38%; border-radius: 2px; background: var(--dsw-alias-label-primary, #111); opacity: .75;
  animation: dsk2-slide 1.1s ease-in-out infinite; }
@keyframes dsk2-slide { from { transform: translateX(-100%); } to { transform: translateX(270%); } }
.dsk2-spin { animation: dsk2-rot 900ms linear infinite; }
@keyframes dsk2-rot { to { transform: rotate(360deg); } }
.dsk2-note { font-size: 12px; color: var(--dsw-alias-label-secondary, #666); }
.dsk2-inline { position: static; width: 100%; max-width: 640px; max-height: none; box-shadow: none; animation: none; }
.dsk2-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 14px 12px 12px; }
/* Blue dot on the Plugins icon (the panel glyph holding the plugin pinwheel). */
html[data-dsk2-updates] [class*="_panelGlyph"]:has(svg[data-icon^="dsw-icon-plugin-pinwheel"]) { position: relative; }
html[data-dsk2-updates] [class*="_panelGlyph"]:has(svg[data-icon^="dsw-icon-plugin-pinwheel"])::after {
  content: ''; position: absolute; top: -3px; right: -4px; width: 8px; height: 8px; border-radius: 50%; pointer-events: none;
  background: var(--dsw-alias-state-info-primary, #3b82f6); box-shadow: 0 0 0 2px var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-base, #fff)); }
.dsk2-msg { font-size: 12px; color: var(--dsw-alias-state-error-primary, #d33); }
`;
function ensureCardStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const el2 = document.createElement("style");
  el2.id = STYLE_ID;
  el2.textContent = CSS2;
  document.head.appendChild(el2);
}

// node_modules/dsh-update-kit/src/icons.js
var NS2 = "http://www.w3.org/2000/svg";
var PATHS = {
  up: ["M12 19V5", "m5 12 7-7 7 7"],
  check: ["M20 6 9 17l-5-5"],
  spin: ["M21 12a9 9 0 1 1-6.2-8.55"],
  warn: ["M12 9v4", "M12 17h.01", "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
  restart: ["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"],
  clock: ["M12 6v6l4 2", "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"],
  chevron: ["m6 9 6 6 6-6"],
  error: ["M12 8v4", "M12 16h.01", "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"]
};
function icon(name2, cls = "") {
  const s = document.createElementNS(NS2, "svg");
  for (const [k, v] of Object.entries({ width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
  if (cls) s.setAttribute("class", cls);
  for (const d of PATHS[name2]) {
    const p = document.createElementNS(NS2, "path");
    p.setAttribute("d", d);
    s.append(p);
  }
  return s;
}

// node_modules/dsh-update-kit/src/card.js
var el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== void 0) e.textContent = text;
  return e;
};
var button = (label, onClick, kind = "ghost") => {
  const b = el("button", `dsk2-btn dsk2-${kind}`, label);
  b.type = "button";
  b.onclick = onClick;
  return b;
};
var sub = (...parts) => {
  const s = el("span", "dsk2-sub");
  for (const p of parts) s.append(typeof p === "string" ? p : Object.assign(el("b"), { textContent: p.b }));
  return s;
};
var count = (rows, ...phases) => [...rows.values()].filter((r) => phases.includes(r.phase)).length;
var plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function describe(name2, r, a) {
  const later = button("Later", () => a.dismiss(name2));
  switch (r.phase) {
    case "queued":
      return { icon: ["clock", ""], sub: sub("Waiting \xB7 ", { b: r.to }) };
    case "running":
      return { icon: ["spin", "", "dsk2-spin"], sub: sub("Installing ", { b: r.to }, "\u2026"), bar: true };
    case "restarting":
      return { icon: ["spin", "", "dsk2-spin"], sub: sub("Restarting dsh\u2026"), bar: true };
    case "error":
      return { icon: ["error", "dsk2-err"], sub: sub(r.msg), foot: [later, button("Retry", () => a.update(name2), "primary")] };
    case "done":
      return { icon: ["check", "dsk2-ok"], sub: sub("Updated to ", { b: r.from }) };
    case "restart":
      return { icon: ["restart", "dsk2-warn"], sub: sub("Updated to ", { b: r.from }, " \xB7 needs a restart") };
    default:
      if (r.blocked) return { icon: ["warn", "dsk2-warn"], sub: sub("Version ", { b: r.newest }, " needs a different dsh"), foot: [later] };
      return { icon: ["up", ""], sub: sub({ b: r.from }, " \u2192 ", { b: r.to }), action: button("Update", () => a.update(name2), "ghost") };
  }
}
function buildRow(name2, r, a) {
  var _a;
  const d = describe(name2, r, a);
  const row = el("div", "dsk2-row");
  const main = el("div", "dsk2-main");
  const ic = el("span", `dsk2-icon ${(_a = d.icon[1]) != null ? _a : ""}`);
  ic.append(icon(d.icon[0], d.icon[2]));
  const title = el("span", "dsk2-name", name2);
  title.title = name2;
  const text = el("div", "dsk2-text");
  text.append(title, d.sub);
  main.append(ic, text);
  if (d.action) main.append(d.action);
  row.append(main);
  if (d.bar) row.append(el("div", "dsk2-bar"));
  if (d.foot) {
    const f = el("div", "dsk2-actions");
    f.append(...d.foot);
    row.append(f);
  }
  return row;
}
function pillState(rows) {
  const restart = count(rows, "restart"), busy = count(rows, "queued", "running"), failed = count(rows, "error");
  if (restart) return ["restart", "dsk2-warn", "Restart needed"];
  const finished = count(rows, "done", "restart", "error");
  if (busy) return ["spin", "", `Updating ${finished + 1} of ${finished + busy}\u2026`];
  if (failed) return ["error", "dsk2-err", `${plural(failed, "update")} failed`];
  const waiting = count(rows, "idle");
  return ["up", "", waiting ? `${plural(waiting, "update")} available` : "Plugins up to date"];
}
function overview(rows, a) {
  const idle = [...rows.values()].filter((r) => r.phase === "idle" && !r.blocked).length;
  const busy = count(rows, "queued", "running"), restart = count(rows, "restart"), done = count(rows, "done"), finished = count(rows, "done", "restart", "error");
  if (restart) return { text: `${plural(restart, "update")} installed \xB7 restart dsh to apply`, button: button("Restart now", a.restartNow, "primary") };
  if (busy) return { text: `Installing ${finished + 1} of ${finished + busy}\u2026` };
  if (idle >= 1) return { text: `${plural(idle, "plugin")} can be updated`, button: idle >= 2 ? button("Update all", a.updateAll, "primary") : null };
  if (done) return { text: `${plural(done, "update")} installed`, button: button("Reload", a.reload, "primary") };
  return { text: "" };
}
function buildPanel(rows, a, { collapse, enter }) {
  const o = overview(rows, a);
  const head = el("div", "dsk2-head");
  head.append(icon("up"), el("span", "", "Plugin updates"), el("span", "dsk2-count", String(rows.size)));
  if (collapse) {
    const close = button("", a.toggle, "ghost");
    close.classList.add("dsk2-close");
    close.setAttribute("aria-label", "Collapse");
    close.append(icon("chevron"));
    head.append(close);
  }
  const summary = el("div", "dsk2-summary");
  summary.append(el("span", "dsk2-note", o.text));
  if (o.button) summary.append(o.button);
  const list = el("div", "dsk2-list");
  list.append(...[...rows].map(([name2, r]) => buildRow(name2, r, a)));
  const panel = el("div", "dsk2-card");
  panel.append(head, summary, list);
  if (count(rows, "idle") >= 2 && !count(rows, "queued", "running")) {
    const foot = el("div", "dsk2-foot");
    foot.append(button("Hide for now", a.dismissAll));
    panel.append(foot);
  }
  return panel;
}
function createCard() {
  let host = null;
  let wasOpen = false;
  return {
    render({ rows, open, ...actions }) {
      if (rows.size === 0) {
        host == null ? void 0 : host.remove();
        host = null;
        return;
      }
      if (!host) {
        ensureCardStyles();
        host = el("div", "dsk2-root");
        host.setAttribute("role", "status");
        host.setAttribute("aria-live", "polite");
        host.dataset.dshUpdateKit = "";
        document.body.appendChild(host);
      }
      const [pillIcon, tone, label] = pillState(rows);
      const pill = el("button", `dsk2-pill ${tone}`);
      pill.type = "button";
      pill.setAttribute("aria-expanded", String(open));
      pill.onclick = actions.toggle;
      pill.append(icon(pillIcon, pillIcon === "spin" ? "dsk2-spin" : ""), el("span", "", label));
      if (!open) {
        wasOpen = false;
        return host.replaceChildren(pill);
      }
      const panel = buildPanel(rows, { ...actions }, { collapse: true });
      if (!wasOpen) panel.classList.add("dsk2-enter");
      wasOpen = true;
      host.replaceChildren(panel, pill);
    },
    destroy() {
      host == null ? void 0 : host.remove();
      host = null;
    }
  };
}
function createInlineView(container) {
  return {
    render({ rows, ...actions }) {
      ensureCardStyles();
      if (rows.size === 0) {
        const empty = el("div", "dsk2-card dsk2-inline dsk2-empty");
        empty.append(el("span", "dsk2-note", "All plugins are up to date."), button("Check for updates", actions.checkNow, "ghost"));
        return container.replaceChildren(empty);
      }
      const panel = buildPanel(rows, actions, { collapse: false });
      panel.classList.add("dsk2-inline");
      container.replaceChildren(panel);
    },
    destroy() {
      container.replaceChildren();
    }
  };
}

// node_modules/dsh-update-kit/src/constants.js
var GLOBAL_KEY = "__dshUpdateKit.v2";
var DISMISS_KEY = "dshUpdateKit.dismissed";
var FIRST_CHECK_MS = 3e3;
var CHECK_EVERY_MS = 15 * 6e4;
var CLICK_REFRESH_GAP_MS = 5e3;
var FOCUS_REFRESH_GAP_MS = 2 * 6e4;
var TAB_ID = "dsh-update-kit";

// node_modules/dsh-update-kit/src/dot.js
function createIndicator(doc = document) {
  return (on) => {
    if (on) ensureCardStyles();
    doc.documentElement.toggleAttribute("data-dsk2-updates", on);
  };
}

// node_modules/dsh-update-kit/src/dismissed.js
function createDismissed(storage = globalThis.localStorage) {
  const read = () => {
    try {
      return JSON.parse(storage.getItem(DISMISS_KEY) || "{}");
    } catch {
      return {};
    }
  };
  return {
    has: (name2, version) => read()[name2] === version,
    add: (name2, version) => {
      try {
        storage.setItem(DISMISS_KEY, JSON.stringify({ ...read(), [name2]: version }));
      } catch {
      }
    }
  };
}

// node_modules/dsh-update-kit/src/kit.js
function createKit({ api: api2, restart, dismissed, view, indicator = () => {
}, reload = () => location.reload() }) {
  const views = /* @__PURE__ */ new Set([view]);
  const names = /* @__PURE__ */ new Set();
  const rows = /* @__PURE__ */ new Map();
  let open = false;
  let timer = 0;
  let dead = false;
  let checking = false;
  const render = () => {
    if (dead) return;
    indicator([...rows.values()].some((r) => !r.blocked));
    const state = { rows, open, toggle, update, updateAll, dismiss, dismissAll, restartNow, reload, checkNow: check };
    const floating = views.size > 1 ? { ...state, rows: /* @__PURE__ */ new Map() } : state;
    let first = true;
    for (const v of views) {
      v.render(first ? floating : state);
      first = false;
    }
  };
  const schedule = (ms) => {
    if (!dead) {
      clearTimeout(timer);
      timer = setTimeout(check, ms);
    }
  };
  const toggle = () => {
    open = !open;
    render();
  };
  async function checkOne(name2) {
    var _a;
    const row = rows.get(name2);
    if (row && row.phase !== "idle") return;
    const found = await api2.latest(name2).catch(() => null);
    if (!found) return rows.delete(name2);
    const shown = (_a = found.target) != null ? _a : found.newest;
    if (dismissed.has(name2, shown)) return rows.delete(name2);
    rows.set(name2, { from: found.installed, to: found.target, newest: found.newest, registry: found.registry, blocked: found.blocked, phase: "idle" });
  }
  async function check() {
    if (dead || checking) return;
    checking = true;
    try {
      for (const name2 of [...names]) await checkOne(name2);
    } finally {
      checking = false;
    }
    render();
    schedule(CHECK_EVERY_MS);
  }
  async function install(name2) {
    const row = rows.get(name2);
    Object.assign(row, { phase: "running", msg: "" });
    render();
    const result = await api2.update(name2, row.to, row.registry);
    if (!result.ok) Object.assign(row, { phase: "error", msg: result.message });
    else {
      Object.assign(row, { from: row.to, phase: result.restart ? "restart" : "done", canRestart: result.restart && await restart.supported() });
      if (result.restart) open = true;
    }
    render();
  }
  function update(name2) {
    const row = rows.get(name2);
    if (row && (row.phase === "idle" || row.phase === "error") && !row.blocked) return install(name2);
  }
  async function updateAll() {
    var _a;
    const queue = [...rows].filter(([, r]) => (r.phase === "idle" || r.phase === "error") && !r.blocked).map(([n]) => n);
    for (const n of queue) rows.get(n).phase = "queued";
    open = true;
    render();
    for (const n of queue) if (((_a = rows.get(n)) == null ? void 0 : _a.phase) === "queued") await install(n);
  }
  async function restartNow() {
    const waiting = [...rows.values()].filter((r) => r.phase === "restart");
    for (const r of waiting) Object.assign(r, { phase: "restarting", msg: "" });
    render();
    const result = await restart.run();
    if (result.ok) return reload();
    for (const r of waiting) Object.assign(r, { phase: "restart", msg: result.message });
    render();
  }
  function dismiss(name2) {
    var _a;
    const row = rows.get(name2);
    dismissed.add(name2, (_a = row.to) != null ? _a : row.newest);
    rows.delete(name2);
    render();
  }
  function dismissAll() {
    var _a;
    for (const [name2, row] of [...rows]) if (row.phase === "idle") {
      dismissed.add(name2, (_a = row.to) != null ? _a : row.newest);
      rows.delete(name2);
    }
    render();
  }
  return {
    names,
    rows,
    check,
    render,
    add(name2) {
      names.add(name2);
      schedule(FIRST_CHECK_MS);
    },
    // A plugin being updated unloads and reloads itself: keep its row so the queue survives that.
    remove(name2) {
      var _a;
      names.delete(name2);
      if (((_a = rows.get(name2)) == null ? void 0 : _a.phase) === "idle") rows.delete(name2);
      render();
    },
    /** Another place that shows the overview (the Plugins page tab). Returns the remover. */
    addView(v) {
      views.add(v);
      render();
      return () => {
        views.delete(v);
        v.destroy();
      };
    },
    destroy() {
      dead = true;
      clearTimeout(timer);
      indicator(false);
      for (const v of views) v.destroy();
    }
  };
}

// node_modules/dsh-update-kit/src/pluginsTab.js
var import_react9 = require("react");
function makeUpdatesTab(kit) {
  return function UpdatesTab() {
    const ref = (0, import_react9.useRef)(null);
    (0, import_react9.useEffect)(() => {
      const view = createInlineView(ref.current);
      return kit.addView(view);
    }, []);
    return (0, import_react9.createElement)("div", { ref, className: "dsk2-tab", style: { padding: "8px 4px" } });
  };
}
function registerTab(ctx, Tab) {
  return ctx.slots.inject("plugins.tab", () => ctx.slots.register({ name: "plugins.tab", id: TAB_ID, order: 5, label: () => "Updates" }, Tab));
}

// node_modules/dsh-update-kit/src/restart.js
var RESTART_ROUTE = "api/dsh-update-kit/restart";
var WAIT_TRIES = 120;
function createRestart(fetchFn = (...a) => fetch(...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const info = async () => {
    try {
      const r = await fetchFn(RESTART_ROUTE, { cache: "no-store" });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  };
  return {
    /** Does the host half exist and know how to restart this dsh? */
    supported: async () => {
      var _a;
      return ((_a = await info()) == null ? void 0 : _a.supported) === true;
    },
    /** Restart, then wait until a server with a different boot id answers. Resolves { ok, message? }. */
    async run() {
      var _a;
      const before = await info();
      let res;
      try {
        res = await fetchFn(RESTART_ROUTE, { method: "POST" });
      } catch (e) {
        return { ok: false, message: e.message };
      }
      if (!res.ok) return { ok: false, message: (_a = (await res.json().catch(() => ({}))).error) != null ? _a : `HTTP ${res.status}` };
      for (let i = 0; i < WAIT_TRIES; i++) {
        await sleep(1e3);
        const now = await info();
        if ((now == null ? void 0 : now.boot) && now.boot !== (before == null ? void 0 : before.boot)) return { ok: true };
      }
      return { ok: false, message: "dsh did not come back within 2 minutes" };
    }
  };
}

// node_modules/dsh-update-kit/src/triggers.js
var PLUGINS_ICON = 'svg[data-icon^="dsw-icon-plugin-pinwheel"]';
function installRefreshTriggers(check, doc = document, now = Date.now) {
  let last = 0;
  const run = (gap) => {
    const t = now();
    if (t - last >= gap) {
      last = t;
      check();
    }
  };
  const onClick = (e) => {
    var _a, _b, _c;
    const row = (_b = (_a = e.target) == null ? void 0 : _a.closest) == null ? void 0 : _b.call(_a, 'button, a, [role="button"]');
    if ((_c = row == null ? void 0 : row.querySelector) == null ? void 0 : _c.call(row, PLUGINS_ICON)) run(CLICK_REFRESH_GAP_MS);
  };
  const onVisible = () => {
    if (doc.visibilityState === "visible") run(FOCUS_REFRESH_GAP_MS);
  };
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("visibilitychange", onVisible);
  return () => {
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("visibilitychange", onVisible);
  };
}

// node_modules/dsh-update-kit/src/index.js
function registerUpdateNotice(ctx, packageName) {
  var _a, _b, _c;
  const manager = (_a = ctx == null ? void 0 : ctx.remote) == null ? void 0 : _a.pluginManager;
  if (typeof document === "undefined" || !manager) return () => {
  };
  const shared = (_c = window[_b = GLOBAL_KEY]) != null ? _c : window[_b] = createShared();
  shared.providers.set(packageName, manager);
  shared.ctxs.set(packageName, ctx);
  shared.kit.add(packageName);
  claimTab(shared, packageName, ctx);
  return () => {
    shared.providers.delete(packageName);
    shared.ctxs.delete(packageName);
    shared.kit.remove(packageName);
    if (shared.kit.names.size === 0) {
      shared.off();
      shared.kit.destroy();
      delete window[GLOBAL_KEY];
    }
  };
}
function createShared() {
  const providers = /* @__PURE__ */ new Map();
  const api2 = createApi(() => {
    var _a;
    return (_a = providers.values().next().value) != null ? _a : null;
  });
  const kit = createKit({ api: api2, restart: createRestart(), dismissed: createDismissed(), view: createCard(), indicator: createIndicator() });
  const shared = { kit, providers, ctxs: /* @__PURE__ */ new Map(), tabOwner: null, Tab: makeUpdatesTab(kit) };
  shared.off = installRefreshTriggers(() => kit.check());
  return shared;
}
function claimTab(shared, name2, ctx) {
  if (shared.tabOwner) return;
  shared.tabOwner = name2;
  try {
    ctx.effect(() => {
      const off = registerTab(ctx, shared.Tab);
      return () => {
        off == null ? void 0 : off();
        if (shared.tabOwner !== name2) return;
        shared.tabOwner = null;
        queueMicrotask(() => {
          for (const [n, c] of shared.ctxs) {
            claimTab(shared, n, c);
            if (shared.tabOwner) break;
          }
        });
      };
    }, "dsh-update-kit: Updates tab");
  } catch {
    shared.tabOwner = null;
  }
}

// src/client/apply-client.ts
var TAB_ID2 = "dsh-vibe-guard";
function apply(ctx) {
  ctx.effect(() => registerUpdateNotice(ctx, "dsh-vibe-guard"), "dsh-vibe-guard: update notice");
  const t = ctx.locale.bind(NS);
  ctx.effect(() => ctx.locale.register(NS, { en, de }), "vibe-guard: locales");
  installStoreRefresh(ctx, t);
  registerSidebarTab(ctx, t);
  registerChatBoxDropdown(ctx, t);
  registerSidebarTabTitle(ctx, t);
}
function installStoreRefresh(ctx, t) {
  ctx.effect(() => {
    refreshAllStores(t);
    return () => {
    };
  }, "vibe-guard: store refresh on mount");
  ctx.effect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      refreshRecentlyTouchedStores(t);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, "vibe-guard: refresh on focus");
  ctx.effect(() => () => {
    clearStores();
  }, "vibe-guard: store cache");
}
function registerSidebarTab(ctx, t) {
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID2,
    kind: "vibe-guard",
    priority: "extension",
    title: () => t("tab.title"),
    guide: [{ id: "open", order: 60, title: () => t("tab.title"), description: () => t("section.ledger") }]
  }), "vibe-guard: tab type");
  const inject2 = (sessionId) => tabInjectFor(sessionId, t);
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab", key: TAB_ID2, locale: NS, inject: inject2 },
    VibeGuardTab
  )), "vibe-guard: body");
}
function registerSidebarTabTitle(ctx, t) {
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab.title", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab.title", key: TAB_ID2, locale: NS, inject: (sessionId) => tabInjectFor(sessionId, t) },
    VibeGuardTitle
  )), "vibe-guard: title");
}
function registerChatBoxDropdown(ctx, t) {
  const loadCatalog = async () => {
    const r = await ctx.remote.permissionPresets.catalog();
    if (!r.ok) throw new Error(r.error.message);
    return r.value.options;
  };
  ctx.effect(() => ctx.slots.inject("conversation.input.permission", () => ctx.slots.register({
    name: "conversation.input.permission",
    priority: -1,
    locale: NS,
    inject: (sessionId) => ({
      ...tabInjectFor(sessionId, t),
      loadCatalog,
      selectHost: async (preset) => {
        var _a;
        const live = (_a = ctx.sessions.binding(sessionId)) == null ? void 0 : _a.session;
        if (live === void 0) return false;
        const r = await live.command(`/permission ${preset}`);
        return r.ok === true;
      }
    })
  }, VibeGuardSelect)), "vibe-guard: chat-box dropdown");
}

// src/client/index.tsx
var name = "dsh-vibe-guard-client";
var inject = ["slots", "locale", "sidebarRightTabs", "sessions", "remote", "remote:pluginManager", "remote.permissionPresets"];

return module.exports;
}});
