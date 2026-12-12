/**
 * The card's skill picker: a dropdown of the deployment's skills, of which the
 * operator marks the ones every run of the card is told to use.
 *
 * The list is the roster the Host serves (`useTasksFlowSkillCatalog`), never a
 * list the browser invented: a skill that is not in the roster is not one the
 * run could load, so offering it would be a lie.
 *
 * A name the card already carries but the roster does not list (the skill was
 * removed from the deployment) stays visible and marked: the card still tells
 * its runs to load it, so the operator has to see that it is gone instead of
 * watching the choice disappear.
 */
import { useMemo } from 'react'
import type { SkillCatalogEntry } from '../../core/skill-selection.ts'
import { TASK_SKILL_LIMIT } from '../../core/skill-selection.ts'
import { t } from '../locales.ts'
import { ActionMenu, type ActionMenuItem } from './ActionMenu.tsx'
import css from '../board.module.css'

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
  const chosen = useMemo(() => new Set(selected), [selected])
  // The names the card carries that the roster does not list any more.
  const missing = useMemo(
    () => selected.filter(name => skills !== undefined && !skills.some(skill => skill.name === name)),
    [selected, skills],
  )
  const items: ActionMenuItem[] = useMemo(() => {
    const rows: ActionMenuItem[] = (skills ?? []).map(skill => ({
      key: skill.name,
      label: skill.name,
      disabled: false,
      ...(skill.description === '' ? {} : { title: skill.description }),
      selected: chosen.has(skill.name),
      checkbox: true,
      onSelect: () => { onChange(toggle(selected, skill.name)) },
    }))
    // A name the deployment no longer serves is kept in the list, marked and
    // disabled: it is still named by the card, and the operator has to be able
    // to see it (and to drop it) instead of finding a choice that vanished.
    for (const name of missing) {
      rows.push({
        key: `missing:${name}`,
        label: `${name}${t('exec.skills.unknown')}`,
        disabled: false,
        selected: true,
        checkbox: true,
        onSelect: () => { onChange(toggle(selected, name)) },
      })
    }
    return rows
  }, [skills, selected, missing, chosen, onChange])
  const label = selected.length === 0
    ? t('exec.skills.none')
    : t('exec.skills.selected', { count: String(selected.length) })
  const empty = skills !== undefined && skills.length === 0 && missing.length === 0
  return (
    <div className={css.field} data-dsh-part="card-skills">
      <span className={css.fieldLabel}>{t('exec.skills')}</span>
      <ActionMenu
        label={t('exec.skills')}
        items={items}
        disabled={pending || items.length === 0}
        closeOnSelect={false}
        trigger={<span className={css.fieldLabel}>{label}</span>}
        triggerClassName={css.select}
        triggerTitle={t('exec.skills.hint')}
      />
      <p className={css.detailMeta} title={t('exec.skills.hint')}>
        {empty ? t('exec.skills.empty') : t('exec.skills.hintShort')}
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
