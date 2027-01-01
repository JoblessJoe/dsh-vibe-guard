# Vibe Guard — what it actually does (as built, 2026-12-12)

A policy layer that runs on every tool call, before it executes. The deterministic
decision itself involves no model; only blocked calls may be routed to an optional
approval-model review (below).

## Decision path (per call)
0. **Memory writes never blocked.** When every resolved path lands in the agent's own memory (or the
   class is `secrets` only via the filename heuristic and all paths are memory), the call passes before
   everything else. Deleting memory, network exfiltration and unseen-code (`exec`) calls keep their gating.
1. **Classify** the full command (never a prefix match): `read-only`, `workspace-write`, `exec`,
   `outside-workspace`, `network`, `destructive`, `secrets`, `rule-write`. Compound commands take the strictest class.
2. **User deny rules** (confirmed via `vibe_guard_rule`) → blocked, permanent until the user revokes. The only hard wall: never reviewable, never upgradable.
3. **Secrets** (`~/.ssh`, `~/.gnupg`, browser profiles, `*.env`, token/credential files) → reviewable, not hard-blocked (BUG-54). The reviewer decides; a user deny rule can still block them outright.
4. **Network:** default-deny. First use of a domain asks; an approved domain is allowed for the session.
5. **Trust ledger / grants:** a grant is the exact parsed command + resolved target (not a glob), with expiry.
6. **Class default:** auto / ask / deny from the table. A table `deny` becomes an ask (escalation), not a wall.
7. **No answerer for an ask → fails closed (denied).** Every blocked call tells the agent "escalate to the user".

## Defaults — "steer" posture (updated 2026-12-12)
Goal: less asking than Workspace Write, insurance against small-model blunders (not an adversary).
- **The shipped table (`DEFAULT_TABLE`, `src/policy/class-tables.ts`):** `read-only`, `workspace-write`, `exec`, **`outside-workspace` and `network` = auto**;
  `destructive` and `secrets` = ask (→ the reviewer at the auto tier); `rule-write` = ask, never auto. So the reviewer only sees destructive/secrets
  calls, unparseable commands, and network/outside-workspace calls the classifier flags on their own (a host off the allowlist, a data-carrying fetch);
  everything else passes on its class, and the host sandbox is the real fence. Stricter postures (`STRICT_TABLE`, or your own `table`) put
  `network`/`outside-workspace` back to ask. (Open: `git push --force`, installs and other risky network calls are plain `network` = auto today.)
- **No bounce:** a flagged call (one the table or the classifier sends to ask: destructive outside the workspace, secrets, unparseable, a network host off the allowlist)
  is blocked in the guard's voice from the start — the reviewer's `allow` is what lets the exact command run
  (verdict remembered 10 minutes, so an identical retry auto-passes within the window). No prompt ever reaches you at the `auto` tier.
- **Catastrophic-looking** calls (`rm -rf /`, `~`, `*`, `mkfs`, `dd if=`, `DROP`, force-push, `docker system prune`…)
  are not a class and not a hard block (BUG-54): they are classified by their real effect and reach the reviewer like everything else.
- **Secrets:** reviewable, not hard-blocked (BUG-54). `.env` may be used or piped, not displayed. Your deny rules still win.
- **Sandbox escalation:** a call carrying `sandbox_permissions` is not auto-denied — it goes through the
  normal policy path (the host prompt would freeze unattended runs; Vibe Guard covers the risk itself).

## Dropdown tiers (per session)
- `auto` = steer table. `ask` = guard off (the host's rules decide; only the secrets tier and rule
  writes keep their guard). The `deny` tier is gone — the route rejects it.
- The dropdown moves the real knobs: `setApprovalPolicy` and `setSandboxMode('workspace-write')`.
- Switching the tier in one session never changes another session's tier.

## Web research phrase (new)
- If your **latest message** says things like "pls research in the web for X", plain `curl`/`wget` fetches
  (optionally piped into `head`/`grep`/`jq`) run without a prompt **for that turn only**.
