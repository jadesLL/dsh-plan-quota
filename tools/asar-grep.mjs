// Content search inside an asar archive.
// usage: node asar-grep.mjs <asar> <pathFilterRegex> <contentRegex> [maxSizeBytes]
import { readAsar, walk, readEntry } from './asar.mjs'

const [asarPath, pathRe, contentRe, maxSizeArg] = process.argv.slice(2)
const maxSize = Number(maxSizeArg ?? 4_000_000)
const asar = readAsar(asarPath)
const entries = walk(asar.header).filter(
  (e) =>
    !e.unpacked &&
    e.size > 0 &&
    e.size <= maxSize &&
    new RegExp(pathRe, 'i').test(e.path) &&
    /\.(js|mjs|cjs|ts|tsx|json|md|yml|yaml|css)$/i.test(e.path),
)
const re = new RegExp(contentRe, 'i')
let files = 0
let lines = 0
for (const e of entries) {
  let text
  try {
    text = readEntry(asar, e).toString('utf8')
  } catch {
    continue
  }
  const hits = []
  text.split('\n').forEach((line, i) => {
    if (re.test(line)) hits.push(`${i + 1}: ${line.trim().slice(0, 300)}`)
  })
  if (hits.length) {
    files++
    console.log(`\n### ${e.path}  (${hits.length} hits)`)
    for (const h of hits.slice(0, 25)) console.log('  ' + h)
    lines += hits.length
  }
}
console.log(`\n--- ${files} files, ${lines} matching lines ---`)
