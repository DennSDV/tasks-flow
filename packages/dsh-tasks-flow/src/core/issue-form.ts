/**
 * Issue-form vocabulary the card excerpt recognizes.
 *
 * Issue forms from an issue tracker write the same section headings and
 * empty-field placeholders on every issue.
 * The patterns are data about those forms, not UI copy, so they live in the
 * shared core rather than in a locale dictionary; the browser half imports them.
 *
 * The Chinese alternatives are deliberate: the issue forms of this family's
 * repositories are written in Chinese, and the excerpt has to recognize them
 * like the English ones. They are input data, not UI copy, so they stay.
 *
 * @module @local/dsh-tasks-flow/core/issue-form
 */

/** Section headings whose body is the issue's own summary (Chinese and English forms). */
export const SUMMARY_HEADING = /^(?:摘要|概要|概述|简介|描述|问题描述|问题|现象|summary|description|overview|problem|what happened)$/i

/** Values an issue form writes for an empty field (Chinese and English forms). */
export const EMPTY_FIELD = /^(?:_?no response_?|n\/a|none|无|暂无)$/i

/** A trailing colon (ASCII or full-width) after a heading. */
export const HEADING_COLON = /[:\uFF1A]\s*$/
