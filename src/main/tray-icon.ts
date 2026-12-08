import { deflateSync } from 'node:zlib'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i]!
    crc = (CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)) >>> 0
  }
  return (crc ^ 0xffffffff) >>> 0
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)

  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const l2 = (bx - ax) * (bx - ax) + (by - ay) * (by - ay)
  if (l2 === 0) return (px - ax) * (px - ax) + (py - ay) * (py - ay)
  let t = ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2
  t = Math.max(0, Math.min(1, t))
  const projX = ax + t * (bx - ax)
  const projY = ay + t * (by - ay)
  return (px - projX) * (px - projX) + (py - projY) * (py - projY)
}

/**
 * Generates a crisp 32x32 RGBA PNG buffer for the Windows System Tray & App Icon:
 * Ocean Glass #007AFF rounded square with a smooth anti-aliased white checkmark.
 */
export function createOceanTrayPngBuffer(size: number = 32): Buffer {
  const stride = size * 4 + 1
  const raw = Buffer.alloc(stride * size)
  const radius = size * 0.24
  const pad = 2

  for (let y = 0; y < size; y++) {
    const rowOffset = y * stride
    raw[rowOffset] = 0 // PNG filter type 0 (None)

    for (let x = 0; x < size; x++) {
      const pxOffset = rowOffset + 1 + x * 4
      const cx = x + 0.5
      const cy = y + 0.5

      // Signed distance to rounded rectangle [pad, size - pad]
      const half = size / 2 - pad
      const dx = Math.max(Math.abs(cx - size / 2) - (half - radius), 0)
      const dy = Math.max(Math.abs(cy - size / 2) - (half - radius), 0)
      const distRect = Math.sqrt(dx * dx + dy * dy) - radius

      if (distRect > 0.75) {
        raw[pxOffset] = 0
        raw[pxOffset + 1] = 0
        raw[pxOffset + 2] = 0
        raw[pxOffset + 3] = 0
        continue
      }

      const bgAlpha = Math.max(0, Math.min(1, 0.5 - distRect))

      // Subtle vertical Ocean gradient (#1A8CFF -> #007AFF)
      const tGrad = y / Math.max(1, size - 1)
      let r = Math.round(26 * (1 - tGrad) + 0 * tGrad)
      let g = Math.round(140 * (1 - tGrad) + 122 * tGrad)
      let b = 255

      // White checkmark segments: (9.5, 16.5) -> (14.2, 21.2) -> (23.0, 11.5) scaled to `size`
      const s = size / 32
      const d1 = pointToSegmentDistSq(cx, cy, 9.5 * s, 16.5 * s, 14.0 * s, 21.0 * s)
      const d2 = pointToSegmentDistSq(cx, cy, 14.0 * s, 21.0 * s, 22.8 * s, 11.5 * s)
      const checkDist = Math.sqrt(Math.min(d1, d2))
      const strokeRadius = 1.65 * s

      if (checkDist < strokeRadius + 0.6) {
        const checkBlend = Math.max(0, Math.min(1, strokeRadius + 0.5 - checkDist))
        r = Math.round(r * (1 - checkBlend) + 255 * checkBlend)
        g = Math.round(g * (1 - checkBlend) + 255 * checkBlend)
        b = Math.round(b * (1 - checkBlend) + 255 * checkBlend)
      }

      raw[pxOffset] = r
      raw[pxOffset + 1] = g
      raw[pxOffset + 2] = b
      raw[pxOffset + 3] = Math.round(bgAlpha * 255)
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // 8-bit depth
  ihdr[9] = 6 // RGBA color type
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const compressed = deflateSync(raw)

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0))
  ])
}
