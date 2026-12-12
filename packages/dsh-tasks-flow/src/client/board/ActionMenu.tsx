/**
 * The compact action menu of the board: one trigger, the choices only while it
 * is open, Escape or an outside press to close, and focus back on the trigger
 * afterwards.
 *
 * The panel's dialog owns Escape on `document` in the capture phase, so the
 * menu answers from the window leg of the same event — otherwise the press
 * would close the whole detail view under the menu.
 *
 * The trigger is a text button by default and an icon-only button when the
 * caller passes a glyph: a row that carries a run button next to it needs a
 * menu that costs a single square of the row, and the label then names the
 * menu for assistive technology instead of painting on the surface. A caller
 * may also paint its own trigger face (the primary run button of a card
 * footer) and name it with its own hint.
 *
 * The panel floats on the document body, not in the surface that opened it:
 * the detail panel and the lists inside it are scrollports of their own, and a
 * menu that hung inside them was cut off by their edges — the choices of the
 * last row of a list were only half there. On the body the panel is measured
 * against the window, so every choice is reachable wherever the trigger
 * stands.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { TaskPriority } from '../../core/tasks.ts'
import { menuBox, type MenuAlign, type MenuBox } from './menu-placement.ts'
import css from '../board.module.css'

/** One choice of a compact action menu. */
export interface ActionMenuItem {
  /** Stable identity of the choice (the status id, or an action name). */
  key: string
  label: string
  disabled: boolean
  title?: string
  /** Priority name: paints the choice's own color dot in front of the label. */
  swatch?: TaskPriority
  /** Whether this choice is the value currently in effect (menu check mark). */
  selected?: boolean
  /**
   * Whether this choice is one of several that may stand at the same time.
   *
   * A picker of independent values (the skills a card names) is a set of
   * checkboxes, not a radio group: the panel stays open while the operator
   * picks, and every choice keeps its own mark.
   */
  checkbox?: boolean
  onSelect: () => void
}

/**
 * The board's own custom properties the floating panel needs: they live on the
 * board's root, and the panel stands outside it, so the panel reads their
 * resolved values from the trigger that opened it and carries them along.
 */
const PANEL_TOKENS = ['--dsh-tb-hit-size', '--dsh-tb-ease']

/**
 * The panel's own height, borders included, before the box clamps it.
 *
 * The clamp lives in the panel's own `max-height`, so the panel's scroll height
 * is the height its content asks for; the borders are added by hand because
 * the scroll height leaves them out.
 * @param panel - the panel element.
 * @returns the height the panel takes when nothing clamps it.
 */
function naturalHeight(panel: HTMLElement): number {
  const style = getComputedStyle(panel)
  const border = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
  return panel.scrollHeight + border
}

/**
 * The board's own custom properties, as the trigger resolves them.
 * @param trigger - the element that opened the menu.
 * @returns the resolved custom properties, ready for an inline style.
 */
function panelTokens(trigger: Element): CSSProperties {
  const computed = getComputedStyle(trigger)
  const tokens: Record<string, string> = {}
  for (const name of PANEL_TOKENS) {
    const value = computed.getPropertyValue(name).trim()
    if (value !== '') tokens[name] = value
  }
  return tokens as CSSProperties
}

/**
 * A compact action menu: one trigger on the panel's control track, the choices
 * only while it is open, Escape or an outside press to close, and focus back
 * on the trigger afterwards.
 */
