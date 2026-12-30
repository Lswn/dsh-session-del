# 删除对话及生成文件（dsh-session-file-delete）

一个只做一件事的 DSH 插件：**删除对话，同时删除这个对话创建的工作区文件。**

它没有快照、回滚或整机备份。0.2.0 起增加一个轻量的文件归属监听：新对话运行期间创建/修改的文件会写入一份**只含路径、大小和哈希的元数据日志**，不保存文件内容；旧对话仍沿用读取 DSH 会话日志与创建时间的兜底方式。

需要 Windows 10/11（NTFS）。当前面向 DSH `0.4.0-rc.2`。

## 使用

1. 在侧边栏的对话行上点右键或「⋯」菜单。
2. 选择 **删除对话及生成文件…**。
3. 确认框列出计划删除的普通文件、数量和大小。来源会标为「归属日志」「文件工具」或「命令行」。
4. 点 **删除对话及文件**。删除不可撤销。

确认框还可能显示：DSH 保存的对话记录及内部数据、由该对话创建的子代理/侧边对话、以及该对话遗留的旧迁移备份（如果存在）。这些由 DSH 删除流程或其附属清理负责。

DSH 会先完成对话删除，随后才删除预览里的文件。因此：

- 对话删除失败时，工作区文件不会被删。
- 若文件在预览后发生变化、变成符号链接、已消失或不在原工作区，实际删除时会跳过。
- 若部分文件被跳过或失败，弹窗会保持打开，列出数量、具体路径和原因；此时对话记录已经删除。
- 文件用 `unlink` 永久删除，不进入插件回收站或系统回收站。

## 归属如何判断

### 1. 归属日志（0.2.0，新对话）

插件运行时会递归监听已登记工作区以及运行中会话的工作目录，使用 Node 的 `fs.watch`。它不读取文件内容来建立快照，只记录元数据：

```text
<DSH_HOME>/session-file-delete/ownership/<workspace-key>.jsonl
```

每行记录：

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

- `o` 是 `c`（创建）、`m`（修改）或 `d`（删除）。
- 子代理写出的文件归到根对话；侧边对话保留自己的会话 ID，也属于根对话的删除集合。
- 同时有多个根对话在同一工作区运行时，同一路径会写入多个会话 ID，之后该路径视为共享并保留。
- 当前文件的大小或 SHA-256 与最后一条日志记录不一致时，预览会跳过（视为在 DSH 之外被修改或替换）。
- 任一非本对话树的会话碰过该路径，则创建它的对话删除时也保留。

监听只覆盖插件运行期间的事件。它不会在 DSH 关闭时运行；不属于任何运行中/宽限期会话的改动不会记录。宽限期为会话结束后的 120 秒，用于捕捉命令收尾。超过宽限期或 DSH 已退出的后台写盘可能漏记。

### 2. DSH 会话日志的明确证据（旧对话与新对话）

- 成功的 `write` 结果：`meta.operation === "create"` 视为新建。
- 成功的 `apply_patch` 中包含 `*** Add File:` 的路径视为新建。
- `write` 的 `update`、`edit`、`present` 只说明修改或交付，不算新建。

这些证据来自 DSH 自己的会话事件，不需要插件监听到事件，因此对安装插件之前的历史对话也有效。

### 3. 命令行创建时间推断（旧对话兜底）

旧对话没有归属日志时，`pwsh` / `bash` / `shell` / `terminal_send` 的每条命令形成从 `tool/call` 到 `tool/result` 的时间窗；文件如果 NTFS 创建时间落在本对话树的时间窗内、且不在其他对话的命令窗内，才归给这个对话。时间窗前后有 5 秒容差。若其他会话日志读不出来，这一轮推断整体跳过（fail closed）。

### 合并顺序

同一路径同时命中多种证据时：`write` / `apply_patch` 的明确证据优先；归属日志优先于命令行时间推断。所有结果按真实路径去重，并再次执行工作区、DSH 主目录、包、符号链接栅栏检查。

## 保留边界

以下内容不会被这个插件删除：

- 对话创建之前就存在的文件，以及对话只修改、读取过的文件；
- 只通过 `present` 交付的文件；
- 被其他对话碰过、或归属不唯一的文件；
- 归属日志最后记录之后又在 DSH 之外被修改或替换的文件；
- 工作区之外的路径；
- `~/.dsh`（DSH 主目录）与会话存储内的路径；
- DSH 插件/技能包（目录内含 `cordis.patch.yml`、`cordis.yml` 或带 `dsh` / `cordis` 配置的 `package.json`）——这也保护本插件自身的源码；
- 符号链接、目录、非常规文件。

