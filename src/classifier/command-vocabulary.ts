export const DANGER_TEXT = /\brm\s+(-\w+\s+)*-\w*[rf]|rmtree|os\.(remove|unlink|rmdir)|unlink\(|\bdd\s+if=|\bmkfs|git\s+push\b[^|;&]*(--force|\s-f\b)|git\s+reset\s+--hard|git\s+clean\s+-\w*f|git\s+checkout\s+(--\s+)?\.(\s|$)|git\s+branch\s+-D|\bDROP\s+(TABLE|DATABASE|SCHEMA)|\bTRUNCATE\b|\bDELETE\s+FROM\b(?![^;]*\bWHERE\b)|\b(chmod|chown)\s+-R|\bkill\s+-9|\bpkill\b|\bkillall\b|dropdb|docker\s+(system\s+prune|volume\s+(rm|prune)|rm\s+-f)|systemctl\s+(stop|disable|mask)|\b(shutdown|reboot)\b|\|\s*(sudo\s+)?(ba|z)?sh\b|\bsudo\b/i
/** Commands that print file contents into the model's context. */
export const DISPLAY = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'rg', 'egrep', 'fgrep', 'sed', 'awk', 'cut', 'nl', 'tac', 'od', 'xxd', 'hexdump', 'strings', 'base64', 'sort', 'uniq', 'tr', 'column', 'jq', 'diff', 'cmp', 'comm', 'paste', 'join'])

export const SYSTEM_DIR = /^\/(etc|usr|boot|bin|sbin|lib|lib64|var\/lib|sys|proc|root)(\/|$)/
export const DOCKER_DESTRUCTIVE = /^\s*(sudo\s+)?docker\s+(system\s+prune|volume\s+(rm|prune)|rm\s+-\w*f|image\s+prune|container\s+prune|network\s+prune)/
export const PATTERN_CMDS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'awk', 'sed', 'jq'])
export const DATA_FLAG = /^(-d|--data(-raw|-binary|-urlencode)?|-H|--header|-X|--request|-m|--max-time|-A|--user-agent|-w|-e|--regexp)$/

/** Commands whose sole effect is reading. */
export const READ_ONLY = new Set([
  'ls', 'cat', 'grep', 'rg', 'head', 'tail', 'wc', 'pwd', 'whoami', 'id',
  'env', 'echo', 'printf', 'find', 'tree', 'du', 'df', 'jq', 'sort', 'uniq',
  'cut', 'tr', 'file', 'stat', 'which', 'type', 'date', 'uname', 'uptime',
  'ps', 'top', 'lsof', 'realpath', 'basename', 'dirname', 'seq', 'yes',
  'xxd', 'hexdump', 'od', 'base64', 'md5sum', 'sha1sum', 'sha256sum',
  'less', 'more', 'zcat', 'gunzip', 'tar', 'unzip', 'strings', 'column',
  'awk', 'sed', 'bc', 'node', 'python', 'python3', 'deno', 'bun',
  'diff', 'cmp', 'comm', 'nl', 'tac', 'rev', 'paste', 'join',
  // shell no-ops: `cd` only moves where later relative paths resolve (tracked per command below)
  'cd', 'pushd', 'popd', 'true', 'false', 'test', '[', 'sleep', 'hostname', 'export', 'wait', 'history',
])


/** Write commands that are safe when every target is inside the workspace. */
export const WRITE_COMMANDS = new Set([
  'write', 'edit', 'touch', 'mkdir', 'cp', 'mv', 'tee', 'ln', 'install',
  'rsync', 'unzip', 'tar', 'git',
])

/** Always destructive regardless of target. */
export const DESTRUCTIVE = new Set([
  'rm', 'rmdir', 'unlink', 'shred', 'truncate', 'dd', 'mkfs', 'fdisk',
  'parted', 'wipefs', 'mkswap', 'shutdown', 'reboot', 'halt', 'poweroff',
  'kill', 'pkill', 'killall', 'chmod', 'chown', 'chgrp', 'chattr',
  'sudo', 'su', 'doas', 'pkexec', 'systemctl', 'service', 'launchctl',
  'mount', 'umount', 'crontab', 'at',
])

