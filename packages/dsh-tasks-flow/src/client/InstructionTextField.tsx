/**
 * An editable instruction paragraph of the settings card.
 *
 * The board's own instructions — the work report every card run ends with, the
 * launch context every card-pressed run ends with — are paragraphs, not values:
 * they say what the model is to do, in several lines of their own. The shared
 * ValueField cannot carry that — a single-line input folds the text into one
 * unreadable row — so this control is a text area over the same field contract,
 * with the shared card's own label and badge classes so it reads as a sibling
 * of the fields beside it.
 *
 * Writing follows the shared card's rule for typed text: the draft is staged
 * as the reader types and written once typing pauses, leaving the field writes
 * it at once, and Escape puts the stored value back.
 */
import type { KeyboardEvent } from 'react'
import type { FieldProps } from './PluginSettingsCard.tsx'
import css from './settings-card.module.css'
import settingsCss from './board-settings.module.css'

/** Props of an instruction field: the shared field contract plus the flush. */
export interface InstructionTextFieldProps extends FieldProps {
  /** Write every pending draft now: the field is left. */
  onCommit: () => void
  /** Drop every pending draft: the field is left with Escape. */
  onRevert: () => void
}

/**
 * Render an instruction as an editable text area.
 * @param props - the field contract and the flush actions.
 * @returns the field.
 */
export function InstructionTextField(props: InstructionTextFieldProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter belongs to the text, not to the form: the instruction is a
    // paragraph, so a newline is part of it. Escape is the way back to the
    // stored value.
    if (event.key !== 'Escape') return
    event.preventDefault()
    props.onRevert()
  }
  return (
    <div className={settingsCss.instructionField}>
      <div className={css.head}>
        <label className={css.label} htmlFor={props.id}>{props.label}</label>
        {props.overridden
          ? (
            <span className={css.badges}>
              <span className={css.badge}>{props.overriddenLabel}</span>
              <button
                type="button"
                className={css.reset}
                disabled={props.disabled}
                onClick={props.onReset}
              >
                {props.resetLabel}
              </button>
            </span>
          )
          : null}
      </div>
      <textarea
        id={props.id}
        className={settingsCss.instructionTextarea}
        rows={10}
        spellCheck={false}
        value={props.text}
        disabled={props.disabled}
        {...props.invalid ? { 'aria-invalid': true } : {}}
        onChange={(event) => { props.onEdit(event.target.value) }}
        onKeyDown={onKeyDown}
        onBlur={() => { props.onCommit() }}
      />
      <p className={props.invalid ? css.invalid : css.hint} title={props.hintTitle}>
        {props.invalid ? props.invalidLabel : props.hint}
      </p>
    </div>
  )
}
