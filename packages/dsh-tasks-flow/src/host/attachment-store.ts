/**
 * The board's OWN attachment storage.
 *
 * The bytes of a card's attachments live in this store, under
 * `$DSH_HOME/tasks-flow/attachments/`. They do NOT live in the deployment's
 * official attachment storage (`$DSH_HOME/attachments`), because that bucket
 * is shared with every other board and every other plugin of the same Host:
 * two independent products must not keep their files in one place, and one
 * board's card must never be able to name an object of the other board's
 * space.
 *
 * The store is content-addressed. An object is named by the sha256 digest of
 * its exact bytes, and the board's own namespace is part of that name:
 * `tasks-flow:v1:<kind>:sha256:<digest>`. A reference that does not carry
 * this namespace is not ours — it is refused at the wire gate and dropped at
 * the ledger gate, so a card can never claim an object of another board.
 *
 * The objects are immutable: a second upload of the same bytes lands on the
 * same path, and the write is published by an atomic rename, so a reader
 * never sees half an object.
 *
 * The store owns its own validation: an image is accepted when its container
 * header says which format it is and how large it is (see
 * `src/host/attachment-image.ts`), a file is accepted byte for byte. The
 * deployment's own image policy, when it publishes one, can only LOWER the
 * caps this store enforces.
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  FileAttachmentRef,
  ImageAttachmentRef,
  ImageMediaType,
  StoredImageAttachment,
} from '@deepseek-ai/dsh-attachment/types'
import {
  canonicalAttachmentName,
  isOwnedAttachmentId,
  ownedAttachmentId,
  parseOwnedAttachmentId,
  TASK_ATTACHMENT_IMAGE_MEDIA_TYPES,
  TASK_ATTACHMENT_LIMIT,
  TASK_ATTACHMENT_MAX_BYTES,
  TASK_ATTACHMENT_ID_NAMESPACE,
  TASK_ATTACHMENT_ID_PREFIX,
  TASK_ATTACHMENT_TOTAL_MAX_BYTES,
  type TaskAttachmentKind,
} from '../core/attachment.ts'
import { dshHome } from '../dsh-home.ts'
import { inspectImageContainer } from './attachment-image.ts'
import { TasksFlowAttachmentError, type TasksFlowAttachmentStore } from './attachments.ts'

export { isOwnedAttachmentId, ownedAttachmentId, parseOwnedAttachmentId, TASK_ATTACHMENT_ID_NAMESPACE, TASK_ATTACHMENT_ID_PREFIX }

/** Maximum intrinsic pixels one stored image may carry. */
export const OWN_MAX_IMAGE_PIXELS = 64_000_000

/** Maximum intrinsic width and height one stored image may carry. */
export const OWN_MAX_IMAGE_DIMENSION = 65_535

/** The image caps of this board, before the deployment's policy lowers them. */
export interface OwnedImageLimits {
  /** Maximum encoded bytes of one stored image. */
  maxImageBytes: number
  /** Maximum number of images one card may carry. */
  maxImagesPerMessage: number
  /** Maximum aggregate bytes of the images of one card. */
  maxMessageImageBytes: number
  /** Maximum intrinsic pixels of one stored image. */
  maxImagePixels: number
  /** Maximum intrinsic width and height of one stored image. */
  maxImageDimension: number
  /** The media types the image path accepts. */
  mediaTypes: readonly string[]
}

/** The image caps this board enforces on its own. */
export const OWN_IMAGE_LIMITS: OwnedImageLimits = {
  maxImageBytes: TASK_ATTACHMENT_MAX_BYTES,
  maxImagesPerMessage: TASK_ATTACHMENT_LIMIT,
  maxMessageImageBytes: TASK_ATTACHMENT_TOTAL_MAX_BYTES,
  maxImagePixels: OWN_MAX_IMAGE_PIXELS,
  maxImageDimension: OWN_MAX_IMAGE_DIMENSION,
  mediaTypes: TASK_ATTACHMENT_IMAGE_MEDIA_TYPES,
}

/** The parts of a storage identifier this board mints. */
export interface OwnedAttachmentId {
  /** Whether the object is an image or a file. */
  kind: TaskAttachmentKind
  /** Lowercase hex sha256 digest of the exact stored bytes. */
  sha256: string
}

const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu

/**
 * The leaf name one object is stored under.
 *
 * The ledger keeps the CANONICAL name of an attachment (single line, no path
 * part); the filesystem needs a name it accepts on every supported host. The
 * transformation is idempotent on its own output, so the path of a stored
 * object can be derived from the name the ledger holds — the read path and the
 * write path can never disagree.
 * @param value - the canonical display name.
 * @returns the leaf name safe to store.
 */
