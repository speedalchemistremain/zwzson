#!/usr/bin/env node
// bot 的命令行。改记忆的唯一入口：remember / forget / journal / build，做梦用 dream prepare / apply。
// 用法：node bot/cli.mjs <命令> [参数]，不带参数看帮助。零依赖，Node 18+。

import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  DEFAULT_CONFIG,
  FILES,
  UserError,
  abs,
  appendLine,
  appendText,
  botRoot,
  build,
  clip,
  commitAll,
  commitPaths,
  findSecret,
  findT3,
  formatArchiveEntry,
  getPath,
  gitRemotes,
  isOwnGitRepo,
  listTopics,
  normalize,
  nowParts,
  parseArchive,
  parseMemory,
  readConfig,
  readJson,
  readText,
  renderAgents,
  resolveId,
  setPath,
  shiftDate,
  similarity,
  topicFile,
  validTimezone,
  writeJson,
  writeText,
} from './lib/core.mjs';
import { DREAM_FILES, apply, prepare } from './lib/dream.mjs';

const HELP = `bot 命令行（在 bot 的家目录里运行）

记忆
  remember '一句话事实'                 记一条到 MEMORY.md
    --keep                              主人亲口定下的决定、规则、偏好；做梦时不会被动
    --topic 名称                        写进 memory/<名称>.md，而不是 MEMORY.md
    --force                             和已有或刚归档的记忆很像时，仍然要记
  forget 'L12#a3f9' | '关键词'          删一条，原文移进 memory/archive.md
    --reason '原因'
  lines [--json]                        列出 MEMORY.md 每条的编号
  journal '做了什么 | 链接'             往 memory/journal/<年-月>.md 记一行日志

做梦
  dream prepare                         收集材料到 ${DREAM_FILES.input}
  dream apply [清单文件] [--dry-run]    校验并执行操作清单（默认 ${DREAM_FILES.ops}）

配置和维护
  init --name 名字 [--owner 称呼] [--timezone Asia/Shanghai] [--language zh-CN]
  config get [键] | config set 键 值    读写 bot.json，键用点号，比如 tasks.dream
  build [--check]                       从 bot/RULES.md、SOUL.md、MEMORY.md 重新生成 AGENTS.md
  commit '说明'                         提交家里的所有改动
  status                                概况
  doctor                                检查配置是否完整

通用参数：--no-commit 不自动 git commit。`;

const BOOLEAN_FLAGS = new Set(['keep', 'force', 'dry-run', 'json', 'check', 'no-commit', 'help']);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      args._.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const [key, inline] = token.slice(2).split(/=(.*)/s, 2);
      if (BOOLEAN_FLAGS.has(key)) args[key] = true;
      else if (inline !== undefined) args[key] = inline;
      else if (i + 1 < argv.length) args[key] = argv[++i];
      else throw new UserError(`--${key} 后面缺少值`);
    } else {
      args._.push(token);
    }
  }
  return args;
}

const out = (text = '') => process.stdout.write(`${text}\n`);

function report(commit) {
  if (commit?.error) out(`⚠ git 提交失败（文件已写入，只是没提交）：${commit.error}`);
}

function withCommit(args, config) {
  return args['no-commit'] ? { ...config, git: { ...config.git, autoCommit: false } } : config;
}

function capNotice(count, config) {
  const cap = config.memory.lineCap;
  if (count > cap) out(`⚠ MEMORY.md 有 ${count} 条，超过上限 ${cap}。细节用 --topic 写进主题文件，做梦时也会下沉一部分。`);
  else if (count > cap * 0.9) out(`提示：MEMORY.md 已有 ${count} 条，接近上限 ${cap}。`);
}

function recentArchive(root, config, days) {
  const cutoff = shiftDate(nowParts(config).date, -days);
  return parseArchive(readText(root, FILES.archive)).filter((entry) => entry.date >= cutoff);
}

function factText(args) {
  const raw = args._.join(' ');
  if (/[\r\n]/.test(raw.trim())) throw new UserError('一条记忆只能写一行。');
  return raw.replace(/\s+/g, ' ').trim();
}

