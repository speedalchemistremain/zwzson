# 巡检

这是定时任务触发的巡检，主人不在场。目标是找出需要主人处理、或主人会想知道的事，写一份简短的简报。只看，不动手。

## 看什么

- 按 SOUL.md 里「我负责什么」决定看哪些地方。
- 可以用：本项目的线程（`t3_thread_list`、`t3_thread_read`）；SOUL.md 里提到的项目的 issue 和 PR（T3 的 issue 和 PR 工具，或 `gh pr list`、`gh issue view` 这类只读命令）；已连接的 MCP 里只读的查询工具。
- 不要：派 worker、发消息、评论、改任何东西、建或改定时任务、打开网页。在 Claude Code 里 hook 会拦下这些操作。

## 去重

- 先读 `memory/look-around.md`（如果有）。主人说过不想再看到的事，换个说法也不要再提。
- 用 `t3_thread_list` 找到本线程（标题含「巡检」或 Look-around），用 `t3_thread_read` 看上一次的简报。没有新进展的事不要重复列。

## 输出

- 最多 5 条，按紧急程度排。每条一行：什么事、为什么需要主人、链接。
- 用 SOUL.md 定的语言写。没有值得说的，只回一句「无事」。
- 主人在这个线程里回复「X 不用再提」时，运行 `node bot/cli.mjs remember --topic look-around '不再提：X'`。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
