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
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { TaskPriority } from '../../core/tasks.ts'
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
  onSelect: () => void
}

/**
 * A compact action menu: one trigger on the panel's control track, the choices
 * only while it is open, Escape or an outside press to close, and focus back on
 * the trigger afterwards.
 */
export function ActionMenu({ label, items, disabled, icon, trigger, triggerClassName, triggerDataPriority, triggerTitle }: {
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
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  /** Close the menu; a keyboard user gets the trigger back instead of the document body. */
  const close = useCallback((restoreFocus: boolean): void => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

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
      if (root !== null && event.target instanceof Node && root.contains(event.target)) return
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
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]),[role="menuitemradio"]:not([disabled])')?.focus()
  }, [open])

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
      {open && (
        <div ref={menuRef} id={menuId} className={css.menuPanel} role="menu" aria-label={label}>
          {items.map(item => (
            <button
              key={item.key}
              type="button"
              // A menu whose items are values of one parameter is a radio group:
              // the item in effect is marked, the rest stay plain commands.
              role={item.selected === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.selected === true || undefined}
              className={css.menuItem}
              data-selected={item.selected === true || undefined}
              disabled={item.disabled}
              title={item.title}
              onClick={() => { close(true); item.onSelect() }}
            >
              {item.swatch === undefined ? null : <span className={css.menuSwatch} data-priority={item.swatch} aria-hidden="true" />}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