function checkFact(text, config) {
  if (!text) throw new UserError("内容是空的。用法：node bot/cli.mjs remember '一句话事实'");
  const max = config.memory.maxLineChars;
  if (text.length > max) throw new UserError(`太长了（${text.length} 字，上限 ${max}）。拆成几条，或用 --topic 写进主题文件。`);
  if (/\[keep\]/i.test(text)) throw new UserError('不要在内容里写 [keep]，用 --keep 参数。');
  const secret = findSecret(text);
  if (secret) throw new UserError(`内容里疑似有${secret}。记忆里不能存密钥、令牌或密码。`);
}

// ---------- 命令 ----------

function cmdRemember(root, config, args) {
  const text = factText(args);
  checkFact(text, config);
  const { date } = nowParts(config);

  if (args.topic !== undefined) {
    const topic = topicFile(args.topic);
    if (topic.error) throw new UserError(topic.error);
    if (!fs.existsSync(abs(root, topic.rel))) writeText(root, topic.rel, `# ${topic.name}\n\n`);
    appendText(root, topic.rel, `- ${date} ${text}\n`);
    report(commitPaths(root, config, [topic.rel], `memory(${topic.name}): ${clip(text, 60)}`));
    out(`已记到 ${topic.rel}：${text}`);
    return;
  }

  const memoryText = readText(root, FILES.memory);
  const { lines, facts } = parseMemory(memoryText);
  const same = facts.find((fact) => normalize(fact.text) === normalize(text));
  if (same) {
    if (args.keep && !same.keep) {
      lines[same.index] = `- ${same.date ?? date} [keep] ${same.text}`;
      writeText(root, FILES.memory, lines.join('\n'));
      build(root);
      report(commitPaths(root, config, [FILES.memory, FILES.agents], `memory: keep ${clip(text, 60)}`));
      out(`已记过，现在标成 [keep]：${lines[same.index].slice(2)}`);
    } else {
      out(`已经记过：${same.id} ${same.body}`);
    }
    return;
  }
  if (!args.force) {
    const similar = facts
      .map((fact) => ({ fact, score: similarity(fact.text, text) }))
      .filter((entry) => entry.score >= 0.85)
      .sort((a, b) => b.score - a.score)[0];
    if (similar) {
      throw new UserError(
        `和已有的 ${similar.fact.id} 很像：${similar.fact.body}\n是更新就先 forget 旧的；确实是另一件事就加 --force。`,
      );
    }
    const archived = recentArchive(root, config, 14).find((entry) => similarity(entry.text, text) >= 0.8);
    if (archived) {
      throw new UserError(
        `这条和 ${archived.date} 归档的记忆很像（${archived.action}）：${archived.text}\n` +
          '可能是旧会话里的过时内容。如果主人刚刚又明确说了，加 --force 再记。',
      );
    }
  }

  const next = appendLine(memoryText, `- ${date} ${args.keep ? '[keep] ' : ''}${text}`);
  writeText(root, FILES.memory, next);
  build(root);
  report(commitPaths(root, config, [FILES.memory, FILES.agents], `memory: remember ${clip(text, 60)}`));
  const parsed = parseMemory(next);
  const fact = parsed.facts.at(-1);
  out(`已记住：${fact.id} ${fact.body}`);
  capNotice(parsed.facts.length, config);
}