export function ActionMenu({ label, items, disabled, icon, trigger, triggerClassName, triggerDataPriority, triggerTitle, align, closeOnSelect = true }: {
  label: string
  items: readonly ActionMenuItem[]
  disabled: boolean
  /** Glyph of an icon-only trigger; absent paints the text label. */
  icon?: ReactNode
  /** Custom trigger face painted instead of the text label (the label still names the menu). */
  trigger?: ReactNode
  /** Class for a custom trigger; without it the trigger wears the ghost button. */
  triggerClassName?: string
  /** Optional data-priority attribute on a custom trigger (the caption pill's rank). */
  triggerDataPriority?: string
  /** Hint of a custom trigger: the reason the control is unavailable, if it is. */
  triggerTitle?: string
  /** Which edge of the trigger the panel hangs from; the leading edge by default. */
  align?: MenuAlign
  /**
   * Whether the panel closes after a choice is taken. A picker of one value
   * closes (the choice is the answer); a picker of several keeps the panel
   * open, so the operator can mark more than one value in one visit.
   */
  closeOnSelect?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState<MenuBox | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  /** Close the menu; a keyboard user gets the trigger back instead of the document body. */
  const close = useCallback((restoreFocus: boolean): void => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  /**
   * Place the panel against the trigger: the trigger's box says where it
   * hangs from, and the window says which side of the trigger has room for
   * it. A trigger that scrolled out of the window takes its menu with it.
   */
  const place = useCallback((): void => {
    const triggerNode = triggerRef.current
    const panel = menuRef.current
    if (triggerNode === null || panel === null) return
    const rect = triggerNode.getBoundingClientRect()
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    if (rect.bottom < 0 || rect.top > viewport.height) {
      setOpen(false)
      return
    }
    setBox(menuBox(
      rect,
      { width: panel.offsetWidth, height: naturalHeight(panel) },
      viewport,
      align,
    ))
  }, [align])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current
      const panel = menuRef.current
      const target = event.target
      if (target instanceof Node) {
        // The panel floats on the document body, so it is no longer part of
        // the trigger's own root: a press on a choice is a press inside the
        // menu, not an outside press that closes it.
        if (root !== null && root.contains(target)) return
        if (panel !== null && panel.contains(target)) return
      }
      setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onPointerDown, true)
    }
  }, [open])

  // Focus lands on the first usable choice, so the menu is usable without a
  // mouse and Tab never has to walk the panel behind it.
  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]),[role="menuitemradio"]:not([disabled]),[role="menuitemcheckbox"]:not([disabled])')?.focus()
  }, [open])

  // The panel is placed before the browser paints it, and it follows the
  // trigger while the page scrolls under it: a menu that stayed where it
  // opened would hang in mid-air over the wrong row.
  useLayoutEffect(() => {
    if (!open) return
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, place])

  // The panel carries no place of its own until it is measured: a panel that
  // was clamped before its content was measured would measure itself empty.
  const panelStyle: CSSProperties = panelTokens(triggerRef.current ?? rootRef.current ?? document.body)
  if (box !== undefined) {
    panelStyle.left = `${box.left}px`
    panelStyle.top = `${box.top}px`
    panelStyle.maxHeight = `${box.maxHeight}px`
  }

  const panel = open
    ? (
      <div
        ref={menuRef}
        id={menuId}
        className={css.menuPanel}
        role="menu"
        aria-label={label}
        data-placement={box?.side}
        style={panelStyle}
      >
        {items.map(item => (
          <button
            key={item.key}
            type="button"
            // A menu whose items are values of one parameter is a radio group:
            // the item in effect is marked, the rest stay plain commands. A
            // picker of independent values is a set of checkboxes instead.
            role={item.checkbox === true ? 'menuitemcheckbox' : item.selected === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={item.selected === true || undefined}
            className={css.menuItem}
            data-selected={item.selected === true || undefined}
            disabled={item.disabled}
            title={item.title}
            onClick={() => {
              if (closeOnSelect) close(true)
              item.onSelect()
            }}
          >
            {item.swatch === undefined ? null : <span className={css.menuSwatch} data-priority={item.swatch} aria-hidden="true" />}
            {item.label}
          </button>
        ))}
      </div>
    )
    : null

  return (
    <div className={css.menuRoot} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={icon !== undefined ? css.iconButton : trigger !== undefined ? (triggerClassName ?? css.ghostButton) : css.ghostButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={icon !== undefined || trigger !== undefined ? label : undefined}
        title={icon !== undefined || trigger !== undefined ? (triggerTitle ?? label) : undefined}
        data-priority={triggerDataPriority}
        disabled={disabled}
        onClick={() => { setOpen(!open) }}
      >
        {trigger ?? (icon ?? label)}
        {icon === undefined && trigger === undefined && <span className={css.menuChevron} data-open={open} aria-hidden="true" />}
      </button>
      {panel !== null && typeof document !== 'undefined' && createPortal(panel, document.body)}
    </div>
  )
}
