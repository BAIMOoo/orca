import { open } from 'node:fs/promises'

const STANDARD_MAGIC = 0xfd2fb528
const SKIPPABLE_MAGIC = 0x184d2a50
const DICTIONARY_ID_BYTES = [0, 1, 2, 4]

// Bun's Node zlib stream can accept EOF in the middle of a frame. Walk framing only.
export async function hasCompleteZstdFrames(path: string, signal: AbortSignal): Promise<boolean> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const header = Buffer.alloc(4)
    let offset = 0
    const readHeader = async (length: number): Promise<number> => {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(header, 0, length, offset)
      if (bytesRead !== length) {
        return -1
      }
      offset += bytesRead
      return header.readUIntLE(0, length)
    }

    do {
      const magic = await readHeader(4)
      if (magic >= SKIPPABLE_MAGIC && magic < SKIPPABLE_MAGIC + 16) {
        const length = await readHeader(4)
        if (length < 0) {
          return false
        }
        offset += length
        continue
      }
      if (magic !== STANDARD_MAGIC) {
        return false
      }
      const descriptor = await readHeader(1)
      if (descriptor < 0 || (descriptor & 0x08) !== 0) {
        return false
      }
      const singleSegment = (descriptor & 0x20) !== 0
      const contentSizeBytes = [singleSegment ? 1 : 0, 2, 4, 8][descriptor >>> 6]
      offset += Number(!singleSegment) + DICTIONARY_ID_BYTES[descriptor & 0x03] + contentSizeBytes
      let block: number
      do {
        block = await readHeader(3)
        const type = (block >>> 1) & 0x03
        if (block < 0 || type === 3) {
          return false
        }
        offset += type === 1 ? 1 : block >>> 3
      } while ((block & 1) === 0)
      if ((descriptor & 0x04) !== 0) {
        offset += 4
      }
    } while (offset < size)
    return offset === size
  } finally {
    await file.close()
  }
}