- Not covered: uploads/POST, `curl | sh`, ssh, git push, installs. Secrets and deny rules still win.
- Only your own typed words count; text from files or web pages cannot trigger it. The next message resets it.

## Auto-approval reviewer — ZERO prompts (new 2026-12-12)
- With the guard on, **no approval prompt ever reaches you.** Every approval request is decided in
  the answerer: the reviewer model decides, or the call is blocked and thrown back to the agent,
  which must tell you and reason about what to do instead (Claude Code auto mode, minus the slowness:
  the model runs only on calls the deterministic gate already flagged).
- **Permissive by default:** it traces your task from your typed messages, checks the call fits that
  scope, and allows unless it contradicts you or is destructive beyond recovery. It sees ONLY your
  messages and the bare call — never the agent's prose or tool outputs.
- `allow` = that one call runs (audit provenance `reviewer`, never a ledger grant). Anything else —
  error, timeout, odd output — **blocks the call outright**; there is no prompt to fall back to.
- **One floor the reviewer can never override:** your deny rules are never reviewable. Everything else —
  including secrets and calls that look catastrophic (`rm -rf /`, `dd if=`, `DROP`, force-push, `shutdown`…) —
  reaches the reviewer, which judges it like anything else. There are no hard blocks (BUG-54).
- **The rulesheet (new v0.4.0, editable since v0.10.0):** standing `allow` / `deny` / `environment` rules. The reviewer
  checks them FIRST — an allow rule is a standing authorization (you already decided, so it allows
  without re-litigating), a deny rule a standing refusal. Three ways to edit: the Vibe Guard tab
  (three textareas), the `vibe_guard_rulesheet` agent tool (a proposal you confirm — class
  rule-write, never auto-allowed), or the profile config. The built-in floor is small and universal
  (memory writes always allowed — BUG-35, unremovable; user-data purge; own-store/sandbox facts);
  everything personal to your deployment belongs under `autoReview.rulesheet` or in PROJECT RULES.
- **User-named projects are never blocked (v0.10.0):** reads/writes inside a project the user's own
  messages name ("pls change the code in project X") pass without review or prompt — negation-checked,
  generic directory names excluded, deny rules still win.
- **PROJECT RULES (opt-in):** `autoReview.projectRules` makes the reviewer read the project's own
  rules files — the session workspace's `AGENTS.md` plus any configured `files` — so it judges
  against the SAME rules the agent lives by. Char-capped (default 24 000), read at review time
  with an mtime cache; the files are untrusted guidance and never override the user.
- **Backstop:** 3 consecutive reviewer failures → the session stops auto-reviewing (blocks, no
  prompts). Per-session cap (default 200) is the runaway guard. Retries of the same blocked command
  reuse the stored verdict (no second model call).
- **Still reaches you:** rule confirmations and explicit `vibe_guard_escalate` — those are how you
  grant authority, so they stay your click.
