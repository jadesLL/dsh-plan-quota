// Extract entries matching a regex from an asar into a destination directory.
import fs from 'node:fs'
import path from 'node:path'
import { readAsar, walk, readEntry } from './asar.mjs'

const [asarPath, pattern, dest, stripPrefix] = process.argv.slice(2)
const asar = readAsar(asarPath)
const re = new RegExp(pattern, 'i')
const hits = walk(asar.header).filter((e) => re.test(e.path))
let n = 0
for (const e of hits) {
  if (e.unpacked) continue
  const rel = stripPrefix && e.path.startsWith(stripPrefix) ? e.path.slice(stripPrefix.length) : e.path
  const out = path.join(dest, rel)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, readEntry(asar, e))
  n++
}
console.log(`extracted ${n} files to ${dest}`)
