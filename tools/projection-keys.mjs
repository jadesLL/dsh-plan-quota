// List session projection keys referenced by extracted client bundles.
import fs from 'node:fs'
import path from 'node:path'

const keys = new Set()
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p)
    else if (p.endsWith('.js')) {
      const text = fs.readFileSync(p, 'utf8')
      for (const m of text.matchAll(/useProjection\(\s*"([A-Za-z]+)"/g)) keys.add(m[1])
      for (const m of text.matchAll(/faceOf\(\s*"([A-Za-z]+)"/g)) keys.add('faceOf:' + m[1])
    }
  }
}
for (const dir of process.argv.slice(2)) walk(dir)
console.log([...keys].sort().join('\n'))