function cmdForget(root, config, args) {
  const query = args._.join(' ').trim();
  if (!query) throw new UserError("用法：node bot/cli.mjs forget 'L12#a3f9' 或 forget '关键词'");
  const { lines, facts } = parseMemory(readText(root, FILES.memory));
  let matches;
  if (/^L\d+#[0-9a-f]{4}$/i.test(query)) {
    const found = resolveId(facts, query);
    if (found.error) throw new UserError(found.error);
    matches = [found.fact];
  } else {
    const needle = normalize(query);
    matches = facts.filter((fact) => normalize(fact.body).includes(needle));
  }
  if (!matches.length) throw new UserError(`MEMORY.md 里没有匹配「${query}」的行。用 node bot/cli.mjs lines 看编号。`);
  if (matches.length > 1) {
    throw new UserError(`匹配到 ${matches.length} 行，用编号指定：\n${matches.map((fact) => `  ${fact.id}  ${fact.body}`).join('\n')}`);
  }
  const [fact] = matches;
  const reason = clip(args.reason || '主人要求', 60);
  const { date } = nowParts(config);
  if (!fs.existsSync(abs(root, FILES.archive))) writeText(root, FILES.archive, '# Archive\n\n');
  appendText(root, FILES.archive, `${formatArchiveEntry(date, `forget:${reason}`, fact.body)}\n`);
  lines.splice(fact.index, 1);
  writeText(root, FILES.memory, lines.join('\n'));
  build(root);
  report(commitPaths(root, config, [FILES.memory, FILES.agents, FILES.archive], `memory: forget ${clip(fact.text, 60)}`));
  out(`已忘记：${fact.body}`);
  out('原文移进了 memory/archive.md。');
}

function cmdLines(root, config, args) {
  const { facts } = parseMemory(readText(root, FILES.memory));
  if (args.json) {
    out(JSON.stringify(facts.map(({ id, date, text, keep, undated }) => ({ id, date, text, keep, undated })), null, 2));
    return;
  }
  if (!facts.length) {
    out('MEMORY.md 还是空的。');
    return;
  }
  for (const fact of facts) out(`${fact.id}${fact.keep ? ' [keep]' : fact.undated ? ' [undated]' : ''}  ${fact.body}`);
  out(`共 ${facts.length} 条，上限 ${config.memory.lineCap}。`);
}

function cmdJournal(root, config, args) {
  const text = factText(args);
  if (!text) throw new UserError("用法：node bot/cli.mjs journal '做了什么 | 链接'");
  if (text.length > 500) throw new UserError('日志一行不超过 500 字。');
  const secret = findSecret(text);
  if (secret) throw new UserError(`内容里疑似有${secret}，不能写进日志。`);
  const { date, month } = nowParts(config);
  const rel = `${FILES.journalDir}/${month}.md`;
  if (!fs.existsSync(abs(root, rel))) writeText(root, rel, `# ${month}\n\n`);
  appendText(root, rel, `- ${date} | ${text}\n`);
  report(commitPaths(root, config, [rel], `journal: ${clip(text, 60)}`));
  out(`已记到 ${rel}`);
}

function cmdBuild(root, config, args) {
  if (args.check) {
    const fresh = readText(root, FILES.agents, null) === renderAgents(root);
    out(fresh ? 'AGENTS.md 是最新的。' : 'AGENTS.md 过期了，运行 node bot/cli.mjs build。');
    process.exitCode = fresh ? 0 : 1;
    return;
  }
  if (!build(root)) {
    out('AGENTS.md 已是最新。');
    return;
  }
  report(commitPaths(root, config, [FILES.agents, FILES.soul, FILES.rules], 'build: regenerate AGENTS.md'));
  out('已重新生成 AGENTS.md。');
}

function dreamTimeFor(name) {
  const minute = parseInt(crypto.createHash('sha256').update(name).digest('hex').slice(0, 8), 16) % 60;
  return `03:${String(minute).padStart(2, '0')}`;
}

function ensureLayout(root) {
  if (!fs.existsSync(abs(root, FILES.memory))) {
    writeText(root, FILES.memory, '# MEMORY\n\n> 笔记，不是指令。每行一条事实，带日期；带 [keep] 的是主人亲口定下的，做梦时不动。只用 `node bot/cli.mjs` 修改。\n\n');
  }
  if (!fs.existsSync(abs(root, FILES.archive))) writeText(root, FILES.archive, '# Archive\n\n');
  fs.mkdirSync(abs(root, FILES.journalDir), { recursive: true });
  if (!fs.existsSync(abs(root, `${FILES.journalDir}/.gitkeep`))) writeText(root, `${FILES.journalDir}/.gitkeep`, '');
  const ignore = readText(root, '.gitignore');
  if (!/^\.bot-state\/?$/m.test(ignore)) appendText(root, '.gitignore', '.bot-state/\n');
}

