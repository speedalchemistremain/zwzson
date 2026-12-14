# 配置向导（给 agent 看）

主人让你用这个模板配置一个 bot。按顺序做，每一步做完再做下一步。用到的 T3 工具（`t3_project_list`、`schedule_task` 等）来自 T3 Code 的 MCP；如果你没有这些工具，停下来告诉主人：要在 T3 Code 的线程里配置。

## 1. 弄清楚 bot 的家在哪

先运行 `node --version`（要 18 以上）和 `git --version`。然后看你现在的工作目录。

**情况 A：工作目录的根上有 `bot/SETUP.md`。**

- `bot.json` 的 `setupComplete` 为 `true`：已经配置过。问主人想改什么，只改那部分。
- `template` 为 `true`：这是一份还没配置的模板。启动消息里已经说了「在这个目录里配置」就直接往下做；否则问主人：直接把当前目录配置成 bot，还是另外复制一份？目录名是 `t3-bot-template`，或者 `git remote -v` 指向模板仓库时，推荐另外复制，这多半是主人维护模板用的仓库。主人选复制，就走情况 B。
- 其他情况：就在这里配置，从第 2 步开始。配置完之后，本线程就是 bot 的 Home 线程。
- 在这里配置时，如果 `git remote -v` 指向模板仓库，先运行 `git remote remove origin`，免得以后把私人记忆推上去。

**情况 B：工作目录不是这个模板，或者主人要另外复制一份。**

1. 问主人 bot 叫什么。文件夹名用小写字母、数字和短横线，比如 `scout`。
2. 把模板复制到 `~/.t3/projects/<文件夹名>`（展开成绝对路径；目录已存在且不为空就换个名字）。有模板地址时用 `t3_project_clone`；当前目录就是模板但没有远端时，运行 `git clone <当前目录> <目标目录>`。
3. 在新目录里运行 `git remote remove origin`，免得以后把私人记忆推到模板仓库。
4. 用 `t3_project_create` 注册项目：`workspaceRoot` 填新目录，`title` 填 bot 的名字。
5. 用 `t3_thread_launch` 在新项目里开线程：`title` 为 `<名字> · Home`，`message` 写「按 bot/SETUP.md 从第 2 步开始配置这个 bot。主人已经定了名字：<名字>，并且选择了在这个目录里配置。」
6. 把新线程的链接发给主人，请主人去那个线程继续。你在本线程的工作到这里结束。

## 2. 一次问完这些问题

用主人的语言跟主人说话：主人用英文发的提示词，就用英文提问、用英文写 SOUL.md，`init` 的 `--language` 填 `en`，定时任务和线程的标题也用英文（Home、Dream、Look-around）。

把问题合成一条消息，每个都给默认值，主人只需要改不同意的：

1. **名字**：bot 怎么称呼自己。
2. **职责**：主要帮主人做什么，一两句话。例如「盯着我的几个开源项目，每天早上告诉我哪些 issue 和 PR 需要我处理」。
3. **称呼和语气**：怎么称呼主人，用什么语言，说话风格。
4. **Never**：绝对不能做的事。默认：不代表主人公开发言；不合并 PR、不删数据、不花钱，除非主人当次明确要求。
5. **能派活的项目**：列出 `t3_project_list` 里的项目让主人选，可以先不选。
6. **做梦时间**：默认每天凌晨 3 点多（按名字错开）。如果主人的电脑晚上经常合盖或睡眠，问有没有一台常开的机器可以定时发 webhook 补跑。
7. **巡检**：要不要工作日早上 9 点的简报，默认不要。

主人回答前不要往下做。

## 3. 写配置

1. 初始化：

   ```sh
   node bot/cli.mjs init --name '<名字>' --owner '<主人的称呼>' --timezone '<IANA 时区>' --language '<语言>'
   ```

   时区不知道就用 `node -e "console.log(Intl.DateTimeFormat().resolvedOptions().timeZone)"` 查。输出里有算好的做梦时间。

2. 改写 `SOUL.md`，保留模板的几个段落：`# 名字`、`## 我是谁`、`## 我负责什么`、`## 怎么跟主人沟通`、`## Never`。尽量用主人的原话，不要自己发挥。能派活的项目写进「我负责什么」。

