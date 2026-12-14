#!/usr/bin/env node
// Claude Code hook（在 .claude/settings.json 里注册）。三件事：
// 1. 平时：不许直接编辑记忆文件，必须走 node bot/cli.mjs，防止整份重写时丢行。
// 2. 提示词以 [bot:dream] / [bot:look-around] 开头的会话，限制能用的工具：
//    做梦只能读文件、写操作清单、跑 dream 命令；巡检只能用只读命令和只读工具。
// 3. 编辑完 SOUL.md 或 bot/RULES.md 后，自动重新生成 AGENTS.md。
// 拦截用退出码 2 + stderr，Claude Code 会把 stderr 交给模型。hook 自己出错时一律放行。

import fs from 'node:fs';
import path from 'node:path';
import { FILES, botRoot, build, commitPaths, readConfig } from '../lib/core.mjs';

const root = botRoot();
let realRoot = root;
try {
  realRoot = fs.realpathSync(root);
} catch {
  // 用原路径
}

const OPS_FILE = '.bot-state/dream-ops.json';
const SESSIONS_DIR = '.bot-state/sessions';
const PROTECTED = [/^MEMORY\.md$/, /^AGENTS\.md$/, /^CLAUDE\.md$/, /^memory\/archive\.md$/, /^memory\/journal\//];
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SAFE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);
const CLI = String.raw`node\s+(?:\S*/)?bot/cli\.mjs`;
const MODE_LINE = /^\s*\[bot:(dream|look-around)\]/m;

const READ_VERBS = new Set(['get', 'list', 'search', 'read', 'fetch', 'query', 'find', 'view', 'show', 'describe', 'lookup', 'retrieve', 'whoami', 'status']);
const WRITE_VERBS = new Set([
  'create', 'update', 'delete', 'remove', 'send', 'save', 'post', 'write', 'set', 'add', 'move', 'merge', 'launch',
  'start', 'run', 'cancel', 'stop', 'apply', 'upload', 'share', 'unshare', 'comment', 'reply', 'edit', 'archive',
  'restore', 'mark', 'label', 'unlabel', 'trash', 'untrash', 'forward', 'submit', 'approve', 'close', 'open', 'rename',
  'link', 'unlink', 'watch', 'unwatch', 'spawn', 'schedule', 'configure', 'handoff', 'transfer', 'interrupt',
  'organize', 'queue', 'resolve', 'retire', 'duplicate', 'convert', 'complete', 'invoke', 'execute', 'exec', 'eval',
  'evaluate', 'click', 'fill', 'type', 'press', 'drag', 'navigate', 'install', 'sync', 'push', 'publish', 'delegate',
  'request', 'render', 'preview', 'act', 'record', 'resize', 'select', 'hover', 'handle', 'emulate', 'restore',
  'clone', 'forget', 'memorize', 'remember', 'notify', 'dismiss', 'snooze', 'pin', 'unpin', 'assign', 'invite',
]);

const deny = (reason) => {
  process.stderr.write(`${reason}\n`);
  process.exit(2);
};
const allow = () => process.exit(0);

function relPath(target, cwd) {
  if (!target) return null;
  let full = path.resolve(cwd || root, String(target));
  try {
    full = fs.realpathSync(full);
  } catch {
    try {
      full = path.join(fs.realpathSync(path.dirname(full)), path.basename(full));
    } catch {
      // 父目录也不存在，按原样比较
    }
  }
  const rel = path.relative(realRoot, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return rel === '' ? '' : null;
  return rel.split(path.sep).join('/');
}

const sessionFile = (sessionId) =>
  /^[A-Za-z0-9_-]{1,128}$/.test(String(sessionId ?? '')) ? path.join(root, SESSIONS_DIR, `${sessionId}.json`) : null;

// 做梦、巡检一次跑不了这么久；超时的标记当作失效，免得哪个会话一直被限制。
const MODE_TTL_MS = 2 * 60 * 60 * 1000;

function sessionMode(sessionId) {
  const file = sessionFile(sessionId);
  if (!file) return null;
  try {
    const { mode, since } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Date.now() - Date.parse(since) < MODE_TTL_MS ? mode ?? null : null;
  } catch {
    return null;
  }
}

function clearMode(sessionId) {
  const file = sessionFile(sessionId);
  if (file) fs.rmSync(file, { force: true });
}

function rememberMode(sessionId, mode) {
  const file = sessionFile(sessionId);
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mode, since: new Date().toISOString() }));
  // 顺手清掉一周以前的会话标记
  const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
  for (const name of fs.readdirSync(path.dirname(file))) {
    const entry = path.join(path.dirname(file), name);
    try {
      if (fs.statSync(entry).mtimeMs < cutoff) fs.rmSync(entry, { force: true });
    } catch {
      // 忽略
    }
  }
}