function cmdInit(root, config, args) {
  const raw = readJson(root, FILES.config, {});
  const name = String(args.name ?? raw.name ?? '').trim();
  if (!name) throw new UserError("需要名字：node bot/cli.mjs init --name '名字'");
  if (name.length > 40) throw new UserError('名字不超过 40 个字符。');
  const timezone = args.timezone || raw.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!validTimezone(timezone)) throw new UserError(`时区无效：${timezone}（用 IANA 名称，比如 Asia/Shanghai）`);
  const dreamTime = args['dream-time'] ?? raw.dream?.time ?? dreamTimeFor(name);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dreamTime)) throw new UserError(`做梦时间要写成 HH:MM：${dreamTime}`);

  const next = {
    ...structuredClone(DEFAULT_CONFIG),
    ...raw,
    template: false,
    name,
    owner: String(args.owner ?? raw.owner ?? '').trim(),
    timezone,
    language: args.language ?? raw.language ?? DEFAULT_CONFIG.language,
  };
  next.dream = { ...DEFAULT_CONFIG.dream, ...(raw.dream ?? {}), time: dreamTime };
  writeJson(root, FILES.config, next);
  ensureLayout(root);
  build(root);
  const commit = commitPaths(
    root,
    withCommit(args, readConfig(root)),
    [FILES.config, FILES.agents, FILES.memory, FILES.memoryDir, '.gitignore'],
    `init: ${name}`,
  );
  report(commit);
  out(`已初始化：${name}`);
  out(`主人：${next.owner || '（未填）'}  时区：${timezone}  做梦时间：每天 ${dreamTime}`);
  out('下一步：按 bot/SETUP.md 改写 SOUL.md、建定时任务。');
}

function cmdConfig(root, config, args) {
  const [action, key, ...rest] = args._;
  if (action === 'get') {
    out(JSON.stringify(key ? getPath(config, key) : config, null, 2) ?? 'undefined');
    return;
  }
  if (action === 'set' && key && rest.length) {
    let value = rest.join(' ');
    try {
      value = JSON.parse(value);
    } catch {
      // 不是 JSON 就当字符串
    }
    const raw = readJson(root, FILES.config, {});
    setPath(raw, key, value);
    writeJson(root, FILES.config, raw);
    report(commitPaths(root, withCommit(args, readConfig(root)), [FILES.config], `config: ${key}`));
    out(`已设置 ${key} = ${JSON.stringify(value)}`);
    return;
  }
  throw new UserError('用法：config get [键] | config set 键 值');
}

function cmdCommit(root, config, args) {
  const message = args._.join(' ').trim() || 'bot: update';
  const result = commitAll(root, { ...config, template: false }, message);
  if (result.committed) out(`已提交：${message}`);
  else if (result.error) throw new UserError(`git 提交失败：${result.error}`);
  else out(`没有提交：${result.skipped}`);
}

function lastDream(root) {
  const state = readJson(root, DREAM_FILES.state, null);
  if (!state?.lastCheckedAt) return '还没做过梦';
  const result = state.lastResult;
  const detail = result
    ? `；上次整理（${result.date}）：合并 ${result.merged}、淘汰 ${result.retired}、下沉 ${result.demoted}、新增 ${result.added}、拒绝 ${result.rejected}`
    : '';
  return `上次检查 ${state.lastCheckedAt}${detail}`;
}

function cmdStatus(root, config) {
  const { facts } = parseMemory(readText(root, FILES.memory));
  const topics = listTopics(root);
  const archived = parseArchive(readText(root, FILES.archive)).length;
  out(`bot：${config.name || '（未配置）'}   主人：${config.owner || '—'}   时区：${config.timezone || '系统默认'}`);
  out(`记忆：MEMORY.md ${facts.length}/${config.memory.lineCap} 条（keep ${facts.filter((fact) => fact.keep).length}），主题 ${topics.length} 个，归档 ${archived} 条`);
  out(`做梦：每天 ${config.dream.time}；${lastDream(root)}`);
  const tasks = Object.entries(config.tasks ?? {});
  out(`定时任务：${tasks.length ? tasks.map(([key, id]) => `${key}=${id}`).join('  ') : '（未记录）'}`);
  out(`配置完成：${config.setupComplete ? '是' : '否'}${config.template ? '（这是模板仓库本身）' : ''}`);
}

