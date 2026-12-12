/**
 * The card's skill picker: a dropdown of the deployment's skills, of which the
 * operator marks the ones every run of the card is told to use.
 *
 * The list is the roster the Host serves (`useTasksFlowSkillCatalog`), never a
 * list the browser invented: a skill that is not in the roster is not one the
 * run could load, so offering it would be a lie.
 *
 * The panel is a DIALOG and not a menu: a menu may not hold a text field, and
 * the roster of a real deployment is long enough that the operator has to be
 * able to narrow it down by name. The panel therefore carries its own filter
 * field, and every row shows the skill's own short instruction, so the
 * operator reads what the skill is about while picking it and not afterwards.
 *
 * A name the card already carries but the roster does not list (the skill was
 * removed from the deployment) stays visible and marked: the card still tells
 * its runs to load it, so the operator has to see that it is gone instead of
 * watching the choice disappear.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { SkillCatalogEntry } from '../../core/skill-selection.ts'
import { TASK_SKILL_LIMIT } from '../../core/skill-selection.ts'
import { t } from '../locales.ts'
import { menuBox, type MenuBox } from './menu-placement.ts'
import css from '../board.module.css'

/**
 * The board's own custom properties the floating panel needs: they live on
 * the board's root, and the panel stands outside it, so the panel reads their
 * resolved values from the trigger that opened it and carries them along.
 */
const PANEL_TOKENS = ['--dsh-tb-hit-size', '--dsh-tb-ease']

/**
 * The panel's own height, borders included, before the box clamps it.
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
 * @param trigger - the element that opened the panel.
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
 * The card's skill picker.
 *
 * @param skills - the deployment's roster, or undefined while it is unknown.
 * @param selected - the skill names the card carries right now.
 * @param pending - whether a change of this card is in flight.
 * @param onChange - called with the whole new set of names.
 */
