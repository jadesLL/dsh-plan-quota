// 跨插件「DSH 设计语言」契约 —— 把每个插件的 CSS 当一个整体来卡，而不是各测各的。
//
// 为什么要有这份测试：`--dsw-` 前缀的宽松检查挡不住**写错 token 名**。
// `--dsw-alias-state-warning-primary`（DSH 里叫 `--dsw-alias-state-warn-primary`）和
// `--dsw-alias-label-link`（叫 `--dsw-alias-link`）都长得像对的，没有这个 token 也不报错：
// var() 取不到值 → 该条声明在计算值阶段整条作废（不是回退到上一个规则），界面上就是没颜色。
// 这份测试拿 tools/theme-tokens.mjs 生成的 token 快照当唯一名单，把这些名字钉死。
//
// 基准（都从 DSH 安装目录 app.asar 里读出来的，不是凭记忆）：
//   @deepseek-ai/dsh-client-ui-primitives  Menu / MenuSurface / Pill / Tag / StateDot / Switch /
//                                          SegmentedControl / settings-form/{fields,SettingsForm}
//   @deepseek-ai/dsh-client-ui-theme       token 表（半径 / 阴影 / 字体阶梯 / 焦点环 / 菜单材质）
//   @deepseek-ai/dsh-client-ui-conversation  EnterBehaviorRow（settings.general.item 的原生行）
// 每条规则后面都写了「为什么」，改的时候知道自己在破哪条。
//
// Run: node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const TOKENS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'dsh-theme-tokens.json'), 'utf8'))
const KNOWN = new Set([...TOKENS.dsw, ...TOKENS.dsh])

let failures = 0
let checks = 0
function check(label, actual, expected) {
  checks += 1
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.log(`FAIL ${label}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
  } else {
    console.log(`ok   ${label}`)
  }
}

/** 从 client.js 里抽出每个 `const *CSS* = \`…\`` 模板字面量（含 SET_CSS；跳过 `${}` 插值与转义）。 */
function cssBlocks(source) {
  const blocks = []
  const re = /const\s+(\w*CSS\w*)\s*=\s*(?:String\.raw)?\s*`/g
  let m
  while ((m = re.exec(source)) !== null) {
    let i = re.lastIndex
    let out = ''
    while (i < source.length) {
      const ch = source[i]
      if (ch === '\\') {
        out += source[i + 1] === '`' ? '`' : source.slice(i, i + 2)
        i += 2
        continue
      }
      if (ch === '`') break
      if (ch === '$' && source[i + 1] === '{') {
        let depth = 0
        i += 1
        while (i < source.length) {
          if (source[i] === '{') depth += 1
          else if (source[i] === '}') {
            depth -= 1
            if (depth === 0) break
          }
          i += 1
        }
        out += ' 0px ' // 插值处给个占位，别让它拼出假声明
        i += 1
        continue
      }
      out += ch
      i += 1
    }
    blocks.push({ name: m[1], css: out, closedAt: i, tail: source.slice(i, i + 40) })
    re.lastIndex = i + 1
  }
  return blocks
}

/** 去掉注释后的规则体（注释里的示例声明不该被当成真声明）。 */
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 展开 @media/@supports（留下里面的规则）、丢掉 @keyframes/@font-face（关键帧不是声明块，别让它的选择器伪造出一条规则）。 */
function flatten(css) {
  let out = ''
  let i = 0
  while (i < css.length) {
    if (css[i] !== '@') {
      out += css[i]
      i += 1
      continue
    }
    let j = i
    while (j < css.length && css[j] !== '{' && css[j] !== ';') j += 1
    if (css[j] === ';') {
      i = j + 1
      continue
    }
    const prelude = css.slice(i, j)
    let depth = 0
    let k = j
    for (; k < css.length; k += 1) {
      if (css[k] === '{') depth += 1
      else if (css[k] === '}') {
        depth -= 1
        if (depth === 0) break
      }
    }
    const inner = css.slice(j + 1, k)
    if (/^@(?:media|supports|layer|container)/.test(prelude)) out += flatten(inner)
    i = k + 1
  }
  return out
}

/** 按 `选择器{声明}` 粗切规则。 */
function rules(css) {
  const out = []
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ selector: m[1].trim(), body: m[2].trim() })
  return out
}

