// Print context around regex matches in a possibly-binary file.
// usage: node ctx.mjs <file> <regex> [windowChars] [maxMatches]
import fs from 'node:fs'

const [file, pattern, windowArg, maxArg] = process.argv.slice(2)
const win = Number(windowArg ?? 600)
const max = Number(maxArg ?? 3)
const buf = fs.readFileSync(file)
const text = buf.toString('utf8') // replacements make it safe to print
const re = new RegExp(pattern, 'g')
let m
let n = 0
while ((m = re.exec(text)) !== null && n < max) {
  n++
  const start = Math.max(0, m.index - win)
  const end = Math.min(text.length, m.index + win)
  console.log(`\n=== match ${n} at ${m.index} ===`)
  console.log(text.slice(start, end))
  if (m.index === re.lastIndex) re.lastIndex++
}
console.log(`\n--- ${n} matches shown ---`)
