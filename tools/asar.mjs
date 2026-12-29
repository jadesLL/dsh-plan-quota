// Minimal Electron ASAR reader: list / extract entries.
import fs from 'node:fs'

export function readAsar(asarPath) {
  const fd = fs.openSync(asarPath, 'r')
  const head = Buffer.alloc(16)
  fs.readSync(fd, head, 0, 16, 0)
  const headerSize = head.readUInt32LE(12)
  const headerBuf = Buffer.alloc(headerSize)
  fs.readSync(fd, headerBuf, 0, headerSize, 16)
  const header = JSON.parse(headerBuf.toString('utf8'))
  // 头 JSON 之后按 4 字节对齐才开始文件数据（Chromium Pickle 的 padding）。
  // 少了这一步会整体错位 2 字节：每个文件的开头混进上一个文件的尾巴、结尾丢两个字节，
  // 而且静默——文本仍能 grep，只是首尾各错一点（2026-09-26 实际踩到：解出来的
  // `disabled: tru` 差最后一个字符，client.js 也不是合法 UTF-8）。
  const dataStart = 16 + headerSize
  const baseOffset = (dataStart + 3) & ~3
  return { fd, header, baseOffset }
}

export function walk(node, prefix = '', out = []) {
  for (const [name, entry] of Object.entries(node.files ?? {})) {
    const p = prefix ? `${prefix}/${name}` : name
    if (entry.files) walk(entry, p, out)
    else out.push({ path: p, size: entry.size ?? 0, offset: entry.offset, unpacked: !!entry.unpacked })
  }
  return out
}

export function readEntry(asar, entry) {
  const buf = Buffer.alloc(entry.size)
  fs.readSync(asar.fd, buf, 0, entry.size, asar.baseOffset + Number(entry.offset))
  return buf
}

if (process.argv[1] && process.argv[1].endsWith('asar.mjs')) {
  const asarPath = process.argv[2]
  const filter = process.argv[3] ? new RegExp(process.argv[3], 'i') : null
  const asar = readAsar(asarPath)
  const all = walk(asar.header)
  const hits = filter ? all.filter((e) => filter.test(e.path)) : all
  console.log(`total entries: ${all.length}, matched: ${hits.length}`)
  for (const e of hits.slice(0, 4000)) console.log(`${String(e.size).padStart(9)}  ${e.path}`)
}
