/**
 * The board's own directory inside a repository, and the local git exclude
 * that hides it.
 *
 * The board keeps its bookkeeping inside the repository it works in:
 *
 *   <repository>/.dsh-tasks-flow/worktrees/<cardId>   the checkout of a card
 *   <repository>/.dsh-tasks-flow/artifacts/<cardId>    the artifacts of a run
 *
 * Both live inside the repository on purpose (a checkout outside the project
 * tree cannot see the project's `node_modules`), and both are hidden from git
 * by the repository's own LOCAL exclude file (`.git/info/exclude`). That file
 * is never committed and never leaves the machine, so the board's directory
 * never shows up in the `git status` of the operator, and a card's leftover
 * commit (`git add -A` in the card's own checkout) never takes a board
 * directory with it.
 *
 * The exclude pattern is anchored at the root of the working tree
 * (`/.dsh-tasks-flow/`), so it hides the board's directory in the checkout of
 * the operator AND in the checkout of a card: the root of a card's checkout is
 * the card directory itself.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { BOARD_DIRECTORY } from '../core/run-artifacts.ts'

/**
 * The local exclude pattern that hides the board's directory from git.
 *
 * It is anchored at the root of the working tree, so it applies to the
 * checkout of the operator and to the checkout of a card alike.
 */
export const BOARD_EXCLUDE_PATTERN = `/${BOARD_DIRECTORY}/`

/**
 * The COMMON git directory of a checkout, whether it is a plain clone (a
 * `.git` directory) or itself a worktree (a `.git` FILE that names the
 * administrative directory it borrows).
 *
 * The common directory is the one that holds `info/exclude`: git reads the
 * exclude list of a worktree from the repository it belongs to, so one line
 * written there hides the board's directory in the checkout of the operator
 * AND in the checkout of every card.
 *
 * @param repositoryRoot - the checkout to inspect.
 * @returns the common git directory, or undefined when the checkout has none.
 */
export function gitCommonDirOf(repositoryRoot: string): string | undefined {
  const dotGit = join(repositoryRoot, '.git')
  if (!existsSync(dotGit)) return undefined
  if (statSync(dotGit).isDirectory()) return dotGit
  // A checkout that is itself a worktree keeps a `.git` FILE that names the
  // administrative directory it borrows: `<repository>/.git/worktrees/<name>`.
  // The exclude list of that checkout is the one of the repository it belongs
  // to, so the borrowed directory is reduced to the `.git` of the repository.
  const content = readFileSync(dotGit, 'utf8')
  const match = /^gitdir:\s*(.+)$/m.exec(content)
  if (match === null) return undefined
  const target = resolve(repositoryRoot, match[1].trim())
  const segments = target.split(/[\\/]/)
  const worktrees = segments.lastIndexOf('worktrees')
  if (worktrees < 1) return target
  return segments.slice(0, worktrees).join('/')
}

/**
 * Hide the board's directory from git in one repository.
 *
 * The exclude file is the repository's own LOCAL exclude list: it is never
 * committed and never leaves the machine, so the board's bookkeeping cannot
 * show up as an untracked directory in the operator's `git status`, and it
 * cannot be taken by the leftover commit of a card.
 *
 * @param repositoryRoot - the repository to hide the directory in.
 * @returns whether the directory is hidden (or already was).
 */
export function excludeBoardDirectory(repositoryRoot: string): boolean {
  const gitDir = gitCommonDirOf(repositoryRoot)
  if (gitDir === undefined) return false
  const excludeFile = join(gitDir, 'info', 'exclude')
  try {
    mkdirSync(dirname(excludeFile), { recursive: true })
    const content = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : ''
    if (content.split(/\r?\n/).some(line => line.trim() === BOARD_EXCLUDE_PATTERN)) return true
    const separator = content.length === 0 || content.endsWith('\n') ? '' : '\n'
    appendFileSync(excludeFile, `${separator}${BOARD_EXCLUDE_PATTERN}\n`, 'utf8')
    return true
  } catch {
    // A repository whose exclude file cannot be written still works: the
    // board's directory simply shows up as untracked in the operator's status.
    return false
  }
}
