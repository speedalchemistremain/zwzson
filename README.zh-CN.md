<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/cover-zh-dark.png">
  <img src="assets/cover-zh-light.png" alt="T3 Bot：寄居蟹 Pagu 背着文件夹当壳。一个文件夹，就是一个 bot。" width="100%">
</picture>

# T3 Bot Template

[English](README.md) · **简体中文**

把一个 [T3 Code](https://t3.codes) 项目变成你的本地 bot。一个文件夹就是一个 bot：它有自己的身份和记忆，代码活派给 worker 去做，每天夜里自己整理一次记忆（做梦）。手机端、多设备、多 harness、定时任务和 webhook 都直接用 T3 Code 的，不改 T3 一行代码。

思路来自 [Orca](https://github.com/stablyai/orca) 的 bot：大脑和手分开、Markdown 记忆、夜间整理。

封面上的寄居蟹叫 **Pagu**（取自寄居蟹的属名 *Pagurus*），是这个模板的形象。寄居蟹不自己造壳，借别人的壳住；这里的 bot 也一样，手机端、定时任务、webhook 都借 T3 Code 的，自己只背着一个装了灵魂和记忆的文件夹。

## 一键配置

在 T3 Code 里开一个线程（推荐用 Claude，护栏最完整），把下面这段发给它：

```text
帮我用 T3 Bot 模板配置一个本地 bot。

模板仓库：https://github.com/jihe520/t3-bot-template

- 如果当前项目的根目录就有 bot/SETUP.md，直接读它，按步骤做。
- 如果没有，先问我 bot 叫什么，用 t3_project_clone 把模板 clone 到 ~/.t3/projects/<名字>，再读那里的 bot/SETUP.md，从「情况 B」的第 3 步接着做。

全程按 SETUP.md 来：一次问完问题，写 SOUL.md，建做梦的定时任务，开 Home 线程，最后跑 doctor，告诉我结果。
```

agent 会问你几个问题（名字、职责、语气、Never、做梦时间），然后自己完成剩下的事。需要 T3 Code（在 0.1.14 上测过）、Node 18 以上和 git。

## 配好之后怎么用

- **聊天**：在置顶的「<名字> · Home」线程里聊，手机上也一样。
- **记东西**：说「记住……」，它会用 `node bot/cli.mjs remember` 记一条。你亲口定下的规则会带 `[keep]`，整理记忆时不会被动。
- **派活**：涉及代码的事它不自己读代码，而是用 `delegate_task` 派到对应项目的 worktree 里，再把结论和链接转给你。
- **做梦**：每天凌晨跑一次，结果在「<名字> · 做梦」线程里。
- **改它的性格**：让它改 `SOUL.md`，或者你自己改。

## 原理

| Orca | 这里 |
|---|---|
| `~/.orca/bots/<folder>` | 一个 T3 项目（git 仓库），里面只放笔记和记忆 |
| system prompt 里的 Tools / SOUL / MEMORY / Rules | `CLAUDE.md` 导入 `bot/RULES.md`、`SOUL.md`、`MEMORY.md`；`AGENTS.md` 是同样内容拼成的一份，给 Codex 等用 |
| 每轮比对指纹、注入记忆变化 | harness 自带：Claude Code 和 Codex 每次开会话都会重读这些文件，变了就追加一份新的；T3 空闲 2 分钟就会关掉会话，下一条消息重开 |
| `orca orchestration worker-start` | T3 MCP 的 `delegate_task` / `t3_thread_launch` |
| Connector | T3 的 MCP 设置（可以按项目单独配）、外部个人 agent（Muse、Grok Bot 等）、webhook |
| Trigger | T3 定时任务：固定时间、间隔、一次性、webhook |
| Memory Tidy-up | `[bot:dream]` 定时任务 + `node bot/cli.mjs dream` |
| reply-only、Look Around 只读拦截 | `bot/hooks/guard.mjs`（Claude Code hook） |

为什么记忆放在 `CLAUDE.md` / `AGENTS.md` 而不是 system prompt：这两个文件在每次开会话时都会重读，记忆改了，所有线程下一轮就能看到；而 system prompt 在 resume 时会沿用第一次的内容，不会更新。

## 目录

```text
SOUL.md                你是谁、管什么、怎么说话、Never（bot 和主人的）
MEMORY.md              热记忆，每次会话自动加载（只经 CLI 修改）
memory/<主题>.md        细节，按需 grep
memory/journal/        工作日志
memory/archive.md      被合并、淘汰、忘掉的记忆原文
bot.json               配置：名字、时区、记忆上限、做梦参数、定时任务 id
CLAUDE.md              给 Claude Code：@bot/RULES.md @SOUL.md @MEMORY.md
AGENTS.md              给 Codex 等：由 node bot/cli.mjs build 生成
bot/                   模板的机器部分，升级时整个替换
  RULES.md             运行规则
  SETUP.md             配置向导（给 agent 看）
  prompts/             做梦、巡检的流程
  cli.mjs              记忆命令行
  hooks/guard.mjs      Claude Code 护栏
.claude/settings.json  注册 hook
.bot-state/            做梦的中间状态和聊天摘录，已加入 .gitignore
```

## 哪些是代码保证的

规则写在 `bot/RULES.md` 里，模型可能不照做。下面这些由代码兜底：

- **记忆只能走 CLI**：`remember` 会拒绝多行、太长、疑似密钥、和已有记忆重复、和 14 天内归档过的记忆很像的内容；每次改动自动 git commit，撤销就是 `git revert`。
- **做梦不能乱改**：模型只交一份操作清单，`dream apply` 逐条校验。只有 merge、retire、demote、add 四种操作，不能改写措辞；带 `[keep]` 或没日期的行不能动；一次最多移走 25% 的行；add 的 evidence 必须逐字出现在主人的消息里，从 bot 的话或 webhook 内容里摘的会被拒绝。
- **Claude Code 里的 hook**：直接编辑记忆文件会被拦下；`[bot:dream]` 会话只能读文件、写清单、跑 dream 命令；`[bot:look-around]` 会话只能用只读命令和只读工具。

在 Codex 等没有 hook 的 harness 里，CLI 的校验照样生效，hook 那一层只剩规则约束。

## 做梦

1. 定时任务发出 `[bot:dream] 按 bot/prompts/dream.md 整理记忆。`
2. `node bot/cli.mjs dream prepare` 用 `t3 thread list/show` 取上次做梦以来主人的新消息，连同带编号的记忆行写进 `.bot-state/dream-input.md`。没有新内容就直接结束。
3. 模型写出操作清单，`node bot/cli.mjs dream apply` 校验、落盘、提交。

固定时间的定时任务在电脑睡着时会被跳过。如果你有一台常开的机器，配置时可以再建一个 webhook 补跑任务：打开 T3 的 **Settings → Sharing & access → Hold webhooks while offline**，让常开的机器每天用 cron 调一次 webhook。电脑睡着时，T3 Connect 会把请求最多存 24 小时，醒来后再送达。

## 命令

```sh
node bot/cli.mjs remember '一句话事实'            # --keep 主人的决定；--topic 名称 写进主题文件
node bot/cli.mjs forget 'L12#a3f9' --reason '原因'
node bot/cli.mjs lines                            # 看编号
node bot/cli.mjs journal '做了什么 | 链接'
node bot/cli.mjs dream prepare | dream apply [--dry-run]
node bot/cli.mjs status | doctor
node bot/cli.mjs build                            # 改了 SOUL.md 或 RULES.md 后重新生成 AGENTS.md
```

## 限制

- 定时任务和 webhook 跑完，就算回的是「无事」，线程里也会多一条消息。
- 外部个人 agent 发来的消息，T3 只标注「来自工具」，不区分是谁发的。谁能叫醒 bot 只能在入口控制：OAuth 授权级别、webhook 签名和过滤。
- 让 Muse 这类个人 agent 当入口时，要它原话转发进 Home 线程，否则会有两份记忆各说各话。
- MCP 的密钥模型看不到，但 harness 进程拿得到，隔离程度不如 Orca 的 Tool Relay。
- 巡检按工具名里的动词判断只读（list、get、search 放行，send、save、create 拦下）。查询类工具仍然可能把查询词发到外部服务。
- Codex 默认只读 `AGENTS.md` 的前 32 KiB。中文记忆写多了可能超，`doctor` 会提醒。
- bot 的家里有私人记忆，不要推到公开仓库。配置向导会删掉指向模板的 `origin`。

## 升级模板和开发

- 升级：用新模板的 `bot/` 整个替换旧的，再运行 `node bot/cli.mjs build`。`SOUL.md`、`MEMORY.md`、`memory/`、`bot.json` 是 bot 自己的，不要覆盖。
- 测试：`node --test bot/test/*.test.mjs`
- 这个仓库自己的 `bot.json` 里 `template` 为 `true`：hook 不拦，CLI 也不自动提交，方便改模板。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
