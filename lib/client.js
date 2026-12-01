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
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(client_exports);
var import_dsh_client_store = require("@deepseek-ai/dsh-client-store");

// src/client/locales.ts
var NS = "vibeGuard";
var en = {
  "tab.title": "Vibe Guard",
  "confirm.title": "Switch access level?",
  "confirm.description": "This level asks you less: Vibe Guard pauses risky commands once and lets the agent retry them, and only a few catastrophic ones reach you. Only continue if you trust the task.",
  "confirm.acknowledge": "I understand the risk",
  "confirm.cancel": "Cancel",
  "confirm.enable": "Switch",
  "tier.auto": "auto",
  "tier.ask": "ask",
  "tier.deny": "deny",
  "tier.failed": "The tier could not be changed for this Session.",
  "section.ledger": "Trust ledger",
  "section.grants": "Active grants",
  "section.rules": "Rules",
  "rules.hint": "only a confirmed call writes one",
  "rule.proposed": "proposed",
  "rule.confirmed": "confirmed",
  "empty.rules": "No rules yet.",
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
  "empty.grants": "No active grants.",
  "empty.denyList": "Deny-list is empty.",
  "empty.allowlist": "No domains allowed.",
  "loading": "Reading the host view\u2026",
  "error": "The host view is not available for this Session."
};
var de = {
  "tab.title": "Vibe Guard",
  "confirm.title": "Zugriffsebene wechseln?",
  "confirm.description": "Diese Ebene fragt dich seltener: Vibe Guard h\xE4lt riskante Befehle einmal an und l\xE4sst den Agenten sie wiederholen; nur wenige katastrophale landen bei dir. Nur fortfahren, wenn du der Aufgabe vertraust.",
  "confirm.acknowledge": "Ich verstehe das Risiko",
  "confirm.cancel": "Abbrechen",
  "confirm.enable": "Wechseln",
  "tier.auto": "auto",
  "tier.ask": "ask",
  "tier.deny": "deny",
  "tier.failed": "Die Ebene konnte f\xFCr diese Session nicht ge\xE4ndert werden.",
  "section.ledger": "Trust-Ledger",
  "section.grants": "Aktive Grants",
  "section.rules": "Regeln",
  "rules.hint": "nur ein best\xE4tigter Aufruf schreibt eine",
  "rule.proposed": "vorgeschlagen",
  "rule.confirmed": "best\xE4tigt",
  "empty.rules": "Noch keine Regeln.",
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
  "empty.grants": "Keine aktiven Grants.",
  "empty.denyList": "Deny-Liste ist leer.",
  "empty.allowlist": "Keine Domains erlaubt.",
  "loading": "Host-View wird gelesen\u2026",
  "error": "Die Host-View ist f\xFCr diese Session nicht verf\xFCgbar."
};

