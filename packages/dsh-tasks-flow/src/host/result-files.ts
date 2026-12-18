/**
 * The files of a run result, as the Host reads them off the disk.
 *
 * A run names the files it touched; the Host knows what those files ARE: the
 * path the board stores (relative to the checkout the work happened in, when
 * the file is inside it), whether the file is still there, how big it is and
 * what its format is. This module is the one place that reads those facts,
 * so no surface decides them twice.
 *
 * The facts are collected HERE, in the Host half, because only the Host has
 * the filesystem of the run: the browser half receives the result already
 * enriched and never guesses a size.
 *
 * @module dsh-tasks-flow/host/result-files
 */
import { statSync } from 'node:fs'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { DEFAULT_RUN_RESULT_FILE_ACTION, type RunResultFile, type RunResultFileInput } from '../core/tasks.ts'

/**
 * The format of a file, read from its extension.
 *
 * The format is what a reader sees next to the size ("a 4 KiB markdown
 * file"), and the extension is the only thing the Host can say about it
 * without opening the file: a file without an extension has no format this
 * build can name.
 * @param path - the path of the file.
 * @returns the format, or undefined when the path names none.
 */
export function formatOfPath(path: string): string | undefined {
  const extension = extname(path).replace(/^\./, '').toLowerCase()
  return extension === '' ? undefined : extension
}

/**
 * The path of a file relative to a checkout, when the file is inside it.
 *
 * The comparison is the one of the platform: on Windows the paths of a
 * checkout are read without regard to their case, because the disk does not
 * keep it either.
 * @param base - the checkout the work happened in.
 * @param target - the path on disk.
 * @returns the relative path, or undefined when the target is outside the checkout.
 */
function relativeTo(base: string, target: string): string | undefined {
  const attempt = (from: string, to: string): string | undefined => {
    const rel = relative(from, to)
    if (rel === '') return ''
    if (isAbsolute(rel)) return undefined
    if (rel === '..' || rel.startsWith('..' + sep)) return undefined
    return rel
  }
  const direct = attempt(base, target)
  if (direct !== undefined) return direct
  if (process.platform !== 'win32') return undefined
  return attempt(base.toLowerCase(), target.toLowerCase())
}

/**
 * One file of a run result, as the board stores it and as it lies on disk.
 */
export interface ResolvedResultFile {
  /** The path the board stores: relative to the checkout, absolute otherwise. */
  path: string
  /** The path on disk, when the board can name one. */
  absolute: string | undefined
}

/**
 * Read one reported path the way the board stores it.
 *
 * The board stores a path RELATIVE to the checkout the work happened in when
 * the file is inside it, and absolute otherwise: a file outside the checkout
 * cannot be opened from the board, and the board says so by keeping the whole
 * path instead of pretending it leads somewhere.
 *
 * A path the run named relatively is kept as it was named — the run worked in
 * that checkout, so its relative path is already the path of the board. A
 * board that knows no checkout keeps the paths as they were named and says
 * nothing about the files themselves.
 *
 * @param rawPath - the path the run named.
 * @param base - the checkout the work happened in, when the Host knows one.
 * @returns the stored path and the path on disk, or undefined for a path that names nothing.
 */
export function resolveResultFilePath(rawPath: string, base: string | undefined): ResolvedResultFile | undefined {
  const trimmed = rawPath.trim()
  if (trimmed === '') return undefined
  if (base === undefined || base.trim() === '') {
    return { path: trimmed.split(sep).join('/'), absolute: undefined }
  }
  const root = resolve(base)
  if (!isAbsolute(trimmed)) {
    return { path: trimmed.split('\\').join('/'), absolute: resolve(root, trimmed) }
  }
  const target = resolve(trimmed)
  const inside = relativeTo(root, target)
  if (inside === undefined) return { path: target.split(sep).join('/'), absolute: target }
  return { path: inside.split(sep).join('/'), absolute: target }
}

/**
 * What the Host knows about one file on disk.
 */
export interface ResultFileFacts {
  /** The size of the file in bytes, when the Host could read it. */
  sizeBytes?: number
  /** The format of the file, read from its extension. */
  format?: string
  /** Whether the file was not there when the Host looked for it. */
  missing?: boolean
}

/**
 * Read the facts of one file off the disk.
 *
 * A file that is not there is a normal state, not a failure: the artifacts of
 * a run are disposable, and a file the run made may be gone by the time a
 * reader opens the card. The Host says so (`missing`) and keeps the rest of
 * the record.
 *
 * @param absolute - the path on disk, when the board can name one.
 * @param storedPath - the path the board stores, whose extension names the format.
 * @returns the facts of the file.
 */
export function readResultFileFacts(absolute: string | undefined, storedPath: string): ResultFileFacts {
  const format = formatOfPath(storedPath)
  const named = format === undefined ? {} : { format }
  if (absolute === undefined) return named
  try {
    const stats = statSync(absolute)
    if (!stats.isFile()) return { ...named, missing: true }
    return { ...named, sizeBytes: stats.size }
  } catch {
    return { ...named, missing: true }
  }
}

/**
 * The files a run reported, with the facts the Host read about them.
 *
 * The list is what the board stores: the path as the board reads it, what the
 * run did to the file, what the model said about it and what the Host knows
 * about the file itself. The repair of the list (broken entries, repeats, the
 * bounds) belongs to the core, so this read only collects the facts.
 *
 * @param entries - the files the run reported.
 * @param base - the checkout the work happened in, when the Host knows one.
 * @returns the files with their facts.
 */
export function enrichResultFiles(entries: readonly RunResultFileInput[], base: string | undefined): RunResultFile[] {
  const files: RunResultFile[] = []
  for (const entry of entries) {
    const resolved = resolveResultFilePath(typeof entry?.path === 'string' ? entry.path : '', base)
    if (resolved === undefined) continue
    const facts = readResultFileFacts(resolved.absolute, resolved.path)
    files.push({
      path: resolved.path,
      action: entry?.action ?? DEFAULT_RUN_RESULT_FILE_ACTION,
      ...(entry?.comment === undefined ? {} : { comment: entry.comment }),
      ...(facts.sizeBytes === undefined ? {} : { sizeBytes: facts.sizeBytes }),
      ...(facts.format === undefined ? {} : { format: facts.format }),
      ...(facts.missing === true ? { missing: true } : {}),
    })
  }
  return files
}
