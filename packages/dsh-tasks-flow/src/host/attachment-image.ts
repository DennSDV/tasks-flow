/**
 * Image container inspection for the board's OWN attachment storage.
 *
 * The board stores the bytes of a card's images itself (see
 * `src/host/attachment-store.ts`), so it also owns the question "what IS this
 * image?". The answer is read from the container header: the format, and the
 * intrinsic pixel size. No raster is decoded here — the board needs the type
 * and the size, not the pixels — so the check stays cheap and dependency-free.
 *
 * The inspection is a CONTAINER check, not a decode: it proves that the bytes
 * carry a well-formed header of one of the four accepted formats and that the
 * file is not truncated at its end. A file that passes this check and still
 * fails to decode is refused later, by the host, when the image enters a
 * model request — the board never claims more than it proved.
 *
 * The module is pure (no cordis, no filesystem), so both the storage and its
 * tests can use it without a runtime.
 */

/** The raster formats the board's image path accepts. */
export type InspectableImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** What one image's container says about it. */
export interface ImageContainerInfo {
  /** The format the container declares. */
  mediaType: InspectableImageMediaType
  /** Intrinsic pixel width; always positive. */
  width: number
  /** Intrinsic pixel height; always positive. */
  height: number
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[offset + index] !== signature[index]) return false
  }
  return true
}

function matchesAscii(bytes: Uint8Array, text: string, offset: number): boolean {
  if (bytes.length < offset + text.length) return false
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false
  }
  return true
}

function readUInt16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1]
}

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function readUInt24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16)
}

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) >>> 0) + (bytes[offset + 1] << 16) + (bytes[offset + 2] << 8) + bytes[offset + 3]
}

/**
 * Inspect one PNG container.
 *
 * The IHDR chunk is the first chunk of every PNG and carries the intrinsic
 * size; the file is complete when it ends with the IEND chunk.
 */
function inspectPng(bytes: Uint8Array): ImageContainerInfo | undefined {
  if (!startsWith(bytes, PNG_SIGNATURE)) return undefined
  if (!matchesAscii(bytes, 'IHDR', 12)) return undefined
  if (bytes.length < 24) return undefined
  const width = readUInt32BE(bytes, 16)
  const height = readUInt32BE(bytes, 20)
  if (width <= 0 || height <= 0) return undefined
  // The IEND chunk is the last one: its type sits four bytes before the end.
  if (bytes.length < 12 || !matchesAscii(bytes, 'IEND', bytes.length - 8)) return undefined
  return { mediaType: 'image/png', width, height }
}

/**
 * Inspect one GIF container.
 *
 * The logical screen descriptor carries the intrinsic size; the file is
 * complete when it ends with the trailer byte.
 */
function inspectGif(bytes: Uint8Array): ImageContainerInfo | undefined {
  if (!matchesAscii(bytes, 'GIF87a', 0) && !matchesAscii(bytes, 'GIF89a', 0)) return undefined
  if (bytes.length < 11) return undefined
  const width = readUInt16LE(bytes, 6)
  const height = readUInt16LE(bytes, 8)
  if (width <= 0 || height <= 0) return undefined
  if (bytes[bytes.length - 1] !== 0x3b) return undefined
  return { mediaType: 'image/gif', width, height }
}

/**
 * Inspect one JPEG container.
 *
 * The size lives in the first frame header (a SOF marker); the markers before
 * it carry no raster, so the scan walks them one by one. A file whose scan
 * data starts before any frame header carries no size and is refused.
 */
function inspectJpeg(bytes: Uint8Array): ImageContainerInfo | undefined {
  if (!startsWith(bytes, [0xff, 0xd8])) return undefined
  let offset = 2
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return undefined
    // Fill bytes: a marker may be preceded by any number of 0xFF bytes.
    let markerOffset = offset
    while (markerOffset < bytes.length && bytes[markerOffset] === 0xff) markerOffset += 1
    if (markerOffset >= bytes.length) return undefined
    const marker = bytes[markerOffset]
    offset = markerOffset + 1
    // Standalone markers carry no payload.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (marker === 0xd9) return undefined
    // The start of the scan: no frame header precedes it, so no size.
    if (marker === 0xda) return undefined
    if (offset + 1 >= bytes.length) return undefined
    const segmentLength = readUInt16BE(bytes, offset)
    if (segmentLength < 2) return undefined
    const isFrameHeader = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrameHeader) {
      if (offset + 7 > bytes.length) return undefined
      const height = readUInt16BE(bytes, offset + 3)
      const width = readUInt16BE(bytes, offset + 5)
      if (width <= 0 || height <= 0) return undefined
      return { mediaType: 'image/jpeg', width, height }
    }
    offset += segmentLength
  }
  return undefined
}

/**
 * Inspect one WebP container.
 *
 * The size is carried by the first chunk: VP8X states the canvas size, VP8
 * states the frame size of a lossy image, VP8L states the size of a lossless
 * one.
 */
function inspectWebp(bytes: Uint8Array): ImageContainerInfo | undefined {
  if (!matchesAscii(bytes, 'RIFF', 0) || !matchesAscii(bytes, 'WEBP', 8)) return undefined
  if (bytes.length < 16) return undefined
  if (matchesAscii(bytes, 'VP8X', 12)) {
    if (bytes.length < 30) return undefined
    const width = readUInt24LE(bytes, 24) + 1
    const height = readUInt24LE(bytes, 27) + 1
    if (width <= 0 || height <= 0) return undefined
    return { mediaType: 'image/webp', width, height }
  }
  if (matchesAscii(bytes, 'VP8 ', 12)) {
    if (bytes.length < 30) return undefined
    // The frame tag precedes the size: three bytes of tag, then the sync code.
    if (!startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) return undefined
    const width = readUInt16LE(bytes, 26) & 0x3fff
    const height = readUInt16LE(bytes, 28) & 0x3fff
    if (width <= 0 || height <= 0) return undefined
    return { mediaType: 'image/webp', width, height }
  }
  if (matchesAscii(bytes, 'VP8L', 12)) {
    if (bytes.length < 25) return undefined
    if (bytes[20] !== 0x2f) return undefined
    const first = bytes[21]
    const second = bytes[22]
    const third = bytes[23]
    const fourth = bytes[24]
    const width = (first | ((second & 0x3f) << 8)) + 1
    const height = ((second >> 6) | (third << 2) | ((fourth & 0x0f) << 10)) + 1
    if (width <= 0 || height <= 0) return undefined
    return { mediaType: 'image/webp', width, height }
  }
  return undefined
}

/**
 * Read the format and the intrinsic size of one image out of its container.
 *
 * A byte string that carries no accepted container — or a container that is
 * truncated — answers undefined: the caller refuses it rather than recording
 * a size it did not read.
 * @param bytes - the exact bytes of the stored image.
 * @returns the container facts, or undefined when the bytes carry no readable image.
 */
export function inspectImageContainer(bytes: Uint8Array): ImageContainerInfo | undefined {
  return inspectPng(bytes) ?? inspectJpeg(bytes) ?? inspectWebp(bytes) ?? inspectGif(bytes)
}