// src/client/VibeGuardSelect.tsx
var import_react = require("react");
var import_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
var import_jsx_runtime = require("react/jsx-runtime");
var FULL_ACCESS = "danger-full-access";
var AUTO_REVIEW = "auto";
var TIERS = ["auto", "ask", "deny"];
var TIER_PREFIX = "vg:";
function VibeGuardSelect({ locked, loadCatalog, selectHost, setTier, useProjection, useVibeGuard, t }) {
  const selection = useProjection("permissions");
  const view = useVibeGuard((s) => s.view);
  const [options, setOptions] = (0, import_react.useState)(null);
  const [open, setOpen] = (0, import_react.useState)(false);
  const [busy, setBusy] = (0, import_react.useState)(false);
  const [confirm, setConfirm] = (0, import_react.useState)(null);
  const [ack, setAck] = (0, import_react.useState)(false);
  (0, import_react.useEffect)(() => {
    void loadCatalog().then(setOptions).catch(() => setOptions([]));
  }, [loadCatalog]);
  if (selection === void 0 || options === null) return null;
  const hostValue = selection.currentValue;
  const isHostPreset = options.some((o) => o.value === hostValue && o.value !== "custom");
  const activeTier = !isHostPreset && view !== null ? view.mode : null;
  const hostLabel = (o) => o.name;
  const current = options.find((o) => o.value === hostValue);
  const label = activeTier !== null ? `${t("tab.title")} \xB7 ${t(`tier.${activeTier}`)}` : current === void 0 ? hostValue : hostLabel(current);
  const items = [
    ...options.filter((o) => o.value !== "custom").map((o) => ({ id: o.value, label: hostLabel(o) })),
    ...TIERS.map((tier) => ({ id: TIER_PREFIX + tier, label: `${t("tab.title")} \xB7 ${t(`tier.${tier}`)}` }))
  ];
  const selectedId = activeTier !== null ? TIER_PREFIX + activeTier : hostValue;
  const run = (p) => {
    setBusy(true);
    void p.catch(() => false).then(() => setBusy(false));
  };
  const apply2 = (id) => {
    run(id.startsWith(TIER_PREFIX) ? setTier(id.slice(TIER_PREFIX.length)) : selectHost(id));
  };
  const choose = (id) => {
    setOpen(false);
    if (id === selectedId) return;
    if (id === FULL_ACCESS || id === AUTO_REVIEW) {
      setAck(false);
      setConfirm(id);
      return;
    }
    apply2(id);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      import_dsh_client_ui_primitives.Menu,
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
        anchor: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "button",
          {
            type: "button",
            "aria-label": label,
            disabled: locked || busy,
            onClick: () => {
              setOpen(!open);
            },
            style: {
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 28,
              padding: "0 4px 0 8px",
              border: "none",
              borderRadius: "var(--dsw-radius-sm)",
              background: "transparent",
              color: "var(--dsw-alias-label-secondary)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer"
            },
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: label }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_dsh_client_ui_primitives.IconChevronDownOutlineRegular, {})
            ]
          }
        )
      }
    ),
    confirm !== null && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      import_dsh_client_ui_primitives.RiskConfirmation,
      {
        open: true,
        title: t("confirm.title"),
        description: t("confirm.description"),
        acknowledgeLabel: t("confirm.acknowledge"),
        cancelLabel: t("confirm.cancel"),
        closeLabel: t("confirm.cancel"),
        confirmLabel: t("confirm.enable"),
        acknowledged: ack,
        disabled: locked,
        onAcknowledgedChange: setAck,
        onCancel: () => {
          setConfirm(null);
        },
        onConfirm: () => {
          const id = confirm;
          setConfirm(null);
          apply2(id);
        }
      }
    )
  ] });
}