export function storageLeafName(value: unknown): string {
  const canonical = canonicalAttachmentName(value)
  let leaf = canonical.replace(/[<>:""|?*]/g, '_')
  if (leaf === '' || leaf === '.' || leaf === '..') leaf = 'attachment'
  const stem = leaf.split('.')[0] ?? leaf
  if (WINDOWS_DEVICE_NAME.test(stem)) leaf = `_${leaf}`
  // A name that ends with a dot or a space is refused by Windows: it is
  // completed with an underscore rather than trimmed, because trimming would
  // change the name the ledger holds.
  if (/[. ]$/u.test(leaf)) leaf += '_'
  const prefix = utf8Prefix(leaf, 255)
  return /[. ]$/u.test(prefix) ? `${prefix}_` : prefix
}

/**
 * The longest prefix of a string that fits a byte budget without splitting a
 * character.
 * @param value - the string to shorten.
 * @param maxBytes - the byte budget.
 * @returns the shortened string.
 */
function utf8Prefix(value: string, maxBytes: number): string {
  let bytes = 0
  let prefix = ''
  for (const character of Buffer.from(value).toString('utf8')) {
    const size = Buffer.byteLength(character)
    if (bytes + size > maxBytes) break
    prefix += character
    bytes += size
  }
  return prefix === '' ? 'attachment' : prefix
}

/**
 * Lower the board's image caps with the deployment's own policy.
 *
 * The deployment may publish stricter caps than the board's; its policy can
 * only lower them, never raise them.
 * @param limits - the board's own caps.
 * @param deployment - the deployment's published caps, when it publishes any.
 * @returns the caps the store enforces.
 */
export function mergeImageLimits(limits: OwnedImageLimits, deployment: Partial<OwnedImageLimits> | undefined): OwnedImageLimits {
  if (deployment === undefined) return limits
  const lower = (own: number, other: number | undefined): number =>
    typeof other === 'number' && Number.isFinite(other) && other > 0 ? Math.min(own, other) : own
  return {
    maxImageBytes: lower(limits.maxImageBytes, deployment.maxImageBytes),
    maxImagesPerMessage: lower(limits.maxImagesPerMessage, deployment.maxImagesPerMessage),
    maxMessageImageBytes: lower(limits.maxMessageImageBytes, deployment.maxMessageImageBytes),
    maxImagePixels: lower(limits.maxImagePixels, deployment.maxImagePixels),
    maxImageDimension: lower(limits.maxImageDimension, deployment.maxImageDimension),
    mediaTypes: limits.mediaTypes,
  }
}

/** How the store is built. */
export interface OwnedAttachmentStoreOptions {
  /** The absolute root of the store; defaults to `$DSH_HOME/tasks-flow/attachments`. */
  root?: string
  /**
   * The deployment's own image policy, read live so a policy that appears (or
   * tightens) after the mount is honoured. It can only lower the caps.
   */
  deploymentLimits?: () => Partial<OwnedImageLimits> | undefined
}

/**
 * The board's own durable attachment storage.
 *
 * The board keeps the METADATA of an attachment in its ledger and the BYTES
 * here, under its own namespace and its own root directory.
 */
export class OwnedAttachmentStore implements TasksFlowAttachmentStore {
  /** The absolute root of this store. */
  readonly root: string

  constructor(private readonly options: OwnedAttachmentStoreOptions = {}) {
    this.root = options.root ?? join(dshHome(), 'tasks-flow', 'attachments')
  }

  /** The image caps in force right now. */
  get imageLimits(): OwnedImageLimits {
    return mergeImageLimits(OWN_IMAGE_LIMITS, this.options.deploymentLimits?.())
  }

  /**
   * Validate one image without persisting it.
   *
   * The declared media type must match the container, and the container must
   * state a pixel size inside the caps.
   */
  async validateImage(input: { data: Uint8Array; mediaType: string; name?: string }): Promise<void> {
    const info = inspectImageContainer(input.data)
    if (info === undefined) {
      throw new TasksFlowAttachmentError('invalid-image', 'the attachment is not a readable image')
    }
    if (info.mediaType !== input.mediaType.toLowerCase()) {
      throw new TasksFlowAttachmentError('unsupported-type', 'the attachment is not an accepted image type')
    }
    this.assertImageWithinLimits(info.width, info.height, input.data.byteLength)
  }

