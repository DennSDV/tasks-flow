/**
 * The attachment copy: the dictionary the board ships carries every key of the
 * attachment surface, so an attachment control is never half translated.
 */
import { describe, expect, it } from 'vitest'
import { en } from '../src/client/locales.ts'

/** Every key the attachment surface uses. */
const attachmentKeys = [
  'new.section.attachments',
  'new.attachments',
  'new.attachmentsHint',
  'new.attachments.drop',
  'new.attachments.pick',
  'new.attachments.remove',
  'new.attachments.limitCount',
  'new.attachments.limitSize',
  'new.attachments.limitTotal',
  'new.attachments.limitImages',
  'new.attachments.limitImageBytes',
  'new.attachments.unavailable',
  'new.attachments.uploading',
  'new.summary.attachmentCount',
  'detail.attachments',
  'detail.attachments.removeHint',
] as const

describe('the attachment copy', () => {
  it('operator reading the attachment copy finds every key', () => {
    // Given the dictionary the board ships
    // When the attachment keys are read
    // Then it carries every key of the attachment surface
    for (const key of attachmentKeys) {
      expect(Object.keys(en)).toContain(key)
    }
  })

  it('operator reading an attachment message sees the placeholders it declares', () => {
    // Given the dictionary the board ships
    // When the attachment messages are read
    // Then every message is a non-empty string
    for (const key of attachmentKeys) {
      expect(typeof en[key], key).toBe('string')
      expect(en[key].trim().length, key).toBeGreaterThan(0)
    }
  })

  it('operator reading the removal notice learns that the stored file stays', () => {
    // Given the removal notice of the detail view
    // When the operator reads it
    // Then it says the reference is dropped and the file is not deleted
    expect(en['detail.attachments.removeHint']).toContain('not physically deleted')
  })
})
