/**
 * Remove exactly the regular files the user previewed, then prune the
 * directories those files just left empty (and only those).
 *
 * There is no quota, cache, trash or backup here. The preview token holds the
 * absolute paths on the Host; the Client never supplies a path. Each target
 * is fenced and identity-checked again immediately before unlink, so a file
 * swapped or modified after the preview is skipped instead of removed.
 */

import { lstat, realpath, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, relative, sep } from 'node:path'

import { classifyCandidate, findProtectedAncestor, inside } from './fence.js'

const sameBig = (left, right) => String(left) === String(right)
const folderDisplay = (root, dir) => relative(root, dir).split(sep).join('/')

/**
 * @param {Array<{path:string, display:string, root:string, identity?:{
 *   size:string, mtimeNs:string, birthtimeNs:string, dev:string, ino:string
 * }}>} files
 * @param {{dshHome?: string, extraExcludes?: string[]}} options
 */
export async function removePreviewedFiles(files, { dshHome, extraExcludes = [] } = {}) {
  const removed = []
  const emptiedCandidates = []
  const skipped = []
  const failed = []
  let removedBytes = 0
  const packageCache = new Map()

  for (const file of Array.isArray(files) ? files : []) {
    const display = typeof file?.display === 'string' && file.display !== ''
      ? file.display
      : basename(String(file?.path ?? '?'))
    let info
    try {
      info = await lstat(file.path, { bigint: true })
    } catch (error) {
      skipped.push({ display, reason: error?.code === 'ENOENT' ? 'already-gone' : 'unreadable' })
      continue
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      skipped.push({ display, reason: 'not-a-regular-file' })
      continue
    }
    const identity = file.identity
    if (identity !== undefined) {
      const inoChanged = identity.ino !== '0' && info.ino !== 0n && !sameBig(info.ino, identity.ino)
      if (!sameBig(info.size, identity.size)
        || !sameBig(info.mtimeNs, identity.mtimeNs)
        || !sameBig(info.birthtimeNs, identity.birthtimeNs)
        || (identity.dev !== '0' && info.dev !== 0n && !sameBig(info.dev, identity.dev))
        || inoChanged) {
        skipped.push({ display, reason: 'changed-since-preview' })
        continue
      }
    }

    let real
    try {
      real = await realpath(file.path)
    } catch {
      skipped.push({ display, reason: 'unreadable' })
      continue
    }
    const root = file.root
    if (typeof root !== 'string' || root === '' || !inside(root, real)) {
      skipped.push({ display, reason: 'escaped-workspace' })
      continue
    }
    const fence = classifyCandidate({
      cwd: root,
      path: file.path,
      extraExcludes,
      dshHome,
    })
    if (!fence.allowed) {
      skipped.push({ display, reason: fence.reason })
      continue
    }
    const protectedOwner = await findProtectedAncestor(real, root, packageCache)
    if (protectedOwner !== undefined) {
      skipped.push({ display, reason: `inside-package:${protectedOwner.marker}` })
      continue
    }

    try {
      await unlink(file.path)
      removed.push(display)
      removedBytes += Number(info.size)
      emptiedCandidates.push({ root, dir: dirname(real) })
    } catch (error) {
      if (error?.code === 'ENOENT') {
        skipped.push({ display, reason: 'already-gone' })
      } else {
        failed.push({ display, reason: error?.code ?? 'unlink-failed' })
      }
    }
  }

  // Prune only directories that became empty because of the files removed
  // above. Climb from each removed file's parent toward the workspace root,
  // never leaving the workspace and never crossing an excluded/protected
  // path. rmdir is non-recursive, so a directory that still holds anything
  // (including a file written concurrently) refuses and stops the climb.
  const removedDirectories = []
  const directoryFailures = []
  const seenDirs = new Set()
  const starts = [...emptiedCandidates].sort((left, right) => right.dir.length - left.dir.length)
  for (const { root, dir } of starts) {
    let current = dir
    while (current !== root && inside(root, current)) {
      const key = `${root}\u0000${current}`.toLowerCase()
      if (seenDirs.has(key)) break
      seenDirs.add(key)
      const fence = classifyCandidate({
        cwd: root,
        path: current,
        extraExcludes,
        dshHome,
      })
      if (!fence.allowed) break
      let stat
      try {
        stat = await lstat(current)
      } catch (error) {
        if (error?.code === 'ENOENT') {
          current = dirname(current)
          continue
        }
        directoryFailures.push({
          display: folderDisplay(root, current),
          reason: error?.code ?? 'stat-failed',
        })
        break
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) break
      try {
        await rmdir(current)
        removedDirectories.push(folderDisplay(root, current))
      } catch (error) {
        if (error?.code === 'ENOTEMPTY' || error?.code === 'EEXIST') break
        if (error?.code === 'ENOENT') {
          current = dirname(current)
          continue
        }
        directoryFailures.push({
          display: folderDisplay(root, current),
          reason: error?.code ?? 'rmdir-failed',
        })
        break
      }
      current = dirname(current)
    }
  }

  return {
    removedCount: removed.length,
    removedBytes,
    removedDirectories,
    removedDirectoryCount: removedDirectories.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    failed: failed.slice(0, 40),
    skipped: skipped.slice(0, 40),
    directoryFailures: directoryFailures.slice(0, 40),
    directoryFailureCount: directoryFailures.length,
  }
}