/** Network-capable commands. */
export const NETWORK = new Set([
  'curl', 'wget', 'nc', 'ncat', 'socat', 'ssh', 'scp', 'sftp', 'rsync',
  'ping', 'dig', 'nslookup', 'traceroute', 'host', 'whois',
  'pip', 'pip3', 'npm', 'pnpm', 'yarn', 'npx', 'uv', 'poetry', 'cargo',
  'go', 'apt', 'apt-get', 'dnf', 'pacman', 'brew', 'docker', 'podman',
  'gh', 'git', 'aws', 'gcloud', 'curlie', 'httpie', 'http',
])

/** Interpreters that can do anything, so they are never auto-allowed. */
export const INTERPRETERS = new Set(['node', 'python', 'python3', 'deno', 'bun', 'sh', 'bash', 'zsh', 'perl', 'ruby'])

/**
 * A package manager only touches the network when it resolves or publishes a package.
 * `npm test` is a local runner — classing every npm call as network is what made the
 * plugin feel hostile. Only these subcommands reach the registry.
 */
export const PACKAGE_MANAGERS = new Set(['pip', 'pip3', 'npm', 'pnpm', 'yarn', 'npx', 'uv', 'poetry', 'cargo', 'go'])
export const RESOLVES_PACKAGES = new Set([
  'install', 'i', 'ci', 'add', 'remove', 'uninstall', 'update', 'upgrade', 'fetch',
  'publish', 'search', 'view', 'outdated', 'get', 'download', 'pull',
])

/**
 * Known build/test runners. They execute arbitrary project code, so they are still
 * `exec`, but the command itself is parsed and its effect is bounded by the sandbox —
 * `npm test` should not need a prompt. An unknown binary is not in this set and stays
 * ask, because the classifier cannot tell what it does.
 */
export const TOOLCHAIN = new Set([
  'npm', 'pnpm', 'yarn', 'npx', 'make', 'cargo', 'go', 'pytest', 'tsx', 'tsc',
  'eslint', 'prettier', 'ruff', 'black', 'pytest3', 'vite', 'jest',
])

/** Read-only git subcommands. */
export const GIT_READ = new Set(['status', 'log', 'diff', 'show', 'blame', 'ls-files', 'remote'])
/** Commands that raise privileges: they act on the system, not on a path. */
export const PRIVILEGE = new Set(['sudo', 'su', 'doas', 'pkexec'])
/** Destructive commands whose operands are words or devices, never "a file inside the workspace". */
export const SYSTEM_WIDE = new Set(['shutdown', 'reboot', 'halt', 'poweroff', 'mkfs', 'fdisk', 'parted', 'wipefs', 'mkswap', 'mount', 'umount', 'crontab', 'at'])
/** Commands that act on processes/services, not on paths: their arguments are names, so "inside the workspace" is meaningless. */
export const SERVICE = new Set(['kill', 'pkill', 'killall', 'systemctl', 'service', 'launchctl', 'docker', 'podman'])
export const SERVICE_READ_SUB = new Set(['status', 'ps', 'images', 'logs', 'list-units', 'list-unit-files', 'show', 'is-active', 'is-enabled', 'inspect', 'version', 'info'])
/** `python -m X` runs a module the parser cannot see; these are the plain dev tools. */
export const SAFE_MODULES = new Set(['pytest', 'unittest', 'json.tool', 'compileall', 'py_compile', 'black', 'ruff', 'mypy', 'flake8', 'venv'])
/** Git subcommands that destroy local state. */
export const GIT_DESTRUCTIVE = new Set(['reset', 'clean', 'rebase', 'gc', 'filter-branch'])
