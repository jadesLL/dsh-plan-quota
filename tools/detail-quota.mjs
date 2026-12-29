// 详情页预览图：把 `plugins/dsh-plan-quota/client.js` 的**两份真实组件**分别渲染成静态 HTML，再用
// headless Edge 截屏：
//   · PlanQuotaSettings（settings.section）→ docs/preview.png（设置页）
//   · PlanQuotaDock（conversation.composer.dock）额度弹层打开 → docs/preview-popover.png（输入框下沿）
// 过程产物写到 preview/（不入库，.gitignore 忽略）；`--shot` 顺手写回 docs。
//
// 套路：最小 React 替身 → 把组件**真实返回树**序列化 HTML → 真 CSS（client.js 里的 CSS 常量 + DSH 主题
// token）→ headless Edge 2x 截屏。画面里只有组件自己渲染出来的东西；脚手架只有深色画布和落位。
// 依赖 preview/dsh-tokens-dark.css 与 preview/dsh-design-platform.css（node tools/theme-tokens.mjs 生成）。
//
//   node tools/detail-quota.mjs          # 生成 preview/quota-settings.html + preview/quota-popover.html
//   node tools/detail-quota.mjs --shot   # 出两张 PNG（独立 user-data-dir，2x），写回 docs/
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const CLIENT = path.join('plugins', 'dsh-plan-quota', 'client.js')
const OUT_SETTINGS_HTML = path.join('preview', 'quota-settings.html')
const OUT_SETTINGS_PNG = path.join('preview', 'quota-settings.png')
const OUT_POPOVER_HTML = path.join('preview', 'quota-popover.html')
const OUT_POPOVER_PNG = path.join('preview', 'quota-popover.png')
const DOC_SETTINGS_PNG = path.join('plugins', 'dsh-plan-quota', 'docs', 'preview.png')
const DOC_POPOVER_PNG = path.join('plugins', 'dsh-plan-quota', 'docs', 'preview-popover.png')
const MAX_PNG_BYTES = 500 * 1024
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
// 画布宽（CSS px，2x 导出后 1600px）；高度由页面脚本按弹层 / 设置页实际高度收回。
const STAGE_W = 800
const STAGE_H = 900
const NOW = Date.parse('2026-11-07T01:35:00+08:00')

const source = fs.readFileSync(CLIENT, 'utf8')

/* --------------------------------------------------------------- 最小 React 替身 */

function makeReact(controller) {
  const slotsOf = () => {
    if (!controller.slots.has(controller.component)) controller.slots.set(controller.component, { list: [], index: 0 })
    return controller.slots.get(controller.component)
  }
  return {
    createElement(type, props, ...children) {
      const merged = { ...(props || {}) }
      if (children.length > 0) merged.children = children.length === 1 ? children[0] : children
      return { type, props: merged }
    },
    useState(init) {
      const state = slotsOf()
      const index = state.index
      state.index += 1
      if (state.list[index] === undefined) state.list[index] = { value: typeof init === 'function' ? init() : init }
      const slot = state.list[index]
      return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
    },
    useEffect(fn) {
      controller.effects.push(fn)
    },
    useRef(value) {
      const state = slotsOf()
      const index = state.index
      state.index += 1
      if (state.list[index] === undefined) state.list[index] = { current: value }
      return state.list[index]
    },
    useMemo(fn) { return fn() },
    useCallback(fn) { return fn },
    // 外部 store 不占位置：注入的 state 列表仍然从 0 = snapshot 开始，和组件里的 useState 顺序对得上。
    useSyncExternalStore(subscribe, snapshot) {
      if (typeof subscribe === 'function') subscribe(() => {})
      return typeof snapshot === 'function' ? snapshot() : undefined
    },
    memo(component) { return component },
  }
}

/* --------------------------------------------------------------- 装一次 bundle */

