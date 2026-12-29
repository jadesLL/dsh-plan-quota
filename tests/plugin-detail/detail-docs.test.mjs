// 插件「详细介绍」契约：DSH 插件页详情区取的是 locale meta.detail 指向的 Markdown，
// 没有 meta.detail 就把整份开发 README 渲染出来（几百行，用户反馈「写太多了」）。
// 这轮按官方插件的做法补 docs/DETAIL(.zh).md + 一张预览图，并把它收短。
// 这里只卡「配置接对 + 内容足够短 + 图真的在包里」，不测 DSH 自己的选文档逻辑。
// Run: node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'

const PLUGINS = path.join(process.cwd(), 'plugins')
const IMAGE_TYPES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'])
const MAX_DOC_BYTES = 1024 * 1024 // plugin-manager 的 detailMaxBytes
const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // detailImageMaxBytes
const MAX_DOC_CHARS = 1800
const MAX_DOC_LINES = 30
const MAX_ZH_DESCRIPTION = 160
const MAX_EN_DESCRIPTION = 300
/** 没有 client.js 的 Host-only 插件没有界面可截，允许纯文字详情。 */
const NO_UI = new Set()

let failures = 0
let checks = 0
function check(label, actual, expected) {
  checks += 1
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.log(`FAIL ${label}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
  }
}

const plugins = fs
  .readdirSync(PLUGINS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

check('有插件目录', plugins.length > 0, true)

for (const name of plugins) {
  const dir = path.join(PLUGINS, name)
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  const docsDir = path.join(dir, 'docs')
  const hasUi = fs.existsSync(path.join(dir, 'client.js'))

  check(`${name}: package.json files 里有 docs`, (manifest.files || []).includes('docs'), true)

  const zh = JSON.parse(fs.readFileSync(path.join(dir, 'locale', 'zh.json'), 'utf8'))
  const en = JSON.parse(fs.readFileSync(path.join(dir, 'locale', 'en.json'), 'utf8'))
  check(`${name}: zh meta.detail`, zh.meta && zh.meta.detail, 'docs/DETAIL.zh.md')
  check(`${name}: en meta.detail`, en.meta && en.meta.detail, 'docs/DETAIL.md')

  const zhDescription = (zh.meta && zh.meta.description) || ''
  const enDescription = (en.meta && en.meta.description) || ''
  check(`${name}: zh description 是一句（≤${MAX_ZH_DESCRIPTION} 字）`, zhDescription.length > 0 && zhDescription.length <= MAX_ZH_DESCRIPTION, true)
  check(`${name}: en description 是一句（≤${MAX_EN_DESCRIPTION} 字）`, enDescription.length > 0 && enDescription.length <= MAX_EN_DESCRIPTION, true)

  for (const [language, file] of [['zh', 'DETAIL.zh.md'], ['en', 'DETAIL.md']]) {
    const documentPath = path.join(docsDir, file)
    const label = `${name}: docs/${file}`
    check(`${label} 存在`, fs.existsSync(documentPath), true)
    if (!fs.existsSync(documentPath)) continue
    const bytes = fs.statSync(documentPath).size
    const text = fs.readFileSync(documentPath, 'utf8')
    const lines = text.split(/\r?\n/)
    check(`${label} 不超过 detailMaxBytes`, bytes <= MAX_DOC_BYTES, true)
    check(`${label} 不超过 ${MAX_DOC_CHARS} 字符`, text.length <= MAX_DOC_CHARS, true)
    check(`${label} 不超过 ${MAX_DOC_LINES} 行`, lines.length <= MAX_DOC_LINES, true)
    check(`${label} 不写一级标题（页面自己已经有标题）`, lines.some((line) => /^#\s/.test(line)), false)

    const images = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)].map((match) => match[1])
    check(`${label} 最多两张图`, images.length <= 2, true)
    for (const image of images) {
      check(`${label} 的图 ${image} 是相对路径`, /^(?![a-z][a-z\d+.-]*:|\/\/|\/)/i.test(image), true)
      const imagePath = path.resolve(docsDir, image)
      check(`${label} 的图 ${image} 在 docs/ 里`, imagePath.startsWith(docsDir + path.sep), true)
      check(`${label} 的图 ${image} 存在`, fs.existsSync(imagePath), true)
      if (!fs.existsSync(imagePath)) continue
      check(`${label} 的图 ${image} 类型可被详情页服务`, IMAGE_TYPES.has(path.extname(imagePath).toLowerCase()), true)
      check(`${label} 的图 ${image} 不超过 detailImageMaxBytes`, fs.statSync(imagePath).size <= MAX_IMAGE_BYTES, true)
    }

    if (!NO_UI.has(name) && hasUi) {
      check(`${label} 首行是预览图（官方详情页就是图 + 图注）`, images.length >= 1 && lines[0].startsWith('!['), true)
      const caption = (text.match(/!\[([^\]]*)\]/) || [])[1] || ''
      check(`${label} 的图注不是空`, caption.trim().length >= 6, true)
    }
  }
}

console.log(`\n${checks - failures}/${checks} 项通过`)
process.exit(failures === 0 ? 0 : 1)
