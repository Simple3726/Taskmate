import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createOceanTrayPngBuffer } from '../src/main/tray-icon.ts'

// Generates build/icon.ico (single 256x256 PNG-compressed image) for electron-builder.
const png = createOceanTrayPngBuffer(256)
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(1, 4) // image count

const entry = Buffer.alloc(16)
entry[0] = 0 // width 256
entry[1] = 0 // height 256
entry[2] = 0
entry[3] = 0
entry.writeUInt16LE(1, 4) // planes
entry.writeUInt16LE(32, 6) // bpp
entry.writeUInt32LE(png.length, 8)
entry.writeUInt32LE(header.length + entry.length, 12)

const buildDir = join(process.cwd(), 'build')
mkdirSync(buildDir, { recursive: true })
writeFileSync(join(buildDir, 'icon.ico'), Buffer.concat([header, entry, png]))
writeFileSync(join(buildDir, 'icon.png'), png)
console.log('Generated build/icon.ico and build/icon.png')
