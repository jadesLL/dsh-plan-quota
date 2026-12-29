// 插件详情页的预览图会跟 npm 包一起发布（package.json 的 files 含 docs），图中的服务名、
// 网关地址、账号、余额、项目名与本机路径一律用**虚构演示数据**。图是二进制，测试认不出字，
// 所以卡两道：
//   1) 生成预览的 tools/detail-*.mjs 必须使用明确的示例 fixture，且不出现用户目录 / 工作区路径；
//      DETAIL*.md 的图注要声明是示例数据；
//   2) 每个 docs/preview*.png 真的在包里、是 PNG、按仓库约定 ≤500KB。
// 不在测试里重复写出真实私有标识，避免公开仓库自己泄露它们。
// Run: node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const PLUGINS = path.join(ROOT, 'plugins')
const TOOLS = path.join(ROOT, 'tools')
const MAX_IMAGE_BYTES = 500 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const FORBIDDEN = [
  { pattern: /C:\\Users\\/i, reason: '本机用户目录路径（预览 fixture 不应有用户路径）' },
]

let checks = 0
let failures = 0
function check(label, actual, expected) {
  checks += 1
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    failures += 1
    console.log('FAIL ' + label + '\n  expected ' + JSON.stringify(expected) + '\n  actual   ' + JSON.stringify(actual))
  }
}

function scan(label, file) {
  const text = fs.readFileSync(file, 'utf8')
  for (const rule of FORBIDDEN) {
    const hit = rule.pattern.exec(text)
    check(label + ' 不含' + rule.reason, hit === null ? null : hit[0], null)
  }
}

/* ------------------------------------------------------------ 1. 生成工具与图注 */

const tools = fs
  .readdirSync(TOOLS)
  .filter((name) => /^detail-.*\.mjs$/.test(name))
  .sort()
check('tools/ 下有详情图生成工具', tools.length >= 1, true)
for (const name of tools) scan('tools/' + name, path.join(TOOLS, name))

const previewTool = path.join(TOOLS, 'detail-quota.mjs')
const previewSource = fs.existsSync(previewTool) ? fs.readFileSync(previewTool, 'utf8') : ''
check('预览夹具使用示例平台（不是真实网关）', previewSource.includes('示例 AI API 平台'), true)
check('预览夹具使用 demo 账号', previewSource.includes("aliyunId: 'demo'"), true)
check('预览夹具生成设置页与弹层两张图', previewSource.includes('renderSettings') && previewSource.includes('renderQuota'), true)

const plugins = fs
  .readdirSync(PLUGINS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

for (const name of plugins) {
  for (const doc of ['DETAIL.zh.md', 'DETAIL.md']) {
    const file = path.join(PLUGINS, name, 'docs', doc)
    if (!fs.existsSync(file)) continue
    scan(name + ': docs/' + doc, file)
    const text = fs.readFileSync(file, 'utf8')
    check(name + ': ' + doc + ' 图注声明示例数据', doc === 'DETAIL.zh.md' ? text.includes('示例数据') : text.includes('sample data'), true)
  }
}

/* ------------------------------------------------------------ 2. 图本身 */

for (const name of plugins) {
  const images = fs.existsSync(path.join(PLUGINS, name, 'docs'))
    ? fs.readdirSync(path.join(PLUGINS, name, 'docs')).filter((file) => /^preview.*\.png$/i.test(file))
    : []
  check(name + ': 有设置页预览图', images.includes('preview.png'), true)
  check(name + ': 有弹层预览图', images.includes('preview-popover.png'), true)
  for (const image of images) {
    const file = path.join(PLUGINS, name, 'docs', image)
    const buffer = fs.readFileSync(file)
    check(name + ': ' + image + ' 是 PNG', buffer.subarray(0, 8).equals(PNG_SIGNATURE), true)
    check(name + ': ' + image + ' ≤ ' + MAX_IMAGE_BYTES + ' 字节', buffer.length > 0 && buffer.length <= MAX_IMAGE_BYTES, true)
  }
}

console.log('\n' + (checks - failures) + '/' + checks + ' 项通过')
process.exit(failures === 0 ? 0 : 1)