// src/client/VibeGuardTab.tsx
var import_react2 = require("react");
var import_jsx_runtime2 = require("react/jsx-runtime");
var TIER_ORDER = ["auto", "ask", "deny"];
function fmtTime(at) {
  return new Date(at).toLocaleString();
}
function expiryOf(g, t) {
  if (g.expiresAt === null) return t("grant.never");
  return `${t("grant.expires")} ${fmtTime(g.expiresAt)}`;
}
function DecisionLine({ e, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: S.outcome, children: e.outcome }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.command, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { style: S.code, children: e.tool }),
      " ",
      e.command
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.meta, children: [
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
function Section({ title, hint, children }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { style: S.section, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("h2", { style: S.h2, children: [
      title,
      hint ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.hint, children: [
        " \xB7 ",
        hint
      ] }) : null
    ] }),
    children
  ] });
}
function VibeGuardTab({ useVibeGuard, revoke, setTier, t }) {
  var _a;
  const state = useVibeGuard((s) => s);
  const view = state.view;
  const [failed, setFailed] = (0, import_react2.useState)(/* @__PURE__ */ new Set());
  const [tierFailed, setTierFailed] = (0, import_react2.useState)(false);
  if (state.error !== null) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: state.error });
  if (view === null) return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("loading") });
  const counts = {};
  for (const tier of TIER_ORDER) counts[tier] = 0;
  for (const tier of Object.values(view.classes)) counts[tier] = ((_a = counts[tier]) != null ? _a : 0) + 1;
  const decisions = view.decisions;
  const live = view.grants.filter((g) => g.expiresAt === null || g.expiresAt > Date.now());
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: S.page, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: S.head, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: S.tierRow, children: TIER_ORDER.map((tier) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "button",
        {
          type: "button",
          style: view.mode === tier ? S.tierActive : S.tierBtn,
          "aria-pressed": view.mode === tier,
          onClick: async () => {
            setTierFailed(false);
            if (!await setTier(tier)) setTierFailed(true);
          },
          children: t(`tier.${tier}`)
        },
        tier
      )) }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: S.meta, children: TIER_ORDER.map((k) => {
        var _a2;
        return `${(_a2 = counts[k]) != null ? _a2 : 0} ${k}`;
      }).join(" \xB7 ") })
    ] }),
    tierFailed ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.errText, children: t("tier.failed") }) : null,
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(Section, { title: t("section.ledger"), hint: t("ledger.appendOnly"), children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { style: S.meta, children: [
        view.ledger.length,
        " ",
        t("section.ledger").toLowerCase(),
        " \xB7 ",
        live.length,
        " ",
        t("section.grants").toLowerCase(),
        " \xB7 ",
        view.networkAllowlist.length,
        " ",
        t("section.allowlist").toLowerCase()
      ] }),
      view.ledger.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("empty.ledger") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { style: S.list, children: view.ledger.slice(0, 40).map((e) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(DecisionLine, { e, t }, e.id)) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t("section.grants"), children: live.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("empty.grants") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { style: S.list, children: live.map((g) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.command, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { style: S.code, children: g.fingerprint }),
        " ",
        g.scope
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.meta, children: [
        expiryOf(g, t),
        " \xB7 ",
        g.source === "user" ? t("grant.source.user") : t("grant.source.approval")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", style: S.dangerBtn, onClick: async () => {
        if (!await revoke(g.fingerprint)) setFailed((v) => /* @__PURE__ */ new Set([...v, g.fingerprint]));
      }, children: t("revoke") }),
      failed.has(g.fingerprint) ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: S.errText, children: t("revoke.failed") }) : null
    ] }, g.fingerprint)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t("section.rules"), hint: t("rules.hint"), children: view.rules.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("empty.rules") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { style: S.list, children: view.rules.map((r) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: S.outcome, children: r.confirmed ? t("rule.confirmed") : t("rule.proposed") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.command, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { style: S.code, children: r.effect }),
        " ",
        r.text,
        r.target !== null ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.meta, children: [
          " \xB7 ",
          r.target
        ] }) : null
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.meta, children: [
        r.scope,
        " \xB7 ",
        t("decision.provenance"),
        ": ",
        r.provenance,
        r.expiresAt !== null ? ` \xB7 ${t("grant.expires")} ${fmtTime(r.expiresAt)}` : ` \xB7 ${t("grant.never")}`
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", style: S.dangerBtn, onClick: async () => {
        if (!await revoke(r.id)) setFailed((v) => /* @__PURE__ */ new Set([...v, r.id]));
      }, children: t("revoke") }),
      failed.has(r.id) ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: S.errText, children: t("revoke.failed") }) : null
    ] }, r.id)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t("section.denyList"), children: view.denyList.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("empty.denyList") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { style: S.list, children: view.denyList.map((d) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("li", { style: S.line, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { style: S.code, children: d }) }, d)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t("section.allowlist"), children: view.networkAllowlist.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("empty.allowlist") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { style: S.list, children: view.networkAllowlist.map((a) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { style: S.code, children: a.domain }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: S.meta, children: [
        fmtTime(a.grantedAt),
        " \xB7 ",
        a.source === "user" ? t("grant.source.user") : t("grant.source.approval")
      ] })
    ] }, a.domain)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Section, { title: t("section.decisions"), children: decisions.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: S.muted, children: t("empty.ledger") }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { style: S.list, children: decisions.slice(0, 40).map((e) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(DecisionLine, { e, t }, e.id)) }) })
  ] });
}
function VibeGuardTitle({ t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: S.title, children: t("tab.title") });
}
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
  errText: { color: "#e5484d", fontSize: 12 }
};

