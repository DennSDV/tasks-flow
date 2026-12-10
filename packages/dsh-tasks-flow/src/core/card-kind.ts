/**
 * What the KIND of a card decides about the way it works.
 *
 * A kind is not a label: it decides how the card is handled. Two rules live
 * here, and they are the rules that separate the kinds from each other:
 *
 * - **the merge ban** — the work of a `research` card and of an `experiment`
 *   card never reaches the base branch, because the result of such a card is
 *   what it SAYS, not what it changed;
 * - **the isolation demand** — an `experiment` card always works in a checkout
 *   of its own, because the code it writes must not touch the project it is
 *   tried in; and
 * - **the expected-result demand** — a `research` card and an `experiment`
 *   card must state what a correct outcome looks like, because that text is
 *   the question the card answers and the claim its finding is checked
 *   against.
 *
 * This module is deliberately free of runtime imports: it is read by the
 * phase rules, by the create path and by the Host, and those three sit in a
 * cycle of their own (`core/tasks.ts` reads the phase rules, the phase rules
 * read the kinds). Keeping the kind rules apart keeps that cycle free of a
 * runtime edge.
 */
/**
 * Whether the work of a card of this kind must never reach the base branch.
 *
 * A `research` card produces an ANSWER about the project, and an `experiment`
 * card produces a FINDING — the code it wrote is the means, not the result.
 * The result of such a card is what it says, so the base branch must not
 * receive its work: the rule belongs to the KIND of the card and not to a
 * flag somebody may forget to set.
 *
 * A card of any other kind keeps the ordinary way: its work is merged back
 * into the base branch, because that is where the work belongs.
 *
 * @param type - the kind to ask about; a name this build does not know is
 *   simply not one of the kinds the rule covers.
 * @returns whether the work of such a card may never be merged back.
 */
export function mergeForbidden(type: string | undefined): boolean {
  return type === 'research' || type === 'experiment'
}

/**
 * Whether a card of this kind always runs in a checkout of its own.
 *
 * An `experiment` card changes code to see what happens, and that code must
 * not touch the project it is tried in: its run always happens in the card's
 * own branch, in the card's own checkout. A `research` card writes no code at
 * all, so it reads the project as it is, unless the task at hand asks for a
 * copy of its own.
 *
 * @param type - the kind to ask about; a name this build does not know is
 *   simply not one of the kinds the rule covers.
 * @returns whether such a card always runs isolated.
 */
export function isolationRequired(type: string | undefined): boolean {
  return type === 'experiment'
}

/**
 * Whether a card of this kind MUST state what a correct outcome looks like.
 *
 * A `research` card is a QUESTION to the project, and the expectation is the
 * question written down: without it the run has no yardstick to check itself
 * against, and the answer it gives cannot be judged. An `experiment` card is
 * a CLAIM about what happens, and the expectation is that claim written down:
 * without it the finding of the experiment is a remark, not a checked
 * outcome. So the kind of the card makes the field obligatory — the create
 * path refuses such a card that states none, and the dialog asks for it
 * before the card may be created.
 *
 * Every other kind keeps the ordinary way: the expectation is a help, not a
 * condition.
 *
 * @param type - the kind to ask about; a name this build does not know is
 *   simply not one of the kinds the rule covers.
 * @returns whether such a card must state an expected result.
 */
export function expectedResultRequired(type: string | undefined): boolean {
  return type === 'research' || type === 'experiment'
}