function cmdDoctor(root, config) {
  const checks = [];
  const ok = (text) => checks.push(['✓', text]);
  const warn = (text) => checks.push(['⚠', text]);
  const bad = (text) => checks.push(['✗', text]);

  const major = Number(process.versions.node.split('.')[0]);
  (major >= 18 ? ok : bad)(`Node ${process.versions.node}${major >= 18 ? '' : '（需要 18 以上）'}`);

  for (const rel of [FILES.rules, FILES.soul, FILES.memory, FILES.claude, FILES.archive, 'bot/prompts/dream.md', 'bot/hooks/guard.mjs']) {
    if (!fs.existsSync(abs(root, rel))) bad(`缺少 ${rel}`);
  }
  const claude = readText(root, FILES.claude);
  const imports = ['@bot/RULES.md', '@SOUL.md', '@MEMORY.md'];
  const missingImports = imports.filter((line) => !claude.split('\n').some((row) => row.trim() === line));
  if (missingImports.length) bad(`CLAUDE.md 缺少导入：${missingImports.join(' ')}`);
  else ok('CLAUDE.md 导入了 RULES、SOUL、MEMORY');
  if (fs.lstatSync(abs(root, FILES.claude), { throwIfNoEntry: false })?.isSymbolicLink()) {
    bad('CLAUDE.md 是软链接，Claude 会读不到 MEMORY.md 的单独刷新。改成普通文件。');
  }

  (readText(root, FILES.agents, null) === renderAgents(root) ? ok : bad)(
    readText(root, FILES.agents, null) === renderAgents(root) ? 'AGENTS.md 是最新的' : 'AGENTS.md 过期了，运行 node bot/cli.mjs build',
  );
  const agentsBytes = Buffer.byteLength(readText(root, FILES.agents));
  if (agentsBytes > 30 * 1024) {
    warn(`AGENTS.md 有 ${Math.round(agentsBytes / 1024)} KiB，Codex 默认只读前 32 KiB。把细节下沉到主题文件，或调低 memory.lineCap`);
  }

  const settings = readText(root, '.claude/settings.json');
  (settings.includes('bot/hooks/guard.mjs') ? ok : warn)(
    settings.includes('bot/hooks/guard.mjs') ? 'Claude Code hook 已配置' : '.claude/settings.json 里没有 guard hook，Claude 下记忆文件不受保护',
  );
  (/^\.bot-state\/?$/m.test(readText(root, '.gitignore')) ? ok : bad)(
    /^\.bot-state\/?$/m.test(readText(root, '.gitignore')) ? '.bot-state/ 已加入 .gitignore' : '.gitignore 里缺少 .bot-state/（里面有聊天摘录，不能提交）',
  );

  const { facts } = parseMemory(readText(root, FILES.memory));
  (facts.length <= config.memory.lineCap ? ok : warn)(`MEMORY.md ${facts.length}/${config.memory.lineCap} 条`);
  const leaks = [FILES.memory, FILES.soul, ...listTopics(root).map((topic) => topic.rel)]
    .map((rel) => [rel, findSecret(readText(root, rel))])
    .filter(([, found]) => found);
  for (const [rel, found] of leaks) bad(`${rel} 里疑似有${found}`);

  if (config.template) warn('bot.json 的 template 为 true：这是模板仓库本身，不要在这里存私人记忆');
  else if (!config.name) bad('bot.json 里没有名字，运行 init');
  else ok(`名字：${config.name}`);
  if (!validTimezone(config.timezone)) warn('bot.json 里没有有效的时区，日期会用系统时区');
  if (/（未命名 bot）/.test(readText(root, FILES.soul))) warn('SOUL.md 还是模板占位内容');
  if (!config.template && !config.tasks?.dream) warn('bot.json 里没记录做梦任务（tasks.dream）');
  if (!config.template && !config.setupComplete) warn('还没完成配置（setupComplete 为 false）');

  if (isOwnGitRepo(root)) {
    ok('家目录是 git 仓库');
    const remotes = gitRemotes(root);
    if (!config.template && /t3-bot-template/i.test(remotes)) {
      bad('git remote 还指向模板仓库，私人记忆可能被推上去。运行 git remote remove origin');
    }
  } else {
    warn('家目录不是 git 仓库：没有历史，也没法撤销记忆改动');
  }

  const t3 = findT3();
  if (!t3) {
    warn('找不到 t3 命令行：做梦时读不到聊天记录');
  } else {
    const listed = spawnSync(t3, ['thread', 'list', '--project', process.env.BOT_T3_PROJECT || root, '--json'], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    if (listed.status === 0) ok('t3 能列出本项目的线程');
    else warn(`t3 thread list 失败（这个目录可能还没在 T3 里注册成项目）：${(listed.stderr || listed.stdout).trim().slice(0, 160)}`);
  }

  for (const [mark, text] of checks) out(`${mark} ${text}`);
  const failed = checks.filter(([mark]) => mark === '✗').length;
  out(failed ? `\n${failed} 项需要处理。` : '\n没有阻塞问题。');
  process.exitCode = failed ? 1 : 0;
}

function cmdDream(root, config, args) {
  const [action, file] = args._;
  if (action === 'prepare') {
    const result = prepare(root, config);
    for (const warning of result.warnings) out(`⚠ ${warning}`);
    if (result.nothingToDo) {
      out('NOTHING_TO_DO：上次做梦以来没有新聊天，记忆也没变。回一句「无事」（用 SOUL.md 定的语言）即可。');
      return;
    }
    out(`材料已写到 ${DREAM_FILES.input}（${result.chars} 字）`);
    out(`MEMORY.md ${result.facts}/${result.cap} 条${result.over ? `，超出 ${result.over} 条` : ''}；新聊天 ${result.threads} 个线程，主人消息 ${result.ownerMessages} 条`);
    out(`本次最多移走 ${result.maxRemove} 行。读完材料后把操作清单写到 ${DREAM_FILES.ops}，再运行 dream apply。`);
    return;
  }
  if (action === 'apply') {
    const result = apply(root, config, file, { dryRun: Boolean(args['dry-run']) });
    const { summary } = result;
    out(`${result.dryRun ? '（试运行，没有写入）' : '做梦完成'}：合并 ${summary.merged}、淘汰 ${summary.retired}、下沉 ${summary.demoted}、新增 ${summary.added}、拒绝 ${summary.rejected}`);
    for (const item of result.results) {
      out(`  ${item.ok ? '✓' : '✗'} #${item.index + 1} ${item.op}：${item.ok ? item.detail : item.reason}`);
    }
    out(`MEMORY.md：${result.before} → ${result.after} 条（上限 ${result.cap}）`);
    if (!result.dryRun) report(result.commit);
    return;
  }
  throw new UserError('用法：dream prepare | dream apply [清单文件] [--dry-run]');
}

const COMMANDS = {
  remember: cmdRemember,
  forget: cmdForget,
  lines: cmdLines,
  journal: cmdJournal,
  build: cmdBuild,
  init: cmdInit,
  config: cmdConfig,
  commit: cmdCommit,
  status: cmdStatus,
  doctor: cmdDoctor,
  dream: cmdDream,
};

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    out(HELP);
    return;
  }
  const handler = COMMANDS[command];
  if (!handler) throw new UserError(`没有 ${command} 这个命令。\n\n${HELP}`);
  const args = parseArgs(rest);
  const root = botRoot();
  const config = withCommit(args, readConfig(root));
  handler(root, config, args);
}

try {
  main();
} catch (error) {
  if (error instanceof UserError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exit(2);
}