监听和命令行扫描都会跳过 `.git`、`node_modules`、`.venv`、`__pycache__` 等依赖或版本库目录里的文件；但 `write` 等文件工具明确创建的路径不受此目录跳过限制。`dist`、`build`、`.next`、`.nuxt` 等构建输出目录会被监听和扫描。只删除文件，不删除空出来的目录。

## 限制

- 仅支持 Windows/NTFS：命令行推断依赖真实的 `birthtime`，监听使用递归 `fs.watch`；`package.json` 的 `os` 限定为 `win32`。
- 归属日志是尽力而为，不是文件系统审计：DSH 关闭期间的改动、宽限期外的后台进程、网络驱动器/虚拟文件系统上的不可靠元数据都可能漏记。
- 同时运行的多个对话会降低可用归属数量：冲突路径会被保留，而不是猜测属于谁。
- 只处理文件；不处理文件夹、空目录、DSH 共享附件库，也不做安全擦除（普通 `unlink`）。
- 会先删对话记录，再删预览文件；后者若部分失败，对话记录已不可恢复，弹窗会列出残余文件。
- 释放“插件加载前已存在的 live Agent”依赖 DSH 0.4.0-rc.2 的 Cordis 内部结构（带 `agentLoop.lifecycle(<id>)` 标签的副作用）；该查找做了特性检测，未来 DSH 若改动内部结构会自动退回为“请重启 DSH 后重试”的提示，不会误操作其他会话。
- 当前版本在 DSH 0.4.0-rc.2 的 JSONL 会话存储上验证，`engines.dsh` 要求 `^0.4.0-rc.2`；其他存储后端不支持时会被拒绝。

## 数据与资源

- 归属日志：`<DSH_HOME>/session-file-delete/ownership/*.jsonl`，每条约数百字节，只记路径、大小和哈希，不存文件内容。通过本插件成功删除对话后会移除该对话的记录；卸载插件不会自动删除已有日志，如需清理可手动删除 `session-file-delete` 目录。
- 内存态：预览令牌（10 分钟有效，最多 50 个）、最近运行会话的短宽限期表、Agent 句柄跟踪表。都不落盘，DSH 关闭或插件重载即丢失；0.2.1 起删除时会兜底释放加载前已存在的 live Agent。
- 没有任何快照、内容备份、回滚或插件内文件回收站。

## 安装

### 从 npm（发布后）

```powershell
dsh plugin --profile desktop add dsh-session-file-delete
```

或在 DSH 的插件页面安装。`npm` 包名是 `dsh-session-file-delete`。

### 从 GitHub

```powershell
dsh plugin --profile desktop add github:Lswn/dsh-session-file-delete
```

### 本地目录

```js
// DSH Plugin Manager: install_bundle target = 这个文件夹的绝对路径
```

安装或升级后**建议完整重启一次 DSH**：归属监听只会从插件加载后开始记录，越早加载越完整。自 0.2.1 起无需先重启也能删除在插件加载前就已打开的会话：删除时会尝试按 Cordis 生命周期副作用释放该会话的 live Agent（与 `AgentHandle.dispose()` 相同的 teardown），把写句柄还回去。

## 开发与发布

```powershell
npm test
npm run pack:check
npm pack
```

`npm test` 使用临时目录和伪造/真实文件系统事件验证归属日志、共享去重、哈希检查、监听器、预览令牌和删除顺序，不接触真实的用户工作区或 DSH 会话。

发布到 npm：

```powershell
npm publish --access public
```

发布到 GitHub（先在 GitHub 创建 `Lswn/dsh-session-file-delete` 空仓库）：

```powershell
git init
git add .
git commit -m "release: dsh-session-file-delete 0.2.0"
git branch -M main
git remote add origin https://github.com/Lswn/dsh-session-file-delete.git
git push -u origin main
git tag v0.2.0
git push origin v0.2.0
```

## 来源与许可

本插件基于 MIT 许可的 [Eanrach/dsh-session-delete](https://github.com/Eanrach/dsh-session-delete)（DSH 0.4 官方删除接口接入与 Agent 句柄释放）、[ShirohaChan/dsh-session-artifacts](https://github.com/ShirohaChan/dsh-session-artifacts)（只读的会话日志/文件创建时间归属算法）和 [qingweimahuadong/dsh-conversation-snapshot-restore-delete](https://github.com/qingweimahuadong/dsh-conversation-snapshot-restore-delete)（工作区监听、运行会话归属与 DSH 0.4 工作区适配的只读思路，不包含其快照/备份功能）改写。保留三者的许可文本：[LICENSE-Eanrach.txt](LICENSE-Eanrach.txt)、[LICENSE-ShirohaChan.txt](LICENSE-ShirohaChan.txt)、[LICENSE-qingweimahuadong.txt](LICENSE-qingweimahuadong.txt)。本插件自身的许可见 [LICENSE](LICENSE)。
