// 从 DSH 主题包里抽出**浅色 / 深色两套 token**（含 body 级 token：半径、阴影、菜单材质），
// 生成 `preview/dsh-tokens-{light,dark}.css` 给预览页用（生成物在 preview/，不入库）。
//
//   node tools/asar-extract.mjs "<DSH>/resources/app.asar" "dsh-client-ui-theme/" ref-theme2/ "dsh/node_modules/@deepseek-ai/"
//   node tools/theme-tokens.mjs
//   node tools/quota-preview.mjs --live --shot
//
// 两个坑（都实际踩过，写在这里免得下次再摸一遍）：
//   1. 选择器要落成 **body**，不能是 `:root` —— 设计系统的 token 挂在 body 上，而自定义属性按元素解析：
//      body 自己有值就不看 html 继承来的，写 `:root` 会被 body 上那一份盖掉（深色页整页渲染成浅色）。
//   2. 预览页里 token 表必须**最后**引：design-platform.css 自带一套 alias token。
import fs from 'node:fs'

const THEME = 'ref-theme2/lib/client.js'
const s = fs.readFileSync(THEME, 'utf8')

/** 取某个 `{` 起点的完整块内容。 */
function blockAt(start) {
  const open = s.indexOf('{', start)
  let depth = 0
  for (let i = open; i < s.length; i += 1) {
    if (s[i] === '{') depth += 1
    else if (s[i] === '}') {
      depth -= 1
      if (depth === 0) return s.slice(open + 1, i)
    }
  }
  return ''
}

/** 主题 CSS 里**真正定义**了某条 token 的那条规则的声明体。 */
function ruleDefining(marker) {
  const at = s.indexOf(marker)
  if (at < 0) throw new Error(`no rule defines ${marker}`)
  return blockAt(s.lastIndexOf('{', at))
}

/** 半径与阴影可能挂在任意一条规则上（不是 body）：取「包含这行声明的那条规则」的声明体。 */
function ruleAround(needle) {
  const at = s.indexOf(needle)
  if (at < 0) throw new Error(`no rule contains ${needle}`)
  const start = s.lastIndexOf('{', at)
  return s.slice(start + 1, s.indexOf('}', at))
}

const statics = ruleDefining('--dsw-static-amber-100')
const lightAlias = ruleDefining('--dsw-menu-surface-fill:#f8f9fa94')
const darkAlias = ruleDefining('--dsw-menu-surface-fill:#43454a73')
const radii = ruleAround('--dsw-radius-md:12px')
const shadow = ruleAround('--dsw-shadow-lv3:')
const menuMaterial = ruleAround('--dsw-menu-backdrop-filter:blur(40px)')

fs.writeFileSync('preview/dsh-tokens-light.css', `body{${statics}}\nbody{${lightAlias}}\n`)
fs.writeFileSync('preview/dsh-tokens-dark.css', `body{${statics}}\nbody{${darkAlias}}\n`)
for (const file of ['preview/dsh-tokens-light.css', 'preview/dsh-tokens-dark.css']) {
  fs.appendFileSync(file, `:root{${radii}}\n:root{${shadow}}\n:root{${menuMaterial}}\n`)
}

// ---------------------------------------------------------------------------------------
// token 名单快照（入库的那一份）：tests/ui-style/ui-style.test.mjs 用它挡住**写错的 token 名**
// —— 例如 `--dsw-alias-state-warning-primary`（DSH 里其实叫 `--dsw-alias-state-warn-primary`）
// 和 `--dsw-alias-label-link`（其实叫 `--dsw-alias-link`）：两者都能通过「有 --dsw- 前缀」这种
// 宽松检查，界面上却什么都不显示（var() 取不到值 → 该条声明在计算值阶段作废）。
// 名单只收「主题包真正定义过」的 token；DSH 自己写了却没定义的那些（如 --dsw-alias-fill-l1）
// 故意不收 —— 插件用它们同样是无色的。
// ---------------------------------------------------------------------------------------
const defined = {}
for (const m of s.matchAll(/(--dsw-[\w-]+)\s*:/g)) defined[m[1]] = true
// DSH 运行期定义（不在主题包的 token 表里，但确实存在）：滚动条契约、内容字号轴、窗口上边框留白。
const runtime = [
  '--dsh-scrollbar-thumb',
  '--dsh-scrollbar-thumb-hover',
  '--dsh-scrollbar-thumb-border',
  '--dsh-scrollbar-track-margin',
  '--dsh-scrollbar-width',
  '--dsh-content-font-size',
  '--dsh-content-font-delta',
  '--dsh-content-font-size-secondary',
  '--dsh-content-font-delta-secondary',
  '--dsh-frame-top-clearance',
  '--dsh-menu-anchor',
]
const missingRuntime = runtime.filter((name) => !s.includes(name))
const tokens = {
  source: 'dsh-client-ui-theme/lib/client.js (@deepseek-ai)',
  dsw: Object.keys(defined).sort(),
  dsh: runtime.filter((name) => !missingRuntime.includes(name)),
}
const tokensPath = 'tests/fixtures/dsh-theme-tokens.json'
fs.mkdirSync('tests/fixtures', { recursive: true })
fs.writeFileSync(tokensPath, `${JSON.stringify(tokens, null, 2)}\n`)
console.log(`token 快照 ${tokens.dsw.length} 颗 → ${tokensPath}`)

const ok = [
  ['浅色 alias', /--dsw-alias-bg-base:var\(--dsw-static-neutral-bluish-00\)/.test(lightAlias)],
  ['深色 alias', /--dsw-alias-bg-base:var\(--dsw-static-neutral-bluish-950\)/.test(darkAlias)],
  ['半径 token', /--dsw-radius-lg/.test(radii)],
  ['阴影 token', /--dsw-shadow-lv3/.test(shadow)],
  ['菜单材质', /--dsw-menu-backdrop-filter/.test(menuMaterial)],
  ['token 快照落在 tests/fixtures/', fs.existsSync(tokensPath)],
  ['token 快照里有半径与状态色', tokens.dsw.includes('--dsw-radius-md') && tokens.dsw.includes('--dsw-alias-state-warn-primary')],
]
for (const [name, passed] of ok) console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}`)
if (ok.some(([, passed]) => !passed)) process.exitCode = 1
