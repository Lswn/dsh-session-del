import { isAbsolute, parse, relative, resolve, sep } from 'node:path'

/** Absolute, normalized path without a trailing separator (except a drive root). */
export function normalizePath(value) {
  const raw = String(value ?? '').trim()
  if (raw === '') return ''
  const absolute = resolve(raw)
  const parsed = parse(absolute)
  if (absolute === parsed.root) return absolute
  return absolute.replace(/[\\/]+$/, '')
}

export function pathKey(value) {
  const normalized = normalizePath(value)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/** True when `child` is the same as or below `parent`. */
export function insideOrSame(parent, child) {
  if (typeof parent !== 'string' || typeof child !== 'string') return false
  const p = pathKey(parent)
  const c = pathKey(child)
  if (p === '' || c === '') return false
  const rel = relative(p, c)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

export function samePath(left, right) {
  const a = pathKey(left)
  return a !== '' && a === pathKey(right)
}

export function pathsOverlap(left, right) {
  return insideOrSame(left, right) || insideOrSame(right, left)
}

export function relativeSlash(root, abs) {
  return relative(root, abs).split(sep).join('/')
}

export function isFilesystemRoot(value) {
  const normalized = normalizePath(value)
  return normalized !== '' && parse(normalized).root === normalized
}
