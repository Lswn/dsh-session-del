# Changelog

## 0.4.0 — 2026-12-31

### Added

- Empty-directory cleanup: after the previewed files are removed, the directories those removals
  left empty are removed bottom-up (`rmdir`, non-recursive) until a directory is not empty or the
  workspace root is reached. Only directories emptied by this deletion are touched; pre-existing
  empty folders and folders still holding anything (including skipped files) stay. Each directory
  re-checks the same workspace / DSH_HOME / extra-excludes fences, and a directory that cannot be
  removed is listed in the cleanup notes instead of failing the deletion.

### Changed

- The confirmation dialog's keep note, result counts, success toast, README (Chinese and English)
  and locale metadata describe the empty-directory cleanup.
- README replaced with the conventional open-source layout (Chinese + English).

### Tests

- Added a test for pruning only emptied directories (nested chain, non-empty folder, pre-existing
  empty folder, excluded folder, workspace root). `npm test`: 10/10 pass.

## 0.3.0 — 2026-12-31

### Changed

- Renamed the project, npm package and GitHub repository to **dsh-session-del**
  (was `dsh-session-file-delete`). The plugin row id is now `session-del`, the client
  module id is `dsh-session-del`, the RPC channel is `/session-del` and the overlay id is
  `session-del-dialog`.
- The ownership-log data directory stays `<DSH_HOME>/session-file-delete/ownership` so
  existing logs remain valid; no data migration or copy is performed.
- No functional changes.

## 0.2.1 — 2026-12-31

### Fixed

- Deleting a session that was already loaded **before** the plugin was installed or updated no longer
  needs a DSH restart first. When `workspace/session-stop` finds a live Agent missing from the
  retained handle table, the plugin disposes that Agent's Cordis lifecycle effect
  (`agentLoop.lifecycle(<sessionId>)`) — the same teardown as `AgentHandle.dispose()` — releasing the
  Session writer so `deleteSession()` can take its locks. The lookup is feature-detected; on an
  unknown Cordis layout the previous busy error is kept instead of guessing.

### Tests

- Added coverage for releasing an untracked live Agent (only the requested session's lifecycle
  effect) and for the retained-handle path.

## 0.2.0 — 2026-12-31

### Added

- Workspace file watcher for sessions that run while the plugin is active.
- Persistent, metadata-only ownership log at `<DSH_HOME>/session-file-delete/ownership/*.jsonl`.
  It records path, size, SHA-256 and session id; **no file contents are stored**.
- Root-session mapping for subagent/side conversations, a 120-second post-session grace window,
  and shared-file protection when multiple root conversations write the same path.
- Hash/size validation against the last ownership record before a logged file is offered for deletion.
- Removal of a deleted conversation's ownership records after successful cleanup.
- Chinese and English UI for ownership-log candidates, inference notes, and partial-result details.
- npm/GitHub packaging metadata, CI workflow, and Linux/macOS package rejection via `os: win32`.

### Changed

- Renamed the user-facing operation to **删除对话及生成文件…** / **Delete conversation and created files…**.
- Preview wording now says "planned for deletion"; files changed, replaced, or missing at confirmation are skipped.
- Partial or skipped file cleanup is reported in the same dialog with paths and reasons instead of closing silently.
- Retry wording now re-checks the conversation and suggests inspecting the sidebar when it is already gone.
- Files created by shell commands inside new sessions are attributed from watcher records; the
  session-log/creation-time inference remains as a fallback for older sessions.
- `engines.node` is now `>=22` alongside `engines.dsh ^0.4.0-rc.2`.

### Fixed

- Confirmation and keep-boundary wording no longer overclaims certainty or conflates DSH internal
  session data with workspace files.
- File lists and result details are keyboard-focusable; cancel/close returns focus to a surviving
  sidebar session row when the invoking menu item is gone.
- A partial cleanup reports both failed and skipped files; only cleanup warnings are shown as
  "other cleanup notes" when no workspace file was skipped or failed.
- Detail lists that are truncated at 40 rows now state how many entries are shown.

## 0.1.0 — 2026-12-31

- Initial lightweight plugin: one sidebar action to delete a conversation and the workspace files
  it created.
- Attribution from DSH session events (`write` create, `apply_patch` add-file) and a conservative
  shell command-window/creation-time fallback.
- Host-held preview token, identity re-check before unlink, session deletion before file removal,
  and result reporting.
- No snapshots, backups, file trash, settings page, or background storage.
