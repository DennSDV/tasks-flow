/**
 * The board's own vector glyphs.
 *
 * Every control glyph the board draws comes from here, so one action always
 * has one metaphor and one stroke recipe: a 16-unit viewBox, `currentColor`,
 * 1.3 stroke, round caps and joins — the same recipe the sidebar panel glyph
 * (`native-panel.tsx`) uses, which is why the board's chrome and its sidebar
 * row read as one product. Icon-only controls pass a localized `title` and an
 * accessible name at the call site; the glyph itself is always decorative.
 *
 * @module @local/dsh-tasks-flow/client/board/icons
 */
import type { ReactNode, ReactElement } from 'react'

/** Stroke geometry shared by every board glyph. */
const GLYPH = {
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

/** Props of one board glyph: the shared recipe plus an explicit pixel size. */
export interface BoardIconProps {
  /** Rendered square edge in CSS pixels. */
  size?: number
}

/** Render one board glyph through the shared stroke recipe. */
function Glyph({ size = 14, strokeWidth = GLYPH.strokeWidth, children }: BoardIconProps & { children: ReactNode; strokeWidth?: number }): ReactElement {
  return (
    <svg {...GLYPH} strokeWidth={strokeWidth} width={size} height={size}>
      {children}
    </svg>
  )
}

/**
 * The stroke of the type glyphs.
 *
 * The kind of a card is read at a glance, so its glyphs are drawn a little
 * heavier than the chrome of the board: at the size a badge carries them
 * (12 px), a thinner stroke turns into a smudge.
 */
const TYPE_STROKE = 1.5

/** Leave the board: the back-to-chat chevron. */
export function IconChevronLeft(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M10 3.5 5.5 8 10 12.5" /></Glyph>
}

/** Dismiss a transient surface. */
export function IconClose(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></Glyph>
}

/** Add: create a task, a label row, or a subtask. */
export function IconPlus(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M8 3.5v9M3.5 8h9" /></Glyph>
}

/** Move a line up in an ordered list. */
export function IconArrowUp(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M8 12.5v-9M4.5 7L8 3.5 11.5 7" /></Glyph>
}

/** Move a line down in an ordered list. */
export function IconArrowDown(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M8 3.5v9M4.5 9L8 12.5 11.5 9" /></Glyph>
}

/** Open the execution's session transcript. */
export function IconSession(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6" />
      <path d="M5.3 6.6l1.9 1.7-1.9 1.7M8.8 10h2.4" />
    </Glyph>
  )
}

/** The world: the toggle that shows the other wording of a section. */
export function IconGlobe(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M2.6 8h10.8M8 2.6c1.6 1.7 2.4 3.5 2.4 5.4S9.6 11.7 8 13.4C6.4 11.7 5.6 9.9 5.6 8S6.4 4.3 8 2.6z" />
    </Glyph>
  )
}

/** Switch a column to single-line cards. */
export function IconCompactRows(props: BoardIconProps): ReactElement {
  return <Glyph {...props}><path d="M3 4.5h10M3 8h10M3 11.5h10" /></Glyph>
}

/** Switch a column back to full cards. */
export function IconExpandRows(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect x="2.6" y="2.6" width="10.8" height="4.4" rx="1.2" />
      <rect x="2.6" y="9" width="10.8" height="4.4" rx="1.2" />
    </Glyph>
  )
}

/** A scheduled run: the recurrence mark on a card. */
export function IconClock(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M8 5.2V8l2 1.4" />
    </Glyph>
  )
}

/**
 * More actions: the three vertical dots that open a row menu.
 *
 * The dots are filled, not stroked: a stroked circle of this size reads as a
 * smudge at the control size, while a filled dot keeps the same stroke
 * recipe around it and stays legible at 14 pixels.
 */
export function IconDots(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="3.4" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="8" cy="12.6" r="1.15" fill="currentColor" stroke="none" />
    </Glyph>
  )
}

/**
 * Open the board's configuration window.
 *
 * The sliders metaphor, not a gear: the window holds the board's own options
 * (switches, numbers, a pick), so sliders say "these are adjustable" where a
 * gear would say "this is the application's settings".
 */
export function IconSliders(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M2.8 5h4.4M9.6 5h3.6M2.8 11h2.6M7.8 11h5.4" />
      <circle cx="8.4" cy="5" r="1.5" />
      <circle cx="6.6" cy="11" r="1.5" />
    </Glyph>
  )
}

