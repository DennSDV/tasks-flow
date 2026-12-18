/**
 * The files of a run result, as the Host reads them off the disk.
 *
 * A run names the files it touched; only the Host knows the filesystem of the
 * run, so only the Host can say what those files ARE: the path the board
 * stores (relative to the checkout the work happened in, when the file is
 * inside it), whether the file is still there, how big it is and what its
 * format is. These cases pin that read: the path the board keeps, the facts it
 * reads, and the fact that a file which is not there is a normal state rather
 * than a failure.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  enrichResultFiles,
  formatOfPath,
  readResultFileFacts,
  resolveResultFilePath,
} from '../src/host/result-files.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A checkout with one file in it. */
function checkout(): { root: string; file: string } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-result-files-'))
  roots.push(root)
  mkdirSync(join(root, 'src'), { recursive: true })
  const file = join(root, 'src', 'tasks.ts')
  writeFileSync(file, 'export const answer = 42\n', 'utf8')
  return { root, file }
}

describe('the format of a file', () => {
  it('operator sees the format read from the extension of the path', () => {
    // Given paths with and without an extension
    // When the format is read
    // Then it is the extension, lowercased, and nothing at all without one
    expect(formatOfPath('src/core/tasks.ts')).toBe('ts')
    expect(formatOfPath('docs/FEATURES.MD')).toBe('md')
    expect(formatOfPath('Makefile')).toBeUndefined()
  })
})

describe('the path the board stores', () => {
  it('operator sees a file inside the checkout stored relative to it', () => {
    // Given a checkout and a file inside it
    const { root, file } = checkout()

    // When the path is read
    const resolved = resolveResultFilePath(file, root)

    // Then the board stores it relative to the checkout
    expect(resolved?.path).toBe('src/tasks.ts')
    expect(resolved?.absolute).toBe(file)
  })

  it('operator sees a file outside the checkout stored as the whole path', () => {
    // Given a checkout and a file outside it
    const { root } = checkout()
    const outside = join(root, '..', 'elsewhere', 'notes.md')

    // When the path is read
    const resolved = resolveResultFilePath(outside, root)

    // Then the board keeps the whole path, because it cannot be opened from the checkout
    expect(resolved?.path).toBe(outside.split(sep).join('/'))
    expect(resolved?.absolute).toBe(outside)
  })

  it('operator sees a path the run named relatively kept as it was named', () => {
    // Given a checkout and a path the run named relatively
    const { root } = checkout()

    // When the path is read
    const resolved = resolveResultFilePath('src/core/tasks.ts', root)

    // Then the board keeps the name of the run and knows where the file is
    expect(resolved?.path).toBe('src/core/tasks.ts')
    expect(resolved?.absolute).toBe(join(root, 'src', 'core', 'tasks.ts'))
  })

  it('operator sees a path that names nothing lose itself', () => {
    // Given a path of blanks
    // When the path is read
    // Then there is nothing to store
    expect(resolveResultFilePath('   ', undefined)).toBeUndefined()
  })
})

describe('the facts of a file on the disk', () => {
  it('operator sees the size of a file that is there', () => {
    // Given a file the checkout holds
    const { file } = checkout()

    // When the facts are read
    const facts = readResultFileFacts(file, 'src/tasks.ts')

    // Then the size is the size of the file and the file is not missing
    expect(facts.sizeBytes).toBe('export const answer = 42\n'.length)
    expect(facts.format).toBe('ts')
    expect(facts.missing).toBeUndefined()
  })

  it('operator sees a file that is not there named as missing, not as a failure', () => {
    // Given a path that names no file
    const { root } = checkout()

    // When the facts are read
    const facts = readResultFileFacts(join(root, 'src', 'gone.ts'), 'src/gone.ts')

    // Then the file is missing and the format is still read from the path
    expect(facts.missing).toBe(true)
    expect(facts.sizeBytes).toBeUndefined()
    expect(facts.format).toBe('ts')
  })

  it('operator sees a directory named as missing, because it is not a file', () => {
    // Given a path that names a directory
    const { root } = checkout()

    // When the facts are read
    const facts = readResultFileFacts(join(root, 'src'), 'src')

    // Then there is no file there to read
    expect(facts.missing).toBe(true)
    expect(facts.sizeBytes).toBeUndefined()
  })
})

describe('the files a run reported', () => {
  it('operator sees every reported file with the facts the Host read about it', () => {
    // Given a checkout and a run that reported two files
    const { root } = checkout()

    // When the files are read
    const files = enrichResultFiles([
      { path: 'src/tasks.ts', comment: 'the model of the record' },
      { path: join(root, 'src', 'tasks.ts'), action: 'created' },
    ], root)

    // Then each of them carries its operation, its comment and its facts, and
    // the path the board stores is the one relative to the checkout
    expect(files).toEqual([
      { path: 'src/tasks.ts', action: 'modified', comment: 'the model of the record', sizeBytes: 25, format: 'ts' },
      { path: 'src/tasks.ts', action: 'created', sizeBytes: 25, format: 'ts' },
    ])
  })

  it('operator sees a reported file that names no path lose itself', () => {
    // Given a run that reported a file without a path
    // When the files are read
    const files = enrichResultFiles([{ path: '  ' }], undefined)

    // Then there is nothing to store
    expect(files).toEqual([])
  })

  it('operator sees the files kept as named when the board knows no checkout', () => {
    // Given a run that reported a file and a board that knows no checkout
    // When the files are read
    const files = enrichResultFiles([{ path: 'src/core/tasks.ts' }], undefined)

    // Then the path stays as the run named it and only the format is read
    expect(files).toEqual([{ path: 'src/core/tasks.ts', action: 'modified', format: 'ts' }])
  })
})