export function SkillPickerField({ skills, selected, pending, onChange }: {
  skills: readonly SkillCatalogEntry[] | undefined
  selected: readonly string[]
  pending: boolean
  onChange: (next: readonly string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [box, setBox] = useState<MenuBox | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const panelId = useId()

  const chosen = useMemo(() => new Set(selected), [selected])
  // The names the card carries that the roster does not list any more.
  const missing = useMemo(
    () => selected.filter(name => skills !== undefined && !skills.some(skill => skill.name === name)),
    [selected, skills],
  )
  // Every name the picker can offer: the roster first, then the names the card
  // carries that the deployment no longer serves (marked, still removable).
  const rows = useMemo(() => {
    const list: { key: string; name: string; description: string; gone: boolean }[] = []
    for (const skill of skills ?? []) {
      list.push({ key: skill.name, name: skill.name, description: skill.description, gone: false })
    }
    for (const name of missing) {
      list.push({ key: `missing:${name}`, name, description: '', gone: true })
    }
    return list
  }, [skills, missing])
  // The filter narrows the roster by the name of the skill: what the operator
  // types is a piece of the name they are looking for.
  const needle = filter.trim().toLowerCase()
  const visible = useMemo(
    () => (needle === '' ? rows : rows.filter(row => row.name.toLowerCase().includes(needle))),
    [rows, needle],
  )
  const rosterEmpty = skills !== undefined && skills.length === 0 && missing.length === 0

  /** Close the panel; the operator gets the trigger back. */
  const close = useCallback((restoreFocus: boolean): void => {
    setOpen(false)
    setFilter('')
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  /**
   * Place the panel against the trigger: the trigger's box says where it
   * hangs from, and the window says which side of the trigger has room for it.
   */
  const place = useCallback((): void => {
    const triggerNode = triggerRef.current
    const panel = panelRef.current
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
      'start',
    ))
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close(true)
    }
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current
      const panel = panelRef.current
      const target = event.target
      if (target instanceof Node) {
        // The panel floats on the document body, so it is no longer part of
        // the trigger's own root: a press inside the panel is not an outside
        // press that closes it.
        if (root !== null && root.contains(target)) return
        if (panel !== null && panel.contains(target)) return
      }
      close(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onPointerDown, true)
    }
  }, [open, close])

  // The filter field takes the focus when the panel opens: the first thing
  // the operator does with a long roster is narrow it down.
  useEffect(() => {
    if (!open) return
    filterRef.current?.focus()
  }, [open])

  // The panel is placed before the browser paints it, and it follows the
  // trigger while the page scrolls under it.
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

  const panelStyle: CSSProperties = panelTokens(triggerRef.current ?? rootRef.current ?? document.body)
  if (box !== undefined) {
    panelStyle.left = `${box.left}px`
    panelStyle.top = `${box.top}px`
    panelStyle.maxHeight = `${box.maxHeight}px`
  }

  // The trigger shows the names the card carries, not a count: the operator
  // has to see WHICH skills the card names without opening the panel.
  const triggerLabel = selected.length === 0 ? t('exec.skills.none') : selected.join(', ')
  const panel = open
    ? (
      <div
        ref={panelRef}
        id={panelId}
        className={css.skillPanel}
        role="dialog"
        aria-label={t('exec.skills')}
        data-placement={box?.side}
        style={panelStyle}
      >
        <input
          ref={filterRef}
          type="text"
          className={css.skillFilter}
          value={filter}
          placeholder={t('exec.skills.filter')}
          aria-label={t('exec.skills.filter')}
          onChange={event => { setFilter(event.target.value) }}
        />
        {rosterEmpty
          ? <p className={css.skillEmpty}>{t('exec.skills.empty')}</p>
          : visible.length === 0
            ? <p className={css.skillEmpty}>{t('exec.skills.noMatch')}</p>
            : visible.map(row => (
              <label
                key={row.key}
                className={css.skillRow}
                data-dsh-part="skill-row"
                data-skill-name={row.name}
                data-selected={chosen.has(row.name) || undefined}
              >
                <input
                  type="checkbox"
                  checked={chosen.has(row.name)}
                  onChange={() => { onChange(toggle(selected, row.name)) }}
                />
                <span className={css.skillRowText}>
                  <span className={css.skillRowName}>
                    {row.name}
                    {row.gone ? t('exec.skills.unknown') : null}
                  </span>
                  {row.description === '' ? null : <span className={css.skillRowDesc}>{row.description}</span>}
                </span>
              </label>
            ))}
      </div>
    )
    : null

  return (
    <div className={css.field} data-dsh-part="card-skills">
      <span className={css.fieldLabel}>{t('exec.skills')}</span>
      <div className={css.menuRoot} ref={rootRef}>
        <button
          ref={triggerRef}
          type="button"
          className={css.skillTrigger}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={t('exec.skills')}
          title={selected.length === 0 ? t('exec.skills.hint') : selected.join(', ')}
          disabled={pending || (skills !== undefined && skills.length === 0 && missing.length === 0)}
          onClick={() => { setOpen(!open) }}
        >
          <span className={css.skillTriggerText}>{triggerLabel}</span>
          <span className={css.menuChevron} data-open={open} aria-hidden="true" />
        </button>
        {panel !== null && typeof document !== 'undefined' && createPortal(panel, document.body)}
      </div>
      <p className={css.detailMeta} title={t('exec.skills.hint')}>
        {rosterEmpty ? t('exec.skills.empty') : t('exec.skills.hintShort')}
      </p>
    </div>
  )
}

/**
 * Add a name to the card's set of skills, or drop it when it is already there.
 *
 * The set is capped at the card-wide limit: a card names so many skills, no
 * more, so the last name a person picks cannot silently push another one out.
 * @param current - the names the card carries now.
 * @param name - the name that was picked.
 * @returns the new set of names.
 */
function toggle(current: readonly string[], name: string): string[] {
  const next = current.includes(name)
    ? current.filter(entry => entry !== name)
    : [...current, name]
  return next.slice(0, TASK_SKILL_LIMIT)
}