  /**
   * Commit one image and describe it with host-computed metadata.
   *
   * The bytes are stored verbatim: the board keeps what the user uploaded, and
   * the digest the ledger records is the digest of exactly those bytes.
   */
  async saveImage(input: { data: Uint8Array; mediaType: string; name?: string }): Promise<ImageAttachmentRef> {
    const info = inspectImageContainer(input.data)
    if (info === undefined) {
      throw new TasksFlowAttachmentError('invalid-image', 'the attachment is not a readable image')
    }
    if (info.mediaType !== input.mediaType.toLowerCase()) {
      throw new TasksFlowAttachmentError('unsupported-type', 'the attachment is not an accepted image type')
    }
    this.assertImageWithinLimits(info.width, info.height, input.data.byteLength)
    const digest = createHash('sha256').update(input.data).digest('hex')
    const path = this.imagePath(digest)
    await this.publish(path, input.data)
    return {
      attachmentId: ownedAttachmentId('image', digest) as ImageAttachmentRef['attachmentId'],
      mediaType: info.mediaType as ImageMediaType,
      bytes: input.data.byteLength,
      width: info.width,
      height: info.height,
      ...(input.name === undefined ? {} : { name: storageLeafName(input.name) }),
    }
  }

  /**
   * Read one stored image back and verify that the bytes still match the
   * reference.
   */
  async readImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment> {
    const parsed = parseOwnedAttachmentId(ref.attachmentId)
    if (parsed === undefined || parsed.kind !== 'image') {
      throw new TasksFlowAttachmentError('not-found', 'the attachment is not in the storage')
    }
    const path = this.imagePath(parsed.sha256)
    let data: Uint8Array
    try {
      data = new Uint8Array(await readFile(path))
    } catch (error) {
      throw new TasksFlowAttachmentError('not-found', 'the attachment is not in the storage', { cause: error })
    }
    signal?.throwIfAborted()
    const digest = createHash('sha256').update(data).digest('hex')
    if (digest !== parsed.sha256) {
      throw new TasksFlowAttachmentError('unreadable', 'the stored attachment could not be read back')
    }
    const info = inspectImageContainer(data)
    if (info === undefined) {
      throw new TasksFlowAttachmentError('unreadable', 'the stored attachment could not be read back')
    }
    return {
      ref: {
        attachmentId: ref.attachmentId,
        mediaType: info.mediaType as ImageMediaType,
        bytes: data.byteLength,
        width: info.width,
        height: info.height,
        ...(ref.name === undefined ? {} : { name: ref.name }),
      },
      data,
    }
  }

