/**
 * Where a card run keeps its artifacts.
 *
 * A run leaves traces: the log of a gate it ran, a dump it took, a screenshot
 * it made. Without a prescribed place, every run drops them where it happens
 * to stand — the working tree of the operator, the root of the repository — and
 * the tree around the work fills up with files nobody owns.
 *
 * The board therefore names ONE place per run: the artifacts directory of the
 * card, inside the repository the run works in, next to the board's other
 * bookkeeping:
 *
 *   <repository>/.dsh-tasks-flow/artifacts/<cardId>
 *
 * The directory is INSIDE the repository on purpose: a card that runs with
 * `workspace-write` may write there, while `$DSH_HOME` lies outside the
 * workspace of the session and would refuse the write. The price is that the
 * directory sits in the working tree of the operator, and that price is paid by
 * the repository's own LOCAL exclude list (`.git/info/exclude`), which hides
 * the board's whole directory from git without touching the shared ignore
 * rules of the project. The leftover commit of a card (`git add -A` in the
 * card's own checkout) therefore never takes an artifact with it.
 *
 * The directory is ONE-TIME: the board never cleans it up, and the operator
 * may delete it at any moment. What has to survive a run is named in the
 * report of the card (files / steps / commits), not kept on disk.
 *
 * This module is pure: it holds the paths, the wording of the marker and the
 * wording of the prompt section. The host half creates the directories,
 * writes the marker and hides the board's directory from git.
 */

/** The board's own directory inside a repository. */
export const BOARD_DIRECTORY = '.dsh-tasks-flow'

/** The directory the artifacts of every card run live in. */
export const ARTIFACTS_DIRECTORY = '.dsh-tasks-flow/artifacts'

/** The file that marks the artifacts directory as one-time. */
export const ARTIFACTS_MARKER_FILE = 'README.md'

/**
 * The rules a run has to follow about its artifacts. They are stated in one
 * place, because the marker on disk and the section of the prompt say the
 * same thing: a model that reads one of them reads the contract of both.
 */
export const ARTIFACTS_RULES: readonly string[] = [
  'write the logs of the gates, temporary files, dumps and screenshots there',
  'leave nothing in the repository root and in the card directory except the work of this card',
  'the directory is one-time: you may delete it at any moment; name everything that matters in the card report (files/steps/commits)',
]

/**
 * The marker that tells a human what the artifacts directory is.
 *
 * It repeats the rules of the prompt section, because the person who finds
 * the directory on disk and the model that writes into it must be told the
 * same thing.
 *
 * @returns the text of the marker file.
 */
export function artifactsMarkerText(): string {
  return [
    'One-time artifacts of the task board.',
    '',
    'Every directory below this one belongs to one card run and holds the logs of the gates, temporary files, dumps and screenshots of that run.',
    '',
    ...ARTIFACTS_RULES.map(rule => `- ${rule}`),
    '',
    'The board never cleans this directory up and never will: the operator deletes it whenever they like. Nothing that matters lives here — whatever has to survive the run is named in the report of the card (files/steps/commits).',
  ].join('\n')
}

/**
 * The prompt section that names the artifacts directory of a card run.
 *
 * The section is English only, because it is model-visible text. A run
 * without an artifacts directory gets no section at all, so the prompt of a
 * deployment that has no repository to work in stays what it was.
 *
 * @param options - the artifacts directory and, when it differs, the fallback the run may use instead.
 * @returns the section text.
 */
export function artifactsPromptSection(options: { path: string; fallbackPath?: string }): string {
  const lines = [
    'This run has one directory for its artifacts:',
    `- artifacts directory: ${options.path}`,
    ...ARTIFACTS_RULES.map(rule => `- ${rule}`),
  ]
  if (options.fallbackPath !== undefined && options.fallbackPath !== options.path) {
    lines.push(`- if the sandbox does not allow writing to the artifacts directory above, write the artifacts into this directory instead: ${options.fallbackPath}`)
  }
  return lines.join('\n')
}