// 只查**带浏览器半侧**的插件：这份测试的对象是 client.js 里的 CSS 模板字面量。
const PLUGINS = fs
  .readdirSync(path.join(ROOT, 'plugins'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => fs.existsSync(path.join(ROOT, 'plugins', name, 'client.js')))
  .sort()

// 每颗键的几何都按 DSH 原生行 / 原生控件来（见文件头基准）：
//  - 主控件（下拉、主按钮）：radius-md；小图标键 / 工具行按钮：radius-sm；胶囊、圆点、开关：999px
//  - 字号只走 11/12/13/14/16/20/24（--dsw-font-xxxs-11 / xxs-12 / xs-13 / s-14 / base-16 / l-20 / xl-24）
const FONT_LADDER = new Set([11, 12, 13, 14, 16, 20, 24])
const RADIUS_LADDER = new Set(['0', '0px', '1px', '2px', '3px', '50%', '999px', 'inherit'])
// hover 只能换「交互态填充」；bg-layer-* 在浅色主题里就是纯白，压在白底上等于没反应。
const HOVER_FILL = /--dsw-alias-(?:interactive-bg-|button-\w+-hover|button-ghost-active-hover|fill-)/

/** 这份 CSS 里的所有违规项（字符串数组，空 = 干净）。 */
function lint(name, css) {
  const bad = []
  const clean = stripComments(css)
  const flatRules = rules(flatten(clean))
  const surfaceClasses = new Set()

  // 1) token 名必须在快照名单里：写错名字 = 静默失效。
  for (const m of clean.matchAll(/(--dsw-[\w-]+|--dsh-[\w-]+)\s*[:,)]/g)) {
    if (!KNOWN.has(m[1])) bad.push(`${name}: 未知 token ${m[1]}（DSH 里没有这颗，var() 会整条作废）`)
  }

  // 2) 不写死颜色：一切走 token（StateDot / 进度条都吃 currentColor）。
  const literal = clean.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/)
  if (literal) bad.push(`${name}: 写死颜色 ${literal[0]}`)

  for (const { selector, body } of flatRules) {
    const surfaceMatch = /\.\w+-(?:popover|menu)(?![-\w])/.exec(selector)
    if (surfaceMatch) surfaceClasses.add(surfaceMatch[0])
    // 3) 半径：要么设计系统 token，要么胶囊/圆点/微结构（≤3px）。
    for (const m of body.matchAll(/border-radius\s*:\s*([^;]+)/g)) {
      const value = m[1].trim()
      if (value.startsWith('var(') || value.startsWith('calc(')) continue
      const parts = value.split(/\s+/)
      if (!parts.every((p) => RADIUS_LADDER.has(p))) bad.push(`${name}: ${selector} 半径 ${value} 不在半径阶梯上（用 --dsw-radius-* / 999px / 50%）`)
    }
    // 4) 字号：只走字体阶梯，禁半像素与阶梯外的值。
    for (const m of body.matchAll(/font-size\s*:\s*([^;]+)/g)) {
      const value = m[1].trim()
      if (/^(inherit|calc\(|var\(|[0-9.]+(em|rem|%)$)/.test(value)) continue
      const px = /^([0-9.]+)px$/.exec(value)
      if (!px || !FONT_LADDER.has(Number(px[1]))) bad.push(`${name}: ${selector} 字号 ${value} 不在字体阶梯上（11/12/13/14/16/20/24）`)
    }
    // 5) hover 的填充必须是交互态 token（浅色主题下 bg-layer-2 等于没变）。
    //    连 `background-image` 一起看：把交互填充叠在状态色上面（项目看板的待回答那张卡就是
    //    十% 琥珀底 + 一层 hover 渐变）也是「悬停换填充」，绕开这条检查就没人管它了。
    if (/:hover/.test(selector)) {
      for (const m of body.matchAll(/background(?:-color|-image)?\s*:\s*([^;]+)/g)) {
        const value = m[1].trim()
        if (value === 'transparent' || value === 'none' || value.startsWith('currentColor')) continue
        if (!HOVER_FILL.test(value)) bad.push(`${name}: ${selector} 的 hover 填充 ${value} 不是交互态 token（--dsw-alias-interactive-bg-hover / button-*-hover）`)
      }
    }
    // 6) 发丝线统一 .5px：1px 描边在 DSH 里只出现在「透明描边」这类占位上。
    if (/border(?:-\w+)?\s*:\s*1px\s+solid\s+var\(--dsw-alias-border/.test(body)) {
      bad.push(`${name}: ${selector} 用了 1px 描边（DSH 的发丝线是 .5px）`)
    }
    // 7) focus-visible 的环只走焦点环 token（不然深浅主题下颜色对不上）。
    for (const m of body.matchAll(/outline\s*:\s*([^;]+)/g)) {
      const value = m[1].trim()
      if (/^(none|0|0px)$/.test(value)) continue
      if (!/--dsw-focus-ring-width/.test(value)) bad.push(`${name}: ${selector} 的 outline 没用焦点环 token（--dsw-focus-ring-width + --dsw-focus-ring-color）`)
    }
    // 8) 浮层（*popover* / *menu*）必须是原生菜单材质：半透明面 + 背景模糊 + prominent 阴影 + 大圆角。
    //    按「选择器上所有声明的并集」判，不然 `@media(prefers-reduced-motion){.x-popover{animation:none}}`
    //    这条合法的降级规则会被当成「浮层缺材质」。
    const surface = /\.\w+-(?:popover|menu)(?![-\w])/.exec(selector)
    if (surface) surfaceClasses.add(surface[0])
    // 9) disabled 只用 0.4 / 0.5 两档不透明度（DSH：菜单项 0.4、开关 0.5）。
    if (/:disabled/.test(selector) || /\[disabled/.test(selector)) {
      for (const m of body.matchAll(/opacity\s*:\s*([^;]+)/g)) {
        const value = m[1].trim()
        if (!['0.4', '.4', '0.5', '.5'].includes(value)) bad.push(`${name}: ${selector} disabled 不透明度 ${value} 不是 0.4/0.5`)
      }
    }
    // 10) menu 之外的浮卡：要么菜单材质，要么走 panel 阴影，不能只靠一条 1px 描边浮在内容上。
    if (/\.\w+-draft(?![-\w])/.test(selector) && /position\s*:\s*(?:fixed|absolute)/.test(body)) {
      if (!/--dsw-elevation-(?:panel|prominent)/.test(body)) bad.push(`${name}: ${selector} 浮卡缺阴影 token（--dsw-elevation-panel）`)
    }
  }

  // 8) 浮层（*popover* / *menu*）必须是原生菜单材质：半透明面 + 背景模糊 + prominent 阴影 + 大圆角。
  //    按选择器上所有声明的并集判，不然 `@media(prefers-reduced-motion){.x-popover{animation:none}}`
  //    这条合法的降级规则会被当成「浮层缺材质」。
  for (const surface of surfaceClasses) {
    const body = flatRules
      .filter((r) => r.selector.split(',').some((s) => s.trim() === surface))
      .map((r) => r.body)
      .join(';')
    const missing = []
    if (!/--dsw-menu-surface-fill|--dsw-specific-menu/.test(body)) missing.push('菜单面 --dsw-menu-surface-fill')
    if (!/backdrop-filter/.test(body)) missing.push('backdrop-filter: var(--dsw-menu-backdrop-filter)')
    if (!/--dsw-elevation-prominent/.test(body)) missing.push('阴影 --dsw-elevation-prominent')
    if (!/var\(--dsw-radius-(?:lg|md)\)/.test(body)) missing.push('圆角 --dsw-radius-lg')
    if (missing.length > 0) bad.push(`${name}: ${surface} 缺 ${missing.join('、')}`)
  }

  // 11) 有动画就要能关：prefers-reduced-motion 降级块。
  if (/@keyframes|animation\s*:/.test(clean) && !/prefers-reduced-motion/.test(clean)) {
    bad.push(`${name}: 有动效但没有 @media (prefers-reduced-motion:reduce) 降级`)
  }

  return bad
}

// 每个插件至少要有这些键的 focus-visible 反应（键盘走一遍不该有「看不见焦点」的键）。
const FOCUS_KEYS = {
  'dsh-plan-quota': ['.pq-btn', '.pq-dock-pill', '.pq-fold', '.pq-set-btn', '.pq-set-switch', '.pq-set-select', '.pq-set-input'],
}

const dumped = []
for (const plugin of PLUGINS) {
  const source = fs.readFileSync(path.join(ROOT, 'plugins', plugin, 'client.js'), 'utf8')
  const blocks = cssBlocks(source)
  check(`${plugin}: 抽到 CSS 块`, blocks.length >= 1, true)
  for (const block of blocks) {
    // CSS 是**模板字面量**：注释里写一个裸反引号（比如引用 DSH 的选择器「`.x{…}`」）会把字符串
    // 就地截断 —— 后面半截跑出字符串、变成 JS 语法错误，而块本身看起来还「抽到了」。
    // 判据：真正的块尾反引号正好落在行尾（`\`` + 换行）。截断的那种后面还跟着半个注释。
    check(`${plugin}/${block.name}: 模板字面量没被裸反引号截断`, block.tail.startsWith('`\n') || block.tail.startsWith('`\r\n'), true)
    dumped.push({ plugin, block: block.name, css: stripComments(block.css) })
  }
}

// --- 逐块 lint -------------------------------------------------------------------------
for (const { plugin, block, css } of dumped) {
  const bad = lint(`${plugin}/${block}`, css)
  check(`${plugin}/${block}: 设计语言契约`, bad, [])
}

// --- 跨插件横向一致：同一类东西在不同插件里长得一样 -------------------------------------
const byPlugin = new Map()
for (const { plugin, css } of dumped) byPlugin.set(plugin, (byPlugin.get(plugin) || '') + css)

for (const [plugin, css] of [...byPlugin].sort()) {
  const keys = FOCUS_KEYS[plugin] || []
  const missing = keys.filter((key) => !new RegExp(`${key.replace('.', '\\.')}[^{]*:focus-visible|${key.replace('.', '\\.')}:focus-visible`).test(css))
  check(`${plugin}: 键盘焦点环覆盖 ${keys.join(' / ')}`, missing, [])
}

const pick = (plugin) => byPlugin.get(plugin) || ''
const rule = (css, selector) => {
  const found = rules(flatten(css)).filter((r) => r.selector.split(',').some((s) => s.trim() === selector))
  return found.map((r) => r.body).join(';')
}

// 套餐弹层必须是原生菜单材质。
for (const [plugin, selector] of [
  ['dsh-plan-quota', '.pq-popover'],
]) {
  const body = rule(pick(plugin), selector)
  check(`${plugin}: ${selector} 是原生菜单面`, /--dsw-menu-surface-fill|--dsw-specific-menu/.test(body) && /--dsw-menu-backdrop-filter/.test(body), true)
  check(`${plugin}: ${selector} 用 prominent 阴影`, /--dsw-elevation-prominent/.test(body), true)
}



// --- 设置页的按钮只有一档（32px / radius-md / 13px = plugin-manager 的 .addButton）--------
for (const [plugin, selector] of [
  ['dsh-plan-quota', '.pq-set-btn'],
]) {
  const body = rules(flatten(pick(plugin)))
    .filter((r) => r.selector.split(',').some((s) => s.trim() === selector))
    .map((r) => r.body)
    .join(';')
  check(`${plugin}: ${selector} 是设置页那一档按钮`, [/height:32px/.test(body), /--dsw-radius-md/.test(body), /font-size:13px/.test(body)], [true, true, true])
}

// 状态点：全部按 StateDot 的写法（currentColor 画 6px 芯，10px 槽位），换了主题不用逐条改色。
for (const [plugin, selector] of [
  ['dsh-plan-quota', '.pq-dot'],
]) {
  const css = pick(plugin)
  const body = rule(css, selector)
  check(`${plugin}: ${selector} 是 StateDot 写法`, /width\s*:\s*10px/.test(body) && /::after/.test(css) && new RegExp(`${selector.replace('.', '\\.')}::after\\{[^}]*background\\s*:\\s*currentColor`).test(css), true)
}

// 设置页壳子：挂到设置导航根级分区（settings.section）的整页壳：4px 上 / 28px 下留白、
// 640px 内容宽、16/500/24 标题、13/18 三级色说明。
for (const [plugin, shell, title, desc] of [
  ['dsh-plan-quota', '.pq-set', '.pq-set-title', '.pq-set-desc'],
]) {
  const css = pick(plugin)
  const shellBody = rule(css, shell)
  check(`${plugin}: ${shell} 是设置页整页壳`, [/padding\s*:\s*4px 0 28px/.test(shellBody), /max-width\s*:\s*640px/.test(shellBody)], [true, true])
  const titleBody = rule(css, title)
  check(`${plugin}: ${title} 是设置页标题字号`, [/font-size\s*:\s*16px/.test(titleBody), /font-weight\s*:\s*500/.test(titleBody), /line-height\s*:\s*24px/.test(titleBody)], [true, true, true])
  const descBody = rule(css, desc)
  check(`${plugin}: ${desc} 是三级色说明`, [/font-size\s*:\s*13px/.test(descBody), /line-height\s*:\s*18px/.test(descBody), /--dsw-alias-label-tertiary/.test(descBody)], [true, true, true])
}

// 圆角只用设计系统那一套（横向看一眼有没有掉队的裸值）。
for (const [plugin, css] of [...byPlugin].sort()) {
  const raw = [...css.matchAll(/border-radius\s*:\s*([^;}]+)/g)]
    .map((m) => m[1].trim())
    .filter((v) => !v.startsWith('var(') && !v.startsWith('calc('))
    .filter((v) => !v.split(/\s+/).every((p) => RADIUS_LADDER.has(p)))
  check(`${plugin}: 没有裸半径值`, raw, [])
}

console.log(`\n${checks - failures}/${checks} 项通过`)
process.exit(failures === 0 ? 0 : 1)
