/**
 * The artifacts directory of a card run: where the board puts the traces a
 * run leaves behind, and how the run is told about it.
 *
 * The wording of the artifacts is pure and lives in
 * `src/core/run-artifacts.ts`; this module owns the half that touches the
 * disk: the paths, the creation of the directories, the marker and the local
 * git exclude that hides the board's directory.
 *
 * The board creates the directory before the run starts, writes the marker
 * that names it one-time, and hides the whole board directory from git. It
 * never deletes the directory: the artifacts of a run are one-time, and the
 * operator removes them whenever they like.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ARTIFACTS_DIRECTORY,
  ARTIFACTS_MARKER_FILE,
  BOARD_DIRECTORY,
  artifactsMarkerText,
} from '../core/run-artifacts.ts'
import { excludeBoardDirectory } from './board-directory.ts'

/** What the board prepared for the artifacts of one run. */
export interface RunArtifacts {
  /**
   * The artifacts directory of the run:
   * `<repository>/.dsh-tasks-flow/artifacts/<cardId>`.
   */
  path: string
  /**
   * The directory inside the card's own checkout the run may use when the
   * sandbox forbids writing into the repository root. Present exactly for an
   * isolated run, whose session works in the card directory.
   */
  fallbackPath?: string
}

/**
 * The root of the artifacts: the directory that holds one directory per card.
 *
 * @param repositoryRoot - the repository the run works in.
 * @returns the path of the artifacts root.
 */
export function artifactsRootPathFor(repositoryRoot: string): string {
  return join(repositoryRoot, ...ARTIFACTS_DIRECTORY.split('/'))
}

/**
 * The artifacts directory of one card inside a repository.
 *
 * @param repositoryRoot - the repository the run works in.
 * @param cardId - the card the run belongs to.
 * @returns the path of the artifacts directory.
 */
export function artifactsPathFor(repositoryRoot: string, cardId: string): string {
  return join(artifactsRootPathFor(repositoryRoot), cardId)
}

/**
 * The artifacts directory inside the card's own checkout.
 *
 * It is the fallback for an isolated run: the session of such a run works in
 * the card directory, and a sandbox may forbid it from writing into the root
 * of the repository. The directory sits below the board's own directory name,
 * so the same local exclude pattern hides it from git.
 *
 * @param cardDirectory - the checkout the run works in.
 * @returns the path of the fallback artifacts directory.
 */
export function artifactsFallbackPathFor(cardDirectory: string): string {
  return join(cardDirectory, BOARD_DIRECTORY, 'artifacts')
}

/**
 * Prepare the artifacts directory of one run.
 *
 * The board creates the directory, writes the marker that names it one-time
 * (only when it is not there yet — the operator may edit it), and hides the
 * board's directory from git. The directory is never removed afterwards.
 *
 * @param options - the repository, the card and the checkout the run works in.
 * @returns the prepared artifacts, or undefined when the directory could not be created.
 */
export function prepareRunArtifacts(options: {
  repositoryRoot: string
  cardId: string
  cardDirectory?: string
}): RunArtifacts | undefined {
  const path = artifactsPathFor(options.repositoryRoot, options.cardId)
  const fallbackPath = options.cardDirectory === undefined
    ? undefined
    : artifactsFallbackPathFor(options.cardDirectory)
  try {
    const artifactsRoot = artifactsRootPathFor(options.repositoryRoot)
    mkdirSync(artifactsRoot, { recursive: true })
    const marker = join(artifactsRoot, ARTIFACTS_MARKER_FILE)
    if (!existsSync(marker)) writeFileSync(marker, artifactsMarkerText(), 'utf8')
    mkdirSync(path, { recursive: true })
    if (fallbackPath !== undefined) mkdirSync(fallbackPath, { recursive: true })
  } catch {
    // A directory that cannot be created is not a reason to refuse the run:
    // the model then simply keeps its artifacts where it stands, and the
    // board says nothing about a directory that does not exist.
    return undefined
  }
  // The board's directory is hidden from git in the repository of the run and
  // in the checkout of the card: both share one local exclude file.
  excludeBoardDirectory(options.repositoryRoot)
  if (options.cardDirectory !== undefined) excludeBoardDirectory(options.cardDirectory)
  return { path, ...(fallbackPath === undefined ? {} : { fallbackPath }) }
}
