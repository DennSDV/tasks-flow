/**
 * The bilingual review of a parse (card #307).
 *
 * A parse answers with one proposed value per section, in the language of
 * the note the operator pasted and in English. The operator reviews them
 * section by section: a section that carries both wordings has its own
 * toggle, which shows the English wording and back to the wording of the
 * note, so one section can be read in English while the rest stays in the
 * language of the note. The badge on the toggle names the wording the click
 * leads to, not the one on screen. A section whose two wordings are the same
 * has no toggle: a control that would change nothing is not shown. The short
 * mode keeps only the sections that carry a field of the card and hides the
 * rest (risks, proposals, the definition of done, the operator's own
 * columns).
 *
 * Two buttons add the report to the card, and each one adds one version:
 * the English wording or the wording of the note. A report with no English
 * wording of its own offers only the wording it has. Neither of the
 * buttons touches the form before the operator presses one of them, and
 * neither of them resets a field the operator has already filled in.
 *
 * @module @local/dsh-tasks-flow/client/board/ParseReportView
 */
import type { ParseReportLanguage } from '../../core/parse-report.ts'
import { t } from '../locales.ts'
import { IconGlobe } from './icons.tsx'
import css from '../board.module.css'

/** One section of the report, as the operator sees it right now. */
export interface ParseReportSectionView {
  /** Identity of the section: the field or facet key. */
  key: string
  /** The label of the section, in the language it is shown in. */
  label: string
  /** Whether the section carries a field of the card. */
  required: boolean
  /** The language the section is shown in. */
  language: ParseReportLanguage
  /** The body of the section in that language. */
  text: string
  /** Whether the section carries a second wording that differs from this one. */
  translated: boolean
}

/** The props of the report review. */
export interface ParseReportViewProps {
  /** The sections the operator reviews, in the order the report reads. */
  sections: readonly ParseReportSectionView[]
  /** Whether the short mode keeps only the fields of the card. */
  short: boolean
  /** Whether each version was already added to the card. */
  applied: Readonly<Record<ParseReportLanguage, boolean>>
  /**
   * The code of the language of the note, shown on the toggle that goes back
   * to it. It is empty when the parse named no language: the toggle then
   * shows the globe alone rather than a code that would be a guess.
   */
  noteBadge: string
  /** Whether the report carries an English wording of its own. */
  english: boolean
  /** Turn the short mode on or off. */
  onToggleShort: () => void
  /** Edit the body of one section in one language. */
  onEdit: (key: string, language: ParseReportLanguage, text: string) => void
  /** Show the other wording of one section. */
  onToggleLanguage: (key: string) => void
  /** Add one version of the report to the card. */
  onApply: (language: ParseReportLanguage) => void
}

/**
 * The bilingual review of a parse.
 *
 * @param props - the sections on screen and the actions of the operator.
 * @returns the review block of the parse.
 */
export function ParseReportView(props: ParseReportViewProps): React.ReactElement {
  const { sections, short, applied, noteBadge, english, onToggleShort, onEdit, onToggleLanguage, onApply } = props
  return (
    <div className={css.aiAnalysis} data-report="block">
      <div className={css.aiReportHead}>
        <span className={css.fieldLabel}>{t('new.aiReport.title')}</span>
        <button
          type="button"
          className={css.ghostButton}
          data-report="shorten"
          aria-pressed={short}
          onClick={onToggleShort}
        >
          {short ? t('new.aiReport.expand') : t('new.aiReport.shorten')}
        </button>
      </div>
      <p className={css.fieldHint}>{t('new.aiReport.hint')}</p>
      {sections.map(section => (
        <div
          key={section.key}
          className={css.aiReportSection}
          data-report="section"
          data-key={section.key}
          data-label={section.label}
        >
          <div className={css.aiReportSectionHead}>
            <span className={css.aiReportSectionLabel}>{section.label}</span>
            {section.translated && (
              <button
                type="button"
                className={css.aiReportLangToggle}
                data-report="language"
                aria-label={section.language === 'en' ? t('new.aiReport.toggleNote') : t('new.aiReport.toggleEnglish')}
                title={section.language === 'en' ? t('new.aiReport.toggleNote') : t('new.aiReport.toggleEnglish')}
                onClick={() => { onToggleLanguage(section.key) }}
              >
                <IconGlobe size={13} />
                <span className={css.aiReportLangBadge}>{section.language === 'en' ? noteBadge : 'EN'}</span>
              </button>
            )}
          </div>
          <textarea
            className={css.input}
            rows={section.required ? 3 : 4}
            value={section.text}
            aria-label={section.label}
            spellCheck={false}
            onChange={event => { onEdit(section.key, section.language, event.target.value) }}
          />
        </div>
      ))}
      <div className={css.aiReportActions}>
        {english && (
          <button
            type="button"
            className={css.ghostButton}
            data-report="apply-english"
            onClick={() => { onApply('en') }}
          >
            {t('new.aiReport.applyEnglish')}
          </button>
        )}
        <button
          type="button"
          className={css.ghostButton}
          data-report="apply-note"
          onClick={() => { onApply('note') }}
        >
          {t('new.aiReport.applyNote')}
        </button>
      </div>
      {applied.note && <p className={css.aiAnalysisLine}>{t('new.aiReport.applied')}</p>}
      {applied.en && <p className={css.aiAnalysisLine}>{t('new.aiReport.appliedEnglish')}</p>}
    </div>
  )
}
