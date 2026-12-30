# dsh-session-del

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#许可与致谢)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6)
![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-blue)
![Node](https://img.shields.io/badge/Node-%E2%89%A522-339933)

[简体中文](#简体中文) | [English](#english)

## 简体中文

> DeepSeek Harness 插件：**删除对话时一并删掉它创建的工作区文件** | 归属日志只记路径与哈希，空目录一并清理，其余文件不动

`dsh-session-del`（前身 `dsh-session-file-delete`）只做一件事：在侧边栏对话菜单里加一个 **「删除对话及生成文件…」**。确认后先删除对话记录，再删除这个对话创建的普通文件；其他文件一律保留。

- 🧹 **一个动作完成清理**：删对话记录 + 删它创建的文件，不用手动翻目录。
- 📁 **空出来的目录一并清理**：这些文件删除后变空的目录会顺带删掉；原本就是空的不动。
- 📝 **只记元数据**：归属日志只写路径、大小和哈希，不保存文件内容。
- 🛡️ **保守删除**：归属不确定、预览后被改过、被别的对话碰过的文件都保留。
- 🚫 **没有多余功能**：无快照、无回滚、无整机备份、无回收站、无设置页。
- 🪟 **仅 Windows 10/11（NTFS）**，面向 DSH `0.4.0-rc.2`。

## 目录

- [工作原理](#工作原理)
- [安装](#安装)
- [使用](#使用)
- [哪些文件会被删除](#哪些文件会被删除)
- [哪些文件不会被删除](#哪些文件不会被删除)
- [数据与隐私](#数据与隐私)
- [已知限制](#已知限制)
- [常见问题](#常见问题)
- [开发](#开发)
- [许可与致谢](#许可与致谢)

## 工作原理

```
右键对话 →「删除对话及生成文件…」
  ↓
确认框：文件清单、数量、大小、来源标签
  ↓ 点「删除对话及文件」
1. DSH 官方 workspaceRegistry.deleteSession() 删除对话记录
2. 按预览清单删除普通文件（unlink），并删除因此变空的目录
3. 清理这个对话的归属日志记录
```

- 对话删除失败时，工作区文件**完全不动**。
- 对话记录删除成功后，才进入文件清理阶段；文件用 `unlink` 永久删除。这些文件删除后，因此变空的目录会逐级向上用 `rmdir` 删除，到工作区根目录前停止。
- 预览后文件被修改、替换成符号链接、消失或不在原工作区时，实际删除会**跳过**并在弹窗里列出原因。

## 安装

从 npm：

```powershell
dsh plugin --profile desktop add dsh-session-del
```

从 GitHub：

```powershell
dsh plugin --profile desktop add github:Lswn/dsh-session-del
```

也可以在 DSH 的插件页面搜索包名或粘贴 Git 地址安装。

安装或升级后**建议完整重启一次 DSH**：归属监听从插件加载后才开始记录，越早加载越完整。自 0.2.1 起无需先重启也能删除在插件加载前就已打开的会话（删除时会尝试释放该会话的 live Agent）。

升级：

```powershell
dsh plugin --profile desktop add dsh-session-del@<版本号>
```

## 使用

1. 在侧边栏的对话行上点右键或「⋯」。
2. 选择 **删除对话及生成文件…**。
3. 核对确认框里的文件清单、数量和大小；来源标签说明每个文件是怎么判定属于这个对话的。
4. 点 **删除对话及文件**。此操作不可撤销。

如果部分文件被跳过或删除失败，弹窗会保持打开，显示已删除 / 跳过 / 失败的数量、具体路径和原因。此时对话记录已经删除、无法恢复。

## 哪些文件会被删除

一个文件要被删，必须被判定为**这个对话（含它的子代理与侧边对话）创建的**。插件用三种证据：

| 证据 | 来源 | 适用 |
|---|---|---|
| 文件工具创建 | DSH 会话日志：成功的 `write` 且 `meta.operation === "create"`；成功的 `apply_patch` 含 `*** Add File:` | 新、旧对话 |
| 归属日志 | 运行期间用 `fs.watch` 观察到的创建 / 修改 / 删除 | 插件安装后的新对话 |
| 命令行推断 | `pwsh` / `bash` / `shell` / `terminal_send` 的 `tool/call → tool/result` 时间窗 + NTFS 创建时间，前后 5 秒容差 | 旧对话兜底 |

同一路径的优先级：**文件工具明确证据 > 归属日志 > 命令行推断**；按真实路径去重后再做工作区、DSH 主目录、插件包、符号链接等围栏检查。

归属日志的补充规则：

- 子代理写出的文件归到根对话；侧边对话保留自己的会话 ID，仍属于根对话的删除集合。
- 多个根对话同时写同一路径 → 记多个会话 ID，视为共享并保留。
- 会话结束后 120 秒宽限期内继续归属，用于捕捉命令收尾。
- 当前文件大小或哈希与最后一条记录不一致 → 不作为可删候选。
- `write` 的 `update`、`edit`、`present` 只算修改或交付，不算创建。

## 哪些文件不会被删除

- 对话开始之前就存在的文件，以及对话只修改或读取过的文件；
- 只通过 `present` 交付的文件；
- 被其他对话碰过、或归属不唯一的文件；
- 归属日志最后记录之后又在 DSH 之外被修改或替换的文件；
- 工作区之外的路径；
- `~/.dsh`（DSH 主目录）与会话存储内的路径；
- DSH 插件 / 技能包（目录内含 `cordis.patch.yml`、`cordis.yml` 或带 `dsh` / `cordis` 配置的 `package.json`）——**本插件自身的源码也在保护范围内**；
- 符号链接、非常规文件，以及不是因本次文件删除而变空的目录（包括原本就是空的目录、仍含其他内容的目录和工作区根目录）。

只删除文件，以及这些文件删除后变空的父目录；不处理 DSH 共享附件库；不做安全擦除。监听与命令行扫描会跳过 `.git`、`node_modules`、`.venv`、`__pycache__` 等依赖 / 版本库目录，但 `write` 等文件工具明确创建的路径不受此限制；`dist`、`build`、`.next` 等构建输出**不跳过**。

## 数据与隐私

**归属日志**：`<DSH_HOME>/session-file-delete/ownership/<workspace-key>.jsonl`

```json
{"t":1798660000000,"w":"F:\\deepseek-harness\\default-workspace","p":"relative/path/file.txt","s":"root-session-id","o":"c","z":12345,"h":"sha256-of-content"}
```

| 字段 | 含义 |
|---|---|
| `t` | 毫秒时间戳 |
| `w` | 工作区根目录 |
| `p` | 相对路径 |
| `s` | 会话 ID |
| `o` | `c` 创建 / `m` 修改 / `d` 删除 |
| `z` | 字节数 |
| `h` | 内容 SHA-256 |

- **不保存任何文件内容**，不是备份，也不是回收站。
- 通过插件成功删除对话后，会移除该对话的日志记录；卸载插件不会自动清理已有日志（可手动删除 `session-file-delete` 目录）。
- 内存里只保留预览令牌（10 分钟有效，最多 50 个）、短宽限期表和 Agent 句柄表，DSH 关闭或插件重载即丢失。
- 没有快照、内容备份、回滚或插件内文件回收站。

## 已知限制

- **仅支持 Windows/NTFS**：命令行推断依赖真实 `birthtime`，监听使用递归 `fs.watch`；`package.json` 限定 `os: ["win32"]`。
- 归属日志是尽力而为，不是文件系统审计：DSH 关闭期间、宽限期外后台进程、网络盘 / 虚拟盘上的改动可能漏记。
- 归属不确定就保留，所以可能漏删；不会为了删干净而猜。
- **先删对话、后删文件**：文件阶段若部分失败，对话记录已不可恢复，弹窗会列出残余文件和原因，没有重试接口。
- 只清理因本次文件删除而变空的目录：原本就是空的目录、仍含其他（含被跳过）文件的目录都保留；目录若被其他程序占用而删不掉，会保留并在清理提示里列出原因。
- 预览列表最多显示前 100 条，确认时仍按完整预览清单执行。
- 0.2.1 释放“插件加载前已存在的 live Agent”依赖 DSH 0.4.0-rc.2 的 Cordis 内部结构（`agentLoop.lifecycle(<id>)` 副作用）；查找做了特性检测，未来 DSH 若改动内部结构会自动退回为“请重启 DSH 后重试”，不会误操作其他会话。
- 在 DSH 0.4.0-rc.2 的 JSONL 会话存储上验证，`engines.dsh` 要求 `^0.4.0-rc.2`；不支持的存储后端会被拒绝。

## 常见问题

**会删掉我原来的文件吗？**
不会。只删被判定为这个对话创建的文件；对话开始前就存在的、只被修改 / 读取 / 交付的、以及归属不确定的都保留。

**删错了能恢复吗？**
不能。文件用 `unlink` 永久删除，不进回收站，也没有快照或回滚。所以确认前请核对清单。

**为什么有些对话创建的文件没删？**
归属不唯一、被其他对话碰过、预览后在 DSH 之外被改过、或落在受保护目录里的文件会被保留。保守删除是设计取向。

**空文件夹会一起删吗？**
会，但只删**因为这次文件删除才变空**的目录：从被删文件所在目录逐级向上，删到不再是空目录或到达工作区根目录前为止。原本就是空的目录不会被删。

**安装后必须重启 DSH 吗？**
建议重启，但不是必须：不重启也能删除插件加载前就已打开的会话（0.2.1+）。归属监听只会从插件加载后开始记录，重启可以让记录更完整。

**数据存在哪？怎么清理？**
归属日志在 `<DSH_HOME>/session-file-delete/ownership/`。删除对话时对应记录会自动移除；要全部清理，手动删除 `session-file-delete` 目录即可。

**为什么只有 Windows？**
依赖 NTFS 创建时间与递归 `fs.watch`；Linux/macOS 暂不支持。

## 开发

```powershell
npm test          # 10 项测试
npm run pack:check
npm pack
npm publish --access public
```

- 纯 ESM、无构建、零运行时依赖。Host 在 `index.js`，Client 在 `client.js`，归属 / 围栏 / 监听 / 删除在 `lib/*.js`。
- 测试使用临时目录与伪造 / 真实文件系统事件，不接触真实用户工作区或 DSH 会话。

## 许可与致谢

MIT © Lswn（作者与唯一贡献者）。

基于以下 MIT 许可项目改写，许可文本随包保留：

- [Eanrach/dsh-session-delete](https://github.com/Eanrach/dsh-session-delete) — DSH 0.4 官方删除接口接入与 Agent 句柄释放
- [ShirohaChan/dsh-session-artifacts](https://github.com/ShirohaChan/dsh-session-artifacts) — 只读会话日志 / 文件创建时间归属算法
- [qingweimahuadong/dsh-conversation-snapshot-restore-delete](https://github.com/qingweimahuadong/dsh-conversation-snapshot-restore-delete) — 工作区监听、运行会话归属与 DSH 0.4 工作区适配的只读思路

---

<a id="english"></a>

# English

[简体中文](#简体中文) | [English](#english)

> A DeepSeek Harness plugin: **delete a conversation and the workspace files it created** | metadata-only ownership log, emptied folders cleaned up, everything else left alone

`dsh-session-del` (formerly `dsh-session-file-delete`) does one thing: it adds **"Delete conversation and created files…"** to the sidebar conversation menu. After you confirm, it deletes the conversation record first and then the regular files that conversation created. Everything else is left alone.

- 🧹 **One action**: the conversation record and its created files are removed together.
- 📁 **Emptied folders cleaned up**: directories left empty by those file removals are removed too; folders that were already empty stay.
- 📝 **Metadata only**: the ownership log stores paths, sizes and hashes — never file contents.
- 🛡️ **Conservative**: uncertain ownership, files changed after preview, or files touched by other conversations are kept.
- 🚫 **Nothing extra**: no snapshots, rollback, machine backups, trash, or settings page.
- 🪟 **Windows 10/11 (NTFS) only**, targeting DSH `0.4.0-rc.2`.

## Contents

- [How it works](#how-it-works)
- [Install](#install)
- [Usage](#usage)
- [What gets deleted](#what-gets-deleted)
- [What is never deleted](#what-is-never-deleted)
- [Data and privacy](#data-and-privacy)
- [Known limitations](#known-limitations)
- [FAQ](#faq)
- [Development](#development)
- [License and credits](#license-and-credits)

## How it works

```
Right-click a conversation → "Delete conversation and created files…"
  ↓
Confirmation: file list, count, size, source labels
  ↓ click "Delete conversation and files"
1. DSH's workspaceRegistry.deleteSession() removes the conversation record
2. The preview plan removes regular files with unlink and then deletes the directories those removals emptied
3. The conversation's ownership-log records are cleaned up
```

- If deleting the conversation fails, workspace files are **not touched**.
- File removal only starts after the conversation record is gone; files are permanently removed with `unlink`. Directories those removals left empty are then removed bottom-up with `rmdir`, stopping before the workspace root.
- Files changed after preview, turned into symlinks, already gone, or outside the original workspace are **skipped** and listed with reasons.

## Install

From npm:

```powershell
dsh plugin --profile desktop add dsh-session-del
```

From GitHub:

```powershell
dsh plugin --profile desktop add github:Lswn/dsh-session-del
```

You can also search for the package name or paste the Git URL on the DSH plugin page.

After installing or upgrading, **a full DSH restart is recommended**: the ownership watcher only records from the moment the plugin loads. Since 0.2.1 you do not *have* to restart first to delete a session that was already open before the plugin loaded (deletion tries to release its live Agent).

Upgrade:

```powershell
dsh plugin --profile desktop add dsh-session-del@<version>
```

## Usage

1. Right-click a conversation row in the sidebar (or open its `⋯` menu).
2. Choose **Delete conversation and created files…**.
3. Review the file list, count and size. The source label explains how each file was attributed to this conversation.
4. Click **Delete conversation and files**. This is irreversible.

If some files are skipped or fail, the dialog stays open with deleted / skipped / failed counts, paths and reasons. By then the conversation record is already gone and cannot be recovered.

## What gets deleted

A file is deleted only if it is proven to have been **created by this conversation** (including its subagents and side conversations). Three kinds of evidence are used:

| Evidence | Source | Applies to |
|---|---|---|
| File-tool creation | DSH session log: successful `write` with `meta.operation === "create"`; successful `apply_patch` containing `*** Add File:` | Old and new conversations |
| Ownership log | `fs.watch` observations of create / modify / delete while the plugin runs | New conversations after installation |
| Shell inference | `tool/call → tool/result` windows for `pwsh` / `bash` / `shell` / `terminal_send` plus NTFS creation time, 5-second tolerance | Fallback for old conversations |

For the same path the priority is **explicit file-tool evidence > ownership log > shell inference**. Results are deduplicated by real path and then checked against workspace, DSH home, plugin-package and symlink fences.

Additional ownership-log rules:

- Files written by subagents belong to the root conversation; side conversations keep their own session id but still belong to the root's deletion set.
- When several root conversations write the same path, several session ids are recorded and the path is treated as shared and kept.
- Ownership continues for a 120-second grace period after a session ends, to capture command wrap-up.
- If the current size or hash differs from the last record, the file is not a deletion candidate.
- `write update`, `edit` and `present` count as modification or delivery, not creation.

## What is never deleted

- Files that existed before the conversation started, or files only modified or read by it;
- Files delivered only through `present`;
- Files touched by other conversations, or with ambiguous ownership;
- Files changed or replaced outside DSH after the last ownership-log record;
- Paths outside the workspace;
- Anything under `~/.dsh` (DSH home) or the session store;
- DSH plugins / skills (directories with `cordis.patch.yml`, `cordis.yml`, or a `package.json` carrying `dsh` / `cordis` configuration) — **the plugin's own source directory is protected too**;
- Symlinks, non-regular files, and directories that were not emptied by this deletion (pre-existing empty folders, folders still holding anything, and the workspace root).

Only files, plus the parent directories those files left empty, are removed. The DSH shared attachment store is untouched and there is no secure erase. The watcher and shell scanner skip `.git`, `node_modules`, `.venv`, `__pycache__` and similar dependency/VCS directories, but paths explicitly created by file tools are exempt; build outputs such as `dist`, `build`, `.next` are **not** skipped.

## Data and privacy

**Ownership log**: `<DSH_HOME>/session-file-delete/ownership/<workspace-key>.jsonl`

```json
{"t":1798660000000,"w":"F:\\deepseek-harness\\default-workspace","p":"relative/path/file.txt","s":"root-session-id","o":"c","z":12345,"h":"sha256-of-content"}
```

| Field | Meaning |
|---|---|
| `t` | Unix time in milliseconds |
| `w` | Workspace root |
| `p` | Relative path |
| `s` | Session id |
| `o` | `c` create / `m` modify / `d` delete |
| `z` | Size in bytes |
| `h` | Content SHA-256 |

- **No file contents are stored.** This is not a backup and not a trash can.
- Deleting a conversation through the plugin removes its log records. Uninstalling does not delete existing logs (remove the `session-file-delete` directory manually if desired).
- In memory only: preview tokens (10 minutes, up to 50), the short grace table and the Agent handle table — lost on DSH shutdown or plugin reload.
- No snapshots, content backups, rollback or in-plugin file trash.

## Known limitations

- **Windows/NTFS only**: shell inference relies on real `birthtime` and the watcher uses recursive `fs.watch`; `package.json` sets `os: ["win32"]`.
- The ownership log is best effort, not a filesystem audit: changes while DSH is closed, background processes after the grace period, and network/virtual drives may be missed.
- Uncertain ownership is always kept, so some created files may be left behind; the plugin never deletes on a guess.
- **The conversation is deleted before the files**: if the file phase partially fails, the record is already unrecoverable, and the dialog lists leftovers and reasons with no retry endpoint.
- Only directories emptied by this deletion are pruned. Folders that were already empty, or that still hold anything (including skipped files), stay; a directory that another program keeps busy stays and its reason is listed in the cleanup notes.
- The preview list shows at most the first 100 entries; confirmation still applies to the full plan.
- In 0.2.1, releasing a live Agent that predates the plugin depends on DSH 0.4.0-rc.2 Cordis internals (the effect labelled `agentLoop.lifecycle(<id>)`). The lookup is feature-detected: a future DSH layout change falls back to "restart DSH and try again" and never touches other sessions.
- Verified against DSH 0.4.0-rc.2 with the JSONL session store; `engines.dsh` requires `^0.4.0-rc.2`. Unsupported backends are rejected.

## FAQ

**Will it delete my pre-existing files?**
No. Only files attributed as created by this conversation are removed; pre-existing files, files only modified/read/delivered, and uncertain ownership are kept.

**Can I undo a deletion?**
No. Files are permanently removed with `unlink` — no Recycle Bin, no snapshot, no rollback. Review the list before confirming.

**Why were some files the conversation created not deleted?**
Ambiguous ownership, files touched by other conversations, files changed outside DSH after preview, or files inside protected directories are kept. Conservative deletion is intentional.

**Are empty folders deleted too?**
Yes, but only directories that **became empty because of this deletion**: the plugin climbs from each removed file's folder upward until a folder is not empty or the workspace root is reached. Folders that were already empty are not touched.

**Do I have to restart DSH after installing?**
Recommended but not required: since 0.2.1 you can delete sessions that were open before the plugin loaded without a restart. The ownership watcher only records from load time, so restarting captures more.

**Where is the data and how do I clean it?**
The ownership log lives in `<DSH_HOME>/session-file-delete/ownership/`. Records for a deleted conversation are removed automatically; to clear everything, delete the `session-file-delete` directory manually.

**Why Windows only?**
It relies on NTFS creation time and recursive `fs.watch`; Linux/macOS are not supported for now.

## Development

```powershell
npm test          # 10 tests
npm run pack:check
npm pack
npm publish --access public
```

- Pure ESM, no build step, zero runtime dependencies. Host: `index.js`; client: `client.js`; attribution / fences / watcher / removal: `lib/*.js`.
- Tests use temp directories and fake/real filesystem events and never touch a real user workspace or DSH session.

## License and credits

MIT © Lswn (author and sole contributor).

Adapted from the following MIT-licensed projects; their licence texts ship with the package:

- [Eanrach/dsh-session-delete](https://github.com/Eanrach/dsh-session-delete) — DSH 0.4 official deletion API integration and Agent handle release
- [ShirohaChan/dsh-session-artifacts](https://github.com/ShirohaChan/dsh-session-artifacts) — read-only session-log / creation-time attribution algorithm
- [qingweimahuadong/dsh-conversation-snapshot-restore-delete](https://github.com/qingweimahuadong/dsh-conversation-snapshot-restore-delete) — read-only ideas for workspace watching, live-session ownership and DSH 0.4 workspace adaptation
