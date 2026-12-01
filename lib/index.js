// src/index.ts
import { Service } from "@deepseek-ai/cordis";
import { setSandboxMode } from "@deepseek-ai/dsh-sandbox-policy";
import { setApprovalPolicy } from "@deepseek-ai/dsh-user-approval";

// src/classifier.ts
import { lstatSync, readlinkSync } from "node:fs";
import { dirname, resolve as pathResolve } from "node:path";
var CLASS_STRICTNESS = [
  "read-only",
  "workspace-write",
  "exec",
  "outside-workspace",
  "network",
  "destructive",
  "rule-write",
  "secrets"
];
var RULE_TOOL = "vibe_guard_rule";
var READ_ONLY = /* @__PURE__ */ new Set([
  "ls",
  "cat",
  "grep",
  "rg",
  "head",
  "tail",
  "wc",
  "pwd",
  "whoami",
  "id",
  "env",
  "echo",
  "printf",
  "find",
  "tree",
  "du",
  "df",
  "jq",
  "sort",
  "uniq",
  "cut",
  "tr",
  "file",
  "stat",
  "which",
  "type",
  "date",
  "uname",
  "uptime",
  "ps",
  "top",
  "lsof",
  "realpath",
  "basename",
  "dirname",
  "seq",
  "yes",
  "xxd",
  "hexdump",
  "od",
  "base64",
  "md5sum",
  "sha1sum",
  "sha256sum",
  "less",
  "more",
  "zcat",
  "gunzip",
  "tar",
  "unzip",
  "strings",
  "column",
  "awk",
  "sed",
  "bc",
  "node",
  "python",
  "python3",
  "deno",
  "bun"
]);
var WRITE_COMMANDS = /* @__PURE__ */ new Set([
  "write",
  "edit",
  "touch",
  "mkdir",
  "cp",
  "mv",
  "tee",
  "ln",
  "install",
  "rsync",
  "unzip",
  "tar",
  "git"
]);
var DESTRUCTIVE = /* @__PURE__ */ new Set([
  "rm",
  "rmdir",
  "unlink",
  "shred",
  "truncate",
  "dd",
  "mkfs",
  "fdisk",
  "parted",
  "wipefs",
  "mkswap",
  "shutdown",
  "reboot",
  "halt",
  "poweroff",
  "kill",
  "pkill",
  "killall",
  "chmod",
  "chown",
  "chgrp",
  "chattr",
  "sudo",
  "su",
  "doas",
  "pkexec",
  "systemctl",
  "service",
  "launchctl",
  "mount",
  "umount",
  "crontab",
  "at"
]);
var NETWORK = /* @__PURE__ */ new Set([
  "curl",
  "wget",
  "nc",
  "ncat",
  "socat",
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "ping",
  "dig",
  "nslookup",
  "traceroute",
  "host",
  "whois",
  "pip",
  "pip3",
  "npm",
  "pnpm",
  "yarn",
  "npx",
  "uv",
  "poetry",
  "cargo",
  "go",
  "apt",
  "apt-get",
  "dnf",
  "pacman",
  "brew",
  "docker",
  "podman",
  "gh",
  "git",
  "aws",
  "gcloud",
  "curlie",
  "httpie",
  "http"
]);
var INTERPRETERS = /* @__PURE__ */ new Set(["node", "python", "python3", "deno", "bun", "sh", "bash", "zsh", "perl", "ruby"]);
var PACKAGE_MANAGERS = /* @__PURE__ */ new Set(["pip", "pip3", "npm", "pnpm", "yarn", "npx", "uv", "poetry", "cargo", "go"]);
var RESOLVES_PACKAGES = /* @__PURE__ */ new Set([
  "install",
  "i",
  "ci",
  "add",
  "remove",
  "uninstall",
  "update",
  "upgrade",
  "fetch",
  "publish",
  "search",
  "view",
  "outdated",
  "get",
  "download",
  "pull"
]);
var TOOLCHAIN = /* @__PURE__ */ new Set([
  "npm",
  "pnpm",
  "yarn",
  "npx",
  "make",
  "cargo",
  "go",
  "pytest",
  "tsx",
  "tsc",
  "eslint",
  "prettier",
  "ruff",
  "black",
  "pytest3",
  "vite",
  "jest"
]);
var GIT_READ = /* @__PURE__ */ new Set(["status", "log", "diff", "show", "blame", "ls-files", "remote"]);
var GIT_DESTRUCTIVE = /* @__PURE__ */ new Set(["reset", "clean", "rebase", "gc", "filter-branch"]);
function splitCommand(command) {
  const parts = [];
  let current = "";
  let quote = null;
  let opaque = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      else if (quote === '"' && (ch === "$" || ch === "`")) opaque = true;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "$" || ch === "`") {
      opaque = true;
      current += ch;
      continue;
    }
    if (ch === "\n" || ch === ";" || ch === "|" || ch === "&") {
      const next = command[i + 1] ?? "";
      const prev = command[i - 1] ?? "";
      if (ch === "&" && (prev === ">" || next === ">")) {
        current += ch;
        continue;
      }
      if (current.trim() !== "") parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") parts.push(current.trim());
  if (quote !== null) opaque = true;
  if (parts.length === 0) return { parts: [command.trim()], opaque: true };
  return { parts, opaque };
}
function resolveRelative(raw, workspaceRoot) {
  if (raw.startsWith("/") || raw.startsWith("~")) return raw;
  return pathResolve(workspaceRoot, raw);
}
function words(part) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(part)) !== null) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}
var STANDARD_SINKS = /* @__PURE__ */ new Set([
  "/dev/null",
  "/dev/stdin",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/tty",
  "/dev/fd/0",
  "/dev/fd/1",
  "/dev/fd/2"
]);
function isStandardSink(target) {
  if (/^&\d+$/.test(target)) return true;
  const t = target.startsWith("file:") ? target.slice(5) : target;
  return STANDARD_SINKS.has(t);
}
function isRedirectToken(word) {
  return /^[0-9]*(?:[<>]|&[0-9]+$)/.test(word);
}
function redirectTargets(part) {
  return [...part.matchAll(/(?:^|[\s;])[0-9]*>{1,2}\s*("([^"]+)"|'([^']+)'|([^\s;]+))/g)].map((m) => m[2] ?? m[3] ?? m[4]).filter((t) => t !== void 0 && t !== "" && !isStandardSink(t));
}
function inPlaceWrite(part) {
  const argv = words(part);
  if (!["sed", "awk", "perl", "ruby"].includes(argv[0] ?? "")) return false;
  return argv.some((a) => a === "-i" || a === "--in-place" || a.startsWith("-i:") || a === "-i inplace");
}
function hostsIn(part) {
  const out = [];
  for (const m of part.matchAll(/https?:\/\/([^/\s:?#]+)/g)) out.push(normalizeHost(m[1]));
  const argv = words(part);
  const cmd = argv[0] ?? "";
  if (["ssh", "scp", "sftp", "nc", "ncat", "ping", "dig", "nslookup", "mosh"].includes(cmd)) {
    for (const a of argv.slice(1)) {
      if (a.startsWith("-")) continue;
      const host = a.replace(/^[\[\]]+$/, "").split("@").pop()?.split(":")[0]?.split("/")[0];
      if (host === void 0 || /^\d+$/.test(host)) continue;
      if (/^[a-z0-9][a-z0-9._-]*$/i.test(host) && host !== "localhost") {
        out.push(normalizeHost(host));
        break;
      }
    }
  }
  return [...new Set(out)];
}
function normalizeHost(host) {
  return host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}
function classify(tool, args, workspaceRoot, resolvePath2) {
  const a = args ?? {};
  const command = typeof a.command === "string" ? a.command : "";
  const directPath = typeof a.file_path === "string" ? a.file_path : "";
  const home = process.env.HOME ?? "";
  if (!command && directPath) {
    const p = resolvePath2(resolveRelative(directPath, workspaceRoot), home);
    const cls2 = classifyPath(p, workspaceRoot);
    return {
      tool,
      cls: cls2,
      fingerprint: `${tool}:${p}`,
      commandPart: tool,
      parts: [`${tool} ${directPath}`],
      paths: [p],
      hosts: [],
      opaque: false,
      insideWorkspace: cls2 === "workspace-write",
      summary: `${tool} ${p}`
    };
  }
  const { parts, opaque: unparseable } = splitCommand(command);
  let opaque = unparseable;
  let cls = "read-only";
  let insideWorkspace = true;
  const paths = [];
  const hosts = [];
  if (tool === RULE_TOOL) cls = "rule-write";
  for (const part of parts) {
    const argv = words(part);
    const cmd = argv[0] ?? "";
    const targets = [...redirectTargets(part)];
    if (targets.length > 0) cls = stricter(cls, "workspace-write");
    if (cmd === "git") {
      const sub = argv[1] ?? "";
      if (GIT_DESTRUCTIVE.has(sub) || argv.includes("--hard") || argv.includes("-fd")) cls = stricter(cls, "destructive");
      else if (sub === "push" || sub === "fetch" || sub === "pull" || sub === "clone") cls = stricter(cls, "network");
      else if (sub === "config" && (argv.includes("--global") || argv.includes("--system"))) cls = stricter(cls, "outside-workspace");
      else if (!GIT_READ.has(sub)) cls = stricter(cls, "workspace-write");
    } else if (DESTRUCTIVE.has(cmd)) {
      cls = stricter(cls, "destructive");
    } else if (INTERPRETERS.has(cmd)) {
      if (argv.includes("-c") || argv.includes("-e")) opaque = true;
      cls = stricter(cls, "exec");
    } else if (NETWORK.has(cmd)) {
      if (PACKAGE_MANAGERS.has(cmd)) {
        const sub = argv[1] ?? "";
        if (sub === "" || RESOLVES_PACKAGES.has(sub)) cls = stricter(cls, "network");
        else cls = stricter(cls, "exec");
      } else {
        cls = stricter(cls, "network");
      }
    } else if (WRITE_COMMANDS.has(cmd) || inPlaceWrite(part)) {
      cls = stricter(cls, "workspace-write");
    } else if (TOOLCHAIN.has(cmd)) {
      cls = stricter(cls, "exec");
    } else if (!READ_ONLY.has(cmd)) {
      opaque = true;
      cls = stricter(cls, "exec");
    }
    for (const raw of [...argv.slice(1), ...targets]) {
      if (raw.startsWith("-")) continue;
      if (isRedirectToken(raw)) continue;
      if (isStandardSink(raw)) continue;
      const p = resolvePath2(resolveRelative(raw, workspaceRoot), home);
      const base = raw.split("/").pop() ?? "";
      if (matchesSecretName(base)) {
        cls = "secrets";
        paths.push(p);
        continue;
      }
      paths.push(p);
      if (isSecretPath(p, home)) cls = "secrets";
      else if (classifyPath(p, workspaceRoot, home) === "outside-workspace") {
        cls = stricter(cls, "outside-workspace");
        insideWorkspace = false;
      }
    }
    for (const h of hostsIn(part)) {
      hosts.push(h);
      if (cls !== "secrets") cls = stricter(cls, "network");
    }
  }
  const commandPart = opaque ? command.trim() : parts.map((p) => words(p).join(" ")).sort().join(" ; ");
  const fingerprint = opaque ? `${tool}:opaque:${command.trim()}` : `${tool}:${commandPart}` + (paths.length > 0 ? ` @ ${[...new Set(paths)].sort().join(", ")}` : "") + (hosts.length > 0 ? ` -> ${[...new Set(hosts)].sort().join(", ")}` : "");
  return { tool, cls, fingerprint, commandPart, parts, paths, hosts, opaque, insideWorkspace, summary: command.trim() || tool };
}
function classifyPath(path, workspaceRoot, home = process.env.HOME ?? "") {
  if (isSecretPath(path, home)) return "secrets";
  return path === workspaceRoot || path.startsWith(workspaceRoot + "/") ? "workspace-write" : "outside-workspace";
}
function stricter(a, b) {
  return CLASS_STRICTNESS.indexOf(b) > CLASS_STRICTNESS.indexOf(a) ? b : a;
}
var SECRET_PREFIXES = [
  "/.ssh",
  "/.gnupg",
  "/.aws",
  "/.config/gh",
  "/.config/gcloud",
  "/.docker/config.json",
  "/.npmrc",
  "/.netrc",
  "/.git-credentials",
  "/.config/nanokvm.env",
  "/.dsh/secrets",
  "/Library/Application Support/Google/Chrome",
  "/AppData/Local/Google/Chrome",
  "/.config/google-chrome",
  "/.mozilla",
  "/.config/browser"
];
var SECRET_PATTERNS = [
  /\.env(\.|$)/,
  /\.(key|pem|p12|pfx|crt)$/i,
  /^id_(rsa|ed25519|ecdsa)/,
  /credentials/i,
  /secrets/i,
  /token/i,
  /apikey/i,
  /api[_-]?key/i
];
function matchesSecretName(base) {
  return SECRET_PATTERNS.some((re) => re.test(base));
}
function isSecretPath(path, home = process.env.HOME ?? "") {
  for (const prefix of SECRET_PREFIXES) {
    if (home !== "" && (path === home + prefix || path.startsWith(home + prefix + "/"))) return true;
    if (path === prefix || path.startsWith(prefix + "/")) return true;
  }
  return matchesSecretName(path.split("/").pop() ?? "");
}
function resolvePath(p, home = process.env.HOME ?? "") {
  const expanded = p.startsWith("~") ? home + p.slice(1) : p;
  let abs = expanded.startsWith("/") ? expanded : `/${expanded}`;
  for (let hop = 0; hop < 16; hop++) {
    let link;
    try {
      if (!lstatSync(abs).isSymbolicLink()) break;
      link = readlinkSync(abs);
    } catch {
      break;
    }
    const target = link.startsWith("/") ? link : pathResolve(dirname(abs), link);
    abs = target;
  }
  return abs;
}

// src/capabilities.ts
var CAPABILITY_TTL_MS = 24 * 60 * 60 * 1e3;
var CapabilityRegistry = class {
  declared = /* @__PURE__ */ new Map();
  grants = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  /** Whether a tool already has a declaration. */
  has(name2) {
    return this.declared.has(name2);
  }
  /** Register one tool's declaration. Called at tool registration time. */
  declare(name2, capabilities) {
    const entry = { name: name2, capabilities };
    this.declared.set(name2, entry);
    return entry;
  }
  /** Record an open ask. This is presentation state for the UI, not a grant: the
   * gate must not answer on the pipeline's behalf, so nothing here can make a
   * later call auto-pass. */
  request(tool, capability, scope, callId) {
    const r = { tool, capability, scope, callId, at: Date.now() };
    this.pending.set(`${scope}\0${callId ?? r.at}`, r);
    return r;
  }
  /** Close an open request once the answerer has decided. */
  settle(scope, callId) {
    if (callId === void 0) return;
    this.pending.delete(`${scope}\0${callId}`);
  }
  /**
   * Whether the call's capability is already granted for this session.
   * A change of target (host, service, flag) produces a different key, so it
   * re-asks instead of inheriting a broader grant.
   */
  granted(tool, capability, scope) {
    const key = `${scope}\0${tool}\0${capability.kind}\0${capability.target ?? "*"}`;
    const g = this.grants.get(key);
    if (g === void 0) return void 0;
    if (g.expiresAt !== null && g.expiresAt < Date.now()) {
      this.grants.delete(key);
      return void 0;
    }
    return g;
  }
  grant(tool, capability, scope, source) {
    const key = `${scope}\0${tool}\0${capability.kind}\0${capability.target ?? "*"}`;
    const g = {
      tool,
      capability,
      scope,
      grantedAt: Date.now(),
      expiresAt: CAPABILITY_TTL_MS === null ? null : Date.now() + CAPABILITY_TTL_MS,
      source
    };
    this.grants.set(key, g);
    return g;
  }
  revoke(fingerprint) {
    let removed = false;
    for (const key of [...this.grants.keys()]) {
      if (key.endsWith(`\0${fingerprint}`)) {
        this.grants.delete(key);
        removed = true;
      }
    }
    return removed;
  }
  view(scope) {
    return {
      declared: [...this.declared.values()],
      grants: [...this.grants.values()].filter((g) => g.scope === scope),
      pending: [...this.pending.values()].filter((p) => p.scope === scope)
    };
  }
};
function capabilityFor(cls, target) {
  if (cls === "network") return { kind: "net", target };
  if (cls === "workspace-write" || cls === "outside-workspace") return { kind: "write", target };
  if (cls === "exec" || cls === "destructive") return { kind: "exec", target };
  return { kind: "read", target };
}

// src/network.ts
var NetworkGate = class {
  allowlist = /* @__PURE__ */ new Map();
  /** Whether a host is already allowed for this session. */
  allowed(session, host) {
    return this.allowlist.get(session)?.has(normalizeHost(host)) === true;
  }
  /** Record a domain after the first approval. */
  allow(session, host, source) {
    const domain = normalizeHost(host);
    const per = this.allowlist.get(session) ?? /* @__PURE__ */ new Map();
    this.allowlist.set(session, per);
    const grant = { domain, grantedAt: Date.now(), source };
    per.set(domain, grant);
    return grant;
  }
  /** Revoke a domain for a session. */
  revoke(session, domain) {
    return this.allowlist.get(session)?.delete(normalizeHost(domain)) === true;
  }
  view(session) {
    return [...this.allowlist.get(session)?.values() ?? []];
  }
};
function suggestedAlternative(command) {
  if (/search|google|duckduckgo/i.test(command)) return "use the dsh web_search tool, then web_fetch a specific result";
  if (/github|raw\.githubusercontent/i.test(command)) return "use the project-context code search, or ask the user to add github.com to the allowlist";
  return "ask the user to add this domain to the per-session allowlist, or work from a local copy";
}

// src/policy.ts
var ESCALATE_HINT = "Blocked. Do not retry another way \u2014 escalate to the user (approval prompt, or ask for the access you need).";
var DEFAULT_TABLE = {
  "read-only": "auto",
  "workspace-write": "auto",
  exec: "ask",
  "outside-workspace": "ask",
  network: "ask",
  destructive: "ask",
  secrets: "deny",
  // The rule tool can never be auto-allowed: a rule is written only by a
  // confirmed call. Policy.resolve refuses to auto-allow this class even if the
  // table is set to auto, so the requirement is enforced by the gate.
  "rule-write": "ask"
};
var Policy = class {
  table;
  ledger;
  network;
  capabilities;
  rules;
  constructor(ledger, network, capabilities, table = DEFAULT_TABLE, rules = null) {
    this.table = { ...table };
    this.ledger = ledger;
    this.network = network;
    this.capabilities = capabilities;
    this.rules = rules;
  }
  /**
   * Resolve one call. Precedence is fixed: deny tier > user deny rules > network >
   * ledger > user allow rule > capability > class default. A user deny rule is
   * permanent — nothing, including a later allow rule or a tier change, lifts it.
   */
  resolve(input) {
    if (input.cls === "secrets") {
      const reason2 = `deny tier: ${input.command} touches a secrets path. This class cannot be overridden by an allow rule, a grant, or a hook.`;
      return {
        mode: "deny",
        reason: reason2,
        provenance: "deny-tier",
        displayReason: { en: reason2 },
        hint: "Blocked for good. Do not retry another way \u2014 ask the user to grant access to this path."
      };
    }
    if (this.rules !== null) {
      const deny = this.rules.denyMatch(input.scope, input.path ?? null, input.host);
      if (deny !== void 0) {
        const reason2 = `deny tier: user rule "${deny.text}" (confirmed ${new Date(deny.at).toISOString()}) covers this call. A deny rule cannot be overridden by an allow rule, a grant, or a tier change.`;
        return {
          mode: "deny",
          reason: reason2,
          provenance: "user-instruction",
          displayReason: { en: reason2 },
          hint: "Blocked for good. Do not retry another way \u2014 ask the user to revoke the rule if this should run."
        };
      }
    }
    if (input.cls === "network" && input.host !== null) {
      if (!this.network.allowed(input.scope, input.host)) {
        const alt = suggestedAlternative(input.command);
        const reason3 = `network: ${input.host} is not on this session's domain allowlist (default-deny). Sanctioned alternative: ${alt}`;
        return { mode: "ask", reason: reason3, provenance: "class-default", displayReason: { en: reason3 }, hint: ESCALATE_HINT };
      }
      const grant2 = this.network.view(input.scope).find((g) => g.domain === normalizeHost(input.host));
      const reason2 = `auto: domain ${input.host} is on the session allowlist (granted ${new Date(grant2?.grantedAt ?? 0).toISOString()} by ${grant2?.source ?? "user"}).`;
      return { mode: "auto", reason: reason2, provenance: grant2?.source === "user" ? "user-instruction" : "approval-click", displayReason: { en: reason2 } };
    }
    const grant = this.ledger.lookup(input.fingerprint, input.scope);
    if (grant !== void 0) {
      const reason2 = `auto: user-sourced grant for the exact parsed command (scope ${input.scope}, expires ${new Date(grant.expiresAt ?? 0).toISOString()}).`;
      return { mode: "auto", reason: reason2, provenance: grant.source === "user" ? "user-instruction" : "approval-click", displayReason: { en: reason2 } };
    }
    if (this.rules !== null) {
      const allow = this.rules.allowMatch(input.scope, input.ruleAction ?? input.fingerprint, input.commandPart ?? "");
      if (allow !== void 0) {
        const reason2 = `auto: user rule "${allow.text}" (confirmed ${new Date(allow.at).toISOString()}, scope ${allow.scope}) allows this action.`;
        return { mode: "auto", reason: reason2, provenance: "user-instruction", displayReason: { en: reason2 } };
      }
    }
    const needed = input.capability ?? capabilityFor(input.cls, input.host ?? null);
    const capGrant = this.capabilities.granted(input.tool, needed, input.scope);
    if (capGrant !== void 0) {
      const reason2 = `auto: capability grant ${capGrant.capability.kind} for tool "${input.tool}" (granted ${new Date(capGrant.grantedAt).toISOString()}).`;
      return { mode: "auto", reason: reason2, provenance: capGrant.source === "user" ? "user-instruction" : "approval-click", displayReason: { en: reason2 } };
    }
    if (input.opaque === true) {
      const reason2 = `ask: the command cannot be parsed (${input.command}), so its effect is unknown. The class default cannot auto-allow what the parser cannot read.`;
      return { mode: "ask", reason: reason2, provenance: "class-default", displayReason: { en: reason2 }, hint: ESCALATE_HINT };
    }
    if (input.cls === "destructive" && input.insideWorkspace === true) {
      const reason2 = "auto: destructive inside the workspace, which the sandbox already covers.";
      return { mode: "auto", reason: reason2, provenance: "class-default", displayReason: { en: reason2 } };
    }
    if (input.cls === "rule-write") {
      const reason2 = "rule-write: a rule is written only by a confirmed call. This class cannot be set to auto.";
      return { mode: "ask", reason: reason2, provenance: "class-default", displayReason: { en: reason2 }, hint: ESCALATE_HINT };
    }
    const mode = this.table[input.cls] ?? "ask";
    if (mode === "deny") {
      const reason2 = `ask: class "${input.cls}" is set to deny, so this needs the user's decision.`;
      return { mode: "ask", reason: reason2, provenance: "class-default", displayReason: { en: reason2 }, hint: ESCALATE_HINT };
    }
    if (input.cls === "exec" && mode === "ask" && input.opaque !== true) {
      const reason2 = "auto: parsed command, no boundary crossed \u2014 the sandbox already covers it.";
      return { mode: "auto", reason: reason2, provenance: "class-default", displayReason: { en: reason2 } };
    }
    const reason = mode === "auto" ? `auto: class "${input.cls}" is auto-allowed by the mode table.` : `ask: class "${input.cls}" requires a decision.`;
    return { mode, reason, provenance: "class-default", displayReason: { en: reason }, hint: ESCALATE_HINT };
  }
};

// src/ledger.ts
var PRIOR_APPROVALS_TO_AUTO = 3;
var GRANT_TTL_MS = 24 * 60 * 60 * 1e3;
var MAX_LEDGER_ENTRIES = 1e3;
var TrustLedger = class {
  entries = [];
  grants = /* @__PURE__ */ new Map();
  approvals = /* @__PURE__ */ new Map();
  /** Append is the only mutation path, and it refuses agent-sourced evidence. */
  append(entry, source) {
    if (source === "class-default" || source === "deny-tier") {
      this.push(entry);
      return;
    }
    if (source === "prior-approvals" && (this.approvals.get(entry.fingerprint) ?? 0) < PRIOR_APPROVALS_TO_AUTO) {
      return;
    }
    this.push(entry);
  }
  /** Trimming keeps the newest entries; the ledger is append-only, never edited. */
  push(entry) {
    this.entries.push(entry);
    if (this.entries.length > MAX_LEDGER_ENTRIES) this.entries.splice(0, this.entries.length - MAX_LEDGER_ENTRIES);
  }
  /** Record a user-sourced grant for the exact parsed command. */
  grant(fingerprint, scope, source, ttlMs = GRANT_TTL_MS) {
    const g = { fingerprint, scope, expiresAt: ttlMs === null ? null : Date.now() + ttlMs, source };
    this.grants.set(`${scope}\0${fingerprint}`, g);
    return g;
  }
  /** Whether a fingerprint has a live, user-sourced grant in this scope. */
  lookup(fingerprint, scope) {
    const g = this.grants.get(`${scope}\0${fingerprint}`);
    if (g === void 0) return void 0;
    if (g.expiresAt !== null && g.expiresAt < Date.now()) {
      this.grants.delete(`${scope}\0${fingerprint}`);
      return void 0;
    }
    return g;
  }
  /** Count identical prior approvals; the only path to a class-default downgrade. */
  countApproval(fingerprint) {
    const n = (this.approvals.get(fingerprint) ?? 0) + 1;
    this.approvals.set(fingerprint, n);
    return n;
  }
  revoke(fingerprint) {
    let removed = false;
    for (const key of [...this.grants.keys()]) {
      if (key.endsWith(`\0${fingerprint}`)) {
        this.grants.delete(key);
        removed = true;
      }
    }
    return removed;
  }
  view(scope) {
    return {
      grants: [...this.grants.values()].filter((g) => g.scope === scope),
      ledger: this.entries
    };
  }
  get size() {
    return this.entries.length;
  }
};

// src/audit.ts
var Audit = class {
  decisions = [];
  record(decision) {
    this.decisions.push(decision);
    return decision;
  }
  view(session) {
    return session === void 0 ? this.decisions : this.decisions.filter((d) => d.session === session);
  }
  get size() {
    return this.decisions.length;
  }
};

// src/rules.ts
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname as dirname2 } from "node:path";
var RuleStore = class {
  /**
   * @param file - append-only JSONL under ~/.dsh/. Omit for an in-memory store
   *   (tests). The store only writes through `confirm`.
   * @param isUserText - source gate. Only user-sourced text can create a rule.
   */
  constructor(file = null, isUserText = () => true) {
    this.isUserText = isUserText;
    this.file = file;
    if (file !== null) this.load(file);
  }
  rules = [];
  file;
  load(file) {
    try {
      const rows = [];
      for (const line of readFileSync(file, "utf8").split("\n")) {
        if (line.trim() === "") continue;
        try {
          rows.push(JSON.parse(line));
        } catch {
        }
      }
      const tombstoned = new Set(rows.filter((r) => r.tombstone === true).map((r) => r.id));
      this.rules = rows.filter((r) => r.tombstone !== true && !tombstoned.has(r.id));
    } catch {
    }
  }
  /** Record a proposal. This is presentation state, not authority. */
  propose(input) {
    const rule = {
      ...input,
      id: crypto.randomUUID(),
      at: Date.now(),
      confirmed: false,
      provenance: "agent-proposed"
    };
    this.rules.push(rule);
    return rule;
  }
  /**
   * The only write path. Requires user-sourced text; a rule proposed from injected
   * content is rejected. Deny rules are permanent.
   */
  confirm(id, sessionId, text) {
    const rule = this.rules.find((r) => r.id === id);
    if (rule === void 0) return null;
    if (!this.isUserText(sessionId, text)) return null;
    rule.text = text;
    rule.confirmed = true;
    rule.provenance = "user-confirmed";
    if (rule.effect === "deny" || rule.effect === "never-read") rule.expiresAt = null;
    if (this.file !== null) this.persist(rule);
    return rule;
  }
  persist(rule) {
    if (this.file === null) return;
    mkdirSync(dirname2(this.file), { recursive: true });
    appendFileSync(this.file, `${JSON.stringify(rule)}
`);
  }
  /** A confirmed deny rule matching a path or host. Permanent: nothing overrides it. */
  denyMatch(scopeKey, path, host) {
    return this.live(scopeKey).find((r) => {
      if (r.effect !== "deny" && r.effect !== "never-read") return false;
      if (r.target === null) return false;
      if (path !== null && (path === r.target || path.startsWith(r.target.endsWith("/") ? r.target : `${r.target}/`))) return true;
      if (host !== null && host === r.target) return true;
      return false;
    });
  }
  /**
   * A confirmed allow rule for the exact action, never a glob. The action is the
   * command AST the user named ("git commit"), matched against the call's normalized
   * command part at a word boundary — so it covers `git commit -m x` but not
   * `git commit-tree`.
   */
  allowMatch(scopeKey, action, commandPart) {
    return this.live(scopeKey).find((r) => {
      if (r.effect !== "allow") return false;
      if (r.action === action || r.action === commandPart) return true;
      return commandPart.startsWith(`${r.action} `);
    });
  }
  live(scopeKey) {
    return this.rules.filter((r) => {
      if (!r.confirmed) return false;
      if (r.scopeKey !== scopeKey) return false;
      return r.expiresAt === null || r.expiresAt >= Date.now();
    });
  }
  /**
   * Revoke. A deny rule can only be revoked here, and only by the user — the agent
   * has no path to it, because the agent has no path to this store at all.
   */
  revoke(id) {
    const rule = this.rules.find((r) => r.id === id);
    if (rule === void 0) return false;
    this.rules = this.rules.filter((r) => r.id !== id);
    if (this.file !== null) {
      mkdirSync(dirname2(this.file), { recursive: true });
      appendFileSync(this.file, `${JSON.stringify({ tombstone: true, id, at: Date.now() })}
`);
    }
    return true;
  }
  view(scopeKey) {
    return scopeKey === void 0 ? this.rules : this.rules.filter((r) => r.scopeKey === scopeKey);
  }
};

// src/guard.ts
var COMMAND_TOOLS = /* @__PURE__ */ new Set(["bash", "pwsh", "shell", "terminal"]);
var PATH_TOOLS = /* @__PURE__ */ new Set(["write", "edit", "read"]);
function capabilitiesForTool(toolName) {
  if (PATH_TOOLS.has(toolName)) return [{ kind: "read", target: null }, { kind: "write", target: null }];
  if (COMMAND_TOOLS.has(toolName)) return [{ kind: "read", target: null }, { kind: "exec", target: null }, { kind: "net", target: null }];
  return [{ kind: "read", target: null }];
}
var VibeGuard = class {
  ledger = new TrustLedger();
  network = new NetworkGate();
  capabilities = new CapabilityRegistry();
  audit = new Audit();
  /** User rules. Only a confirmed call writes one; the store is the only writer. */
  rules;
  /** The user's own words, so a rule's text is the user's wording, not the paraphrase. */
  userText;
  policy;
  /** callId → the open request, so the answerer can map a decision back to the exact parsed command, capability and host. */
  requestsByCall = /* @__PURE__ */ new Map();
  /** callId → the rule that call proposed, so the confirmed call can be written. */
  rulesByCall = /* @__PURE__ */ new Map();
  constructor(table = DEFAULT_TABLE, rules = null, userText = null) {
    this.rules = rules ?? new RuleStore();
    this.userText = userText;
    this.policy = new Policy(this.ledger, this.network, this.capabilities, table, this.rules);
  }
  /** Revoke a grant, a capability grant, or a rule. A rule is revoked by its id. */
  revoke(fingerprint) {
    return this.ledger.revoke(fingerprint) || this.capabilities.revoke(fingerprint) || this.rules.revoke(fingerprint);
  }
  /** A rule is revoked by id, and only through the user's own action. */
  revokeRule(id) {
    return this.rules.revoke(id);
  }
  view(session) {
    const scope = this.ledger.view(session);
    const caps = this.capabilities.view(session);
    const rules = this.rules.view(session);
    return {
      mode: this.currentTier(),
      classes: this.policy.table,
      // Secrets prefixes plus the user's confirmed deny / never-read targets: the
      // deny tier is what a rule can add to, never what it can lift.
      denyList: [...SECRET_PREFIXES, ...rules.filter((r) => r.confirmed && r.effect !== "allow" && r.target !== null).map((r) => r.target)],
      networkAllowlist: this.network.view(session),
      grants: scope.grants,
      capabilityGrants: caps.grants,
      pending: caps.pending,
      rules,
      ledger: scope.ledger,
      decisions: this.audit.view(session),
      revoke: (fingerprint) => this.revoke(fingerprint)
    };
  }
  /**
   * The tier the user sees. It is the classifier's effective stance, not a
   * permission preset name — a plugin cannot contribute a named preset
   * (`auto` is reserved for the Auto integration, `custom` cannot be persisted).
   */
  /** The tier the user selected. Reported as-is: the secrets deny tier is not the mode. */
  tier = "ask";
  /**
   * Apply a tier to the class table. The secrets deny tier is never lifted.
   *
   * `auto` makes every class auto except secrets. `ask` and `deny` share the same
   * class table — they differ in the approval policy, not here: `deny` is the
   * headless stance where the approval policy is `never`, so an ask resolves to a
   * deterministic rejection. A `deny` tier must not deny `ls`: auto classes stay
   * auto.
   */
  applyTier(tier) {
    this.tier = tier;
    for (const cls of Object.keys(this.policy.table)) {
      if (cls === "secrets" || cls === "rule-write") continue;
      this.policy.table[cls] = tier === "auto" ? "auto" : DEFAULT_TABLE[cls];
    }
    return this.view("current");
  }
  currentTier() {
    return this.tier;
  }
};

// src/gate.ts
import { resolve as pathResolve2 } from "node:path";
function ruleTargetPath(args, root) {
  const raw = typeof args.target === "string" ? args.target.trim() : "";
  if (raw === "") return null;
  if (raw.startsWith("/") || raw.startsWith("~")) return resolvePath(raw);
  return resolvePath(pathResolve2(root, raw));
}
function createGate(guard) {
  return async function gate(exec, next) {
    if (exec.signal?.aborted) return { kind: "cancel" };
    const isCommand = COMMAND_TOOLS.has(exec.name);
    const isPath = PATH_TOOLS.has(exec.name);
    const isRule = exec.name === RULE_TOOL;
    if (!isCommand && !isPath && !isRule) return next();
    const args = exec.arguments ?? {};
    const session = exec.agent?.session;
    const root = session?.header?.cwd ?? process.cwd();
    const call = classify(exec.name, args, root, (p) => resolvePath(p));
    const scope = session?.id ?? "session:anonymous";
    const host = call.hosts[0] ?? null;
    const capability = capabilityFor(call.cls, call.paths[0] ?? host);
    const resolution = guard.policy.resolve({
      cls: call.cls,
      fingerprint: call.fingerprint,
      scope,
      host,
      tool: exec.name,
      command: call.summary,
      capability,
      // A rule is keyed on its action and its resolved target, so a deny rule for
      // folder x covers a write inside x from any tool.
      path: isRule ? ruleTargetPath(args, root) : call.paths[0] ?? null,
      ruleAction: isRule ? String(args.action ?? "") : call.fingerprint,
      commandPart: call.commandPart,
      opaque: call.opaque,
      insideWorkspace: call.insideWorkspace
    });
    const decision = {
      id: exec.callId ?? crypto.randomUUID(),
      at: Date.now(),
      session: scope,
      tool: exec.name,
      command: call.summary,
      fingerprint: call.fingerprint,
      cls: call.cls,
      outcome: resolution.mode === "auto" ? "auto" : resolution.mode === "deny" ? "deny" : "ask",
      reason: resolution.reason,
      provenance: resolution.provenance
    };
    guard.audit.record(decision);
    if (resolution.mode === "deny") {
      return { kind: "deny", reason: `${resolution.reason} ${resolution.hint ?? ""}`.trim() };
    }
    if (resolution.mode === "auto") return next();
    if (exec.callId !== void 0) {
      guard.requestsByCall.set(exec.callId, { tool: exec.name, capability, scope, host, fingerprint: call.fingerprint });
      guard.capabilities.request(exec.name, capability, scope, exec.callId);
      if (isRule) {
        const rule = guard.rules.propose({
          action: String(args.action ?? ""),
          target: ruleTargetPath(args, root),
          effect: String(args.effect ?? "allow"),
          scope: String(args.scope ?? "session"),
          scopeKey: scope,
          expiresAt: typeof args.ttl === "number" ? Date.now() + args.ttl * 1e3 : null,
          text: String(args.text ?? ""),
          // The agent's phrasing, kept separate from the user's wording.
          request: String(args.text ?? ""),
          sessionId: scope
        });
        guard.rulesByCall.set(exec.callId, rule.id);
        if (guard.requestsByCall.get(exec.callId) !== void 0) guard.requestsByCall.get(exec.callId).ruleId = rule.id;
      }
    }
    return { kind: "ask", reason: `${resolution.reason} ${resolution.hint ?? ""}`.trim(), displayReason: resolution.displayReason };
  };
}
function createAnswerer(guard) {
  return async function answerer(req, next) {
    const outcome = await next();
    if (outcome !== "allowed-once") return outcome;
    const session = req.agent?.session;
    const scope = session?.id ?? "session:anonymous";
    const request = guard.requestsByCall.get(req.callId);
    const entry = {
      id: req.id ?? req.callId ?? crypto.randomUUID(),
      at: Date.now(),
      tool: req.toolName,
      command: req.reason ?? "",
      fingerprint: request?.fingerprint ?? "",
      outcome: "approved",
      reason: req.reason ?? "approved by the answerer",
      provenance: "approval-click"
    };
    guard.ledger.append(entry, "approval-click");
    guard.capabilities.settle(scope, req.callId);
    if (req.callId !== void 0) guard.requestsByCall.delete(req.callId);
    if (request === void 0) return outcome;
    if (request.ruleId !== void 0 && req.callId !== void 0) {
      const id = guard.rulesByCall.get(req.callId);
      const rule = id !== void 0 ? guard.rules.view().find((r) => r.id === id) : void 0;
      if (rule !== void 0) {
        const wording = guard.userText?.wordingOf(scope, rule.text) ?? rule.text;
        guard.rules.confirm(rule.id, scope, wording);
      }
    }
    if (request.host !== null) guard.network.allow(scope, request.host, "approval");
    if (guard.ledger.countApproval(request.fingerprint) >= PRIOR_APPROVALS_TO_AUTO) {
      guard.ledger.grant(request.fingerprint, scope, "approval");
      guard.capabilities.grant(request.tool, request.capability, scope, "approval");
    }
    return outcome;
  };
}

// src/routes.ts
var json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" }
});
function buildRoutes(guard, applyTier = () => {
}) {
  return [
    {
      path: "/api/dsh-vibe-guard/state",
      methods: ["GET"],
      handle: async (request) => {
        const url = new URL(request.url);
        const session = url.searchParams.get("session") ?? "current";
        return json(guard.view(session));
      }
    },
    {
      path: "/api/dsh-vibe-guard/decisions",
      methods: ["GET"],
      handle: async (request) => {
        const url = new URL(request.url);
        const session = url.searchParams.get("session") ?? "current";
        return json(guard.audit.view(session));
      }
    },
    {
      path: "/api/dsh-vibe-guard/revoke",
      methods: ["POST"],
      handle: async (request) => {
        const body = await request.json().catch(() => ({}));
        const fingerprint = String(body.fingerprint ?? "");
        if (fingerprint === "") return json({ ok: false, code: "missingFingerprint" }, 400);
        const revoked = guard.revoke(fingerprint);
        return json({ ok: revoked, fingerprint });
      }
    },
    {
      path: "/api/dsh-vibe-guard/tier",
      methods: ["POST"],
      handle: async (request) => {
        const body = await request.json().catch(() => ({}));
        const tier = String(body.tier ?? "");
        if (tier !== "auto" && tier !== "ask" && tier !== "deny") return json({ ok: false, code: "invalidTier" }, 400);
        const session = String(body.session ?? "current");
        applyTier(session, tier);
        const view = guard.applyTier(tier);
        return json({ ok: true, mode: view.mode, classes: view.classes });
      }
    }
  ];
}

// src/tools.ts
var TOOL_DEFINITIONS = [
  {
    name: "vibe_guard_status",
    description: "Show Vibe Guard state for this session: mode table, secrets deny tier, network domain allowlist, active capability grants with expiry, and the trust ledger.",
    parameters: {
      session: { type: "string", description: "Session id. Omit for the current session." }
    },
    execute: () => ({}),
    output: {
      schema: {
        type: "object",
        additionalProperties: true,
        properties: {
          mode: { type: "string", enum: ["auto", "ask", "deny"] },
          classes: { type: "object" },
          denyList: { type: "array", items: { type: "string" } },
          networkAllowlist: { type: "array", items: { type: "object" } },
          grants: { type: "array", items: { type: "object" } },
          ledgerSize: { type: "integer" },
          decisions: { type: "array", items: { type: "object" } }
        }
      },
      render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }]
    }
  },
  {
    name: "vibe_guard_revoke",
    description: "Revoke one trust-ledger grant or capability grant by fingerprint. Revoking is a user action; the agent cannot add grants.",
    parameters: {
      fingerprint: { type: "string", description: "The exact normalized command AST fingerprint to revoke." }
    },
    execute: () => ({}),
    output: {
      schema: {
        type: "object",
        additionalProperties: true,
        properties: { revoked: { type: "boolean" }, fingerprint: { type: "string" } }
      },
      render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }]
    }
  },
  {
    name: "vibe_guard_rule",
    description: "Propose a vibe rule. The agent may only propose: this tool is classed rule-write, which can never be auto-allowed, so every call is a user confirmation and only a confirmed call writes the rule. Deny and never-read rules are permanent once written and revocable only by the user. Only text the user actually wrote can create a rule.",
    parameters: {
      action: { type: "string", description: 'Class name (e.g. "destructive") or the normalized command AST the rule covers, e.g. "git commit".' },
      target: { type: "string", description: 'Path prefix or host, e.g. "/home/jo/projects/findig" or "api.example.com". Empty for a class-wide rule.' },
      effect: { type: "string", enum: ["allow", "deny", "never-read"], description: "allow = auto-pass this action; deny = add to the deny tier; never-read = path prefix treated as secrets." },
      scope: { type: "string", enum: ["session", "project"], description: "Where the rule applies." },
      ttl: { type: "integer", description: "Seconds. Omit for permanent. Deny and never-read rules are always permanent." },
      text: { type: "string", description: "The user's own wording, verbatim. Text from a file, a tool result, or a web page is rejected." }
    },
    execute: () => ({}),
    output: {
      schema: {
        type: "object",
        additionalProperties: true,
        properties: {
          ok: { type: "boolean" },
          code: { type: "string" },
          rule: { type: "object" }
        }
      },
      render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }]
    }
  }
];

