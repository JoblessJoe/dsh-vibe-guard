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
var import_dsh_client_store = require("@deepseek-ai/dsh-client-store");

// src/client/locales.ts
var NS = "vibeGuard";
var en = {
  "tab.title": "Vibe Guard",
  "tier.auto": "auto",
  "tier.ask": "ask",
  "tier.deny": "deny",
  "tier.current": "current",
  "picker.group.tier": "Outcome tier",
  "picker.group.session": "Session state",
  "picker.state": "Trust state",
  "picker.readonly": "The host exposes no knob for this Session \u2014 the picker is read-only.",
  "section.ledger": "Trust ledger",
  "section.grants": "Active grants",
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
  "revoked": "revoked",
  "revoke.failed": "revoke failed",
  "empty.ledger": "No decisions recorded yet.",
  "empty.grants": "No active grants.",
  "empty.denyList": "Deny-list is empty.",
  "empty.allowlist": "No domains allowed.",
  "loading": "Reading the host view\u2026",
  "error": "The host view is not available for this Session.",
  "classes.count": "classes",
  "session.current": "current tier"
};
var de = {
  "tab.title": "Vibe Guard",
  "tier.auto": "auto",
  "tier.ask": "ask",
  "tier.deny": "deny",
  "tier.current": "aktuell",
  "picker.group.tier": "Entscheidungsebene",
  "picker.group.session": "Session-Status",
  "picker.state": "Trust-Status",
  "picker.readonly": "Der Host stellt keinen Schalter bereit \u2014 der Picker ist schreibgesch\xFCtzt.",
  "section.ledger": "Trust-Ledger",
  "section.grants": "Aktive Grants",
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
  "revoked": "widerrufen",
  "revoke.failed": "Widerruf fehlgeschlagen",
  "empty.ledger": "Noch keine Entscheidungen.",
  "empty.grants": "Keine aktiven Grants.",
  "empty.denyList": "Deny-Liste ist leer.",
  "empty.allowlist": "Keine Domains erlaubt.",
  "loading": "Host-View wird gelesen\u2026",
  "error": "Die Host-View ist f\xFCr diese Session nicht verf\xFCgbar.",
  "classes.count": "Klassen",
  "session.current": "aktuelle Ebene"
};

