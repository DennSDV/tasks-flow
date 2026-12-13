/**
 * The gate options of one run or of one new card.
 *
 * A gate says what a piece of work is judged by: a review, a test, a budget of
 * automatic fixes. The two places the board offers them read the same fields
 * and say the same words, so the fields live here: the run that answers an open
 * question (where they override the card for that one run) and the card a
 * question is escalated into (where they are the settings of that card).
 *
 * The values are the board's own: the modes of the test gate, the levels of the
 * review and the counter of automatic fixes. Nothing here decides whether a
 * card MAY have gates — that is the Host's rule, and the caller decides it
 * before it renders this block (a card whose kind never reaches the base
 * branch, or a card that runs in the operator's own checkout, has no gates to
 * offer).
 */
import type { ReviewLevel } from '../../core/review-level.ts'
import { REVIEW_LEVELS } from '../../core/review-level.ts'
import { DEFAULT_TEST_AUTO_FIX, TEST_AUTO_FIX_MAX, TEST_AUTO_FIX_MIN, type TestMode } from '../../core/test-gate.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import css from '../board.module.css'

/** The gate values a dialog edits. */
export interface QuestionGateValues {
  /** Whether the work is reviewed. */
  needReview: boolean
  /** The level of the review. */
  reviewLevel: ReviewLevel
  /** The mode of the test gate. */
  testMode: TestMode
  /** How many automatic fixes a red test may spend. */
  testAutoFix: number
}

/** The gate values a dialog starts with. */
export const DEFAULT_QUESTION_GATES: QuestionGateValues = {
  needReview: false,
  reviewLevel: 'manual',
  testMode: 'off',
  testAutoFix: DEFAULT_TEST_AUTO_FIX,
}

/** The gate fields of one dialog. */
export interface QuestionGateFieldsProps {
  /** The values the dialog holds. */
  gates: QuestionGateValues
  /** Apply a patch to the values. */
  onChange: (patch: Partial<QuestionGateValues>) => void
  /** The heading of the group. */
  title: string
  /** The one-line explanation under the group; omitted when there is none. */
  hint?: string
  /** Whether the controls refuse the pointer. */
  disabled?: boolean
}

/**
 * The gate fields of one dialog.
 * @param props - the values, the change callback and the copy.
 * @returns the gate group.
 */
export function QuestionGateFields({ gates, onChange, title, hint, disabled = false }: QuestionGateFieldsProps) {
  return (
    <div className={css.questionGateFields} data-run-question-gates="">
      <span className={css.fieldLabel}>{title}</span>
      <div className={css.gateRow}>
        <span className={css.gateLabel}>{t('detail.gates.testMode')}</span>
        <select
          className={css.schedulePreset}
          value={gates.testMode}
          disabled={disabled}
          aria-label={t('detail.gates.testMode')}
          onChange={event => { onChange({ testMode: event.target.value as TestMode }) }}
        >
          <option value="off">{t('detail.gates.testMode.off')}</option>
          <option value="manual">{t('detail.gates.testMode.manual')}</option>
          <option value="auto">{t('detail.gates.testMode.auto')}</option>
        </select>
        {gates.testMode === 'auto' && (
          <input
            className={css.input}
            type="number"
            min={TEST_AUTO_FIX_MIN}
            max={TEST_AUTO_FIX_MAX}
            step={1}
            value={gates.testAutoFix}
            disabled={disabled}
            aria-label={t('detail.gates.testAutoFix')}
            onChange={event => { onChange({ testAutoFix: Number(event.target.value) }) }}
          />
        )}
      </div>
      <div className={css.gateRow}>
        <label className={css.scheduleToggle} title={t('detail.gates.needReviewHint')}>
          <input
            type="checkbox"
            checked={gates.needReview}
            disabled={disabled}
            onChange={event => { onChange({ needReview: event.target.checked }) }}
          />
          <span>{t('detail.gates.needReview')}</span>
        </label>
        <select
          className={css.schedulePreset}
          value={gates.reviewLevel}
          disabled={disabled}
          aria-label={t('detail.gates.reviewLevel')}
          onChange={event => { onChange({ reviewLevel: event.target.value as ReviewLevel }) }}
        >
          {REVIEW_LEVELS.map(level => (
            <option key={level} value={level}>{t(`detail.gates.reviewLevel.${level}` as TasksFlowKey)}</option>
          ))}
        </select>
      </div>
      {hint !== undefined && <p className={css.detailMeta}>{hint}</p>}
    </div>
  )
}