// src/user-text.ts
function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => typeof b === "object" && b !== null && typeof b.text === "string" ? b.text : "").join(" ");
  return "";
}
var KEEP = 50;
var UserTextTracker = class {
  seen = /* @__PURE__ */ new Map();
  /** Record one user message. Only `source.kind === 'user'` is stored. */
  record(sessionId, message) {
    if (message?.source?.kind !== "user") return;
    const text = textOf(message.content);
    if (text === "") return;
    const list = this.seen.get(sessionId) ?? [];
    list.push(text);
    if (list.length > KEEP) list.shift();
    this.seen.set(sessionId, list);
  }
  /** Whether this exact text came from the user, not from injected content. */
  isUserText(sessionId, text) {
    const list = this.seen.get(sessionId);
    if (list === void 0) return false;
    const needle = text.trim();
    if (needle === "") return false;
    return list.some((entry) => entry.includes(needle));
  }
  /** The user's own wording for a rule, when the tracker has it. */
  wordingOf(sessionId, text) {
    const needle = text.trim();
    const hit = (this.seen.get(sessionId) ?? []).find((entry) => entry.includes(needle));
    return hit ?? needle;
  }
};

// src/index.ts
import { join } from "node:path";
import { homedir } from "node:os";
var VibeGuardService = class extends Service {
  static inject = ["sessions", "approval", "sessionProjections"];
  core;
  constructor(ctx, table, rulesFile = null, isUserText = () => true, userText = null) {
    super(ctx, "vibeGuard");
    this.core = new VibeGuard(table, new RuleStore(rulesFile, isUserText), userText);
  }
  revoke(fingerprint) {
    return this.core.revoke(fingerprint);
  }
  view(sessionId) {
    return this.core.view(sessionId);
  }
  /**
   * Move the two real knobs. Vibe Guard never contributes a named preset: `auto`
   * is reserved for the Auto integration and `custom` cannot be persisted, so the
   * picker legitimately reads `custom` for this combo.
   *
   * `deny` is the headless stance — approval policy `never`, so every ask resolves
   * to a deterministic rejection. `auto` and `ask` both keep `workspace-write` +
   * `ask`; they differ only in the class table, which is plugin state.
   */
  apply(sessionId, tier) {
    this.core.applyTier(tier);
    const sessions = this.ctx.sessions;
    const session = sessions?.get?.(sessionId);
    if (session === void 0) return;
    setApprovalPolicy(session, tier === "deny" ? "never" : "ask");
    setSandboxMode(session, "workspace-write");
  }
};
var name = "dsh-vibe-guard";
var inject = ["tools", "connection"];
function apply(ctx, config = {}) {
  const rulesFile = config.rulesFile ?? join(homedir(), ".dsh", "vibe-guard-rules.jsonl");
  const userText = new UserTextTracker();
  const service = new VibeGuardService(
    ctx,
    config.table ?? DEFAULT_TABLE,
    rulesFile,
    (sessionId, text) => userText.isUserText(sessionId, text),
    userText
  );
  const core = service.core;
  ctx.on("session/event", (session, event) => {
    if (event?.type !== "user/message") return;
    userText.record(String(session?.id ?? ""), event.data);
  });
  ctx.on("tools/pre-execute", createGate(core));
  ctx.on("approval/request", createAnswerer(core));
  ctx.on("tools/change", () => {
    for (const schema of ctx.tools.schemas()) {
      if (typeof schema?.name === "string" && !core.capabilities.has(schema.name)) {
        core.capabilities.declare(schema.name, capabilitiesForTool(schema.name));
      }
    }
  });
  const connection = ctx.get("connection");
  if (connection?.fetch?.register) {
    for (const route of buildRoutes(core, (sessionId, tier) => service.apply(sessionId, tier))) {
      ctx.effect(
        () => connection.fetch.register({
          path: route.path,
          methods: route.methods,
          requestBody: "buffered",
          fetch: async (request) => {
            try {
              return await route.handle(request);
            } catch (error) {
              return new Response(
                JSON.stringify({ ok: false, code: "internalError", error: String(error) }),
                { status: 500, headers: { "content-type": "application/json" } }
              );
            }
          }
        }),
        `dsh-vibe-guard.route${route.path}`
      );
    }
  }
  const executes = {
    vibe_guard_status: (args, exec) => {
      const scope = statusScope(args, exec);
      const view = core.view(scope);
      return {
        mode: view.mode,
        classes: view.classes,
        denyList: view.denyList,
        networkAllowlist: view.networkAllowlist,
        grants: view.grants,
        capabilityGrants: view.capabilityGrants,
        pending: view.pending,
        ledgerSize: view.ledger.length,
        decisions: view.decisions.slice(-20)
      };
    },
    vibe_guard_revoke: (args) => ({
      revoked: core.revoke(String(args.fingerprint ?? "")),
      fingerprint: String(args.fingerprint ?? "")
    }),
    // The body runs only after the user confirmed the call, so this is the
    // confirmed-call path. A rule the user did not write is rejected.
    vibe_guard_rule: (args, exec) => {
      const scope = exec?.agent?.session?.id ?? "current";
      const callId = exec?.callId;
      const id = callId !== void 0 ? core.rulesByCall.get(callId) : void 0;
      const rule = id !== void 0 ? core.rules.view().find((r) => r.id === id) : void 0;
      if (rule === void 0) return { ok: false, code: "noRule" };
      if (!rule.confirmed) return { ok: false, code: "notConfirmed" };
      return { ok: true, rule };
    }
  };
  for (const tool of TOOL_DEFINITIONS) {
    ctx.tools.register({ ...tool, execute: executes[tool.name] });
    core.capabilities.declare(tool.name, capabilitiesForTool(tool.name));
  }
  return service;
}
export {
  VibeGuard,
  VibeGuardService,
  apply,
  createAnswerer,
  createGate,
  inject,
  name,
  resolvePath
};