/**
 * Verify: the check-circle the Test column wears as its status light.
 *
 * The ring says "a check ran", the tick says what it found: the glyph of the
 * Test column's verify button, painted in the state colour of its result.
 */
export function IconVerify(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M5.5 8.2l1.8 1.7 3.2-3.8" />
    </Glyph>
  )
}

/**
 * The glyphs of the card kinds.
 *
 * One metaphor per kind: a feature is the container of a list of tasks
 * (layers), a task is a leaf of that list (a ticked square), a defect is a
 * defect (a bug), a research card looks into the project (a lens), an
 * experiment tries something out and throws it away (a flask).
 *
 * The glyph is the second channel of the kind: it says which kind a card is
 * even when the colour of the badge cannot be told apart.
 */

/** A feature: the container the tasks of a list live in. */
export function IconLayers(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props} strokeWidth={TYPE_STROKE}>
      <path d="M8 2.4 14 5.4 8 8.4 2 5.4z" />
      <path d="M2.4 8.4 8 11.2l5.6-2.8" />
      <path d="M2.4 11.2 8 14l5.6-2.8" />
    </Glyph>
  )
}

/** A task: the leaf of a feature's list, a piece of work that is done. */
export function IconCheckSquare(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props} strokeWidth={TYPE_STROKE}>
      <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2" />
      <path d="M5.3 8.2l2 1.9 3.5-3.9" />
    </Glyph>
  )
}

/** A defect: the thing that is broken. */
export function IconBug(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props} strokeWidth={TYPE_STROKE}>
      <path d="M5.2 6.6a2.8 2.8 0 0 1 5.6 0v4.2a2.8 2.8 0 0 1-5.6 0z" />
      <path d="M8 3.8V2.4M5.2 7.4 3.2 6.2M10.8 7.4l2-1.2M4.6 10.4H2.8M11.4 10.4h1.8" />
    </Glyph>
  )
}

/** A research card: a question asked of the project. */
export function IconSearch(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props} strokeWidth={TYPE_STROKE}>
      <circle cx="7.1" cy="7.1" r="4.3" />
      <path d="M10.3 10.3 13.8 13.8" />
    </Glyph>
  )
}

/** An experiment: a try-out whose code is thrown away. */
export function IconFlask(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props} strokeWidth={TYPE_STROKE}>
      <path d="M6.3 2.4v4.2L2.9 12a1.7 1.7 0 0 0 1.5 2.5h7.2A1.7 1.7 0 0 0 13.1 12L9.7 6.6V2.4" />
      <path d="M5.5 2.4h5M4.7 10.2h6.6" />
    </Glyph>
  )
}

/**
 * Pin the window: the mark that keeps a surface where it is.
 *
 * The pin is a needle through a cap — the oldest metaphor of "hold this
 * here" — and it is drawn with the board's own stroke recipe.
 */
export function IconPin(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props}>
      <path d="M6 2.4h4M8 2.4v3.2L5.9 8.2h4.2L8 5.6" />
      <path d="M8 8.2v5.4" />
    </Glyph>
  )
}

/**
 * The mark of an isolated card: a branch with a square on it.
 *
 * The card runs in its own branch and its own checkout, so the mark is a
 * branch; the square tells it apart from the other line glyphs of the board.
 */
export function IconBranch(props: BoardIconProps): ReactElement {
  return (
    <Glyph {...props} strokeWidth={TYPE_STROKE}>
      <rect x="2.4" y="2.4" width="3.4" height="3.4" rx="0.7" />
      <rect x="2.4" y="10.2" width="3.4" height="3.4" rx="0.7" />
      <rect x="10.2" y="3.8" width="3.4" height="3.4" rx="0.7" />
      <path d="M4.1 5.8v4.4M11.9 7.2v1.1c0 1.8-1.6 2.6-4 3.1" />
    </Glyph>
  )
}

/**
 * The glyph of a card kind.
 *
 * A kind this build does not know carries no glyph of its own: the badge of
 * such a card says "unknown kind" in words, and no metaphor would be true.
 *
 * @param kind - the kind of the card.
 * @param size - the rendered square edge in CSS pixels.
 * @returns the glyph, or undefined for a kind this build does not know.
 */
export function IconCardType({ kind, size = 14 }: { kind: string; size?: number }): ReactElement | undefined {
  switch (kind) {
    case 'feature': return <IconLayers size={size} />
    case 'task': return <IconCheckSquare size={size} />
    case 'bug': return <IconBug size={size} />
    case 'research': return <IconSearch size={size} />
    case 'experiment': return <IconFlask size={size} />
    default: return undefined
  }
}