/** shell 命令有没有在改记忆文件或做梦状态。只读命令（cat、grep、git log）不算。 */
export function writesProtected(command) {
  if (new RegExp(`^\\s*${CLI}\\b`).test(command) && !/[;&|`<>]|\$\(/.test(command)) return false;
  const mentions = /(?:^|[\s'"/=])(?:MEMORY\.md|AGENTS\.md|CLAUDE\.md|memory\/archive\.md|memory\/journal\/|\.bot-state\/(?!dream-ops\.json\b))/.test(
    command,
  );
  if (!mentions) return false;
  return /(?:^|[^<>&0-9])>{1,2}(?!&)|[0-9]>{1,2}(?![&\d])|\btee\b|\bsed\s+(?:-[a-zA-Z]+\s+)*-[a-zA-Z]*i|\bperl\s+-[a-zA-Z]*i|\b(?:mv|cp|rm|truncate|dd|ln|install|chmod)\b|\bgit\s+(?:checkout|restore|reset|rm|mv|stash|clean)\b/.test(
    command,
  );
}

function mcpReadOnly(tool) {
  const name = tool.split('__').slice(2).join(' ');
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.some((word) => WRITE_VERBS.has(word))) return false;
  return words.some((word) => READ_VERBS.has(word));
}

const GIT_READ = new Set(['log', 'status', 'diff', 'show', 'branch', 'remote', 'rev-parse', 'shortlog', 'describe', 'blame']);
const GH_GROUPS = new Set(['pr', 'issue', 'run', 'repo', 'release', 'workflow', 'label']);
const GH_READ = new Set(['list', 'view', 'status', 'checks', 'diff']);
const PLAIN_READ = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'date', 'pwd', 'echo', 'jq', 'cut', 'tr', 'which']);

function segmentReadOnly(segment) {
  const words = segment.trim().split(/\s+/);
  const [command, sub, third] = words;
  if (!command || /^[A-Za-z_][A-Za-z0-9_]*=/.test(command)) return false;
  if (PLAIN_READ.has(command)) return true;
  // sort -o 会写文件，rg --pre 会执行命令
  if (command === 'sort') return !/\s(?:-[a-zA-Z]*o|--output)/.test(segment);
  if (command === 'rg') return !/\s--pre(?:-glob)?\b/.test(segment);
  if (command === 'find') return !/\s-(?:exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)\b/.test(segment);
  if (command === 'git') {
    if (!GIT_READ.has(sub) || /\s(?:-c|--exec\S*|--ext-diff|--output\S*)\b/.test(segment)) return false;
    if (sub === 'branch' && /\s(?:-[dDmMcC]|--delete|--move|--copy|--set-upstream\S*)\b/.test(segment)) return false;
    if (sub === 'remote' && third && !['-v', 'show', 'get-url'].includes(third)) return false;
    return true;
  }
  if (command === 'gh') {
    if (sub === 'api') return !/\s(?:-X|--method|-f|-F|--field|--raw-field|--input)\b/.test(segment);
    if (sub === 'search') return true;
    return GH_GROUPS.has(sub) && GH_READ.has(third) && !/\s--web\b/.test(segment);
  }
  if (command === 'node') {
    return new RegExp(`^\\s*${CLI}\\s+(?:lines|status|remember\\s+--topic\\s+look-around\\b)`).test(segment);
  }
  return false;
}

/** 只读命令：不许重定向和命令替换；用管道、&&、; 连起来的每一段都必须是只读的。 */
export function bashReadOnly(command) {
  const trimmed = command.trim();
  if (!trimmed || /[`<>\n]|\$\(/.test(trimmed)) return false;
  const segments = trimmed.split(/\|\||&&|;|\|/).map((part) => part.trim()).filter(Boolean);
  return segments.length > 0 && segments.every(segmentReadOnly);
}

function dreamPolicy(tool, input, target) {
  if (SAFE_TOOLS.has(tool)) allow();
  if (FILE_TOOLS.has(tool)) {
    if (target === OPS_FILE && (tool === 'Write' || tool === 'Edit')) allow();
    deny(`做梦模式只能写 ${OPS_FILE}。`);
  }
  if (tool === 'Bash') {
    const command = String(input.command ?? '').trim();
    if (new RegExp(`^${CLI}\\s+(?:dream\\s+(?:prepare|apply)|lines|status)(?:\\s+[^;&|<>\`$\\n]*)?$`).test(command)) allow();
    deny('做梦模式只能运行 node bot/cli.mjs dream prepare / dream apply / lines / status。');
  }
  deny(`做梦模式不能用 ${tool}：只能读文件、写 ${OPS_FILE}、运行 dream 命令。`);
}

function lookAroundPolicy(tool, input) {
  if (SAFE_TOOLS.has(tool)) allow();
  if (tool === 'Bash') {
    if (bashReadOnly(String(input.command ?? ''))) allow();
    deny('巡检模式只能运行只读命令（git log/status/diff/show、gh … list/view、grep、ls 等），不能重定向或改东西。');
  }
  if (tool.startsWith('mcp__')) {
    if (mcpReadOnly(tool)) allow();
    deny(`巡检模式只能用只读的查询工具，${tool} 可能会改东西或发消息。`);
  }
  deny(`巡检模式不能用 ${tool}。巡检只看不动手。`);
}

function normalPolicy(tool, input, target) {
  if (FILE_TOOLS.has(tool) && target) {
    if (PROTECTED.some((pattern) => pattern.test(target))) {
      deny(`${target} 不能直接编辑，用 node bot/cli.mjs remember / forget / journal / build 修改。`);
    }
    if (target.startsWith('.bot-state/') && target !== OPS_FILE) deny(`${target} 是做梦的内部状态，不能直接编辑。`);
  }
  if (tool === 'Bash' && writesProtected(String(input.command ?? ''))) {
    deny('不要用 shell 直接改记忆文件，用 node bot/cli.mjs remember / forget / journal / build。');
  }
  allow();
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  if (process.env.BOT_GUARD === 'off') allow();
  const event = input.hook_event_name;
  const sessionId = input.session_id;
  let config = {};
  try {
    config = readConfig(root);
  } catch {
    // bot.json 坏了也继续保护
  }

  if (event === 'UserPromptSubmit') {
    // 带标记的提示词开启受限模式；同一会话里主人接着说的普通消息解除它（主人在场，按平时的规矩来）。
    const mode = MODE_LINE.exec(String(input.prompt ?? ''))?.[1];
    if (mode && !config.template) rememberMode(sessionId, mode);
    else clearMode(sessionId);
    allow();
  }

  if (event === 'PreToolUse') {
    if (config.template === true) allow();
    const tool = String(input.tool_name ?? '');
    const toolInput = input.tool_input ?? {};
    const target = FILE_TOOLS.has(tool)
      ? relPath(toolInput.file_path ?? toolInput.notebook_path ?? toolInput.path, input.cwd)
      : null;
    const mode = sessionMode(sessionId);
    if (mode === 'dream') dreamPolicy(tool, toolInput, target);
    if (mode === 'look-around') lookAroundPolicy(tool, toolInput);
    normalPolicy(tool, toolInput, target);
  }

  if (event === 'PostToolUse') {
    const tool = String(input.tool_name ?? '');
    if (!FILE_TOOLS.has(tool)) allow();
    const toolInput = input.tool_input ?? {};
    const target = relPath(toolInput.file_path ?? toolInput.notebook_path, input.cwd);
    if (target === FILES.soul || target === FILES.rules) {
      if (build(root)) commitPaths(root, readConfig(root), [FILES.soul, FILES.rules, FILES.agents], `${target === FILES.soul ? 'soul' : 'rules'}: update`);
    }
    allow();
  }

  allow();
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('guard.mjs')) {
  try {
    main();
  } catch (error) {
    try {
      fs.mkdirSync(path.join(root, '.bot-state'), { recursive: true });
      fs.appendFileSync(path.join(root, '.bot-state', 'guard-errors.log'), `${new Date().toISOString()} ${error.stack ?? error}\n`);
    } catch {
      // 记不了日志也放行
    }
    process.exit(0);
  }
}
