import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { exists, gitRun, idsOf, makeHome, read, run } from './helpers.mjs';
import { fence, findSecret, parseMemory, similarity } from '../lib/core.mjs';

test('remember 追加带日期的一行，重新生成 AGENTS.md 并提交', () => {
  const home = makeHome();
  const result = run(home, ['remember', '主人习惯用 pnpm']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /已记住：L\d+#[0-9a-f]{4} 2026-12-08 主人习惯用 pnpm/);
  assert.match(read(home, 'MEMORY.md'), /^- 2026-12-08 主人习惯用 pnpm$/m);
  assert.match(read(home, 'AGENTS.md'), /- 2026-12-08 主人习惯用 pnpm/);
  assert.match(gitRun(home, ['log', '--oneline']), /memory: remember 主人习惯用 pnpm/);
});

test('remember 重复、相似、带密钥、多行、太长时拒绝', () => {
  const home = makeHome();
  assert.equal(run(home, ['remember', '主人习惯用 pnpm']).status, 0);
  assert.match(run(home, ['remember', '主人习惯用 pnpm']).stdout, /已经记过/);
  const similar = run(home, ['remember', '主人习惯用pnpm。']);
  assert.equal(similar.status, 1);
  assert.match(similar.stderr, /很像/);
  assert.equal(run(home, ['remember', 'token: ghp_FAKEfakeFAKEfake00000000']).status, 1);
  assert.equal(run(home, ['remember', '第一行\n第二行']).status, 1);
  assert.equal(run(home, ['remember', '长'.repeat(300)]).status, 1);
  assert.equal(parseMemory(read(home, 'MEMORY.md')).facts.length, 1);
});

test('--keep 标记主人的决定，--topic 写进主题文件', () => {
  const home = makeHome();
  assert.equal(run(home, ['remember', '--keep', '每周一早上发周报']).status, 0);
  assert.match(read(home, 'MEMORY.md'), /^- 2026-12-08 \[keep\] 每周一早上发周报$/m);
  assert.equal(run(home, ['remember', '--topic', '部署', '用 wrangler pages deploy']).status, 0);
  assert.match(read(home, 'memory/部署.md'), /^- 2026-12-08 用 wrangler pages deploy$/m);
  assert.equal(run(home, ['remember', '--topic', '../evil', 'x']).status, 1);
});

test('forget 把原文移进 archive；刚归档的记忆不能直接记回来', () => {
  const home = makeHome();
  run(home, ['remember', '主人习惯用 pnpm']);
  run(home, ['remember', '主人住在杭州']);
  const ambiguous = run(home, ['forget', '主人']);
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.stderr, /匹配到 2 行/);

  const [first] = idsOf(home);
  const forgot = run(home, ['forget', first.id, '--reason', '改用 bun 了']);
  assert.equal(forgot.status, 0, forgot.stderr);
  assert.doesNotMatch(read(home, 'MEMORY.md'), /pnpm/);
  assert.match(read(home, 'memory/archive.md'), /^- 2026-12-08 \| forget:改用 bun 了 \| 2026-12-08 主人习惯用 pnpm$/m);

  const readd = run(home, ['remember', '主人习惯用 pnpm']);
  assert.equal(readd.status, 1);
  assert.match(readd.stderr, /归档的记忆很像/);
  assert.equal(run(home, ['remember', '--force', '主人习惯用 pnpm']).status, 0);
});

test('journal 按月写日志', () => {
  const home = makeHome();
  const result = run(home, ['journal', '修了登录 bug | https://github.com/a/b/pull/1']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(read(home, 'memory/journal/2026-12.md'), /^- 2026-12-08 \| 修了登录 bug \| https:\/\/github.com\/a\/b\/pull\/1$/m);
});

test('build --check 能发现 AGENTS.md 过期', () => {
  const home = makeHome();
  run(home, ['build']);
  assert.equal(run(home, ['build', '--check']).status, 0);
  fs.appendFileSync(path.join(home, 'SOUL.md'), '\n- 新加的一条\n');
  assert.equal(run(home, ['build', '--check']).status, 1);
  assert.equal(run(home, ['build']).status, 0);
  assert.equal(run(home, ['build', '--check']).status, 0);
});

test('模板仓库本身不自动提交', () => {
  const home = makeHome({ config: { template: true } });
  const before = gitRun(home, ['rev-list', '--count', 'HEAD']);
  assert.equal(run(home, ['remember', '一条测试记忆']).status, 0);
  assert.equal(gitRun(home, ['rev-list', '--count', 'HEAD']), before);
});

test('init 写入配置并算出错开的做梦时间', () => {
  const home = makeHome({ config: { name: '' } });
  const result = run(home, ['init', '--name', 'scout', '--owner', 'Jin', '--timezone', 'Asia/Shanghai']);
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(read(home, 'bot.json'));
  assert.equal(config.name, 'scout');
  assert.equal(config.template, false);
  assert.match(config.dream.time, /^03:[0-5]\d$/);
  assert.ok(exists(home, 'memory/journal/.gitkeep'));
  assert.equal(run(home, ['init', '--name', 'x', '--timezone', 'Mars/Base']).status, 1);
});

test('工具函数', () => {
  assert.equal(findSecret('主人的博客在 https://example.com/posts/2026'), null);
  assert.equal(findSecret('commit 1f3e5a7c9b2d4f6e8a0c1e3f5a7b9c2d4e6f8a0b'), null);
  assert.ok(findSecret('key sk-abcdefghijklmnopqrstuvwx'));
  assert.ok(findSecret('密码：hunter2hunter2'));
  assert.ok(similarity('主人喜欢简洁的回复', '主人偏好简洁的回复') > 0.4);
  assert.ok(similarity('主人住在杭州', '部署用 wrangler') < 0.1);
  assert.equal(fence('a >>>> b'), '<<<<<\na >>>> b\n>>>>>');
  const { facts } = parseMemory('# T\n- 2026-01-01 [keep] 规则\n- 没日期\n  - 缩进的不算\n- 2026-01-02 普通\n');
  assert.deepEqual(
    facts.map((fact) => [fact.lineNo, fact.keep, fact.undated, fact.immune, fact.text]),
    [
      [2, true, false, true, '规则'],
      [3, false, true, true, '没日期'],
      [5, false, false, false, '普通'],
    ],
  );
});
