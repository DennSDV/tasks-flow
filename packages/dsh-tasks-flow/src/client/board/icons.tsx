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
function Glyph({ size = 14, children }: BoardIconProps & { children: ReactNode }): ReactElement {
  return (
    <svg {...GLYPH} width={size} height={size}>
      {children}
    </svg>
  )
}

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