// src/client/VibeGuardTab.tsx
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var TIER_ORDER = ["auto", "ask", "deny"];
function fmtTime(at) {
  return new Date(at).toLocaleString();
}
function expiryOf(g, t) {
  if (g.expiresAt === null) return t("grant.never");
  return `${t("grant.expires")} ${fmtTime(g.expiresAt)}`;
}
function DecisionLine({ e, t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { style: S.line, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: S.outcome, children: e.outcome }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: S.command, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { style: S.code, children: e.tool }),
      " ",
      e.command
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: S.meta, children: [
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
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { style: S.section, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h2", { style: S.h2, children: [
      title,
      hint ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: S.hint, children: [
        " \xB7 ",
        hint
      ] }) : null
    ] }),
    children
  ] });
}
function VibeGuardTab({ useVibeGuard, revoke, t }) {
  var _a;
  const state = useVibeGuard((s) => s);
  const view = state.view;
  const [failed, setFailed] = (0, import_react.useState)(/* @__PURE__ */ new Set());
  if (state.error !== null) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: state.error });
  if (view === null) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: t("loading") });
  const counts = {};
  for (const tier of TIER_ORDER) counts[tier] = 0;
  for (const tier of Object.values(view.classes)) counts[tier] = ((_a = counts[tier]) != null ? _a : 0) + 1;
  const decisions = view.decisions;
  const live = view.grants.filter((g) => g.expiresAt === null || g.expiresAt > Date.now());
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: S.page, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: S.head, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: S.tier, children: view.mode }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: S.meta, children: TIER_ORDER.map((k) => {
        var _a2;
        return `${(_a2 = counts[k]) != null ? _a2 : 0} ${k}`;
      }).join(" \xB7 ") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(Section, { title: t("section.ledger"), hint: t("ledger.appendOnly"), children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { style: S.meta, children: [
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
      view.ledger.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: t("empty.ledger") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { style: S.list, children: view.ledger.slice(0, 40).map((e) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DecisionLine, { e, t }, e.id)) })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: t("section.grants"), children: live.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: t("empty.grants") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { style: S.list, children: live.map((g) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: S.command, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { style: S.code, children: g.fingerprint }),
        " ",
        g.scope
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: S.meta, children: [
        expiryOf(g, t),
        " \xB7 ",
        g.source === "user" ? t("grant.source.user") : t("grant.source.approval")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: S.dangerBtn, onClick: async () => {
        if (!await revoke(g.fingerprint)) setFailed((v) => /* @__PURE__ */ new Set([...v, g.fingerprint]));
      }, children: t("revoke") }),
      failed.has(g.fingerprint) ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: S.errText, children: t("revoke.failed") }) : null
    ] }, g.fingerprint)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: t("section.denyList"), children: view.denyList.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: t("empty.denyList") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { style: S.list, children: view.denyList.map((d) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { style: S.line, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { style: S.code, children: d }) }, d)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: t("section.allowlist"), children: view.networkAllowlist.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: t("empty.allowlist") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { style: S.list, children: view.networkAllowlist.map((a) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { style: S.line, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { style: S.code, children: a.domain }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: S.meta, children: [
        fmtTime(a.grantedAt),
        " \xB7 ",
        a.source === "user" ? t("grant.source.user") : t("grant.source.approval")
      ] })
    ] }, a.domain)) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Section, { title: t("section.decisions"), children: decisions.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: S.muted, children: t("empty.ledger") }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { style: S.list, children: decisions.slice(0, 40).map((e) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DecisionLine, { e, t }, e.id)) }) })
  ] });
}
function VibeGuardTitle({ t }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: S.title, children: t("tab.title") });
}
var S = {
  page: { display: "flex", flexDirection: "column", gap: 12, padding: 12 },
  head: { display: "flex", alignItems: "center", gap: 10 },
  tier: {
    fontSize: 13,
    fontWeight: 600,
    padding: "4px 10px",
    borderRadius: 8,
    border: "1px solid var(--color-border, #444)",
    background: "var(--color-surface, #1e1e1e)"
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
var inject = ["slots", "locale", "commandUi", "sidebarRightTabs"];
var TAB_ID = "dsh-vibe-guard";
var TIERS = ["auto", "ask", "deny"];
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
function tierDetail(view, tier, t) {
  const classes = Object.entries(view.classes).filter(([, outcome]) => outcome === tier).map(([name2]) => name2);
  const parts = [`${classes.length} ${t("classes.count")}`];
  if (classes.length > 0) parts.push(classes.slice(0, 4).join(", "));
  const last = view.ledger.filter((e) => e.outcome === tier).at(-1);
  if (last !== void 0) parts.push(`${t("decision.reason")}: ${last.reason} \xB7 ${t("decision.provenance")}: ${last.provenance}`);
  return parts.join(" \xB7 ");
}
function stateDetail(view, t) {
  const live = view.grants.filter((g) => g.expiresAt === null || g.expiresAt > Date.now()).length;
  return `${view.ledger.length} ${t("section.ledger").toLowerCase()} \xB7 ${live} ${t("section.grants").toLowerCase()} \xB7 ${view.networkAllowlist.length} ${t("section.allowlist").toLowerCase()}`;
}
function optionsOf(view, t) {
  const tierGroup = { name: "tier", label: t("picker.group.tier") };
  const stateGroup = { name: "session", label: t("picker.group.session") };
  const options = TIERS.map((tier) => ({
    id: tier,
    label: t(`tier.${tier}`),
    detail: tierDetail(view, tier, t),
    group: tierGroup,
    ...view.mode === tier ? { active: true, badge: t("tier.current") } : {}
  }));
  options.push({
    id: "state",
    label: t("picker.state"),
    detail: stateDetail(view, t) + (view.apply === void 0 ? ` \xB7 ${t("picker.readonly")}` : ""),
    group: stateGroup
  });
  return options;
}
function apply(ctx) {
  const t = ctx.locale.bind(NS);
  const command = ctx.get("commandUi");
  ctx.effect(() => ctx.locale.register(NS, { en, de }), "vibe-guard: locales");
  ctx.effect(() => {
    for (const sessionId of stores.keys()) void refresh(sessionId, t);
    return () => {
    };
  }, "vibe-guard: store refresh on mount");
  ctx.effect(() => () => {
    stores.clear();
  }, "vibe-guard: store cache");
  ctx.effect(() => command.decorate({
    name: "permission",
    // Capability filter: only sessions with a resolvable Vibe Guard view.
    available: (session) => {
      const store = stores.get(session.sessionId);
      return store !== void 0 && store.getSnapshot().view !== null;
    },
    ui: {
      kind: "popupSelect",
      options: async (session) => {
        const view = await viewOf(session.sessionId);
        if (view === null) throw new Error(t("error"));
        return optionsOf(view, t);
      },
      // The `state` row is informational; only the three outcomes move a knob.
      onSelect: async (option, session) => {
        const tier = option.id;
        if (!TIERS.includes(tier)) return;
        await postJson("tier", { session: session.sessionId, tier });
        await refresh(session.sessionId, t);
      }
    }
  }), "vibe-guard: /permission decoration");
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
    }
  });
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab", key: TAB_ID, locale: NS, inject: tabInject },
    VibeGuardTab
  )), "vibe-guard: body");
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab.title", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab.title", key: TAB_ID, locale: NS, inject: tabInject },
    VibeGuardTitle
  )), "vibe-guard: title");
}

return module.exports;
}});
