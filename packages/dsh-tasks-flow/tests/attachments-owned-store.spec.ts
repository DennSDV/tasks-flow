/**
 * The board's OWN attachment storage: the bytes live under the board's own
 * root, the identifiers name the board's own namespace, and the deployment's
 * image policy can only lower the board's caps.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isOwnedAttachmentId } from '../src/core/attachment.ts'
import {
  deploymentImageLimits,
  mergeImageLimits,
  OwnedAttachmentStore,
  OWN_IMAGE_LIMITS,
  storageLeafName,
} from '../src/host/attachment-store.ts'

const roots: string[] = []

/** A fresh temporary storage root; it is removed after the case. */
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tasks-flow-store-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/**
 * A minimal PNG container: the signature, one IHDR chunk with the intrinsic
 * size, and the IEND chunk that closes the file.
 * @param width - the intrinsic width to declare.
 * @param height - the intrinsic height to declare.
 * @returns the container bytes.
 */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(45)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  bytes.set([8, 6, 0, 0, 0], 24)
  view.setUint32(29, 0)
  view.setUint32(33, 0)
  bytes.set([0x49, 0x45, 0x4e, 0x44], 37)
  view.setUint32(41, 0)
  return bytes
}

describe('the board own attachment storage', () => {
  it('operator storing an image gets an identifier of this board own space', async () => {
    // Given the board own storage
    const store = new OwnedAttachmentStore({ root: tempRoot() })
    // When an image is stored
    const ref = await store.saveImage({ data: png(800, 600), mediaType: 'image/png', name: 'shot.png' })
    // Then the identifier names this board's namespace
    expect(String(ref.attachmentId).startsWith('tasks-flow:v1:image:sha256:')).toBe(true)
    expect(isOwnedAttachmentId(String(ref.attachmentId))).toBe(true)
    // And the stored object is readable with the very same bytes
    const read = await store.readImage(ref)
    expect(Array.from(read.data)).toEqual(Array.from(png(800, 600)))
    expect(read.ref.width).toBe(800)
    expect(read.ref.height).toBe(600)
    expect(read.ref.mediaType).toBe('image/png')
  })

  it('operator storing an image keeps the bytes under the board own root', async () => {
    // Given the board own storage
    const root = tempRoot()
    const store = new OwnedAttachmentStore({ root })
    // When an image is stored
    const ref = await store.saveImage({ data: png(4, 2), mediaType: 'image/png' })
    // Then the object lies under the board's root, addressed by its digest
    const digest = String(ref.attachmentId).split(':').at(-1)
    expect(existsSync(join(root, 'images', digest!.slice(0, 2), digest!))).toBe(true)
  })

  it('operator storing a file gets the exact bytes back', async () => {
    // Given the board own storage
    const store = new OwnedAttachmentStore({ root: tempRoot() })
    // When a file is stored
    const ref = await store.saveFileStream({
      data: (async function* () { yield new Uint8Array([1, 2, 3]); yield new Uint8Array([4, 5]) })(),
      name: 'notes.txt',
    })
    // Then the identifier names this board's namespace
    expect(String(ref.attachmentId).startsWith('tasks-flow:v1:file:sha256:')).toBe(true)
    // And the bytes come back exactly as they went in
    const chunks: number[] = []
    for await (const chunk of store.readFileStream(ref)) chunks.push(...chunk)
    expect(chunks).toEqual([1, 2, 3, 4, 5])
    expect(ref.bytes).toBe(5)
  })

  it('operator running a card reads a stored file from the board own path', async () => {
    // Given the board own storage
    const store = new OwnedAttachmentStore({ root: tempRoot() })
    // When a file is stored
    const ref = await store.saveFileStream({
      data: (async function* () { yield new Uint8Array([7, 7, 7]) })(),
      name: 'notes.txt',
    })
    // Then the host path of the object exists and holds those bytes
    const path = store.fileHostPath(ref) ?? ''
    expect(existsSync(path)).toBe(true)
    expect(Array.from(readFileSync(path))).toEqual([7, 7, 7])
  })

  it('operator uploading an image whose type does not match its bytes is refused', async () => {
    // Given the board own storage
    const store = new OwnedAttachmentStore({ root: tempRoot() })
    // When a PNG is stored as a JPEG
    // Then the store refuses the mismatch
    await expect(store.saveImage({ data: png(4, 2), mediaType: 'image/jpeg' })).rejects.toThrow('not an accepted image type')
  })

  it('operator uploading bytes that carry no image is refused', async () => {
    // Given the board own storage
    const store = new OwnedAttachmentStore({ root: tempRoot() })
    // When plain bytes are stored as an image
    // Then the store refuses them
    await expect(store.saveImage({ data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' })).rejects.toThrow('not a readable image')
  })

  it('operator naming an object of another board space is refused', async () => {
    // Given the board own storage
    const store = new OwnedAttachmentStore({ root: tempRoot() })
    // When an identifier of another board's space is read
    const foreign = `task-board-sdv:v1:image:sha256:${'c3'.repeat(32)}`
    // Then the store does not serve it
    await expect(store.readImage({ attachmentId: foreign } as never)).rejects.toThrow('not in the storage')
    expect(store.fileHostPath({ attachmentId: foreign, name: 'a.txt', bytes: 1 } as never)).toBeUndefined()
  })

  it('operator storing an image the deployment policy lowers the cap for is refused', async () => {
    // Given a deployment whose image policy admits only a few bytes
    const store = new OwnedAttachmentStore({
      root: tempRoot(),
      deploymentLimits: () => ({ maxImageBytes: 4 }),
    })
    // When an image past that cap is stored
    // Then the store refuses it
    await expect(store.saveImage({ data: png(4, 2), mediaType: 'image/png' })).rejects.toThrow('byte limit')
  })

  it('operator with a deployment policy sees only lower caps take effect', () => {
    // Given a deployment policy that is stricter in one cap and laxer in another
    const merged = mergeImageLimits(OWN_IMAGE_LIMITS, { maxImageBytes: 1024, maxImagesPerMessage: 64 })
    // When the two are merged
    // Then the stricter cap wins and the laxer one does not raise the board's
    expect(merged.maxImageBytes).toBe(1024)
    expect(merged.maxImagesPerMessage).toBe(OWN_IMAGE_LIMITS.maxImagesPerMessage)
  })

  it('operator whose deployment tightens its policy sees the board follow it', () => {
    // Given a deployment whose published caps change after the storage was built
    let published: { maxImageBytes: number } | undefined = { maxImageBytes: 2048 }
    const store = new OwnedAttachmentStore({ root: tempRoot(), deploymentLimits: () => published })
    // When the board reads the policy
    expect(store.imageLimits.maxImageBytes).toBe(2048)
    // And the policy tightens
    published = { maxImageBytes: 512 }
    // Then the store follows it on the next read
    expect(store.imageLimits.maxImageBytes).toBe(512)
  })

  it('operator with a deployment that publishes no policy keeps the board own caps', () => {
    // Given a deployment storage without published caps
    // When the board reads its policy
    // Then nothing is lowered
    expect(deploymentImageLimits(undefined)).toBeUndefined()
    expect(deploymentImageLimits({})).toBeUndefined()
    expect(mergeImageLimits(OWN_IMAGE_LIMITS, deploymentImageLimits({ imageLimits: { maxImageBytes: 100 } }))).toEqual({
      ...OWN_IMAGE_LIMITS,
      maxImageBytes: 100,
    })
  })

  it('operator naming a file with a name the host filesystem refuses gets a safe leaf', () => {
    // Given names a Windows host would refuse
    // When the storage derives the leaf
    // Then every leaf is one the filesystem accepts
    expect(storageLeafName('notes.txt')).toBe('notes.txt')
    expect(storageLeafName('a<b>c:d"e|f?g*h.txt')).not.toMatch(/[<>:"|?*]/u)
    expect(storageLeafName('CON')).not.toMatch(/^con$/iu)
    expect(storageLeafName('trailing.')).not.toMatch(/[. ]$/u)
    expect(storageLeafName('trailing ')).not.toMatch(/[. ]$/u)
    expect(storageLeafName('')).toBe('attachment')
  })
})
