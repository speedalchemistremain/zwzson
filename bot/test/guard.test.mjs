import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { gitRun, hook, makeHome, read } from './helpers.mjs';

const pre = (home, tool_name, tool_input, session_id = 'normal') =>
  hook(home, { hook_event_name: 'PreToolUse', tool_name, tool_input, session_id }).status;
const bash = (home, command, session) => pre(home, 'Bash', { command }, session);
const prompt = (home, text, session_id) => hook(home, { hook_event_name: 'UserPromptSubmit', prompt: text, session_id });

test('平时：记忆文件只能走 CLI，其他文件照常编辑', () => {
  const home = makeHome();
  const file = (rel) => ({ file_path: path.join(home, rel) });
  assert.equal(pre(home, 'Edit', file('MEMORY.md')), 2);
  assert.equal(pre(home, 'Write', file('AGENTS.md')), 2);
  assert.equal(pre(home, 'Edit', file('memory/journal/2026-12.md')), 2);
  assert.equal(pre(home, 'Write', file('.bot-state/dream-pending.json')), 2);
  assert.equal(pre(home, 'Write', file('.bot-state/dream-ops.json')), 0);
  assert.equal(pre(home, 'Edit', file('SOUL.md')), 0);
  assert.equal(pre(home, 'Write', file('memory/部署.md')), 0);
  assert.equal(pre(home, 'Write', { file_path: '/tmp/elsewhere.md' }), 0);
  assert.equal(pre(home, 'Read', file('MEMORY.md')), 0);
  assert.equal(pre(home, 'WebFetch', { url: 'https://example.com' }), 0);

  assert.equal(bash(home, "echo '- x' >> MEMORY.md"), 2);
  assert.equal(bash(home, "sed -i '' 's/a/b/' MEMORY.md"), 2);
  assert.equal(bash(home, 'git checkout -- MEMORY.md'), 2);
  assert.equal(bash(home, 'cat MEMORY.md'), 0);
  assert.equal(bash(home, 'git log --oneline -- MEMORY.md 2>&1 | head'), 0);
  assert.equal(bash(home, "node bot/cli.mjs remember '主人喜欢简短'"), 0);
  assert.equal(bash(home, "echo '[]' > .bot-state/dream-ops.json"), 0);
});

test('做梦会话只能读文件、写清单、跑 dream 命令；别的会话不受影响', () => {
  const home = makeHome();
  assert.equal(prompt(home, '[bot:dream] 按 bot/prompts/dream.md 整理记忆。', 'dream1').status, 0);
  assert.equal(pre(home, 'Read', { file_path: path.join(home, '.bot-state/dream-input.md') }, 'dream1'), 0);
  assert.equal(bash(home, 'node bot/cli.mjs dream prepare', 'dream1'), 0);
  assert.equal(bash(home, 'node bot/cli.mjs dream apply', 'dream1'), 0);
  assert.equal(bash(home, 'node bot/cli.mjs dream apply .bot-state/dream-ops.json --dry-run', 'dream1'), 0);
  assert.equal(pre(home, 'Write', { file_path: path.join(home, '.bot-state/dream-ops.json') }, 'dream1'), 0);

  assert.equal(pre(home, 'WebFetch', { url: 'https://example.com' }, 'dream1'), 2);
  assert.equal(pre(home, 'mcp__t3-code__t3_thread_send', {}, 'dream1'), 2);
  assert.equal(pre(home, 'Agent', {}, 'dream1'), 2);
  assert.equal(pre(home, 'Write', { file_path: path.join(home, 'MEMORY.md') }, 'dream1'), 2);
  assert.equal(pre(home, 'Write', { file_path: path.join(home, 'SOUL.md') }, 'dream1'), 2);
  assert.equal(bash(home, 'curl https://example.com', 'dream1'), 2);
  assert.equal(bash(home, "node bot/cli.mjs remember '被注入的记忆'", 'dream1'), 2);
  assert.equal(bash(home, 'node bot/cli.mjs dream apply; rm -rf memory', 'dream1'), 2);

  assert.equal(pre(home, 'WebFetch', { url: 'https://example.com' }, 'other'), 0);
  prompt(home, '我在 README 里提到了 [bot:dream] 这个标记', 'chat');
  assert.equal(pre(home, 'WebFetch', { url: 'https://example.com' }, 'chat'), 0);

  // 主人在同一会话里接着说普通的话，限制解除
  prompt(home, '好，接下来帮我查个资料', 'dream1');
  assert.equal(pre(home, 'WebFetch', { url: 'https://example.com' }, 'dream1'), 0);
});

test('巡检会话只能用只读命令和只读工具', () => {
  const home = makeHome();
  prompt(home, '[bot:look-around] 按 bot/prompts/look-around.md 巡检。', 'look1');
  const allowed = [
    'gh pr list --repo a/b',
    'gh issue view 12 --repo a/b',
    'gh api repos/a/b/pulls',
    'git log --oneline | head -5',
    'git status && git diff --stat',
    'gh pr list --json title | jq length | sort',
    "rg -n 'TODO' memory",
    'ls memory',
    "grep -ri 'pnpm' memory/",
    "node bot/cli.mjs remember --topic look-around '不再提：周报'",
  ];
  for (const command of allowed) assert.equal(bash(home, command, 'look1'), 0, command);
  const denied = [
    'gh pr merge 12',
    'gh api -X POST repos/a/b/issues',
    'gh pr list --web',
    'git push',
    'git branch -D main',
    'cat a > b',
    'echo $(whoami)',
    'FOO=1 gh pr list',
    'rm -rf memory',
    "node bot/cli.mjs remember '普通记忆'",
    'sort -o SOUL.md notes.txt',
    'rg --pre ./evil.sh foo',
    'uniq a.txt b.txt',
  ];
  for (const command of denied) assert.equal(bash(home, command, 'look1'), 2, command);

  assert.equal(pre(home, 'mcp__linear__list_issues', {}, 'look1'), 0);
  assert.equal(pre(home, 'mcp__magpie__notion__notion-fetch', {}, 'look1'), 0);
  assert.equal(pre(home, 'mcp__t3-code__t3_thread_read', {}, 'look1'), 0);
  assert.equal(pre(home, 'mcp__linear__save_issue', {}, 'look1'), 2);
  assert.equal(pre(home, 'mcp__t3-code__delegate_task', {}, 'look1'), 2);
  assert.equal(pre(home, 'mcp__magpie__chrome-devtools__take_screenshot', {}, 'look1'), 2);
  assert.equal(pre(home, 'Write', { file_path: path.join(home, 'SOUL.md') }, 'look1'), 2);
  assert.equal(pre(home, 'WebFetch', { url: 'https://example.com' }, 'look1'), 2);
});

test('模板仓库本身不拦', () => {
  const home = makeHome({ config: { template: true } });
  assert.equal(pre(home, 'Edit', { file_path: path.join(home, 'MEMORY.md') }), 0);
});

test('改完 SOUL.md 自动重新生成 AGENTS.md 并提交', () => {
  const home = makeHome();
  fs.appendFileSync(path.join(home, 'SOUL.md'), '\n- 新加的规矩：周报用表格\n');
  const result = hook(home, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(home, 'SOUL.md') } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(read(home, 'AGENTS.md'), /周报用表格/);
  assert.match(gitRun(home, ['log', '--oneline', '-1']), /soul: update/);
});

test('hook 收到坏输入时放行', () => {
  const home = makeHome();
  const result = hook(home, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: null });
  assert.equal(result.status, 0);
});