function mount() {
  let spec
  const windowStub = {
    __ModuleLoader__: { load(candidate) { spec = candidate } },
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
  }
  const controller = { slots: new Map(), effects: [], component: null }
  const React = makeReact(controller)
  const require = (id) => {
    if (id === 'react') return React
    throw new Error('unexpected require(' + id + ')')
  }
  new Function('window', 'require', source)(windowStub, require)
  if (spec === undefined) throw new Error('client.js did not call __ModuleLoader__.load')

  const captured = { dicts: new Map(), registrations: [] }
  const ctx = {
    effect(callback) {
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    get() { return undefined },
    locale: {
      register(ns, dicts) { captured.dicts.set(ns, dicts); return () => {} },
    },
    slots: {
      inject(key, callback) { void key; callback() },
      register(options, component) { captured.registrations.push({ options, component }); return () => {} },
    },
  }
  spec.factory(require).apply(ctx)
  return { captured, controller }
}

const { captured, controller } = mount()
const entry = captured.registrations.find((item) => item.options.name === 'conversation.composer.dock')
if (entry === undefined) throw new Error('registration for conversation.composer.dock not found')
const dict = captured.dicts.get('plan-quota').zh
const t = (key, params) => {
  const raw = dict[key] !== undefined ? dict[key] : key
  if (params === undefined || params === null) return raw
  return raw.replace(/\{(\w+)\}/g, (match, name) => (params[name] === undefined ? match : String(params[name])))
}

// 生产路径：fetch 回来的 JSON 先过 sanitizeSnapshot 才 setState —— 这里也走同一段发布代码。
const logicStart = source.indexOf('// #region pure-logic')
const logicEnd = source.indexOf('// #endregion pure-logic')
// eslint-disable-next-line no-new-func
const sanitizeSnapshot = new Function(source.slice(logicStart, logicEnd) + '\nreturn sanitizeSnapshot')()
const snap = (raw) => sanitizeSnapshot(raw)

/* --------------------------------------------------------------- 夹具（形状与 Host 快照契约一致） */

/* 账户、余额、网关地址全是虚构的演示数据：这张图会随插件发布，不能出现真机账号。 */
const RAW = {
  generatedAt: NOW,
  refreshSeconds: 300,
  selection: { provider: 'demo-api', model: 'deepseek-v4.1-flash' },
  providers: [
    {
      id: 'opencodego',
      label: 'opencode-go',
      kind: 'opencode-go',
      status: 'ok',
      windows: [
        { id: 'rolling', status: 'ok', percent: 18, resetsAt: '2026-11-07T02:53:00.000Z' },
        { id: 'weekly', status: 'ok', percent: 12, resetsAt: '2026-11-09T08:00:00.000Z' },
        { id: 'monthly', status: 'ok', percent: 5, resetsAt: '2026-11-27T07:21:00.000Z' },
      ],
    },
    {
      id: 'demo-api',
      label: 'demo-api',
      kind: 'new-api',
      status: 'ok',
      quota: { unlimited: true, limit: 100000000, used: 1024, currency: 'CNY', displayType: 'CNY' },
      consoleTokenEnv: 'DEMO_CONSOLE_TOKEN',
      consoleUrl: 'https://api.example.com/api/user/self',
      meta: { serverName: '示例 AI API 平台', version: 'v1.0.0', displayType: 'CNY', quotaPerUnit: 500000, usdExchangeRate: 6.9 },
      account: { status: 'ok', env: 'DEMO_CONSOLE_TOKEN', unlimited: false, balance: 128.5, used: 1024, currency: 'CNY' },
    },
    {
      id: 'qianwen',
      label: '千问',
      kind: 'qianwen',
      status: 'ok',
      apiKeyEnv: 'QIANWEN_API_KEY',
      consoleTokenEnv: 'QIANWEN_CONSOLE_TOKEN',
      qianwen: {
        status: 'ok',
        configured: true,
        endpoint: 'https://cli.qianwenai.com/data/v2/api.json',
        user: { aliyunId: 'demo', email: null },
        subscription: {
          product: 'tokenPlan',
          subscribed: true,
          status: 'valid',
          planName: '个人版',
          totalCredits: 25000,
          remainingCredits: 21000,
          usedPct: 16,
          endsAt: '2026-12-28T15:59:59.000Z',
        },
        balance: { amount: 12, currency: 'CNY' },
      },
    },
    {
      id: 'deepseek-account',
      label: 'DeepSeek 账号',
      kind: 'deepseek-account',
      status: 'ok',
      account: { status: 'ok', balance: 20, bonus: 0, currency: 'CNY' },
      wallets: [{ balance: '20.00', currency: 'CNY' }],
    },
  ],
  today: {
    status: 'ok',
    detail: null,
    day: '2026-11-07',
    dayStart: Date.parse('2026-11-07T00:00:00+08:00'),
    sampledAt: NOW,
    tokens: 1200000,
    buckets: { uncachedInputTokens: 880000, outputTokens: 100000, cacheReadTokens: 200000, cacheWriteTokens: 20000 },
    sessions: [
      { id: 'session-a', cwd: 'D:\\work\\nova-web', subagent: false, tokens: 900000 },
      { id: 'session-b', cwd: 'D:\\work\\design-system', subagent: true, tokens: 300000 },
    ],
    sessionCount: 3,
    unresolved: 1,
    elapsedMs: 12,
  },
}

const SNAPSHOT = snap(RAW)

/* --------------------------------------------------------------- 渲染一帧 */

/**
 * 注入 state 的顺序（与组件里 hook 调用顺序一致）：
 * 0 snapshot / 1 error / 2 open（'quota' | 'today' | false）/ 3 anchor / 4 reload / 5 now / 6 groupOpen
 */
function renderQuota(snapshot, open, anchor, groupOpen) {
  const injected = [snapshot, null, open, anchor === undefined ? null : anchor, { key: 0, force: false }, NOW, groupOpen === true]
  controller.component = entry.component
  if (!controller.slots.has(entry.component)) controller.slots.set(entry.component, { list: [], index: 0 })
  const slots = controller.slots.get(entry.component)
  const full = { t }
  slots.index = 0
  slots.list.length = 0
  entry.component(full) // 第一帧：建号
  injected.forEach((value, index) => { slots.list[index] = { value } })
  slots.index = 0
  entry.component(full)
  slots.index = 0
  // apply 里那层 wrapper 只负责把 ctx 当 host 传下去，往下走一层才是真组件。
  const outer = entry.component(full)
  return typeof outer.type === 'function' ? outer.type(outer.props) : outer
}

/**
 * 设置页渲染：注入 [snapshot, error, reload] 三个 state。子组件（令牌表单、千问登录）由 toHtml 在
 * 序列化时继续展开；它们不在注入列表里，使用组件自己 useState 的初始值。
 */
function renderSettings(snapshot) {
  const settingsEntry = captured.registrations.find((item) => item.options.name === 'settings.section')
  if (settingsEntry === undefined) throw new Error('registration for settings.section not found')
  controller.component = settingsEntry.component
  if (!controller.slots.has(settingsEntry.component)) controller.slots.set(settingsEntry.component, { list: [], index: 0 })
  const slots = controller.slots.get(settingsEntry.component)
  const full = { t }
  slots.index = 0
  slots.list.length = 0
  settingsEntry.component(full)
  ;[snapshot, null, { key: 0, force: false }].forEach((value, index) => { slots.list[index] = { value } })
  slots.index = 0
  settingsEntry.component(full)
  slots.index = 0
  const outer = settingsEntry.component(full)
  return typeof outer.type === 'function' ? outer.type(outer.props) : outer
}

/* --------------------------------------------------------------- 元素树 → HTML */

const ATTRS = {
  className: 'class',
  strokeWidth: 'stroke-width',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset',
  fillOpacity: 'fill-opacity',
  tabIndex: 'tabindex',
  viewBox: 'viewBox',
  preserveAspectRatio: 'preserveAspectRatio',
}
const SKIP = new Set(['children', 'dangerouslySetInnerHTML', 'ref', 'key'])

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function toHtml(node) {
  if (node === null || node === undefined || node === true || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return esc(node)
  if (Array.isArray(node)) return node.map(toHtml).join('')
  if (typeof node.type === 'function') return toHtml(node.type(node.props))
  if (node.type === 'style') return '<style>' + node.props.dangerouslySetInnerHTML.__html + '</style>'
  const props = node.props === undefined ? {} : node.props
  const attrs = Object.entries(props)
    .filter(([key]) => !SKIP.has(key) && props[key] !== undefined && props[key] !== null && typeof props[key] !== 'function')
    .flatMap(([key, value]) => {
      const name = ATTRS[key] === undefined ? key : ATTRS[key]
      if (key === 'style') {
        if (typeof value !== 'object') return []
        const css = Object.entries(value).map(([property, setting]) => property + ':' + setting).join(';')
        return ['style="' + esc(css) + '"']
      }
      // React 对 data-* / aria-* 的布尔值会写字符串；裸属性会让 [aria-expanded="true"] 的样式失效。
      if (value === true) return [/^(?:data|aria)-/.test(name) ? name + '="true"' : name]
      if (value === false) return [/^(?:data|aria)-/.test(name) ? name + '="false"' : []]
      return [name + '="' + esc(value) + '"']
    })
    .join(' ')
  const inner = toHtml(props.children)
  return '<' + node.type + (attrs === '' ? '' : ' ' + attrs) + '>' + inner + '</' + node.type + '>'
}

/* --------------------------------------------------------------- 页面 */

const INNER_POPOVER = toHtml(renderQuota(SNAPSHOT, 'quota', { left: 0, top: 0 }, true))
  .replace('class="pq-root"', 'class="pq-root" data-preview="true"')
  .replace('class="pq-popover"', 'class="pq-popover" data-preview="true"')
if (INNER_POPOVER.indexOf('data-preview="true"') === -1) throw new Error('quota popover was not rendered')
if (INNER_POPOVER.indexOf('pq-dock-pill-quota') === -1) throw new Error('quota pill was not rendered')

const INNER_SETTINGS = toHtml(renderSettings(SNAPSHOT))
  .replace('class="pq-set"', 'class="pq-set" data-preview="true"')
if (INNER_SETTINGS.indexOf('data-preview="true"') === -1) throw new Error('settings page was not rendered')
if (INNER_SETTINGS.indexOf('pq-set-provider') === -1) throw new Error('settings providers were not rendered')

// 脚手架：DSH 运行时算出来的 elevation 合成 token（静态页里没人替我们算，按门面那一档拼一份）。
const ELEVATION = '.stage{--dsw-elevation-stroke:0 0 0 .5px var(--dsw-elevation-stroke-color);' +
  '--dsw-elevation-prominent:var(--dsw-elevation-stroke),0 3px 8px #0000000a,0 0 20px #0000000d}'

const BASE_CSS = `
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
  font-family:var(--dsw-font-family);-webkit-font-smoothing:antialiased}
`

// 弹层预览：深色舞台只剩真实组件的两颗统计胶囊（贴底，与真机输入框下沿同一位置）和它点开的弹层。
const POPOVER_CSS = `
.stage{position:relative;width:${STAGE_W}px;height:${STAGE_H}px;display:flex;flex-direction:column;
  justify-content:flex-end;align-items:center;padding:0 0 40px;overflow:hidden}
.composer-dock{display:flex;align-items:center;gap:12px;min-height:26px;width:100%;padding-top:4px;
  padding-left:${(STAGE_W - 400) / 2}px}
.pq-popover[data-preview="true"]{position:absolute;max-height:none;animation:none}
`

// 设置页预览：800px 画布、左右各 80px 留白 → 组件内容正好 640px 宽；背景是设置面板的底色。
const SETTINGS_CSS = `
.stage-settings{width:${STAGE_W}px;padding:40px 80px;background:var(--dsw-alias-bg-base);display:flex;flex-direction:column}
`

const POPOVER_BODY = `<div class="stage">
  <div class="composer-dock">${INNER_POPOVER}</div>
</div>`

const SETTINGS_BODY = `<div class="stage-settings">${INNER_SETTINGS}</div>`

const PLACE_SCRIPT = `<script>
  function place(fit) {
    var stage = document.querySelector('.stage')
    var pill = document.querySelector('.pq-dock-pill-quota')
    var panel = document.querySelector('.pq-popover')
    if (!stage || !pill || !panel) return
    if (fit === true) {
      // 舞台高度 = 弹层顶留白 40 + 与触发器的 8px 间隙 + 弹层高度 + 触发器到舞台底的距离。
      stage.style.height = '1600px'
      var bottomOffset = stage.getBoundingClientRect().bottom - pill.getBoundingClientRect().top
      stage.style.height = Math.round(40 + 8 + panel.offsetHeight + bottomOffset) + 'px'
    }
    var s = stage.getBoundingClientRect()
    var p = pill.getBoundingClientRect()
    panel.style.visibility = 'visible'
    panel.style.left = Math.round(p.left - s.left) + 'px'
    panel.style.top = Math.round(p.top - s.top - 8 - panel.offsetHeight) + 'px'
    document.documentElement.setAttribute('data-stage-h', String(Math.round(stage.getBoundingClientRect().height)))
  }
  function boot() { place(true) }
  window.addEventListener('load', boot)
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(boot)
</script>`

const SETTINGS_FIT_SCRIPT = `<script>
  function fit() {
    var stage = document.querySelector('.stage-settings')
    if (!stage) return
    document.documentElement.setAttribute('data-stage-h', String(Math.ceil(stage.getBoundingClientRect().height)))
  }
  window.addEventListener('load', fit)
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit)
</script>`

function pageDoc(css, body, script) {
  return '<!doctype html><html lang="zh"><head><meta charset="utf-8">' +
    '<link rel="stylesheet" href="dsh-design-platform.css">' +
    '<link rel="stylesheet" href="dsh-tokens-dark.css">' +
    '<style>' + BASE_CSS + '</style>' +
    '<style>' + ELEVATION + '</style>' +
    '<style>' + css + '</style>' +
    '</head><body data-ds-dark-theme>' + body + script + '</body></html>'
}

const POPOVER_PAGE = pageDoc(POPOVER_CSS, POPOVER_BODY, PLACE_SCRIPT)
const SETTINGS_PAGE = pageDoc(SETTINGS_CSS, SETTINGS_BODY, SETTINGS_FIT_SCRIPT)

fs.mkdirSync('preview', { recursive: true })
fs.writeFileSync(OUT_POPOVER_HTML, POPOVER_PAGE)
fs.writeFileSync(OUT_SETTINGS_HTML, SETTINGS_PAGE)
console.log('wrote ' + OUT_POPOVER_HTML + ' (' + POPOVER_PAGE.length + ' bytes)')
console.log('wrote ' + OUT_SETTINGS_HTML + ' (' + SETTINGS_PAGE.length + ' bytes)')

function fileUrl(file) {
  return 'file:///' + path.resolve(file).replace(/\\/g, '/')
}

/** 用一次 --dump-dom 量出页面脚本算好的最终高度，截图窗口按它设。 */
function measureStageHeight(profile, htmlPath) {
  const result = spawnSync(EDGE, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--user-data-dir=' + profile,
    '--virtual-time-budget=4000',
    '--dump-dom',
    fileUrl(htmlPath),
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const match = /data-stage-h="(\d+)"/.exec(result.stdout === undefined ? '' : result.stdout)
  if (match === null) throw new Error('could not measure stage height: ' + String(result.stderr || '').slice(0, 400))
  return Number(match[1])
}

/** 生成一张 2x PNG；独立 user-data-dir，避免共用 profile 时 Edge 把截图转交给已有实例。 */
function shootPage(htmlPath, pngPath) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-detail-quota-'))
  try {
    const height = measureStageHeight(profile, htmlPath)
    const result = spawnSync(EDGE, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=2',
      '--user-data-dir=' + profile,
      '--virtual-time-budget=4000',
      '--screenshot=' + path.resolve(pngPath),
      '--window-size=' + STAGE_W + ',' + height,
      fileUrl(htmlPath),
    ], { encoding: 'utf8' })
    console.log('stage ' + STAGE_W + 'x' + height + ' → shot exit=' + result.status + ' → ' + pngPath)
    if (result.status !== 0 || !fs.existsSync(pngPath)) {
      throw new Error('Edge 截图失败（exit=' + String(result.status) + '）：' + String(result.stderr || '').slice(0, 300))
    }
    const bytes = fs.statSync(pngPath).size
    if (bytes > MAX_PNG_BYTES) throw new Error('预览图超过 500KB：' + bytes + ' bytes')
    return bytes
  } finally {
    try {
      fs.rmSync(profile, { recursive: true, force: true })
    } catch {
      // Edge 偶尔还占着 profile 里的文件：桌面壳的临时目录，留着也无妨。
    }
  }
}

if (process.argv.includes('--shot')) {
  fs.mkdirSync(path.dirname(DOC_SETTINGS_PNG), { recursive: true })
  const settingsBytes = shootPage(OUT_SETTINGS_HTML, OUT_SETTINGS_PNG)
  fs.copyFileSync(OUT_SETTINGS_PNG, DOC_SETTINGS_PNG)
  console.log('写回 ' + DOC_SETTINGS_PNG + '（' + Math.round(settingsBytes / 1024) + ' KB）')
  const popoverBytes = shootPage(OUT_POPOVER_HTML, OUT_POPOVER_PNG)
  fs.copyFileSync(OUT_POPOVER_PNG, DOC_POPOVER_PNG)
  console.log('写回 ' + DOC_POPOVER_PNG + '（' + Math.round(popoverBytes / 1024) + ' KB）')
}
