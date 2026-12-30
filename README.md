# dsh-session-file-delete

[简体中文](#zh) | [English](#english)

<a id="zh"></a>

DeepSeek Harness 插件：**删除对话时，连同这个对话创建的工作区文件一起去掉。**

> 本文两部分：**第一部分给使用者**，**第二部分给 AI 维护者**（实现、接口与踩坑记录）。

---

# 第一部分 · 给人看

## 它解决什么问题

删掉一个对话很容易，但它在工作区里新建的脚本、文档、图片、构建产物会一直留在磁盘上。

这个插件只做一件事：在侧边栏对话菜单里加一个 **删除对话及生成文件…**。确认后先删除对话记录，再删除**这个对话创建**的工作区普通文件。它没有快照、回滚、整机备份，也没有设置页或管理面板。

需要 Windows 10/11（NTFS）。当前面向 DSH `0.4.0-rc.2`。

## 一次删除

```
右键对话 →「删除对话及生成文件…」
  ↓
确认框：计划删除的文件、数量、大小、来源（归属日志 / 文件工具 / 命令行）
  ↓ 点「删除对话及文件」（不可撤销）
1. DSH 官方 workspaceRegistry.deleteSession() 删除对话记录
2. 按 Host 内存里的预览清单删除普通文件（unlink）
3. 清理这个对话的归属日志记录
```

确认框还可能显示 DSH 保存的对话记录及内部数据、由该对话创建的子代理/侧边对话，以及该对话遗留的旧迁移备份（如果存在）。这些由 DSH 删除流程或其附属清理负责。

## 安装

从 npm（发布后）：

```powershell
dsh plugin --profile desktop add dsh-session-file-delete
```

或从 GitHub：

```powershell
dsh plugin --profile desktop add github:Lswn/dsh-session-file-delete
```

本地开发用链接（不复制文件）：

```powershell
dsh plugin --profile desktop add link:"F:\path\to\dsh-session-file-delete"
```

也可以在 DSH 的插件页面安装本地目录（Plugin Manager `install_bundle`，target 为目录的绝对路径）。

安装或升级后**建议完整重启一次 DSH**：归属监听只会从插件加载后开始记录，越早加载越完整。自 0.2.1 起无需先重启也能删除在插件加载前就已打开的会话——删除时会尝试释放该会话的 live Agent（见第二部分）。

## 升级

```powershell
dsh plugin --profile desktop add dsh-session-file-delete@<版本号>
```

**必须带版本号。** 不带版本时 pnpm 可能沿用锁文件里的旧版。包名是 `dsh-session-file-delete`。

## 配置

无需配置，没有设置页。

## 三种归属证据

同一路径的优先级：`write` / `apply_patch` 的明确证据 > 归属日志 > 命令行时间推断。

### 1. 归属日志（0.2.0+，新对话）

插件运行期间递归监听已登记工作区与运行中会话的工作目录（`fs.watch`），只记录元数据，**不保存文件内容**：

```text
<DSH_HOME>/session-file-delete/ownership/<workspace-key>.jsonl
```

每行一条 JSON：

```json
{
  "t": 1798660000000,
  "w": "F:\\deepseek-harness\\default-workspace",
  "p": "relative/path/file.txt",
  "s": "root-session-id",
  "o": "c",
  "z": 12345,
  "h": "sha256-of-content"
}
```

| 字段 | 含义 |
|---|---|
| `t` | 毫秒时间戳 |
| `w` | 工作区根目录 |
| `p` | 相对路径 |
| `s` | 会话 ID（子代理归到根对话；侧边对话保留自己的 ID，仍属于根对话的删除集合） |
| `o` | `c` 创建 / `m` 修改 / `d` 删除 |
| `z` | 字节数 |
| `h` | 内容 SHA-256 |

- 同一工作区有多个根对话同时运行时，同一路径会记多个会话 ID，之后视为共享并保留。
- 当前文件大小或 SHA-256 与最后一条记录不一致 → 跳过（视为在 DSH 之外被改过或替换）。
- 任一不属于本对话树的会话碰过该路径 → 保留。
- 会话结束后的 120 秒宽限期内继续归属，用于捕捉命令收尾。
- 监听跳过 `.git`、`node_modules`、`.venv`、`__pycache__` 等依赖/版本库目录；`dist`、`build`、`.next`、`.nuxt` 等构建输出**不跳过**。
- 监听只在 DSH 运行期间工作；DSH 关闭期间、宽限期外后台进程的改动会漏记。

### 2. DSH 会话日志的明确证据（新旧对话都可用）

- 成功的 `write` 且 `meta.operation === "create"` → 新建。
- 成功的 `apply_patch` 中包含 `*** Add File: <path>` → 新建。
- `write` 的 `update`、`edit`、`present` 不算新建，不删除。

这些证据来自 DSH 自己的会话事件，不依赖插件监听到事件，因此对安装插件之前的历史对话也有效。

### 3. 命令行创建时间推断（旧对话兜底）

旧对话没有归属日志时，`pwsh` / `bash` / `shell` / `terminal_send` 的每条命令形成 `tool/call` → `tool/result` 时间窗；文件 NTFS `birthtime` 落在本对话树的时间窗内、且不在其他对话的命令窗内，才归给这个对话。前后 5 秒容差。若其他会话日志读不出来，整轮跳过（fail closed）。

## 一次删除里会发生什么

- 对话删除失败时，工作区文件**完全不动**。
- 预览后文件被修改、变成符号链接、消失或不在原工作区，实际删除时**跳过**并列出原因。
- 部分文件被跳过或失败时，弹窗保持打开，显示已删除/跳过/失败数量与具体路径；此时对话记录已经删除，无法恢复。
- 文件用 `unlink` 永久删除，**不进回收站**；只删文件，不删空出来的目录。
- 多个对话同时写同一路径 → 路径记为 shared，保留，不猜归属。
- 预览列表最多显示前 100 条（Host 端截断），确认时仍按完整预览清单执行。

## 保留边界

以下内容不会被删除：

- 对话创建之前就存在的文件，以及对话只修改、读取过的文件；
- 只通过 `present` 交付的文件；
- 被其他对话碰过、或归属不唯一的文件；
- 归属日志最后记录之后又在 DSH 之外被修改或替换的文件；
- 工作区之外的路径；
- `~/.dsh`（DSH 主目录）与会话存储内的路径；
- DSH 插件/技能包（目录内含 `cordis.patch.yml`、`cordis.yml`，或带 `dsh` / `cordis` 配置的 `package.json`）——这也保护**本插件自身的源码**；
- 符号链接、目录、非常规文件。

文件工具明确创建的路径不受目录跳过限制。只删文件，不删空出来的目录。

## 它不保证什么

- **不判断文件是否“真的没用”**，只看是否由这个对话创建。删前请核对路径。
- 归属日志是尽力而为，不是文件系统审计。
- 仅支持 Windows/NTFS：命令行推断依赖真实 `birthtime`，监听使用递归 `fs.watch`；`package.json` 的 `os` 限定 `win32`。
- 只处理文件；不处理文件夹、空目录、DSH 共享附件库，也不做安全擦除（普通 `unlink`）。
- 先删对话、再删文件：后者部分失败时对话记录已不可恢复，弹窗会列出残余文件与原因，没有重试接口。
- 归属不确定的文件一律保留，因此可能漏删；不会为了删干净而猜。
- 0.2.1 释放“插件加载前已存在的 live Agent”依赖 DSH 0.4.0-rc.2 的 Cordis 内部结构（带 `agentLoop.lifecycle(<id>)` 标签的副作用）；查找做了特性检测，未来 DSH 若改动内部结构会自动退回为“请重启 DSH 后重试”的提示，不会误操作其他会话。
- 当前版本在 DSH 0.4.0-rc.2 的 JSONL 会话存储上验证，`engines.dsh` 要求 `^0.4.0-rc.2`；其他存储后端不支持时会被拒绝。

## 数据与资源

- 归属日志：`<DSH_HOME>/session-file-delete/ownership/*.jsonl`，每条约数百字节，只记路径、大小、哈希，不存文件内容。通过插件成功删除对话后会移除该对话的记录；卸载插件不会自动清理已有日志，如需清理可手动删除 `session-file-delete` 目录。
- 内存态：预览令牌（10 分钟有效，最多 50 个）、最近运行会话的短宽限期表、Agent 句柄跟踪表。都不落盘，DSH 关闭或插件重载即丢失；0.2.1 起删除时会兜底释放加载前已存在的 live Agent。
- 没有任何快照、内容备份、回滚或插件内文件回收站。

---

# 第二部分 · 给 AI 维护者

## 0. 一句话复现

一个无构建、纯 ESM、零运行时依赖的 DSH Host + Client 插件：Host 调 `workspaceRegistry.deleteSession()` 删会话，包装 `ctx.agents.create / resume / createFromData` 收集 AgentHandle 并在 `workspace/session-stop` 释放；Client 只用 `contextMenus`（target: `session`）和 `shell.overlay` 挂一个菜单项和一个确认弹窗。

## 1. 文件

| 文件 | 职责 |
|---|---|
| `index.js` | Host 入口；RPC `/session-file-delete`（`preview` / `delete`）；预览令牌；合并归属候选；调用 `deleteSession`；`workspace/session-stop` 释放 Agent（含 0.2.1 的加载前会话兜底）；清理投影缓存、迁移备份、归属日志 |
| `client.js` | 浏览器半部（`window.__ModuleLoader__.load`，id `dsh-session-file-delete`）；中英字典；右键菜单图标与菜单项、确认弹窗、键盘焦点 |
| `lib/attribution.js` | 只读会话日志归属：`collectFileToolCreations`、`discoverCreatedFiles` |
| `lib/shell.js` | shell 时间窗与工作区枚举 |
| `lib/fence.js` | 工作区、DSH_HOME、包标记、符号链接围栏 |
| `lib/ownership-store.js` | 归属 JSONL 读写、合并、共享保护、哈希/大小校验 |
| `lib/ownership-watcher.js` | 宽限期表 + `FileOwnershipWatcher` |
| `lib/paths.js` | 路径标准化与大小写/重叠判断 |
| `lib/remove.js` | 二次校验后删除 |
| `test/plugin.test.mjs` | 6 项：创建证据、时间窗、preview→delete、改动跳过、加载前 live Agent 释放、已跟踪句柄释放 |
| `test/ownership.test.mjs` | 3 项：元数据日志与哈希、共享保护、真实 `fs.watch` 归属 |

## 2. 运行时契约

```js
export const name = 'session-file-delete'
export const inject = ['workspaceRegistry', 'sessionPersistence', 'agents']
export const CHANNEL = '/session-file-delete'
export function apply(ctx) { /* createRuntime(ctx) + watcher + RPC */ }
```

- Host 只 `insert` 一条 `session-file-delete` 行（`cordis.patch.yml`）；Client 半部在同一个包里。
- RPC：`ctx.connection.rpc.handle('/session-file-delete', dispatch)`；`dispatch(endpoint, payload)` 返回 `{ok:true,value}` 或 `{ok:false,error:{code,message,details}}`。
- Host 用到的 DSH 0.4 接口：`ctx.workspaceRegistry.list() / resolveBySession() / deleteSession()`、`ctx.sessionPersistence.list() / open(id,'read') / stat() / capabilities()`、`ctx.agents.list() / get()` 与 create/resume/createFromData 包装、`ctx.get('sessionProjectionCache')`、`ctx.get('sessions')`。
- Client 用到的插槽：`contextMenus.register({ target: 'session' })`、`contextMenu.icon`、`shell.overlay`。

## 3. 删除顺序与预览令牌

1. **预览**：`discoverCreatedFiles`（会话日志明确证据 + 命令行时间窗）与 `OwnershipStore.discoverCandidates`（归属日志）合并，按真实路径去重；每个候选 `lstat` 抓 identity（size / mtimeNs / birthtimeNs / dev / ino）；清单连同随机 token 存 Host 内存（10 分钟、最多 50 个）。客户端只能带 token，不能提供任意路径。
2. **删除**：校验 token 与会话 → 修复 Workspace 记录里遗留的 `path` 字段 → `ctx.workspaceRegistry.deleteSession(id)` → 清理投影缓存、workspace-mover 迁移备份、归属日志 → `removePreviewedFiles(plan.files)`：逐文件再次执行围栏检查、确认仍是普通文件、identity 与预览一致才 `unlink`。
3. 若部分成员删除后失败，只对已确认消失的成员做清理；文件阶段失败/跳过会在结果里逐个列出。

## 4. 安装前已加载的会话（0.2.1 修复）

**现象**：插件安装或热重装之前就已经打开的会话，删除时提示「此会话正忙或仍有未释放的写入句柄」。

**根因**：AgentHandle 归调用 `agents.create/resume` 的一方所有，插件只能包装这些方法记录之后创建的句柄；DSH 0.4.0-rc.2 没有公开的“按 session id dispose Agent”接口。`deleteSession` 派发 `workspace/session-stop` 后，若没人释放这个 live Agent 的写锁，就抛 `SessionAlreadyOwnedError`。

**修法**：`workspace/session-stop` 里如果 `ctx.agents.get(id)` 仍存活但不在 `runtime.handles`，调用 `releaseUntrackedAgent(ctx, id)`：通过 `ctx.registry.forEach` 遍历 Cordis runtime 的 fiber，在 `fiber._disposables` 中找 `[Symbol.for('cordis.effect')].label === 'agentLoop.lifecycle(<id>)'` 的副作用并调用其 disposer。它与 `AgentHandle.dispose()` 走同一套 teardown：取消、等待收敛、`scope.dispose()`、`data.close()` 关闭写句柄、detach agent/session。只匹配目标 id；找不到就返回 false，保留原来的 busy 错误并写日志，不会误动其他会话。

**边界**：这是对 DSH 0.4.0-rc.2 Cordis 内部结构的特性检测型兜底；升级 DSH 后若标签或字段变化会自然退化。做了 `try/catch` 保护，不影响冷却会话的删除。

## 5. 测试

```powershell
npm test
```

`node --test --test-isolation=none test/plugin.test.mjs test/ownership.test.mjs`，当前 9/9 通过。全部使用临时目录和伪造/真实文件系统事件，不接触真实用户工作区或 DSH 会话（包括 0.2.1 的“加载前 live Agent”用例，用伪造的 Cordis fiber/effect 结构验证只释放目标 id）。

## 6. 踩坑清单

> 格式：现象 → 根因 → 修法 → 守它的测试/位置。

1. **重装后删不掉已加载会话**：句柄不在插件手里 → 0.2.1 的 `releaseUntrackedAgent` → 测试 `session-stop releases a live Agent whose handle predates this plugin instance`。
2. **插件删掉自己的源码**：插件目录在用户工作区里、由被删对话创建 → 双重保护：`extraExcludes: [PLUGIN_ROOT]` + `cordis.patch.yml` 包标记 → `lib/fence.js:findProtectedAncestor`。
3. **删除自己时死锁**：先删对话再删文件，删除动作不能依赖文件已被删 → `doDelete` 顺序 + `preview then delete removes the session first`。
4. **预览后文件被改**：直接按路径删会误删新内容 → identity 二次校验 → `removePreviewedFiles refuses a file changed after preview`。
5. **只读/交付也算创建**：`edit`、`write update`、`present` 不能当新建证据 → `collectFileToolCreations` 只认 `operation === "create"` 与 `*** Add File:`。
6. **其他会话碰过同一路径**：多个根对话共写 → 归属日志记多个 session id → 视为 shared 保留 → 所有权测试 `keeps a file touched by another session out of both sessions candidates`。
7. **旧对话没有归属日志**：只能靠 NTFS 创建时间 + 命令时间窗，且 sibling 日志读不出来时整轮 fail closed → `discoverCreatedFiles combines exact evidence with unique shell windows`。
8. **只支持 Windows**：依赖真实 `birthtime` 与递归 `fs.watch`；`package.json` `os: ["win32"]`。
9. **删除后残余**：若有文件删除失败，弹窗保持并列出路径原因；对话记录已不可恢复，无重试接口。

## 7. 开发与发布

```powershell
npm test
npm run pack:check
npm pack
npm publish --access public
```

- 版本在 `package.json`；发布前更新 `CHANGELOG.md`，重新 `npm pack`，重新 commit/tag。**不要覆盖已发布的版本。**
- GitHub：`Lswn/dsh-session-file-delete`，分支 `main`，发布标签 `v0.2.1`。`package.json` 的 `homepage / repository / bugs` 已指向该仓库。
- 运行时依赖为空；发布包只含 `index.js`、`client.js`、`lib/*.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、README/CHANGELOG/LICENSE 及三份第三方许可。

## 来源与许可

MIT。基于以下 MIT 许可项目改写（许可文本随包保留）：

- [Eanrach/dsh-session-delete](https://github.com/Eanrach/dsh-session-delete)：DSH 0.4 官方删除接口接入与 Agent 句柄释放 → `LICENSE-Eanrach.txt`
- [ShirohaChan/dsh-session-artifacts](https://github.com/ShirohaChan/dsh-session-artifacts)：只读会话日志/文件创建时间归属算法 → `LICENSE-ShirohaChan.txt`
- [qingweimahuadong/dsh-conversation-snapshot-restore-delete](https://github.com/qingweimahuadong/dsh-conversation-snapshot-restore-delete)：工作区监听、运行会话归属与 DSH 0.4 工作区适配的只读思路 → `LICENSE-qingweimahuadong.txt`

本插件自身的许可见 [LICENSE](LICENSE)。

## 贡献者

- Lswn（作者，唯一贡献者）

---

<a id="english"></a>

# English

[简体中文](#zh) | [English](#english)

A DeepSeek Harness plugin: **delete a conversation together with the workspace files it created.**

> This document has two parts: **Part 1 for users**, **Part 2 for AI maintainers** (implementation, interfaces and pitfalls).

---

# Part 1 · For humans

## What problem it solves

Deleting a conversation is easy, but the scripts, documents, images and build outputs that conversation created stay on disk.

This plugin does one thing: it adds **Delete conversation and created files…** to the sidebar conversation menu. After you confirm, it deletes the conversation record first and then the regular workspace files **that this conversation created**. It has no snapshots, rollback, full backup, settings page or management panel.

Requires Windows 10/11 (NTFS). Targets DSH `0.4.0-rc.2`.

## One deletion

```
Right-click a conversation → "Delete conversation and created files…"
  ↓
Confirmation: planned files, count, size, source (watch log / file tool / shell)
  ↓ click "Delete conversation and files" (irreversible)
1. DSH's workspaceRegistry.deleteSession() removes the conversation record
2. The host-held preview plan removes regular files with unlink
3. The conversation's ownership-log records are cleaned up
```

The dialog may also mention DSH's stored session record and internal data, subagent/side conversations created by it, and legacy migration backups left by it (if any). Those belong to DSH's deletion flow or its side cleanups.

## Install

From npm (after publication):

```powershell
dsh plugin --profile desktop add dsh-session-file-delete
```

Or from GitHub:

```powershell
dsh plugin --profile desktop add github:Lswn/dsh-session-file-delete
```

Local development uses a link (no file copy):

```powershell
dsh plugin --profile desktop add link:"F:\path\to\dsh-session-file-delete"
```

You can also install a local directory from the DSH plugin page (Plugin Manager `install_bundle`, with the absolute directory as target).

After installing or upgrading, **a full DSH restart is recommended**: the ownership watcher only records from the moment the plugin loads. Since 0.2.1 you no longer *have* to restart first to delete a session that was already open before the plugin loaded — deletion tries to release that session's live Agent (see Part 2).

## Upgrade

```powershell
dsh plugin --profile desktop add dsh-session-file-delete@<version>
```

**Always include the version.** Without it pnpm may keep the locked older release. The package name is `dsh-session-file-delete`.

## Configuration

None. There is no settings page.

## Three kinds of ownership evidence

For the same path: explicit `write` / `apply_patch` evidence > ownership log > shell creation-time inference.

### 1. Ownership log (0.2.0+, new conversations)

While running, the plugin recursively watches registered workspaces and the working directories of live sessions (`fs.watch`). It records metadata only and **never stores file contents**:

```text
<DSH_HOME>/session-file-delete/ownership/<workspace-key>.jsonl
```

One JSON object per line:

```json
{
  "t": 1798660000000,
  "w": "F:\\deepseek-harness\\default-workspace",
  "p": "relative/path/file.txt",
  "s": "root-session-id",
  "o": "c",
  "z": 12345,
  "h": "sha256-of-content"
}
```

| Field | Meaning |
|---|---|
| `t` | Unix time in milliseconds |
| `w` | Workspace root |
| `p` | Relative path |
| `s` | Session id (subagents map to the root conversation; side conversations keep their own id and still belong to the root's deletion set) |
| `o` | `c` create / `m` modify / `d` delete |
| `z` | Size in bytes |
| `h` | Content SHA-256 |

- When several root conversations run in the same workspace, a path records several session ids and is later treated as shared and kept.
- If the current size or SHA-256 differs from the last record → skip (treated as changed or replaced outside DSH).
- If any session outside this conversation tree touched the path → keep it.
- Ownership continues for a 120-second grace period after a session ends, to capture command wrap-up.
- The watcher skips `.git`, `node_modules`, `.venv`, `__pycache__` and similar dependency/VCS directories; build outputs such as `dist`, `build`, `.next`, `.nuxt` are **not** skipped.
- The watcher works only while DSH runs; changes made while DSH is closed or by background processes after the grace period can be missed.

### 2. Explicit evidence from DSH session logs (old and new conversations)

- A successful `write` with `meta.operation === "create"` → created.
- A successful `apply_patch` containing `*** Add File: <path>` → created.
- `write` update, `edit` and `present` do not count as creation and are not deleted.

This evidence comes from DSH's own session events rather than from the live watcher, so it also works for conversations that existed before the plugin was installed.

### 3. Shell creation-time inference (fallback for old conversations)

For old conversations without an ownership log, each `pwsh` / `bash` / `shell` / `terminal_send` command forms a `tool/call` → `tool/result` window; a file is attributed only when its NTFS `birthtime` falls inside a window of this conversation tree and not inside any other conversation's command windows. Tolerance is 5 seconds on each side. If another session's log cannot be read the whole round is skipped (fail closed).

## What happens during a deletion

- If deleting the conversation fails, workspace files are **not touched**.
- Files changed after preview, turned into symlinks, already gone, or outside the original workspace are **skipped** at deletion time with a listed reason.
- If some files are skipped or fail, the dialog stays open with deleted/skipped/failed counts and specific paths; by then the conversation record is already gone and cannot be recovered.
- Files are permanently removed with `unlink`; **nothing goes to the Recycle Bin**. Only files are deleted, not emptied directories.
- Multiple conversations writing the same path → the path is marked shared and kept instead of guessing ownership.
- The preview list shows at most the first 100 entries (truncated by the host); confirmation still applies to the full preview plan.

## What is kept

The plugin never deletes:

- files that existed before the conversation started, or files only modified or read by it;
- files delivered only through `present`;
- files touched by other conversations, or with ambiguous ownership;
- files changed or replaced outside DSH after the last ownership-log record;
- paths outside the workspace;
- anything inside `~/.dsh` (DSH home) or the session store;
- DSH plugins/skills (directories containing `cordis.patch.yml`, `cordis.yml`, or a `package.json` with `dsh` / `cordis` configuration) — this also protects **the plugin's own source directory**;
- symlinks, directories and non-regular files.

Paths explicitly created by file tools are exempt from the directory-skip list. Only files are removed; emptied directories stay.

## What it does not guarantee

- **It does not judge whether a file is "really useless"**; it only checks whether this conversation created it. Review the paths before confirming.
- The ownership log is best effort, not a filesystem audit.
- Windows/NTFS only: inference relies on real `birthtime`, the watcher uses recursive `fs.watch`, and `package.json` sets `os` to `win32`.
- Files only — no folders, no empty directories, no DSH shared attachment store, and no secure erase (plain `unlink`).
- The conversation is deleted before the files: if the file phase partially fails, the record is already unrecoverable; the dialog lists leftovers and reasons and there is no retry endpoint.
- Uncertain ownership is always kept, so some created files may be left behind; the plugin never deletes on a guess.
- In 0.2.1, releasing a live Agent that predates the plugin depends on DSH 0.4.0-rc.2 Cordis internals (the effect labelled `agentLoop.lifecycle(<id>)`). The lookup is feature-detected: if a future DSH changes the layout it falls back to "restart DSH and try again" and never touches other sessions.
- Verified against DSH 0.4.0-rc.2 with the JSONL session store; `engines.dsh` requires `^0.4.0-rc.2`. Other backends without delete support are rejected.

## Data and resources

- Ownership log: `<DSH_HOME>/session-file-delete/ownership/*.jsonl`, a few hundred bytes per record, paths/sizes/hashes only, no file contents. Deleting a conversation through the plugin removes its records; uninstalling the plugin does not delete existing logs (remove the `session-file-delete` directory manually if desired).
- In-memory state: preview tokens (valid for 10 minutes, at most 50), the short grace table for recently running sessions, and the Agent handle table. None is persisted; all are lost when DSH closes or the plugin reloads. Since 0.2.1 deletion releases a live Agent from before the plugin loaded as a fallback.
- No snapshots, content backups, rollback or in-plugin file trash.

---

# Part 2 · For AI maintainers

## 0. Reproduce in one sentence

A build-free, pure-ESM, zero-runtime-dependency DSH Host + Client plugin: the host calls `workspaceRegistry.deleteSession()`, wraps `ctx.agents.create / resume / createFromData` to collect AgentHandles and releases them on `workspace/session-stop`; the client uses only `contextMenus` (target: `session`) and `shell.overlay` to mount one menu item and one confirmation dialog.

## 1. Files

| File | Responsibility |
|---|---|
| `index.js` | Host entry; RPC `/session-file-delete` (`preview` / `delete`); preview tokens; merged ownership candidates; `deleteSession`; `workspace/session-stop` Agent release (including the 0.2.1 pre-loaded-session fallback); cleanup of projection cache, migration backups and ownership log |
| `client.js` | Browser half (`window.__ModuleLoader__.load`, id `dsh-session-file-delete`); zh/en dictionaries; context-menu icon and item, confirmation dialog, keyboard focus |
| `lib/attribution.js` | Read-only session-log attribution: `collectFileToolCreations`, `discoverCreatedFiles` |
| `lib/shell.js` | Shell time windows and workspace enumeration |
| `lib/fence.js` | Workspace, DSH_HOME, package-marker and symlink fences |
| `lib/ownership-store.js` | Ownership JSONL read/write, merge, shared protection, size/hash validation |
| `lib/ownership-watcher.js` | Grace table + `FileOwnershipWatcher` |
| `lib/paths.js` | Path normalisation and case/overlap checks |
| `lib/remove.js` | Re-validate, then remove |
| `test/plugin.test.mjs` | 6 tests: creation evidence, time windows, preview→delete, changed-file skip, pre-loaded live Agent release, tracked-handle release |
| `test/ownership.test.mjs` | 3 tests: metadata log and hash, shared protection, real `fs.watch` attribution |

## 2. Runtime contract

```js
export const name = 'session-file-delete'
export const inject = ['workspaceRegistry', 'sessionPersistence', 'agents']
export const CHANNEL = '/session-file-delete'
export function apply(ctx) { /* createRuntime(ctx) + watcher + RPC */ }
```

- The host `insert`s one `session-file-delete` row (`cordis.patch.yml`); the client half ships in the same package.
- RPC: `ctx.connection.rpc.handle('/session-file-delete', dispatch)`; `dispatch(endpoint, payload)` returns `{ok:true,value}` or `{ok:false,error:{code,message,details}}`.
- DSH 0.4 APIs used by the host: `ctx.workspaceRegistry.list() / resolveBySession() / deleteSession()`, `ctx.sessionPersistence.list() / open(id,'read') / stat() / capabilities()`, `ctx.agents.list() / get()` plus wrapping create/resume/createFromData, `ctx.get('sessionProjectionCache')`, `ctx.get('sessions')`.
- Client slots: `contextMenus.register({ target: 'session' })`, `contextMenu.icon`, `shell.overlay`.

## 3. Deletion order and preview tokens

1. **Preview**: `discoverCreatedFiles` (explicit session-log evidence + shell time windows) merges with `OwnershipStore.discoverCandidates` (ownership log), deduplicated by real path; each candidate is `lstat`ed for identity (size / mtimeNs / birthtimeNs / dev / ino); the list and a random token live in host memory (10 minutes, at most 50). The client sends only the token and can never supply arbitrary paths.
2. **Delete**: validate token and session → repair legacy `path` on Workspace records → `ctx.workspaceRegistry.deleteSession(id)` → clean projection cache, workspace-mover migration backups, ownership log → `removePreviewedFiles(plan.files)`: re-run fences, confirm each is still a regular file with the same identity, then `unlink`.
3. If a later member fails, only members confirmed gone are cleaned up; file-phase failures/skips are listed individually in the result.

## 4. Sessions loaded before the plugin (0.2.1 fix)

**Symptom**: deleting a session that was already open before the plugin was installed or hot-reloaded reports "This session is busy or still owned by an open writer".

**Root cause**: an AgentHandle belongs to the caller of `agents.create/resume`; the plugin can only wrap those methods to record handles created afterwards, and DSH 0.4.0-rc.2 has no public "dispose Agent by session id" API. After `deleteSession` dispatches `workspace/session-stop`, if nobody releases that live Agent's writer, it throws `SessionAlreadyOwnedError`.

**Fix**: in `workspace/session-stop`, when `ctx.agents.get(id)` is live but absent from `runtime.handles`, call `releaseUntrackedAgent(ctx, id)`: walk Cordis runtimes and fibers via `ctx.registry.forEach`, find the disposer in `fiber._disposables` whose `[Symbol.for('cordis.effect')].label === 'agentLoop.lifecycle(<id>)'`, and invoke it. It runs the same teardown as `AgentHandle.dispose()`: cancel, wait for quiescence, `scope.dispose()`, `data.close()` to release the writer, detach agent/session. Only the target id is matched; when not found it returns false, keeps the original busy error and logs, and never touches other sessions.

**Limit**: this is a feature-detected fallback against DSH 0.4.0-rc.2 Cordis internals; if a later DSH changes labels or fields it degrades gracefully. All access is wrapped in `try/catch` and cold-session deletion is unaffected.

## 5. Tests

```powershell
npm test
```

`node --test --test-isolation=none test/plugin.test.mjs test/ownership.test.mjs` — currently 9/9 pass. Everything uses temp directories and fake/real filesystem events and never touches a real user workspace or DSH session (the 0.2.1 "pre-loaded live Agent" case uses a fake Cordis fiber/effect layout to verify that only the target id is released).

## 6. Pitfall list

> Format: symptom → root cause → fix → test/location guarding it.

1. **Cannot delete a loaded session after reinstall**: the handle is not ours → 0.2.1 `releaseUntrackedAgent` → test `session-stop releases a live Agent whose handle predates this plugin instance`.
2. **Plugin deletes its own source**: the plugin directory lives in the user workspace and was created by the conversation being deleted → double protection: `extraExcludes: [PLUGIN_ROOT]` + `cordis.patch.yml` package marker → `lib/fence.js:findProtectedAncestor`.
3. **Deleting itself deadlocks**: the conversation must be deleted before files, and the delete action must not depend on files already being gone → `doDelete` order + test `preview then delete removes the session first`.
4. **File changed after preview**: deleting by path would remove new content → identity re-check → test `removePreviewedFiles refuses a file changed after preview`.
5. **Read/deliver counted as create**: `edit`, `write update`, `present` are not creation evidence → `collectFileToolCreations` only accepts `operation === "create"` and `*** Add File:`.
6. **Another session touched the same path**: several root conversations co-writing → the ownership log records several session ids → treated as shared and kept → test `keeps a file touched by another session out of both sessions candidates`.
7. **Old conversations without an ownership log**: only NTFS creation time + command windows, and the whole round fails closed if sibling logs cannot be read → test `discoverCreatedFiles combines exact evidence with unique shell windows`.
8. **Windows only**: relies on real `birthtime` and recursive `fs.watch`; `package.json` `os: ["win32"]`.
9. **Leftovers after deletion**: if a file removal fails the dialog stays open with paths/reasons; the conversation record is already unrecoverable and there is no retry endpoint.

## 7. Development and release

```powershell
npm test
npm run pack:check
npm pack
npm publish --access public
```

- Version lives in `package.json`; before publishing update `CHANGELOG.md`, re-run `npm pack`, re-commit and re-tag. **Never overwrite an already published version.**
- GitHub: `Lswn/dsh-session-file-delete`, branch `main`, release tag `v0.2.1`. `homepage / repository / bugs` in `package.json` already point there.
- Zero runtime dependencies; the published package contains only `index.js`, `client.js`, `lib/*.js`, `cordis.patch.yml`, `locale/*.json`, `icon.svg`, README/CHANGELOG/LICENSE and the three third-party licences.

## Sources and licence

MIT. Adapted from the following MIT-licensed projects (their licence texts ship with the package):

- [Eanrach/dsh-session-delete](https://github.com/Eanrach/dsh-session-delete): DSH 0.4 official deletion API integration and Agent handle release → `LICENSE-Eanrach.txt`
- [ShirohaChan/dsh-session-artifacts](https://github.com/ShirohaChan/dsh-session-artifacts): read-only session-log / creation-time attribution algorithm → `LICENSE-ShirohaChan.txt`
- [qingweimahuadong/dsh-conversation-snapshot-restore-delete](https://github.com/qingweimahuadong/dsh-conversation-snapshot-restore-delete): read-only ideas for workspace watching, live-session ownership and DSH 0.4 workspace adaptation → `LICENSE-qingweimahuadong.txt`

This plugin's own licence is in [LICENSE](LICENSE).

## Contributors

- Lswn (author and sole contributor)