// src/client/index.tsx
var name = "dsh-vibe-guard-client";
var inject = ["slots", "locale", "sidebarRightTabs", "sessions", "remote", "remote.permissionPresets"];
var TAB_ID = "dsh-vibe-guard";
var stores = /* @__PURE__ */ new Map();
var api = (p) => "/api/dsh-vibe-guard/" + p;
async function getJson(path) {
  const res = await fetch(api(path), { headers: { accept: "application/json" } });
  return res.json();
}
async function postJson(path, body) {
  const res = await fetch(api(path), {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json();
}
async function viewOf(sessionId) {
  var _a;
  try {
    const body = await getJson(`state?session=${encodeURIComponent(sessionId)}`);
    return (_a = body == null ? void 0 : body.view) != null ? _a : body;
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
  let store = stores.get(sessionId);
  if (store === void 0) {
    store = (0, import_dsh_client_store.createSnapshotStore)({ view: null, error: null });
    stores.set(sessionId, store);
    void refresh(sessionId, t);
  }
  return store;
}
function apply(ctx) {
  const t = ctx.locale.bind(NS);
  ctx.effect(() => ctx.locale.register(NS, { en, de }), "vibe-guard: locales");
  ctx.effect(() => {
    for (const sessionId of stores.keys()) void refresh(sessionId, t);
    return () => {
    };
  }, "vibe-guard: store refresh on mount");
  ctx.effect(() => () => {
    stores.clear();
  }, "vibe-guard: store cache");
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB_ID,
    kind: "vibe-guard",
    priority: "extension",
    title: () => t("tab.title"),
    guide: [{ id: "open", order: 60, title: () => t("tab.title"), description: () => t("section.ledger") }]
  }), "vibe-guard: tab type");
  const tabInject = (sessionId) => ({
    hooks: { vibeGuard: storeFor(sessionId, t) },
    revoke: async (fingerprint) => {
      const body = await postJson("revoke", { session: sessionId, fingerprint });
      if ((body == null ? void 0 : body.ok) === true) await refresh(sessionId, t);
      return (body == null ? void 0 : body.ok) === true;
    },
    setTier: async (tier) => {
      const body = await postJson("tier", { session: sessionId, tier });
      if ((body == null ? void 0 : body.ok) === true) await refresh(sessionId, t);
      return (body == null ? void 0 : body.ok) === true;
    }
  });
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab", key: TAB_ID, locale: NS, inject: tabInject },
    VibeGuardTab
  )), "vibe-guard: body");
  ctx.effect(() => ctx.slots.inject("conversation.input.permission", () => ctx.slots.register({
    name: "conversation.input.permission",
    priority: -1,
    locale: NS,
    inject: (sessionId) => ({
      ...tabInject(sessionId),
      loadCatalog: async () => {
        const r = await ctx.remote.permissionPresets.catalog();
        if (!r.ok) throw new Error(r.error.message);
        return r.value.options;
      },
      selectHost: async (preset) => {
        var _a;
        const live = (_a = ctx.sessions.binding(sessionId)) == null ? void 0 : _a.session;
        if (live === void 0) return false;
        const r = await live.command(`/permission ${preset}`);
        return r.ok === true;
      }
    })
  }, VibeGuardSelect)), "vibe-guard: chat-box dropdown");
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab.title", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab.title", key: TAB_ID, locale: NS, inject: tabInject },
    VibeGuardTitle
  )), "vibe-guard: title");
}

return module.exports;
}});