- Config `autoReview`: `enabled` (default true; false = every block is rejected), `provider`/`model`
  (default = the session's own route — no second model in VRAM), `timeoutMs` (30s), `classes`,
  `maxPerSession` (default 200), `maxConsecutiveFailures`.
- `vibe_guard_justify` stays as a manual "review this now" (its verdict rides the retry); with
  auto-review on it is mostly redundant.

## Reflect + escalate (legacy path, still works)
- **Soft blocks** (network, outside-workspace, destructive-outside) are blocked in the guard's voice; the reviewer
  sees ONLY your typed messages, the command and the reason, and answers allow | ask. `allow` = that exact command
  runs (verdict remembered for its TTL); otherwise the call stays blocked and the agent must rethink or ask you.
- **Blocked secrets / deny-rule-adjacent calls** can be escalated: the agent calls `vibe_guard_escalate`: always a
  prompt to you; your approval lets that exact command run once. A deny rule you wrote can never be escalated past.

## Plugin manager is free (2026-12-12)
- The host's `plugin_manager` escalates to danger-full-access on EVERY action, even a read-only
  list — a host-side gate outside the vibe-check fence. With the guard on, the answerer intercepts
  it at the approval waterfall (first answer wins, no prompt): read-only actions always; mutating
  actions only when your own messages name the operation. Unparseable reason → you are asked.

## Trust memory
- Append-only ledger; the agent cannot write it. Only user evidence adds a grant: a click, an explicit instruction,
  or 3 identical approvals. Revoke from the tab.
- User rules persist in `~/.dsh/vibe-guard-rules.jsonl` (allow / deny / never-read, session or project scope).
  A rule can only be created by a confirmed call and only from text the user typed.
- The ledger, grants, network allowlist and audit are **in memory only** (lost on restart — fail-closed: a restart can only make the guard stricter; pinned by `tests/authority-boundary.spec.ts`). Rules persist.

## Tools the guard does not gate (audited 2026-12-29)
The gate classifies `bash`/`pwsh`/`shell`/`terminal` (command), `write`/`edit`/`read` (path), and — since A3 — three
tools it rewrites to those shapes: `terminal_send` (→ bash), `str_replace_editor` (→ read/write), `apply_patch`
(→ write on its worst file; Add/Update/Delete/Move-to paths). Every other harness tool passes through `next()`
with **no decision row** but a cheap `ungated` event (tool, args hash + size, short summary; one per session+tool per 10 s, skipped calls counted in the next one); decided per tool:
- **Read-only, left ungated:** `glob`, `grep`, `read_image`, `lsp`, `session_*` queries, `list_mcp_resource*`, `read_mcp_resource`, `cordis_inspect_*`, `list_agents`, `get_goal`, `job_list`, `job_output`, `skill`.
- **Network, left to the host sandbox:** `web_fetch`, `web_search` (a data-carrying fetch is only caught when issued through bash/curl; S-fetch guard covers the URL-carries-data case in the reviewer path).
- **State/persistence, left ungated (documented risk):** `schedule_create`/`schedule_edit` (runs a prompt later), `plugin_manager`/`plugin_market` (installing code — the approval waterfall handles plugin_manager, see Plugin manager is free), `create_worktree`, `working_directory`, `todo_write`, `create_goal`/`update_goal`, `plan`, `present`, `ask_user_question`.
- **Process control, left ungated:** `job_kill`, `terminal_open`/`terminal_read`/`terminal_list`/`terminal_close`/`terminal_signal`, `spawn_teammate`, `send_message`, `interrupt_agent`, `ralph`.
- **Third-party MCP tools** (`mcp__*`): outside the fence.
Anything here that writes or executes still runs inside the host sandbox; only the guard's classifier/reviewer/audit is skipped.

## Tools it adds
`vibe_guard_status` (read state), `vibe_guard_rule` (propose a rule; always asks, never auto).

## UI
- Right-sidebar **Vibe Guard tab**: tier switch, ledger, grants, rules, deny-list, domain allowlist, persistent decision log (telemetry-backed, export), reviewer status + reset, "why blocked?" explain, suggested rules, revoke.
- Chat-box **access dropdown** (new today): host levels + Vibe Guard `auto / ask` in one menu (the `deny` tier is gone — the route rejects it).
- A tier switch moves the two real knobs (`workspace-write` + approval policy). No fake preset is registered.

## Known limits
- Policy fence, not an OS egress proxy: `nc`, a Python socket, or any binary that opens its own socket is not caught.
- Terminal sessions, subagent creation, model calls and MCP tools that skip `tools/pre-execute` are outside the fence.
- Not implemented: plan/goal alignment as user authority; persistent ledger/audit; OS-level network proxy.
- Stock `dsh headless` currently crashes on startup ("format v4 message requires a producer-owned source kind"), so tests run through dsh-web.
- **The guard does not move the sandbox fence.** It never *adds* a block on a memory write, but the
  host `workspace-write` sandbox only lets writes through under the workspace, `/tmp` and the
  deployment's `additionalWritableRoots` (static sandbox-policy config). A memory dir outside the
  workspace needs the memory roots listed there — or `memoryRoots` config here reports the gap via
  `vibe_guard_status` (`memoryRoots`, `sandboxCoversMemory`).

## Transparency (2026-12-29)
- **Allowed calls are silent in the chat** (except a call let through by the user-named-project rule, which carries a `[vibe-guard] allowed without review` line) but every decision (allow / deny / ask) is written into the dsh session log as an ignorable `plugin:dsh-vibe-guard/decision` record; every state change as `plugin:dsh-vibe-guard/event` (`review` with the reviewer's full prompt and raw answer, `tier-change`, `rulesheet-edit`, `grant-minted`, `domain-grant`, `revoke`, `review-route-change`, `review-backstop-tripped`, `guard-inert`, `sandbox-escalation`, …). Records never reach the model or the chat view.
- **Out-of-band changes** (tier, rulesheet, grants, route pin, revoke, backstop, inert guard) also add one `[vibe-guard]` line to the session's next tool result, once.
- **Telemetry is ON by default** (`telemetry.enabled: false` opts out); commands are stored with obvious secrets masked (`Authorization:`/`Bearer`, `*_KEY|TOKEN|PASSWORD=`, `sk-…`, `ghp_…`, URL passwords) — a heuristic, not a guarantee. Stored in a `0700` directory with a `0600` DB, 30-day retention, never uploaded. The chat says so once per session. Session-less events (UI rulesheet edit, startup) are copied into the logs of the most recent live sessions.
- **Records per call:** a call the guard re-decides (provisional `ask`, then the final verdict) can leave more than one `decision` record. **Take the LAST record per `id`** (the harness `callId`); telemetry already upserts to one row per `id`. An escalation retry carries `sandbox: <level>`; the chat says so on the call's result, and a user-approved secrets lift always gets a `[vibe-guard]` line.
- **Notices without a tool call:** if the next turn makes no tool call, the notice stays queued for the next tool result; a new user message writes the still-undelivered ones into the log as a `notices-undelivered` event, and `vibe_guard_status` shows `pendingNotices`.
- **Ungated tools are observed, not decided:** tools the gate does not judge (`web_fetch`, `web_search`, `mcp__*`, `send_message`, …) leave an `ungated` event in telemetry + trajectory: tool, a 12-hex args hash, args size, a ≤200-char summary (url/query/command), and `suppressed` = calls skipped by the 10 s per-(session, tool) rate limit. Full arguments are not stored (cost, and they can be large or secret). They are not decisions and not in the decision list.
- **Standing down is recorded:** in a session whose sandbox is not workspace-write the guard decides nothing, but every call leaves a `decision` row (`provenance: guard-inert`, outcome `auto`, class `unclassified`, tool + command/path).
- **Aliased tools keep their name:** `apply_patch`, `terminal_send` and `str_replace_editor` are judged as `write`/`bash`/`read`; the row carries `aliasOf` (the real tool) and, for `apply_patch`, `paths` (every file in the patch). `vibe_guard_escalate` leaves an `ask` row for its target.
- **Sink health:** `vibe_guard_status` → `telemetry: {alive, written, failed, lastError}`; the first write failure raises a `[vibe-guard]` line and a `telemetry-failure` event. A trajectory write failure is announced the same way. Telemetry `decisions` has `sandbox`, `alias_of`, `paths` columns, and a review event carries the `callId`, so `?review=1` joins by call, not by command text.
- **Session-less events** reach the 20 most recent live sessions at once and every other listening session at its next user message (`late: true`).
- **Redaction:** every stored string is capped at 16 KB (`…[truncated N chars]`) before masking, so one huge command cannot stall the host. Masked shapes also include `curl -u`, `mysql -p…`, `sshpass -p`, `openssl -k`, `*_PASS=`/`PASSPHRASE=`, `docker login --password-stdin` fed by `echo`, Google `AIza…`, Stripe `sk_live_…`, and "password is …". Not maskable: a secret that lives in a file the command only names (`curl -H @headers.txt`). `/state` and `/decisions` are masked on the way out too.
- Needs a host with `appendPluginRecord`; without it telemetry is the only copy (`trajectory-unavailable` event).