  /**
   * Commit one file byte for byte, from bounded chunks.
   *
   * The digest is computed over the bytes that actually went in, so the
   * identifier the board records names exactly the stored object.
   */
  async saveFileStream(input: { data: AsyncIterable<Uint8Array>; signal?: AbortSignal; name?: string }): Promise<FileAttachmentRef> {
    const leaf = storageLeafName(input.name)
    const temporary = this.temporaryPath('files')
    const hash = createHash('sha256')
    let bytes = 0
    await mkdir(join(this.root, 'files'), { recursive: true })
    const stream = createWriteStream(temporary)
    try {
      for await (const chunk of input.data) {
        input.signal?.throwIfAborted()
        hash.update(chunk)
        bytes += chunk.byteLength
        if (!stream.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            stream.once('drain', resolve)
            stream.once('error', reject)
          })
        }
      }
      await new Promise<void>((resolve, reject) => {
        stream.end(() => resolve())
        stream.once('error', reject)
      })
    } catch (error) {
      stream.destroy()
      await rm(temporary, { force: true })
      throw new TasksFlowAttachmentError('storage-unavailable', 'the attachment storage refused the write', { cause: error })
    }
    input.signal?.throwIfAborted()
    const digest = hash.digest('hex')
    const path = this.filePath(digest, leaf)
    try {
      await mkdir(join(this.root, 'files', digest.slice(0, 2), digest), { recursive: true })
      await rename(temporary, path)
    } catch (error) {
      await rm(temporary, { force: true })
      throw new TasksFlowAttachmentError('storage-unavailable', 'the attachment storage refused the write', { cause: error })
    }
    return {
      attachmentId: ownedAttachmentId('file', digest) as FileAttachmentRef['attachmentId'],
      name: leaf,
      bytes,
    }
  }

  /**
   * Read one stored file back as bounded chunks and verify its digest.
   */
  readFileStream(ref: FileAttachmentRef, signal?: AbortSignal): AsyncIterable<Uint8Array> {
    const parsed = parseOwnedAttachmentId(ref.attachmentId)
    if (parsed === undefined || parsed.kind !== 'file') {
      throw new TasksFlowAttachmentError('not-found', 'the attachment is not in the storage')
    }
    const path = this.filePath(parsed.sha256, storageLeafName(ref.name))
    const hash = createHash('sha256')
    let bytes = 0
    const source = createReadStream(path, { highWaterMark: 1 << 16 })
    return (async function* (): AsyncGenerator<Uint8Array> {
      try {
        for await (const chunk of source) {
          signal?.throwIfAborted()
          const data = chunk as Buffer
          hash.update(data)
          bytes += data.byteLength
          yield new Uint8Array(data)
        }
      } catch (error) {
        if (error instanceof TasksFlowAttachmentError) throw error
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          throw new TasksFlowAttachmentError('not-found', 'the attachment is not in the storage', { cause: error })
        }
        throw new TasksFlowAttachmentError('unreadable', 'the stored attachment could not be read back', { cause: error })
      } finally {
        source.destroy()
      }
      signal?.throwIfAborted()
      if (bytes !== ref.bytes || hash.digest('hex') !== parsed.sha256) {
        throw new TasksFlowAttachmentError('unreadable', 'the stored attachment could not be read back')
      }
    })()
  }

  /**
   * The absolute host path of one stored file.
   *
   * The path is what an execution prompt hands to the model, so it must be the
   * path of the object the board stored, not a guess.
   */
  fileHostPath(ref: FileAttachmentRef): string | undefined {
    const parsed = parseOwnedAttachmentId(ref.attachmentId)
    if (parsed === undefined || parsed.kind !== 'file') return undefined
    return this.filePath(parsed.sha256, storageLeafName(ref.name))
  }

  /** The path of one stored image. */
  private imagePath(digest: string): string {
    return join(this.root, 'images', digest.slice(0, 2), digest)
  }

  /** The path of one stored file. */
  private filePath(digest: string, leaf: string): string {
    return join(this.root, 'files', digest.slice(0, 2), digest, leaf)
  }

  /** A temporary path inside the store, used to publish an object atomically. */
  private temporaryPath(kind: 'files' | 'images'): string {
    return join(this.root, kind, `.tmp-${randomUUID()}`)
  }

  /**
   * Publish one immutable object: the bytes are written beside their final
   * path and renamed onto it, so a reader never sees a half-written object.
   */
  private async publish(path: string, data: Uint8Array): Promise<void> {
    const temporary = this.temporaryPath('images')
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(temporary, data)
      await rename(temporary, path)
    } catch (error) {
      await rm(temporary, { force: true })
      throw new TasksFlowAttachmentError('storage-unavailable', 'the attachment storage refused the write', { cause: error })
    }
  }

  /** Refuse an image that exceeds the caps in force. */
  private assertImageWithinLimits(width: number, height: number, bytes: number): void {
    const limits = this.imageLimits
    if (bytes > limits.maxImageBytes) {
      throw new TasksFlowAttachmentError('too-large', `the image exceeds the ${limits.maxImageBytes} byte limit`)
    }
    if (width > limits.maxImageDimension || height > limits.maxImageDimension) {
      throw new TasksFlowAttachmentError('too-large', `the image exceeds the ${limits.maxImageDimension} pixel side limit`)
    }
    if (width * height > limits.maxImagePixels) {
      throw new TasksFlowAttachmentError('too-large', `the image exceeds the ${limits.maxImagePixels} pixel limit`)
    }
  }
}

/**
 * Read the image caps the deployment publishes, when it publishes any.
 *
 * The deployment's official attachment storage is read for its POLICY only:
 * the board writes nothing into it, and the caps it publishes can only lower
 * the board's own.
 * @param store - the deployment's attachment storage, when it has one.
 * @returns the published caps, or undefined when the deployment publishes none.
 */
export function deploymentImageLimits(store: unknown): Partial<OwnedImageLimits> | undefined {
  if (store === null || typeof store !== 'object') return undefined
  const limits = (store as { imageLimits?: unknown }).imageLimits
  if (limits === null || typeof limits !== 'object') return undefined
  const published = limits as Partial<OwnedImageLimits>
  const result: Partial<OwnedImageLimits> = {}
  if (typeof published.maxImageBytes === 'number') result.maxImageBytes = published.maxImageBytes
  if (typeof published.maxImagesPerMessage === 'number') result.maxImagesPerMessage = published.maxImagesPerMessage
  if (typeof published.maxMessageImageBytes === 'number') result.maxMessageImageBytes = published.maxMessageImageBytes
  if (typeof published.maxImagePixels === 'number') result.maxImagePixels = published.maxImagePixels
  if (typeof published.maxImageDimension === 'number') result.maxImageDimension = published.maxImageDimension
  return Object.keys(result).length === 0 ? undefined : result
}

/** The media types the board's image path accepts, as the SDK spells them. */
export const OWN_IMAGE_MEDIA_TYPES: readonly ImageMediaType[] = TASK_ATTACHMENT_IMAGE_MEDIA_TYPES as unknown as readonly ImageMediaType[]