3. 主人在回答里提到的长期偏好和规则，用 `node bot/cli.mjs remember --keep '…'` 一条条记下。不要直接编辑 `MEMORY.md`。

4. 运行 `node bot/cli.mjs build`。

## 4. 建定时任务

先用 `t3_project_list` 找到 bot 项目（`workspaceRoot` 等于家目录的那个），记下它的 `projectId`。建任务前用 `list_scheduled_tasks` 看一眼；`bot.json` 的 `tasks` 里已经记了 id 的，就用 `scheduledTaskId` 更新原来的任务，不要建重复的。

**做梦**（必建）：

```json
{
  "title": "<名字> · 做梦",
  "projectId": "<projectId>",
  "prompt": "[bot:dream] 按 bot/prompts/dream.md 整理记忆。",
  "schedule": { "type": "fixed_time", "timeOfDay": "<bot.json 的 dream.time>" },
  "bindToCurrentThread": false,
  "freshSession": true
}
```

建好后运行 `node bot/cli.mjs config set tasks.dream '<返回的任务 id>'`。

**做梦补跑**（主人有常开机器时才建）：电脑睡着时 fixed_time 任务会被跳过，webhook 可以由 T3 Connect 暂存，醒来后再送达。

```json
{
  "title": "<名字> · 做梦（补跑）",
  "projectId": "<projectId>",
  "prompt": "[bot:dream] 按 bot/prompts/dream.md 整理记忆。",
  "schedule": {
    "type": "webhook",
    "dedupe": { "coalesceKey": "dream", "coalesceWindowSeconds": 600 },
    "maxDeliveryAgeMinutes": 1200
  },
  "bindToCurrentThread": false,
  "freshSession": true
}
```

- 返回的 `webhookUrl` 本身就是凭证：只发给主人，不要写进任何文件或记忆。
- 告诉主人三件事：打开 T3 的 **Settings → Sharing & access → Hold webhooks while offline**；webhook 需要开着 T3 Connect；在常开的机器上加一条 cron，时间排在做梦任务之后，比如 `30 4 * * * curl -fsS -X POST '<webhookUrl>'`。如果当天已经做过梦，补跑会发现没有新内容，直接结束。
- 运行 `node bot/cli.mjs config set tasks.dreamWebhook '<任务 id>'`。

**巡检**（主人要了才建）：

```json
{
  "title": "<名字> · 巡检",
  "projectId": "<projectId>",
  "prompt": "[bot:look-around] 按 bot/prompts/look-around.md 巡检。",
  "schedule": { "type": "fixed_time", "timeOfDay": "09:00", "weekdays": [1, 2, 3, 4, 5] },
  "bindToCurrentThread": false,
  "freshSession": true
}
```

运行 `node bot/cli.mjs config set tasks.lookAround '<任务 id>'`。

## 5. Home 线程

- 走的是第 1 步的 A：用 `t3_thread_update`（`action: "rename"`）把当前线程改名为 `<名字> · Home`。
- 请主人在 T3 里把 Home 线程置顶（工具做不了）。以后和 bot 聊天都在这个线程。

## 6. 检查

1. 运行 `node bot/cli.mjs doctor`，把 ✗ 都处理掉。⚠ 能处理就处理，处理不了的告诉主人。
2. 运行 `node bot/cli.mjs dream prepare` 确认做梦链路能读到线程。看到 `NOTHING_TO_DO` 或者生成了材料都算正常；生成了材料就再运行 `echo '[]' > .bot-state/dream-ops.json && node bot/cli.mjs dream apply`，用空清单走完一遍。
3. 运行 `node bot/cli.mjs config set setupComplete true`。
4. 运行 `node bot/cli.mjs commit 'setup: <名字>'`。

## 7. 汇报

告诉主人：

- bot 的名字、家目录、Home 线程。
- 建了哪些定时任务，下一次什么时候跑。有补跑 webhook 的话，提醒主人 cron 怎么配。
- 怎么用：在 Home 线程里直接聊；说「记住……」它会记下来；涉及代码的事它会派给 worker；每天夜里它会整理记忆，结果在「做梦」线程里。
- `doctor` 里还剩哪些提示。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
