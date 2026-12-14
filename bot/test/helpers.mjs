// 测试工具：在临时目录里造一个 bot 的家，用子进程跑 CLI 和 hook。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TEMPLATE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CLI = path.join(TEMPLATE, 'bot', 'cli.mjs');
export const GUARD = path.join(TEMPLATE, 'bot', 'hooks', 'guard.mjs');

const COPY = ['bot/RULES.md', 'bot/prompts/dream.md', 'SOUL.md', 'MEMORY.md', 'CLAUDE.md', 'memory/archive.md', 'bot.json', '.gitignore'];

// 测试结束时删掉所有临时目录
const created = [];
process.on('exit', () => {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true });
});
const tempDir = (prefix) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  created.push(dir);
  return dir;
};

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

export function makeHome({ git = true, config = {}, memory } = {}) {
  const home = tempDir('bot-home-');
  for (const rel of COPY) {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    fs.copyFileSync(path.join(TEMPLATE, rel), path.join(home, rel));
  }
  const configFile = path.join(home, 'bot.json');
  const current = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(
    configFile,
    `${JSON.stringify({ ...current, template: false, name: 'Scout', owner: '主人', timezone: 'Asia/Shanghai', ...config }, null, 2)}\n`,
  );
  if (memory !== undefined) fs.writeFileSync(path.join(home, 'MEMORY.md'), memory);
  if (git) {
    gitRun(home, ['init', '-q']);
    gitRun(home, ['add', '-A']);
    gitRun(home, ['commit', '-q', '-m', 'init']);
  }
  return home;
}

export function gitRun(home, args) {
  const result = spawnSync('git', ['-C', home, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

export function env(home, extra = {}) {
  return {
    ...process.env,
    ...GIT_ENV,
    BOT_HOME: home,
    BOT_TODAY: '2026-12-08',
    BOT_T3_BIN: path.join(home, 'no-such-t3'),
    ...extra,
  };
}

export function run(home, args, extra = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: env(home, extra) });
}

export function hook(home, input, extra = {}) {
  return spawnSync(process.execPath, [GUARD], {
    encoding: 'utf8',
    input: JSON.stringify({ cwd: home, session_id: 'normal', ...input }),
    env: env(home, extra),
  });
}

export const read = (home, rel) => fs.readFileSync(path.join(home, rel), 'utf8');
export const exists = (home, rel) => fs.existsSync(path.join(home, rel));

/** 假的 t3 命令行：按 data 里的 list / show 返回 JSON。 */
export function fakeT3(home, data) {
  const dir = tempDir('fake-t3-');
  const dataFile = path.join(dir, 'data.json');
  fs.writeFileSync(dataFile, JSON.stringify(data));
  const bin = path.join(dir, 't3');
  fs.writeFileSync(
    bin,
    `#!${process.execPath}
const fs = require('node:fs');
const data = JSON.parse(fs.readFileSync(${JSON.stringify(dataFile)}, 'utf8'));
const [command, sub, ...rest] = process.argv.slice(2);
if (command === 'thread' && sub === 'list') process.stdout.write(JSON.stringify(data.list));
else if (command === 'thread' && sub === 'show') process.stdout.write(JSON.stringify(data.show[rest[0]] ?? { thread: null, messages: [], error: 'not found' }));
else process.exit(1);
`,
  );
  fs.chmodSync(bin, 0o755);
  return bin;
}

export function idsOf(home) {
  const result = run(home, ['lines', '--json']);
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout);
}
