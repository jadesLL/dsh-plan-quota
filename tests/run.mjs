// 跑 tests/<插件名>/ 下的全部 *.test.mjs，逐个串行，汇总退出码。
// 用法：node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const root = path.join(process.cwd(), 'tests')
if (!fs.existsSync(root)) {
  console.log('tests/ 目录不存在')
  process.exit(0)
}

const files = []
for (const pluginDir of fs.readdirSync(root, { withFileTypes: true })) {
  if (!pluginDir.isDirectory()) continue
  const dir = path.join(root, pluginDir.name)
  for (const entry of fs.readdirSync(dir)) {
    if (entry.endsWith('.test.mjs')) files.push(path.join(dir, entry))
  }
}
files.sort()

if (files.length === 0) {
  console.log('没有找到测试文件')
  process.exit(0)
}

let failed = 0
for (const file of files) {
  const label = path.relative(process.cwd(), file)
  console.log(`\n=== ${label} ===`)
  const result = spawnSync(process.execPath, [file], { stdio: 'inherit' })
  if (result.status !== 0) failed += 1
}

console.log(`\n${files.length - failed}/${files.length} 个测试文件通过`)
process.exit(failed === 0 ? 0 : 1)
