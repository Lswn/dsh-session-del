window.__ModuleLoader__.load({
  id: 'dsh-session-del',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useSyncExternalStore } = React

    const CHANNEL = '/session-del'
    const NS = 'sessionFileDelete'
    const ICON_KEY = 'sessionFileDelete.trash'

    const DICTS = {
      en: {
        'menu.delete': 'Delete conversation and created files…',
        'dialog.title': 'Delete this conversation and its created files?',
        'dialog.titleBlocked': 'Can’t delete this conversation',
        'dialog.titleFailed': 'Deletion didn’t finish',
        'dialog.titleDeleting': 'Deleting conversation and files…',
        'dialog.loading': 'Checking the conversation and the files it created…',
        'dialog.body': 'The DSH conversation record and internal session data, and the {count} workspace files created by this conversation ({size}), are planned for permanent deletion. This can’t be undone.',
        'dialog.listLabel': 'Planned actions:',
        'dialog.itemFiles': 'DSH conversation record and internal session data ({size})',
        'dialog.itemCreated': 'Workspace files created by this conversation ({count} files, {size})',
        'dialog.itemCache': 'Cached session details (for example the title)',
        'dialog.itemMembership': 'Remove it from its workspace and clear its pin and archive status',
        'dialog.itemBackups': 'Remove old migration backups left by this conversation ({size})',
        'dialog.itemDescendants': 'Subagent and side-conversation sessions created by this session ({count})',
        'dialog.keep': 'Only regular files newly created by this conversation and listed here are planned for deletion. Existing files, files only modified, read, or delivered via present are kept. DSH plugin/skill packages and files outside the workspace are not removed. Directories that become empty after those files are removed are deleted too; folders that were already empty are not.',
        'dialog.runningNote': 'Work still running in this session is stopped before deletion.',
        'dialog.deleting': 'Deleting the conversation and its created files…',
        'dialog.close': 'Close',
        'dialog.cancel': 'Cancel',
        'dialog.delete': 'Delete conversation and files',
        'dialog.retry': 'Try again',
        'dialog.untitled': 'Untitled session',
        'dialog.titleResult': 'Conversation deleted, but file cleanup was incomplete',
        'dialog.resultBody': 'The conversation record has been deleted. Some planned workspace files were not removed:',
        'dialog.titleResultCleanup': 'Conversation deleted, with other cleanup notes',
        'dialog.resultBodyCleanup': 'The conversation record has been deleted and the previewed workspace files were handled as planned. These other cleanup notes remain:',
        'dialog.resultCounts': 'Removed {removed} files ({size}) and {folders} emptied folders; skipped {skipped}; failed {failed}.',
        'dialog.failedHeading': 'Failed to delete',
        'dialog.skippedHeading': 'Skipped',
        'dialog.cleanupHeading': 'Other cleanup notes',
        'dialog.shellInference': 'Files marked “shell” are inferred from creation time and the command window. Check their paths; files changed, replaced, or already gone at confirmation are skipped.',
        'dialog.ownershipLog': 'Files marked “watch log” were observed directly by this plugin while the conversation ran. Only paths, sizes and hashes are logged; file contents are never stored.',
        'dialog.unknownReason': 'no detailed reason',
        'dialog.detailMore': 'Showing the first {shown} of {total} entries.',
        'skip.already-gone': 'no longer exists',
        'skip.changed-since-preview': 'changed after preview',
        'skip.not-a-regular-file': 'no longer a regular file',
        'skip.unreadable': 'unreadable',
        'skip.escaped-workspace': 'no longer inside the workspace',
        'skip.inside-package': 'inside a DSH plugin/skill package',
        'skip.excluded': 'in an excluded path',
        'skip.workspace-unreadable': 'workspace unreadable',
        'fail.ebusy': 'file is in use',
        'fail.eacces': 'permission denied',
        'fail.eperm': 'permission denied',
        'fail.enoent': 'no longer exists',
        'reason.subagent': 'This is a subagent session. Delete the session that created it to remove this one too.',
        'reason.unsupported': 'DSH’s current session storage backend can’t delete sessions.',
        'reason.missing': 'No session files were found. They may already have been deleted.',
        'error.busy': 'This session is busy or still owned by an open writer. If this keeps happening, restart DeepSeek Harness and try again.',
        'error.timeout': 'The session didn’t stop in time. Wait a moment and try again.',
        'error.failed': 'Deletion didn’t finish; some records may already be gone. Trying again re-checks this conversation. If it no longer exists, close this dialog and inspect any remaining conversations in the sidebar.',
        'error.invalid': 'This session can’t be deleted because its identifier is invalid.',
        'error.preview': 'Couldn’t check this session’s files. Try again.',
        'error.previewExpired': 'The file preview expired or no longer matches this conversation. Reopen the dialog.',
        'error.internal': 'Deletion didn’t finish. Some files or records may already have been removed.',
        'notify.deleted': 'Deleted “{title}” and {count} created files ({size})',
        'notify.folders': ', and deleted {count} emptied folders',
        'notify.deletedWarnings': 'Deleted “{title}” and {count} created files, but some previewed files were skipped or cleanup steps failed.',
        'notify.failed': 'Couldn’t delete the conversation: {reason}',
        'file.tool': 'file tool',
        'file.shell': 'shell',
        'file.log': 'watch log',
        'file.section': 'Workspace files planned for deletion: {count} files, {size}',
        'file.none': 'No newly created workspace files were found. Only the conversation and its session data will be deleted.',
        'file.more': 'Showing the first {shown} of {total}. Confirmation attempts to delete all {total} files in this list; files changed or missing by then are skipped.',
        'file.ambiguous': '{count} files fell inside more than one conversation’s command window and were kept.',
        'file.unreadable': '{count} descendant conversations had unreadable logs; files created by them were not identified.',
        'file.shellUnavailable': 'Other conversation logs were unavailable, so files created only by shell commands were not inferred. Only exact file-tool evidence is included.',
      },
      zh: {
        'menu.delete': '删除对话及生成文件…',
        'dialog.title': '删除这个对话及它生成的文件？',
        'dialog.titleBlocked': '无法删除此对话',
        'dialog.titleFailed': '删除未完成',
        'dialog.titleDeleting': '正在删除对话及文件…',
        'dialog.loading': '正在检查对话及其创建的文件…',
        'dialog.body': '计划永久删除“{title}”、DSH 保存的对话记录及内部数据，以及该对话创建的 {count} 个工作区文件（{size}）。此操作无法撤销。',
        'dialog.listLabel': '计划处理：',
        'dialog.itemFiles': 'DSH 保存的对话记录及内部数据（{size}）',
        'dialog.itemCreated': '该对话创建的工作区文件（{count} 个，{size}）',
        'dialog.itemCache': '缓存的会话信息（如标题）',
        'dialog.itemMembership': '从工作区移除，并清除置顶和归档状态',
        'dialog.itemBackups': '清理该对话遗留的旧迁移备份（{size}）',
        'dialog.itemDescendants': '由该会话创建的子代理及侧边对话会话（{count} 个）',
        'dialog.keep': '只计划删除本对话新建且列在这里的普通文件；原有文件、只被修改/读取或仅通过 present 交付的文件会保留；DSH 插件/技能包与工作区外文件不会删除。这些文件删除后变空的目录会一并删除；原本就是空的目录不会删除。',
        'dialog.runningNote': '删除前会停止此会话中仍在运行的工作。',
        'dialog.deleting': '正在删除对话及其创建的文件…',
        'dialog.close': '关闭',
        'dialog.cancel': '取消',
        'dialog.delete': '删除对话及文件',
        'dialog.retry': '重试',
        'dialog.untitled': '未命名会话',
        'dialog.titleResult': '对话已删除，但文件清理未全部完成',
        'dialog.resultBody': '对话记录已删除，以下计划中的工作区文件未全部删除：',
        'dialog.titleResultCleanup': '对话已删除，但还有其他清理提示',
        'dialog.resultBodyCleanup': '对话记录已删除，预览中的工作区文件已按计划处理完毕；以下是其他清理提示：',
        'dialog.resultCounts': '已删除 {removed} 个（{size}），并删除 {folders} 个空出来的目录；跳过 {skipped} 个；删除失败 {failed} 个。',
        'dialog.failedHeading': '删除失败',
        'dialog.skippedHeading': '已跳过',
        'dialog.cleanupHeading': '其他清理提示',
        'dialog.shellInference': '标记为“命令行”的文件按创建时间和命令执行时段推断，请核对路径；确认时文件若被修改、替换或已不存在，会跳过而不删除。',
        'dialog.ownershipLog': '标记为“归属日志”的文件由本插件在对话运行时直接观察并记录，只记路径、大小和哈希，不保存文件内容。',
        'dialog.unknownReason': '没有详细原因',
        'dialog.detailMore': '只显示前 {shown} 条，共 {total} 条。',
        'skip.already-gone': '已不存在',
        'skip.changed-since-preview': '预览后被修改或替换',
        'skip.not-a-regular-file': '已不是普通文件',
        'skip.unreadable': '无法读取',
        'skip.escaped-workspace': '已不在原工作区内',
        'skip.inside-package': '位于 DSH 插件/技能包内',
        'skip.excluded': '位于排除路径内',
        'skip.workspace-unreadable': '工作区无法读取',
        'fail.ebusy': '文件正在被占用',
        'fail.eacces': '没有权限',
        'fail.eperm': '没有权限',
        'fail.enoent': '文件已不存在',
        'reason.subagent': '这是一个子代理会话。删除创建它的会话时，它也会被一并删除。',
        'reason.unsupported': '当前 DSH 的会话存储后端不支持删除。',
        'reason.missing': '未找到会话文件，可能已被删除。',
        'error.busy': '此会话正忙或仍有未释放的写入句柄。如果反复出现，请重启 DeepSeek Harness 后再试。',
        'error.timeout': '会话未在限定时间内停止，请稍等片刻后重试。',
        'error.failed': '删除未完成，部分记录可能已经被移除。重试会重新检查这个对话；如果它已不存在，请关闭后查看侧栏中的剩余对话。',
        'error.invalid': '会话标识无效，无法删除。',
        'error.preview': '无法检查此会话的文件，请重试。',
        'error.previewExpired': '文件清单已过期或与当前对话不匹配，请重新打开对话窗口。',
        'error.internal': '删除未完成，部分文件或记录可能已被移除。',
        'notify.deleted': '已删除“{title}”及 {count} 个创建的文件（{size}）',
        'notify.folders': '，并删除 {count} 个空出来的目录',
        'notify.deletedWarnings': '已删除“{title}”及 {count} 个创建的文件，但部分预览文件被跳过或其他清理步骤失败。',
        'notify.failed': '无法删除对话：{reason}',
        'file.tool': '文件工具',
        'file.shell': '命令行',
        'file.log': '归属日志',
        'file.section': '计划删除的工作区文件：{count} 个，{size}',
        'file.none': '没有发现由该对话新建的工作区文件；将只删除对话及 DSH 保存的内部数据。',
        'file.more': '只显示前 {shown} 个，共 {total} 个；确认后会尝试删除本清单中的全部 {total} 个文件，届时有变化或不存在的文件会跳过。',
        'file.ambiguous': '另有 {count} 个文件落在多个对话的命令时间窗内，已保留。',
        'file.unreadable': '有 {count} 个后代会话的日志无法读取，它们创建的文件未能识别。',
        'file.shellUnavailable': '其他对话日志不可用，无法安全识别仅由命令行创建的文件；本次只包含有明确文件工具证据的文件。',
      },
    }

    const CSS = [
      '.sd-layer{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}',
      '.sd-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1,color-mix(in srgb,var(--dsw-alias-label-primary) 30%,transparent))}',
      '.sd-dialog{position:relative;z-index:1;box-sizing:border-box;width:min(620px,100%);max-height:calc(100vh - 48px);max-height:calc(100dvh - 48px);overflow:auto;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px color-mix(in srgb,var(--dsw-alias-label-primary) 22%,transparent);font:inherit}',
      '.sd-dialog:focus{outline:none}',
      '.sd-header{display:flex;align-items:flex-start;gap:12px;padding:20px 20px 0}',
      '.sd-badge{flex:none;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:10px;color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}',
      '.sd-title{margin:6px 0 0;flex:1;min-width:0;font-size:16px;line-height:24px;font-weight:600;overflow-wrap:anywhere}',
      '.sd-close{flex:none;margin:-4px -6px 0 0;width:28px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '@media (hover:hover){.sd-close:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1)}}',
      '.sd-close:disabled{opacity:.4;cursor:not-allowed}',
      '.sd-body{padding:12px 20px 0;display:flex;flex-direction:column;gap:14px;font-size:13.5px;line-height:21px}',
      '.sd-text{margin:0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.sd-muted{margin:0;color:var(--dsw-alias-label-secondary)}',
      '.sd-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}',
      '.sd-list li{display:flex;gap:8px;align-items:flex-start;overflow-wrap:anywhere}',
      '.sd-dot{flex:none;width:5px;height:5px;margin-top:8px;border-radius:50%;background:var(--dsw-alias-label-secondary)}',
      '.sd-files{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}',
      '.sd-filesHead{padding:9px 12px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);border-bottom:1px solid var(--dsw-alias-border-l2)}',
      '.sd-fileList{margin:0;padding:4px 0;list-style:none;max-height:190px;overflow:auto}',
      '.sd-fileList:focus-visible,.sd-detailList:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.sd-file{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:9px;align-items:baseline;padding:5px 12px;font-size:12.5px;line-height:18px}',
      '.sd-fileKind{font-size:11px;line-height:16px;padding:1px 6px;border-radius:999px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap}',
      '.sd-filePath{min-width:0;overflow-wrap:anywhere;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Consolas,monospace);color:var(--dsw-alias-label-primary)}',
      '.sd-fileSize{white-space:nowrap;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.sd-filesFoot{padding:8px 12px 9px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l2)}',
      '.sd-detailList{margin:0;padding:4px 0;list-style:none;max-height:170px;overflow:auto}',
      '.sd-detailRow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:baseline;padding:5px 12px;font-size:12.5px;line-height:18px}',
      '.sd-detailSingle{grid-template-columns:minmax(0,1fr)}',
      '.sd-detailReason{white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.sd-note{margin:0;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.sd-status{display:flex;align-items:center;gap:10px;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.sd-spinner{flex:none;width:16px;height:16px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);animation:sd-spin .8s linear infinite}',
      '@keyframes sd-spin{to{transform:rotate(360deg)}}',
      '.sd-footer{display:flex;justify-content:flex-end;gap:8px;padding:20px}',
      '.sd-button{appearance:none;box-sizing:border-box;height:36px;padding:0 14px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}',
      '.sd-button:focus-visible,.sd-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.sd-button-secondary{border-color:var(--dsw-alias-border-l2)}',
      '@media (hover:hover){.sd-button-secondary:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1)}}',
      '.sd-button-danger{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '@media (hover:hover){.sd-button-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}}',
      '.sd-button:disabled{opacity:.45;cursor:not-allowed}',
      '@media (prefers-reduced-motion:reduce){.sd-spinner{animation:none}}',
      '@media (max-width:480px){.sd-layer{padding:12px}.sd-dialog{max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px)}}',
    ].join('')

    /** Trash glyph: used in the context-menu icon slot and in the dialog badge. */
    function TrashGlyph(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: 'false',
      },
        h('path', { d: 'M4 7h16' }),
        h('path', { d: 'M9 7V4.8c0-.4.3-.8.8-.8h4.4c.5 0 .8.4.8.8V7' }),
        h('path', { d: 'M6.5 7l.9 12.2c.1 1 .9 1.8 1.9 1.8h5.4c1 0 1.8-.8 1.9-1.8L17.5 7' }),
        h('path', { d: 'M10 11v6' }),
        h('path', { d: 'M14 11v6' }),
      )
    }

    function CloseGlyph() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round',
        'aria-hidden': true, focusable: 'false',
      },
        h('path', { d: 'M4 4l8 8M12 4l-8 8' }),
      )
    }

    return {
      inject: ['connection', 'contextMenus', 'slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTS), 'session-del: locale')
        const t = ctx.locale.bind(NS)

        let dialog = null
        let deletedForFocus = null
        let generation = 0
        const listeners = new Set()
        const publish = (next) => {
          dialog = next
          for (const listener of [...listeners]) {
            try {
              listener()
            } catch (error) {
              console.error('[session-delete] dialog subscriber failed:', error)
            }
          }
        }
        const subscribeDialog = (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        }
        const readDialog = () => dialog
        ctx.effect(() => () => {
          generation += 1
          if (dialog !== null) publish(null)
        }, 'session-del: dialog state')

        const titleOf = (value) => (typeof value === 'string' && value.trim() !== '' ? value : t('dialog.untitled'))
        const activeLocale = () => {
          try {
            return ctx.locale.getSnapshot()?.active
          } catch {
            return undefined
          }
        }
        const formatBytes = (bytes) => {
          const value = Number(bytes)
          if (!Number.isFinite(value) || value <= 0) return '0 B'
          if (value < 1024) return `${Math.round(value)} B`
          const units = ['KB', 'MB', 'GB', 'TB']
          let n = value / 1024
          let index = 0
          while (n >= 1024 && index < units.length - 1) {
            n /= 1024
            index += 1
          }
          const digits = n >= 100 ? 0 : 1
          let text
          try {
            text = new Intl.NumberFormat(activeLocale(), { maximumFractionDigits: digits }).format(n)
          } catch {
            text = n.toFixed(digits)
          }
          return `${text} ${units[index]}`
        }
        const reasonText = (code) => {
          if (code === 'subagent' || code === 'missing' || code === 'unsupported') {
            return t(`reason.${code}`)
          }
          return null
        }
        const failureText = (error) => {
          const code = error?.code
          const reason = reasonText(code)
          if (reason !== null) return reason
          if (code === 'busy') return t('error.busy')
          if (code === 'timeout') return t('error.timeout')
          if (code === 'failed') return t('error.failed')
          if (code === 'invalid') return t('error.invalid')
          if (code === 'preview-expired') return t('error.previewExpired')
          return t('error.internal')
        }
        const previewFailureText = (error) => {
          const code = error?.code
          const reason = reasonText(code)
          if (reason !== null) return reason
          if (code === 'busy') return t('error.busy')
          if (code === 'invalid') return t('error.invalid')
          return t('error.preview')
        }
        const call = (endpoint, payload) => ctx.connection.rpc.call(CHANNEL, endpoint, payload)

        const closeDialog = () => {
          if (dialog === null) return
          generation += 1
          publish(null)
        }

        const beginDelete = async (target) => {
          const sessionId = String(target.sessionId)
          const title = typeof target.displayTitle === 'string' ? target.displayTitle : ''
          const mine = ++generation
          publish({ phase: 'loading', sessionId, title })
          try {
            const result = await call('preview', { sessionId, displayTitle: title })
            if (mine !== generation) return
            if (!result?.ok) {
              publish({ phase: 'blocked', sessionId, title, message: previewFailureText(result?.error) })
              return
            }
            const preview = result.value ?? {}
            publish({
              phase: preview.canDelete === true ? 'confirm' : 'blocked',
              sessionId, title, preview,
              reason: preview.reason ?? null,
            })
          } catch (error) {
            if (mine !== generation) return
            console.warn('[session-delete] preview failed:', error)
            publish({ phase: 'blocked', sessionId, title, message: t('error.preview') })
          }
        }

        const clearDeletedView = (sessionId) => {
          try {
            const ui = ctx.get?.('uiWorkspace')
            const current = ui?.selection?.getSnapshot?.()?.sessionId
            if (current !== undefined && String(current) === sessionId && typeof ui.clearMain === 'function') {
              ui.clearMain()
            }
          } catch (error) {
            console.warn('[session-delete] clearing the deleted session view failed:', error)
          }
        }

        /**
         * Keyboard fallback after a successful delete: the invoking menu item
         * and its row are gone, so land focus on the next surviving sidebar
         * session row (the selected one if one is still selected, else the
         * first). The sidebar row exposes `data-row-key="session:<id>"` and is
         * focusable; if the host ever changes that hook this is a silent no-op.
         */
        const focusSurvivingSessionRow = (deletedId = null) => {
          try {
            const rows = [...document.querySelectorAll('[data-row-key^="session:"]')]
              .filter((row) => row.isConnected
                && (deletedId === null || row.getAttribute('data-row-key') !== `session:${deletedId}`))
            const target = rows.find((row) => row.getAttribute('aria-selected') === 'true') ?? rows[0]
            if (target instanceof HTMLElement) {
              target.focus({ preventScroll: true })
              if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' })
            }
          } catch (error) {
            console.warn('[session-delete] could not move focus to a surviving session row:', error)
          }
        }

        const confirmDelete = async () => {
          const current = dialog
          if (current === null || current.phase !== 'confirm') return
          const { sessionId, title } = current
          const mine = ++generation
          publish({ phase: 'deleting', sessionId, title })
          try {
            const result = await call('delete', {
              sessionId,
              displayTitle: title,
              previewToken: current.preview?.previewToken ?? '',
            })
            if (mine !== generation) return
            if (!result?.ok) {
              const message = failureText(result?.error)
              publish({ phase: 'failed', sessionId, title, message })
              ctx.contextMenus.notify(t('notify.failed', { reason: message }), false)
              return
            }
            const value = result.value ?? {}
            deletedForFocus = sessionId
            clearDeletedView(sessionId)
            const removedFiles = Number(value.removedFiles) || 0
            const removedBytes = Number(value.removedFileBytes) || 0
            const removedFolders = Number(value.removedDirectories) || 0
            const skippedFiles = Number(value.skippedFiles) || 0
            const failedFiles = Number(value.failedFiles) || 0
            const cleanupWarnings = Array.isArray(value.cleanupWarnings)
              ? value.cleanupWarnings
              : (Array.isArray(value.warnings) ? value.warnings : [])
            if (failedFiles > 0 || skippedFiles > 0 || cleanupWarnings.length > 0) {
              publish({ phase: 'result', sessionId, title, result: value })
              return
            }
            publish(null)
            ctx.contextMenus.notify(t('notify.deleted', {
              title: titleOf(title),
              count: removedFiles,
              size: formatBytes(removedBytes),
              folders: removedFolders > 0 ? t('notify.folders', { count: removedFolders }) : '',
            }), true)
          } catch (error) {
            if (mine !== generation) return
            console.warn('[session-delete] delete failed:', error)
            const message = t('error.internal')
            publish({ phase: 'failed', sessionId, title, message })
            ctx.contextMenus.notify(t('notify.failed', { reason: message }), false)
          }
        }

        /** The accessible confirmation dialog. Subscribes to the module-lifetime dialog state above. */
        function DeleteDialog() {
          const state = useSyncExternalStore(subscribeDialog, readDialog, readDialog)
          const dialogRef = useRef(null)
          const returnFocus = useRef(null)
          const [, setLocaleTick] = useState(0)
          useEffect(() => ctx.locale.subscribe(() => setLocaleTick((value) => value + 1)), [])
          const open = state !== null
          const phase = state === null ? null : state.phase

          useEffect(() => {
            if (!open) return undefined
            deletedForFocus = null
            const active = document.activeElement
            returnFocus.current = active instanceof HTMLElement
              && active !== document.body && active !== document.documentElement ? active : null
            const node = dialogRef.current
            if (node !== null) {
              const initial = node.querySelector('[data-sd-autofocus]') ?? node
              try {
                initial.focus({ preventScroll: true })
              } catch {
                // focus is a convenience; the dialog is still operable
              }
            }
            const onKeyDown = (event) => {
              if (event.defaultPrevented) return
              const current = readDialog()
              if (current === null) return
              if (event.key === 'Escape' && !event.shiftKey) {
                if (current.phase === 'deleting') return
                event.preventDefault()
                closeDialog()
                return
              }
              if (event.key !== 'Tab') return
              const dialogNode = dialogRef.current
              if (dialogNode === null) return
              const items = [...dialogNode.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')]
                .filter((item) => !item.closest('[hidden], [inert]'))
              if (items.length === 0) {
                event.preventDefault()
                dialogNode.focus()
                return
              }
              const first = items[0]
              const last = items[items.length - 1]
              const active = document.activeElement
              const atEdge = event.shiftKey ? active === first || !dialogNode.contains(active) : active === last
              if (atEdge || !dialogNode.contains(active)) {
                event.preventDefault()
                ;(event.shiftKey ? last : first).focus()
              }
            }
            document.addEventListener('keydown', onKeyDown, true)
            return () => {
              document.removeEventListener('keydown', onKeyDown, true)
              const previous = returnFocus.current
              returnFocus.current = null
              const deletedId = deletedForFocus
              deletedForFocus = null
              if (deletedId !== null) {
                // The trigger (and usually its row) was removed; land on a
                // surviving row instead of the detached element or <body>.
                focusSurvivingSessionRow(deletedId)
              } else if (previous !== null && previous.isConnected && typeof previous.focus === 'function') {
                try {
                  previous.focus({ preventScroll: true })
                } catch {
                  // the invoking menu item may have already been unmounted
                }
              } else {
                focusSurvivingSessionRow()
              }
            }
          }, [open])

          useEffect(() => {
            if (!open) return
            const node = dialogRef.current
            if (node !== null && !node.contains(document.activeElement)) {
              const target = node.querySelector('[data-sd-autofocus]') ?? node
              try {
                target.focus({ preventScroll: true })
              } catch {
                // ignore
              }
            }
          }, [open, phase])

          if (state === null) return null
          const reasonText = (kind, reason) => {
            const raw = String(reason ?? '')
            const base = raw.split(':')[0]
            const skipMap = {
              'already-gone': 'skip.already-gone',
              'changed-since-preview': 'skip.changed-since-preview',
              'not-a-regular-file': 'skip.not-a-regular-file',
              'unreadable': 'skip.unreadable',
              'escaped-workspace': 'skip.escaped-workspace',
              'inside-package': 'skip.inside-package',
              'excluded': 'skip.excluded',
              'workspace-unreadable': 'skip.workspace-unreadable',
            }
            const failMap = {
              ebusy: 'fail.ebusy',
              eacces: 'fail.eacces',
              eperm: 'fail.eperm',
              enoent: 'fail.enoent',
            }
            const key = kind === 'fail'
              ? failMap[base.toLowerCase()]
              : skipMap[base]
            return key === undefined ? (raw !== '' ? raw : t('dialog.unknownReason')) : t(key)
          }
          const currentPhase = state.phase
          const title = titleOf(state.title)
          const blocked = currentPhase === 'blocked'
          const failed = currentPhase === 'failed'
          const resultValue = currentPhase === 'result' ? (state.result ?? {}) : null
          const resultHasFileGaps = resultValue !== null
            && ((Number(resultValue.failedFiles) || 0) > 0 || (Number(resultValue.skippedFiles) || 0) > 0)
          const hasDescription = blocked || failed || currentPhase === 'confirm' || currentPhase === 'result'
          const heading = failed
            ? t('dialog.titleFailed')
            : blocked
              ? t('dialog.titleBlocked')
              : currentPhase === 'deleting'
                ? t('dialog.titleDeleting')
                : currentPhase === 'result'
                  ? (resultHasFileGaps ? t('dialog.titleResult') : t('dialog.titleResultCleanup'))
                  : t('dialog.title')
          const stop = () => {
            if (currentPhase !== 'deleting') closeDialog()
          }
          const cancelLabel = blocked || failed || currentPhase === 'result' ? t('dialog.close') : t('dialog.cancel')

          const header = h('div', { className: 'sd-header' },
            h('span', { className: 'sd-badge', 'aria-hidden': true }, h(TrashGlyph, { size: 18 })),
            h('h2', { id: 'sd-title', className: 'sd-title' }, heading),
            currentPhase === 'deleting'
              ? null
              : h('button', {
                  type: 'button', className: 'sd-close', 'aria-label': t('dialog.close'),
                  onClick: closeDialog,
                }, h(CloseGlyph)),
          )

          let body
          let footer
          if (currentPhase === 'loading' || currentPhase === 'deleting') {
            body = h('div', { className: 'sd-body' },
              h('div', { className: 'sd-status', role: 'status' },
                h('span', { className: 'sd-spinner', 'aria-hidden': true }),
                h('span', null, currentPhase === 'deleting' ? t('dialog.deleting') : t('dialog.loading')),
              ),
            )
            footer = currentPhase === 'loading'
              ? h('div', { className: 'sd-footer' },
                  h('button', {
                    type: 'button', className: 'sd-button sd-button-secondary', 'data-sd-autofocus': '',
                    onClick: stop,
                  }, t('dialog.cancel')),
                )
              : undefined
          } else if (currentPhase === 'result') {
            const result = state.result ?? {}
            const failedItems = Array.isArray(result.fileFailures) ? result.fileFailures : []
            const skippedItems = Array.isArray(result.fileSkipped) ? result.fileSkipped : []
            const cleanupWarnings = Array.isArray(result.cleanupWarnings) ? result.cleanupWarnings : []
            const detailPanel = (key, heading, items, kind, total) => h('div', { className: 'sd-files', key },
              h('div', { className: 'sd-filesHead' }, heading),
              h('ul', { className: 'sd-detailList', tabIndex: 0, 'aria-label': heading },
                items.map((item, index) => h('li', { key: `${key}:${index}`, className: 'sd-detailRow' },
                  h('span', { className: 'sd-filePath' }, item.display ?? ''),
                  h('span', { className: 'sd-detailReason' }, reasonText(kind, item.reason)),
                )),
              ),
              total > items.length
                ? h('div', { className: 'sd-filesFoot' }, t('dialog.detailMore', { shown: items.length, total }))
                : null,
            )
            body = h('div', { className: 'sd-body' },
              h('p', { className: 'sd-text', id: 'sd-desc' },
                t(resultHasFileGaps ? 'dialog.resultBody' : 'dialog.resultBodyCleanup')),
              h('p', { className: 'sd-text' }, t('dialog.resultCounts', {
                removed: Number(result.removedFiles) || 0,
                size: formatBytes(Number(result.removedFileBytes) || 0),
                folders: Number(result.removedDirectories) || 0,
                skipped: Number(result.skippedFiles) || 0,
                failed: Number(result.failedFiles) || 0,
              })),
              failedItems.length > 0
                ? detailPanel('failed', t('dialog.failedHeading'), failedItems, 'fail', Number(result.failedFiles) || failedItems.length)
                : null,
              skippedItems.length > 0
                ? detailPanel('skipped', t('dialog.skippedHeading'), skippedItems, 'skip', Number(result.skippedFiles) || skippedItems.length)
                : null,
              cleanupWarnings.length > 0
                ? h('div', { className: 'sd-files', key: 'cleanup' },
                    h('div', { className: 'sd-filesHead' }, t('dialog.cleanupHeading')),
                    h('ul', { className: 'sd-detailList', tabIndex: 0, 'aria-label': t('dialog.cleanupHeading') },
                      cleanupWarnings.map((warning, index) => h('li', { key: `cleanup:${index}`, className: 'sd-detailRow sd-detailSingle' },
                        h('span', { className: 'sd-filePath' }, String(warning)),
                      )),
                    ),
                  )
                : null,
            )
            footer = h('div', { className: 'sd-footer' },
              h('button', {
                type: 'button', className: 'sd-button sd-button-secondary', 'data-sd-autofocus': '',
                onClick: closeDialog,
              }, t('dialog.close')),
            )
          } else if (blocked || failed) {
            body = h('div', { className: 'sd-body' },
              h('p', { className: 'sd-text', id: 'sd-desc' },
                state.message ?? reasonText(state.reason) ?? t('error.internal')),
            )
            footer = h('div', { className: 'sd-footer' },
              h('button', {
                type: 'button', className: 'sd-button sd-button-secondary', 'data-sd-autofocus': '',
                onClick: closeDialog,
              }, cancelLabel),
              failed
                ? h('button', {
                    type: 'button', className: 'sd-button sd-button-secondary',
                    onClick: () => {
                      void beginDelete({ sessionId: state.sessionId, displayTitle: state.title })
                    },
                  }, t('dialog.retry'))
                : null,
            )
          } else {
            const preview = state.preview ?? {}
            const sessionSize = Number(preview.sessionBytes) || 0
            const backupCount = Number(preview.backupCount) || 0
            const backupBytes = Number(preview.backupBytes) || 0
            const descendantCount = Number(preview.descendantCount) || 0
            const running = preview.running === true
            const files = Array.isArray(preview.files) ? preview.files : []
            const fileCount = Number(preview.fileCount) || 0
            const fileBytes = Number(preview.fileBytes) || 0
            const unreadableMembers = Number(preview.unreadableFileMembers) || 0
            const ambiguousFiles = Number(preview.ambiguousFileCount) || 0
            const items = [
              h('li', { key: 'files' },
                h('span', { className: 'sd-dot', 'aria-hidden': true }),
                h('span', null, t('dialog.itemFiles', { size: formatBytes(sessionSize) })),
              ),
              fileCount > 0
                ? h('li', { key: 'created' },
                    h('span', { className: 'sd-dot', 'aria-hidden': true }),
                    h('span', null, t('dialog.itemCreated', { count: fileCount, size: formatBytes(fileBytes) })),
                  )
                : null,
              h('li', { key: 'cache' },
                h('span', { className: 'sd-dot', 'aria-hidden': true }),
                h('span', null, t('dialog.itemCache')),
              ),
              h('li', { key: 'membership' },
                h('span', { className: 'sd-dot', 'aria-hidden': true }),
                h('span', null, t('dialog.itemMembership')),
              ),
            ]
            if (backupCount > 0) {
              items.push(h('li', { key: 'backups' },
                h('span', { className: 'sd-dot', 'aria-hidden': true }),
                h('span', null, t('dialog.itemBackups', { size: formatBytes(backupBytes) })),
              ))
            }
            if (descendantCount > 0) {
              items.push(h('li', { key: 'descendants' },
                h('span', { className: 'sd-dot', 'aria-hidden': true }),
                h('span', null, t('dialog.itemDescendants', { count: descendantCount })),
              ))
            }
            const notes = []
            if (unreadableMembers > 0) notes.push(h('p', { key: 'unreadable', className: 'sd-note' }, t('file.unreadable', { count: unreadableMembers })))
            if (ambiguousFiles > 0) notes.push(h('p', { key: 'ambiguous', className: 'sd-note' }, t('file.ambiguous', { count: ambiguousFiles })))
            if (preview.shellInferenceComplete === false && typeof preview.shellDeclined === 'string' && preview.shellDeclined !== '') {
              notes.push(h('p', { key: 'shell', className: 'sd-note' }, t('file.shellUnavailable')))
            }
            if ((Number(preview.shellFileCount) || 0) > 0 || files.some((file) => file.tool === 'shell')) {
              notes.push(h('p', { key: 'shellInference', className: 'sd-note' }, t('dialog.shellInference')))
            }
            if (files.some((file) => file.tool === 'log')) {
              notes.push(h('p', { key: 'ownershipLog', className: 'sd-note' }, t('dialog.ownershipLog')))
            }
            const filePanel = files.length > 0
              ? h('div', { className: 'sd-files' },
                  h('div', { className: 'sd-filesHead' }, t('file.section', {
                    count: fileCount, size: formatBytes(fileBytes),
                  })),
                  h('ul', { className: 'sd-fileList', tabIndex: 0, 'aria-label': t('file.section', {
                    count: fileCount, size: formatBytes(fileBytes),
                  }) },
                    files.map((file, index) => h('li', { key: `${index}:${file.display}`, className: 'sd-file' },
                      h('span', { className: 'sd-fileKind' },
                        file.tool === 'shell'
                          ? t('file.shell')
                          : file.tool === 'log' ? t('file.log') : t('file.tool')),
                      h('span', { className: 'sd-filePath' }, file.display),
                      h('span', { className: 'sd-fileSize' }, formatBytes(file.bytes)),
                    )),
                  ),
                  fileCount > files.length
                    ? h('div', { className: 'sd-filesFoot' }, t('file.more', { shown: files.length, total: fileCount }))
                    : null,
                )
              : h('p', { className: 'sd-note' }, t('file.none'))
            body = h('div', { className: 'sd-body' },
              h('p', { className: 'sd-text', id: 'sd-desc' }, t('dialog.body', {
                title, count: fileCount, size: formatBytes(fileBytes),
              })),
              h('div', null,
                h('p', { className: 'sd-muted' }, t('dialog.listLabel')),
                h('ul', { className: 'sd-list' }, items),
              ),
              filePanel,
              ...notes,
              h('p', { className: 'sd-note' }, t('dialog.keep')),
              running ? h('p', { className: 'sd-note' }, t('dialog.runningNote')) : null,
            )
            footer = h('div', { className: 'sd-footer' },
              h('button', {
                type: 'button', className: 'sd-button sd-button-secondary', 'data-sd-autofocus': '',
                onClick: closeDialog,
              }, cancelLabel),
              h('button', {
                type: 'button', className: 'sd-button sd-button-danger',
                onClick: () => { void confirmDelete() },
              }, t('dialog.delete')),
            )
          }

          return h('div', { className: 'sd-layer' },
            h('div', { className: 'sd-mask', 'aria-hidden': true, onClick: stop }),
            h('div', {
              ref: dialogRef, className: 'sd-dialog', role: 'dialog', 'aria-modal': 'true',
              'aria-labelledby': 'sd-title', 'aria-describedby': hasDescription ? 'sd-desc' : undefined,
              tabIndex: -1,
              'aria-busy': currentPhase === 'loading' || currentPhase === 'deleting' ? 'true' : undefined,
            },
              h('style', null, CSS),
              header,
              body,
              footer,
            ),
          )
        }

        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon', key: ICON_KEY,
        }, TrashGlyph))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'session-del-dialog', order: 1000,
        }, DeleteDialog))

        ctx.effect(() => ctx.contextMenus.register({
          id: 'sessionFileDelete.delete',
          target: 'session',
          order: 550,
          observe: () => [ctx.locale],
          resolve: (target) => [{
            id: 'delete-session',
            label: t('menu.delete'),
            icon: { key: ICON_KEY },
            danger: true,
            separatorBefore: true,
            run: () => { void beginDelete(target) },
          }],
        }), 'session-del: session menu')
      },
    }
  },
})
