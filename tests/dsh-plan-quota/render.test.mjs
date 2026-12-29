// 用最小 React/ctx 替身把「套餐额度」组件真渲染一遍，把元素树当数据结构断言。
// 这类测试专门抓「渲染里抛一次异常 → slot 条目 abdicate（界面空白）」的问题，
// 顺带断言 CSS 规则确实用的主题 token。
// Run: node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'

const CLIENT = path.join(process.cwd(), 'plugins', 'dsh-plan-quota', 'client.js')
const source = fs.readFileSync(CLIENT, 'utf8')

// 生产路径：fetch 回来的 JSON 先过 sanitizeSnapshot 再 setState；这里照做，
// 保证注入的 state 与浏览器里真实渲染的 state 形状一致。
const start = source.indexOf('// #region pure-logic')
const end = source.indexOf('// #endregion pure-logic')
// eslint-disable-next-line no-new-func
const logic = new Function(`${source.slice(start, end)}\nreturn { sanitizeSnapshot, orderProviders, findSelectedProvider, primaryProvider, SELECTION_REFRESH_DEBOUNCE_MS, PREFS_KEY }`)()
const sanitizeSnapshot = logic.sanitizeSnapshot

let failures = 0
let checks = 0
function check(label, actual, expected) {
  checks += 1
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) {
    failures += 1
    console.log(`FAIL ${label}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
  } else {
    console.log(`ok   ${label} = ${JSON.stringify(actual)}`)
  }
}

function makeReact(stateQueue) {
  const Fragment = Symbol('Fragment')
  let stateIndex = 0
  return {
    Fragment,
    createElement(type, props, ...children) {
      const merged = { ...(props || {}) }
      if (children.length > 0) merged.children = children.length === 1 ? children[0] : children
      return { type, props: merged }
    },
    useState(init) {
      const provided = stateQueue[stateIndex]
      const value = provided !== undefined ? provided : typeof init === 'function' ? init() : init
      stateIndex += 1
      return [value, () => {}]
    },
    useEffect() {},
    useMemo(fn) {
      return fn()
    },
    useRef(value) {
      return { current: value }
    },
    useCallback(fn) {
      return fn
    },
    memo(component) {
      return component
    },
    useSyncExternalStore(_subscribe, snapshot) {
      return snapshot()
    },
  }
}

/**
 * 会真的 setState → 重渲染 → 重跑 effect 的最小 React 替身。
 * 老用例只需要「渲染一次拿元素树」，用 makeReact；这个专门验证
 * 「换模型事件 → 重拉快照」那条链（要跨一次 state 更新）。
 */
function makeLiveReact(stateQueue) {
  const slot = { cursor: 0, effects: [] }
  let component = null
  let props = null
  let live = []
  const flush = () => {
    const previous = live
    slot.cursor = 0
    const collected = []
    slot.effects = collected
    let tree = component(props)
    // apply 里那层 wrapper 只负责把 ctx 作为 host 传下去，真组件在下一层。
    if (tree !== null && typeof tree === 'object' && typeof tree.type === 'function') tree = tree.type(tree.props)
    for (const dispose of previous) if (typeof dispose === 'function') dispose()
    live = collected.map((callback) => callback())
    return tree
  }
  const React = {
    ...makeReact(stateQueue),
    useState(init) {
      const index = slot.cursor
      slot.cursor += 1
      if (stateQueue[index] === undefined) stateQueue[index] = typeof init === 'function' ? init() : init
      return [
        stateQueue[index],
        (next) => {
          stateQueue[index] = typeof next === 'function' ? next(stateQueue[index]) : next
          flush()
        },
      ]
    },
    useEffect(callback) {
      slot.effects.push(callback)
    },
  }
  return {
    React,
    start(registered, initialProps) {
      component = registered
      props = initialProps
      return expand(flush())
    },
    dispose() {
      for (const dispose of live) if (typeof dispose === 'function') dispose()
      live = []
    },
  }
}

/**
 * 载入一份新的 bundle，挂到 stub ctx 上，交回捕获到的注册项。
 * @param options.react - 自定义 React 替身（默认 makeReact 的一次性渲染）
 * @param options.remote - 假的 `ctx.remote`（`$on`）
 */
function mount(stateQueue, options = {}) {
  let spec
  // client.js 里的 `window` 就是这个替身（当作参数传进去），弹层打开时它会挂 resize/scroll 监听。
  const window = {
    __ModuleLoader__: { load(candidate) { spec = candidate } },
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
  }
  const React = options.react === undefined ? makeReact(stateQueue) : options.react
  const require = (id) => {
    if (id === 'react') return React
    if (id === 'react-dom' && options.reactDom !== undefined) return options.reactDom
    throw new Error(`unexpected require(${id})`)
  }
  new Function('window', 'require', source)(window, require)
  if (spec === undefined) throw new Error('client.js did not call window.__ModuleLoader__.load')

  const captured = { dicts: new Map(), registrations: [], plugin: null }
  const ctx = {
    effect(callback) {
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    locale: {
      register(ns, dicts) {
        if (captured.dicts.has(ns)) throw new Error(`locale namespace "${ns}" already has locale`)
        captured.dicts.set(ns, dicts)
        return () => {}
      },
    },
    get(name) {
      if (name === 'settingsNavigation') return options.settingsNavigation
      return undefined
    },
    slots: {
      inject(key, callback) {
        callback()
        return () => {}
      },
      register(options_, component) {
        captured.registrations.push({ options: options_, component })
        return () => {}
      },
    },
    ...(options.remote === undefined ? {} : { remote: options.remote }),
  }
  captured.plugin = spec.factory(require)
  captured.plugin.apply(ctx)
  return captured
}

/** 渲染注册项；`apply` 里那层只加 `host` 的 wrapper 再往下走一层。 */
function render(stateQueue, props, options) {
  const element = mount(stateQueue, options).registrations[0].component(props)
  const tree = typeof element.type === 'function' ? element.type(element.props) : element
  // 一次性展开到真实节点：子组件（令牌输入框）也在这里渲染，之后断言不再重跑 hooks。
  return expand(tree)
}

/** 按 slot 名找注册项；设置页是第二个 slot，不能再用 registrations[0]。 */
function registrationOf(registry, name) {
  const entry = registry.registrations.find((candidate) => candidate.options.name === name)
  if (entry === undefined) throw new Error('registration not found: ' + name)
  return entry
}

/** 渲染一个具名 slot：settings.section 用独立的 state 队列 [snapshot, error, reload]。 */
function renderSlot(stateQueue, name, props, options) {
  const registry = mount(stateQueue, options)
  const entry = registrationOf(registry, name)
  const element = entry.component(props)
  const tree = typeof element.type === 'function' ? element.type(element.props) : element
  return expand(tree)
}

/**
 * 把函数组件展开成它渲染出的元素：这个替身只渲染最外层注册组件（`render()` 里那一步），
 * 卡片内部的子组件（如令牌输入框）得在这里展开，否则断言看不到它们。
 * 返回自身（自引用组件）时原样保留，避免无限递归。
 */
function expand(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node.type === 'function') {
    const inner = node.type(node.props)
    if (inner !== null && typeof inner === 'object' && inner.type === node.type) return node
    return expand(inner)
  }
  // 宿主元素：连 children 一起展开，返回新元素（其余 props 原样带上）。
  if (node.props === undefined || node.props.children === undefined) return node
  return { ...node, props: { ...node.props, children: expand(node.props.children) } }
}

function texts(node, found = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return found
  if (typeof node === 'string' || typeof node === 'number') {
    found.push(String(node))
    return found
  }
  if (Array.isArray(node)) {
    for (const child of node) texts(child, found)
    return found
  }
  if (node.props) texts(node.props.children, found)
  return found
}

function collect(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, found)
    return found
  }
  if (predicate(node)) found.push(node)
  collect(node.props?.children, predicate, found)
  return found
}

/** 精确 class 匹配，避免 `pq-card-head` 被当成 `pq-card`。 */
function hasClass(node, name) {
  const className = node?.props?.className
  return typeof className === 'string' && className.split(/\s+/).includes(name)
}

/**
 * 一个键「叫什么」：有可见文字就用文字，图标键（只有 SVG 那种）用 aria-label。
 * 刷新键改成了图标 + 无障碍名，这个取值口径跟着走，用例盯的仍是「有哪些键、叫什么」。
 */
function buttonLabel(node) {
  const text = texts(node).join('')
  if (text !== '') return text
  const aria = node?.props?.['aria-label']
  return typeof aria === 'string' ? aria : ''
}

function first(node, name) {
  return collect(node, (candidate) => hasClass(candidate, name))[0]
}

const NOW = Date.parse('2026-09-25T10:30:00Z')

// 与 Host 快照契约一致的样例（数值取自 2026-09-25 实测）。
const SNAPSHOT_RAW = {
  generatedAt: NOW,
  refreshSeconds: 300,
  providers: [
    {
      id: 'opencodego',
      label: 'opencode-go',
      kind: 'opencode-go',
      status: 'ok',
      windows: [
        { id: 'rolling', status: 'ok', percent: 14, resetsAt: '2026-09-25T12:46:19.948Z' },
        { id: 'weekly', status: 'ok', percent: 13, resetsAt: '2026-09-28T00:00:00.000Z' },
        { id: 'monthly', status: 'ok', percent: 6, resetsAt: '2026-10-24T15:21:20.000Z' },
      ],
    },
    {
      id: 'demoapi',
      label: 'demoapi',
      kind: 'new-api',
      status: 'ok',
      quota: { unlimited: true, limit: 100000000, used: 512.25, currency: 'CNY', displayType: 'CNY' },
      consoleTokenEnv: 'DEMOAPI_CONSOLE_TOKEN',
      consoleUrl: 'https://api.example.com/api/user/self',
      meta: { serverName: '示例 API 管理平台', version: 'v1.0.0-rc.26', displayType: 'CNY', quotaPerUnit: 500000, usdExchangeRate: 6.9 },
    },
    { id: 'deepseek-account', label: 'DeepSeek 账号', kind: 'deepseek-account', status: 'unconfigured', detail: 'signed-out' },
  ],
}
const SNAPSHOT = sanitizeSnapshot(SNAPSHOT_RAW)

// --- 注册项与字典 ---------------------------------------------------------------------
const registry = mount([])
check('注册了输入框统计行与设置页两个 slot', registry.registrations.map((entry) => entry.options.name), ['conversation.composer.dock', 'settings.section'])
check('slot id', registry.registrations[0].options.id, 'plan-quota')
check('slot order = 2（activity 0 / usage 1 之后、上下文环之前）', registry.registrations[0].options.order, 2)
check('声明 locale 命名空间', registry.registrations[0].options.locale, 'plan-quota')
const settingsEntry = registrationOf(registry, 'settings.section')
check('设置页在根级导航（id / order）', [settingsEntry.options.id, settingsEntry.options.order], ['plan-quota', 40])
check('设置页导航名用中文短名', settingsEntry.options.label(), '套餐余额')
check('设置页也声明 locale 命名空间', settingsEntry.options.locale, 'plan-quota')
check('设置页组件可直接交给 slot', typeof settingsEntry.component, 'function')
check('声明 remote 依赖（订阅换模型事件）', registry.plugin.inject, ['slots', 'locale', 'remote'])
check('字典只注册一次', [...registry.dicts.keys()], ['plan-quota'])
const dicts = registry.dicts.get('plan-quota')
check('zh/en 字典都在', [typeof dicts.zh, typeof dicts.en], ['object', 'object'])
check('字典键 zh→en 无遗漏', Object.keys(dicts.zh).filter((key) => !(key in dicts.en)), [])
check('字典键 en→zh 无遗漏', Object.keys(dicts.en).filter((key) => !(key in dicts.zh)), [])

const translate = (locale) => (key, params) => {
  const template = dicts[locale][key] ?? key
  return params ? template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : template
}
const t = translate('zh')

// 状态队列顺序（与组件里 useState / useNow 的调用顺序一致；useSyncExternalStore 不占队列）：
// snapshot / error / open / anchor / reload / now（useNow 的 useState）/ groupOpen（「其他套餐」是否展开，默认 false = 折叠）
const state = (snapshot, error, open, now, reload, groupOpen) => [
  snapshot,
  error,
  open,
  null,
  reload === undefined ? { key: 0, force: false } : reload,
  now,
  groupOpen === true,
]

// --- 输入框下沿的两颗统计胶囊 ---------------------------------------------------------
const pillsOf = (tree) => collect(tree, (node) => hasClass(node, 'pq-dock-pill'))
const quotaPill = (tree) => first(tree, 'pq-dock-pill-quota')
const dock = render(state(SNAPSHOT, null, false, NOW), { t })
check('根节点 class', dock.props.className, 'pq-root')
check('一颗格子装两颗胶囊', pillsOf(dock).length, 2)
check('左额度、右今日', pillsOf(dock).map((node) => node.props['data-role']), ['quota', 'today'])
check('额度胶囊给最紧窗口的百分比', texts(quotaPill(dock)).join(''), '额度14%')
check('今日胶囊读数（老 Host 没有 today 字段）', texts(first(dock, 'pq-dock-pill-today')).join(''), '今日—')
check('状态正常', quotaPill(dock).props['data-status'], 'ok')
check('折叠时不画弹层', collect(dock, (node) => hasClass(node, 'pq-popover')).length, 0)
check('按钮 aria-expanded=false', quotaPill(dock).props['aria-expanded'], false)
check('title 每个 provider 一到两行', quotaPill(dock).props.title.split('\n').length, 5)
check('title 首行是 Go 5 小时', quotaPill(dock).props.title.split('\n')[0], 'opencode-go 5 小时 14% · 2 小时 16 分钟后重置')

// --- 明细弹层 -------------------------------------------------------------------------
const open = render(state(SNAPSHOT, null, true, NOW), { t, wide: true })
const popover = first(open, 'pq-popover')
// 没有在用的那家时不折叠：没有主角，折叠只会把唯一的卡藏起来，所以三张卡直接按 A→Z 列出，树里没有折叠行。
check('无在用：三张卡直接列出（不折叠）', collect(open, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key), ['deepseek-account', 'opencodego', 'demoapi'])
check('无在用：没有「其他套餐」折叠行', collect(open, (node) => hasClass(node, 'pq-fold')).length, 0)
check('无在用：字母标题按 A→Z 出现（D、O、S）', collect(open, (node) => hasClass(node, 'pq-group-letter')).map((node) => node.props.children), ['D', 'O', 'S'])
check('弹层存在', popover === undefined ? 0 : 1, 1)
check('弹层未测量前先 hidden（照官方 MEASURE_STYLE，避免闪错位置）', popover.props.style, { visibility: 'hidden', left: 0, top: 0 })
// 以下断言的是卡片内容：无在用时三张卡直接可见（open），与折叠无关。
check('三张 provider 卡（无在用，直接可见）', collect(open, (node) => hasClass(node, 'pq-card')).length, 3)
const bars = collect(open, (node) => hasClass(node, 'pq-bar-fill'))
check('三条用量进度条（展开后）', bars.map((bar) => bar.props.style.width), ['14%', '13%', '6%'])
check('进度条档位都正常', bars.map((bar) => bar.props['data-level']), ['ok', 'ok', 'ok'])
const cardText = texts(open).join(' | ')
check('Go 卡带套餐名与窗口名', cardText.includes('Go 订阅（$10/月）') && cardText.includes('5 小时') && cardText.includes('每周') && cardText.includes('月度'), true)
check('new-api 卡用站点名当标题', cardText.includes('示例 API 管理平台'), true)
check('没配 PAT 时 new-api 卡不画 token 级数据，只说明账号余额怎么读', cardText.includes('账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）') && !cardText.includes('本 key'), true)
check('未登录账号卡给出原因', cardText.includes('未登录'), true)
check('弹层标注数据来源', cardText.includes('密钥不出本机'), true)
check('弹层显示更新时间', /更新于 \d{2}:\d{2}:\d{2}/.test(cardText), true)
// 弹层头部的按钮（刷新）不在卡片里。
check('刷新是图标键（无可见文字，无障碍名还在）', (
  collect(open, (node) => node.type === 'button' && hasClass(node, 'pq-icon-btn')).length
), 1)
// 弹层只负责看数：凭据表单不再嵌在弹层里，弹层头部的按钮只剩刷新。
const popoverButtons = collect(open, (node) => node.type === 'button' && hasClass(node, 'pq-btn')).map(buttonLabel)
check('无在用时弹层只有刷新按钮，不内嵌凭据表单', [popoverButtons, collect(open, (node) => hasClass(node, 'pq-form')).length], [['刷新'], 0])

// --- 在用的那家排第一（Host 快照的 selection = 模型选择器里选中的路由）----------------
const USING_DEMOAPI = sanitizeSnapshot({ ...SNAPSHOT_RAW, selection: { provider: 'demoapi', model: 'deepseek-v4.1-flash' } })
// 「在用的那家在最上面、其余折叠」的展开态：demoapi 在用，deepseek-account 与 opencodego 收在「其他套餐 · 2」里。
// groupOpen=true 时折叠区展开，字母组按 A→Z 画出（D、O）。必须排在 USING_DEMOAPI 之后（const 有暂时性死区）。
const usingAll = render(state(USING_DEMOAPI, null, true, NOW, undefined, true), { t, wide: true })
const usingDock = render(state(USING_DEMOAPI, null, false, NOW), { t })
const usingPillText = texts(quotaPill(usingDock)).join('')
check('读数跟着在用的那家走（缺 PAT 时给短原因，不再是一个破折号）', usingPillText, '额度需令牌')
check('读数不再无条件显示 Go', usingPillText.includes('14%'), false)
check('缺凭据的状态点是 warn（不是绿色正常）', quotaPill(usingDock).props['data-status'], 'warn')
check('title 首行是在用的那家', quotaPill(usingDock).props.title.split('\n')[0], 'demoapi · 账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）')
const usingOpen = render(state(USING_DEMOAPI, null, true, NOW), { t, wide: true })
const usingCards = collect(usingOpen, (node) => hasClass(node, 'pq-card'))
// 有在用的那家时，其余套餐折叠：折叠态树里只有在用的 demoapi 一张卡。
check('卡片顺序：折叠态只剩在用的那家', usingCards.map((node) => node.props.key), ['demoapi'])
// 展开态：在用的仍在最上面，其余按首字母 A→Z（deepseek-account = D，opencodego = O）。
const foldRow = collect(usingAll, (node) => hasClass(node, 'pq-fold'))[0]
check('展开态：折叠行 aria-expanded=true、箭头翻转', [foldRow.props['aria-expanded'], texts(foldRow).join('')], [true, '其他套餐 · 2▴'])
check('展开态：在用的 demoapi 仍在最上面，其余按 A→Z', collect(usingAll, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key), ['demoapi', 'deepseek-account', 'opencodego'])
check('展开态：字母组只列其余（D、O），不含在用那张', collect(usingAll, (node) => hasClass(node, 'pq-group-letter')).map((node) => node.props.children), ['D', 'O'])
check('第一张卡是在用的那家', texts(usingCards[0]).join(' | ').includes('示例 API 管理平台'), true)
check('在用的卡标「当前使用」', texts(collect(usingOpen, (node) => hasClass(node, 'pq-inuse'))[0]).join(''), '当前使用')
check('「当前使用」只标一张', collect(usingOpen, (node) => hasClass(node, 'pq-inuse')).length, 1)
const USING_GO = sanitizeSnapshot({ ...SNAPSHOT_RAW, selection: { provider: 'opencodego', model: 'deepseek-v4.1-flash' } })
const goOpen = render(state(USING_GO, null, true, NOW), { t, wide: true })
// 选 Go：Go 在用、置顶；其余两个折叠，折叠态树里只剩 Go 一张卡。
check('选 Go 时 Go 排第一（折叠态只剩 Go）', collect(goOpen, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key), ['opencodego'])
const goAll = render(state(USING_GO, null, true, NOW, undefined, true), { t, wide: true })
check('选 Go 展开后其余按 A→Z（示例 API S、DeepSeek 账号 D → D 在前）', collect(goAll, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key), ['opencodego', 'deepseek-account', 'demoapi'])
check('选 Go 时 title 回到 Go 的三个窗口', quotaPill(goOpen).props.title.includes('opencode-go 5 小时 14%'), true)

// 配了个人访问令牌：摘要与卡片显示账号余额（token 级仍作为一行附注）
const SNAPSHOT_PAT = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  selection: { provider: 'demoapi', model: 'deepseek-v4.1-flash' },
  providers: [
    SNAPSHOT_RAW.providers[0],
    { ...SNAPSHOT_RAW.providers[1], account: { status: 'ok', env: 'DEMOAPI_CONSOLE_TOKEN', unlimited: false, balance: 128.5, used: 1024.5, currency: 'CNY' } },
    SNAPSHOT_RAW.providers[2],
  ],
})
const patDock = render(state(SNAPSHOT_PAT, null, false, NOW), { t })
check('有 PAT 时额度胶囊直接给余额', texts(quotaPill(patDock)).join(''), '额度¥128.50')
check('有 PAT 时 title 首行是账号余额', quotaPill(patDock).props.title.split('\n')[0], 'demoapi 账号余额 ¥128.50')
const patOpen = render(state(SNAPSHOT_PAT, null, true, NOW), { t, wide: true })
const patCardText = texts(collect(patOpen, (node) => hasClass(node, 'pq-card'))[0]).join(' | ')
check('有 PAT 时卡片给账号余额与账号已用', patCardText.includes('账号余额') && patCardText.includes('¥128.50') && patCardText.includes('账号已用') && patCardText.includes('¥1,024.50'), true)
check('有 PAT 时不再出现令牌提示', patCardText.includes('个人访问令牌'), false)
check('明细里没有本 key 的数据', patCardText.includes('本 key'), false)
// 在用的那家读不出来：如实报它的原因，而不是偷偷换成别人
const BROKEN_DEMOAPI = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  selection: { provider: 'demoapi', model: 'deepseek-v4.1-flash' },
  providers: [SNAPSHOT_RAW.providers[0], { ...SNAPSHOT_RAW.providers[1], status: 'error', detail: 'api-key-absent', apiKeyEnv: 'DEMOAPI_API_KEY' }],
})
check('在用的那家失败也排第一', logic.primaryProvider(BROKEN_DEMOAPI).id, 'demoapi')
check('失败原因照实进 title', quotaPill(render(state(BROKEN_DEMOAPI, null, false, NOW), { t })).props.title.includes('密钥未配置（DEMOAPI_API_KEY）'), true)
// 选择指向快照里没有的路由：顺序退回原样，不能把谁弄丢
const UNKNOWN_ROUTE = sanitizeSnapshot({ ...SNAPSHOT_RAW, selection: { provider: 'nope', model: 'x' } })
check('未知路由不改变顺序', logic.orderProviders(UNKNOWN_ROUTE).map((provider) => provider.id), ['opencodego', 'demoapi', 'deepseek-account'])

// --- 千问AI平台：套餐额度 / 钱包余额 / 登录按钮 ---------------------------------------
// 卡片形状与 Host 快照契约一致（见 index.js 的 probeQianwenConsole）。
const QIANWEN_BASE_RAW = {
  id: 'qianwen',
  label: '千问',
  kind: 'qianwen',
  status: 'ok',
  apiKeyEnv: 'QIANWEN_API_KEY',
  consoleTokenEnv: 'QIANWEN_CONSOLE_TOKEN',
  qianwen: {
    status: 'ok',
    detail: null,
    env: 'QIANWEN_CONSOLE_TOKEN',
    configured: true,
    writable: true,
    source: 'file',
    endpoint: 'https://cli.qianwenai.com/data/v2/api.json',
    user: { aliyunId: 'demo', email: null },
    subscription: {
      product: 'personal',
      subscribed: true,
      status: 'valid',
      planName: 'Token Plan 个人版',
      totalCredits: 25000,
      remainingCredits: 21000,
      usedPct: 16,
      endsAt: new Date(2026, 9, 1, 12, 0, 0).toISOString(),
    },
    balance: { amount: 128.5, currency: 'CNY' },
  },
}
const QIANWEN_RAW = { ...QIANWEN_BASE_RAW, qianwen: { ...QIANWEN_BASE_RAW.qianwen, subscription: null } }
const QIANWEN_SNAPSHOT = sanitizeSnapshot({ ...SNAPSHOT_RAW, providers: [QIANWEN_BASE_RAW] })
const QIANWEN_NO_PLAN_SNAPSHOT = sanitizeSnapshot({ ...SNAPSHOT_RAW, providers: [QIANWEN_RAW] })

const planDock = render(state(QIANWEN_SNAPSHOT, null, false, NOW), { t })
check('千问：订阅中额度胶囊给已用百分比', texts(quotaPill(planDock)).join(''), '额度16%')
check('千问：title 报套餐剩余', quotaPill(planDock).props.title.includes('套餐额度 剩余 21,000 / 25,000'), true)
const planOpen = render(state(QIANWEN_SNAPSHOT, null, true, NOW), { t, wide: true })
const planCardText = texts(collect(planOpen, (node) => hasClass(node, 'pq-card'))[0]).join(' | ')
check('千问：卡片给出套餐剩余、已用、重置日与钱包余额', [
  planCardText.includes('套餐额度'),
  planCardText.includes('剩余 21,000 / 25,000'),
  planCardText.includes('已用 16%'),
  planCardText.includes('本周期到 2026-10-01'),
  planCardText.includes('钱包余额'),
  planCardText.includes('¥128.50'),
  planCardText.includes('千问AI平台控制台 · demo'),
], [true, true, true, true, true, true, true])
check('千问：读得通就不出现登录按钮', collect(planOpen, (node) => hasClass(node, 'pq-qw-login')).length, 0)

// 没有个人订阅：摘要与卡片都落到「钱包余额」这一条（用户要的兜底）。
const noPlanDock = render(state(QIANWEN_NO_PLAN_SNAPSHOT, null, false, NOW), { t })
check('千问：没订阅 → 胶囊改报钱包余额', texts(quotaPill(noPlanDock)).join(''), '额度¥128.50')
check('千问：没订阅 → title 报钱包余额', quotaPill(noPlanDock).props.title.includes('钱包余额 ¥128.50'), true)
const noPlanOpen = render(state(QIANWEN_NO_PLAN_SNAPSHOT, null, true, NOW), { t, wide: true })
const noPlanCardText = texts(collect(noPlanOpen, (node) => hasClass(node, 'pq-card'))[0]).join(' | ')
check('千问：没订阅 → 如实说未订阅，同时把钱读出来', [
  noPlanCardText.includes('未订阅 Token Plan'),
  noPlanCardText.includes('钱包余额') && noPlanCardText.includes('¥128.50'),
], [true, true])

// 没登录：如实给原因 + 一个「登录千问AI平台」按钮（点了才去要设备码授权链接）。
const QIANWEN_LOGIN_REQUIRED = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  providers: [{
    ...QIANWEN_BASE_RAW,
    status: 'unconfigured',
    detail: 'qianwen-login-required',
    qianwen: { ...QIANWEN_BASE_RAW.qianwen, status: 'login-required', detail: 'qianwen-login-required', configured: false, subscription: null, balance: null, user: null },
  }],
})
const loginDock = render(state(QIANWEN_LOGIN_REQUIRED, null, false, NOW), { t })
check('千问：没登录的读数给「需登录」', texts(quotaPill(loginDock)).join(''), '额度需登录')
check('千问：没登录的 title 如实给原因', quotaPill(loginDock).props.title.includes('需要登录千问AI平台（QIANWEN_CONSOLE_TOKEN）'), true)
const loginOpen = render(state(QIANWEN_LOGIN_REQUIRED, null, true, NOW), { t, wide: true })
const loginCardText = texts(collect(loginOpen, (node) => hasClass(node, 'pq-card'))[0]).join(' | ')
check('千问：没登录的卡片如实给原因', loginCardText.includes('需要登录千问AI平台（QIANWEN_CONSOLE_TOKEN）'), true)
check('千问：弹层不内嵌登录表单（凭据操作移到设置页）', collect(loginOpen, (node) => hasClass(node, 'pq-qw-login')).length, 0)
check('千问：卡片仍标出需要登录', collect(loginOpen, (node) => hasClass(node, 'pq-pill')).map((node) => texts(node).join('')), ['需要登录'])

// 凭据由启动环境提供（只读）：不给登录按钮，免得点了也写不进去。
const QIANWEN_READONLY = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  providers: [{
    ...QIANWEN_BASE_RAW,
    status: 'unconfigured',
    detail: 'qianwen-login-required',
    qianwen: { ...QIANWEN_BASE_RAW.qianwen, status: 'login-required', detail: 'qianwen-login-required', writable: false, source: 'env', subscription: null, balance: null, user: null },
  }],
})
const readonlyOpen = render(state(QIANWEN_READONLY, null, true, NOW), { t, wide: true })
check('千问：凭据只读时不给登录按钮', collect(readonlyOpen, (node) => hasClass(node, 'pq-qw-login')).length, 0)
check('千问：只读时仍如实显示原因', texts(readonlyOpen).join(' | ').includes('需要登录千问AI平台（QIANWEN_CONSOLE_TOKEN）'), true)

// --- 实时跟随「我此刻在用的那家」：会话投影 → 立刻换，不等事件、不用先发消息 --------------
// 形状照抄 DSH 会话列表快照（SessionListState）：主视图会话看 retainedBy.mainView，
// 会话当前模型看 projectionsBySession[id].values.modelSelection（wire view 的 next）。
function listState(mainViewId, projections) {
  const byId = {}
  for (const id of ['session-a', 'session-b']) byId[id] = { id, retainedBy: id === mainViewId ? { mainView: 1 } : {} }
  const projectionsBySession = {}
  for (const [id, selection] of Object.entries(projections)) {
    projectionsBySession[id] = { values: { modelSelection: { lastUsed: null, next: selection } } }
  }
  return { ids: Object.keys(byId), byId, projectionsBySession }
}
const sessionsSeat = (state) => (selector) => selector(state)

const SESSION_A_DEMOAPI = listState('session-a', { 'session-a': { provider: 'demoapi', model: 'claude-opus-5.5' } })
const SESSION_B_GO = listState('session-b', {
  'session-a': { provider: 'demoapi', model: 'claude-opus-5.5' },
  'session-b': { provider: 'opencodego', model: 'deepseek-v4.1-flash' },
})

const liveDock = render(state(SNAPSHOT, null, false, NOW), { t, useSessions: sessionsSeat(SESSION_A_DEMOAPI) })
check('快照没给 selection 时，title 跟当前会话走', quotaPill(liveDock).props.title.split('\n')[0], 'demoapi · 账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）')
check('实时跟随时读数不再无条件显示 Go', texts(quotaPill(liveDock)).join('').includes('14%'), false)

const liveOpen = render(state(SNAPSHOT, null, true, NOW), { t, wide: true, useSessions: sessionsSeat(SESSION_A_DEMOAPI) })
const liveCards = collect(liveOpen, (node) => hasClass(node, 'pq-card'))
// 会话指定 demoapi 在用：其余两个套餐折叠，折叠态树里只有 demoapi 一张卡。
check('卡片顺序跟当前会话走（折叠态只剩会话那家）', liveCards.map((node) => node.props.key), ['demoapi'])
const liveAll = render(state(SNAPSHOT, null, true, NOW, undefined, true), { t, wide: true, useSessions: sessionsSeat(SESSION_A_DEMOAPI) })
check('展开态：会话那家仍在最上面，其余按 A→Z', collect(liveAll, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key), ['demoapi', 'deepseek-account', 'opencodego'])
check('「当前使用」徽标打在会话那家上', texts(liveCards[0]).join(' | ').includes('当前使用'), true)
check('弹层明写当前使用谁（provider + 模型）', texts(first(liveOpen, 'pq-now')).join(''), '当前使用 demoapi · claude-opus-5.5 · 跟随当前会话')

const switched = render(state(SNAPSHOT, null, false, NOW), { t, useSessions: sessionsSeat(SESSION_B_GO) })
check('切到另一个会话就换成那个会话的套餐', texts(quotaPill(switched)).join(''), '额度14%')
check('切会话后 title 首行同步换', quotaPill(switched).props.title.split('\n')[0], 'opencode-go 5 小时 14% · 2 小时 16 分钟后重置')

// 会话选择优先于 Host 的进程级默认路由（快照说 Go，会话说 demoapi）
const HOST_SAYS_GO_RAW = { ...SNAPSHOT_RAW, selection: { provider: 'opencodego', model: 'deepseek-v4.1-flash' } }
const hostGo = sanitizeSnapshot(HOST_SAYS_GO_RAW)
check('只有 Host selection 时按它排', texts(quotaPill(render(state(hostGo, null, false, NOW), { t }))).join(''), '额度14%')
const liveWins = render(state(hostGo, null, false, NOW), { t, useSessions: sessionsSeat(SESSION_A_DEMOAPI) })
check('会话选择压过 Host 的默认路由', quotaPill(liveWins).props.title.includes('demoapi · 账号余额需个人访问令牌'), true)
const noProjection = render(state(hostGo, null, false, NOW), { t, useSessions: sessionsSeat(listState('session-a', {})) })
check('投影还没到时退回 Host 的 selection', texts(quotaPill(noProjection)).join(''), '额度14%')

// 席位/数据坏掉都不能让条目 abdicate（历史事故：render 抛一次 → 界面空白）
const dirtyListSeat = render(state(SNAPSHOT, null, false, NOW), {
  t,
  useSessions: (selector) => selector({ ids: [1, null], byId: { a: 'x' }, projectionsBySession: 'nope' }),
})
check('会话列表是脏数据也不崩', typeof dirtyListSeat.type, 'string')
const badSeat = render(state(SNAPSHOT, null, false, NOW), { t, useSessions: 'not-a-hook' })
check('useSessions 席位形状不对时退回 Host 口径', texts(quotaPill(badSeat)).join(''), '额度14%')

// --- 弹层里只留「看数」；缺凭据的服务给一条明确的路去设置页 ---------------------------
const settingsCalls = []
const withSettingsNav = { open(payload) { settingsCalls.push(payload) } }
const navOpen = render(state(USING_DEMOAPI, null, true, NOW), { t, wide: true }, { settingsNavigation: withSettingsNav })
check('弹层不内嵌任何凭据表单', collect(navOpen, (node) => hasClass(node, 'pq-form')).length, 0)
const cardCta = collect(navOpen, (node) => hasClass(node, 'pq-card-cta'))
check('缺凭据的在用服务卡给「去设置」', cardCta.map(buttonLabel), ['去设置'])
cardCta[0].props.onClick()
check('点「去设置」经 settingsNavigation 打开套餐余额分节', settingsCalls, [{ section: 'plan-quota' }])
const manage = collect(navOpen, (node) => hasClass(node, 'pq-manage'))
check('弹层页脚也有「管理服务」', manage.map(buttonLabel), ['管理服务'])
manage[0].props.onClick()
check('「管理服务」走同一个设置入口', settingsCalls.length, 2)
check('没有 settingsNavigation 的旧宿主不画去设置按钮', collect(open, (node) => hasClass(node, 'pq-card-cta')).length, 0)

// --- 错误态 / 空态 --------------------------------------------------------------------
const errored = render(state(null, 'HTTP 500', false, NOW), { t })
check('错误态状态', quotaPill(errored).props['data-status'], 'error')
check('错误态读数给短原因、title 说明', [texts(quotaPill(errored)).join(''), quotaPill(errored).props.title.includes('数据获取失败')], ['额度不可用', true])
const erroredOpen = render(state(null, 'HTTP 500', true, NOW), { t, wide: true })
check('错误态弹层给出宿主错误', texts(erroredOpen).join(' | ').includes('HTTP 500'), true)
const emptyOpen = render(state(sanitizeSnapshot({ providers: [] }), null, true, NOW), { t, wide: true })
check('空态弹层给出引导文案', texts(emptyOpen).join(' | ').includes('没发现可查询的套餐'), true)
const loading = render([undefined, null, false, null, { key: 0, force: false }, NOW], { t })
check('未加载时胶囊与 title 都显示读取中', [texts(quotaPill(loading)).join(''), quotaPill(loading).props.title.includes('读取中')], ['额度读取中', true])

// --- 接近上限：95% 要变红 ---------------------------------------------------------------
const hot = sanitizeSnapshot({
  providers: [{ id: 'go', label: 'go', kind: 'opencode-go', status: 'ok', windows: [{ id: 'rolling', percent: 95 }] }],
})
const hotDock = render(state(hot, null, false, NOW), { t })
check('95% 状态转错误色', quotaPill(hotDock).props['data-status'], 'error')
const hotOpen = render(state(hot, null, true, NOW), { t, wide: true })
check('95% 进度条档位', collect(hotOpen, (node) => hasClass(node, 'pq-bar-fill'))[0].props['data-level'], 'high')

// --- 脏数据不崩（历史事故：渲染里抛异常 → 整个 slot 条目空白） -------------------------
const dirty = sanitizeSnapshot({
  refreshSeconds: 'x',
  generatedAt: 'y',
  providers: [
    null,
    { id: 'weird', kind: 'opencode-go', status: 'ok', windows: [{ id: 'rolling', percent: '14.5' }, { id: 'nope', percent: 1 }] },
    { id: 'no-windows', kind: 'new-api', status: 'ok', quota: { unlimited: false, used: 'abc', limit: {} }, account: { status: 'ok', balance: 'abc', used: {}, currency: 'CNY' } },
    { id: 'acc', kind: 'deepseek-account', status: 'ok', wallets: [{ currency: 'CNY', balance: '12.3' }] },
  ],
})
const dirtyStrip = render(state(dirty, null, false, NOW), { t, wide: true })
check('脏数据摘要条仍可渲染', typeof dirtyStrip.type, 'string')
const dirtyOpen = render(state(dirty, null, true, NOW), { t, wide: true })
const dirtyBars = collect(dirtyOpen, (node) => hasClass(node, 'pq-bar-fill'))
check('脏数据下进度条宽度仍是合法 CSS', dirtyBars.map((bar) => bar.props.style.width), ['14.5%'])
check('脏数据下非数值用量显示破折号', texts(dirtyOpen).join(' | ').includes('—'), true)
check('脏数据下钱包照常显示', texts(dirtyOpen).join(' | ').includes('¥12.30'), true)

// 没有 t / 没有标准 kit 的极端情况
const noSeat = render(state(SNAPSHOT, null, false, NOW), {})
check('缺 t 与 kit 也不抛', typeof noSeat.type, 'string')

// --- 今日 Token 总用量：紧跟套餐额度的下一列 ------------------------------------------
// Host 快照里的 today（数值取自 2026-09-26 的真实统计形状）。
const TODAY_RAW = {
  status: 'ok',
  detail: null,
  day: '2026-09-26',
  dayStart: 1790352000000,
  sampledAt: NOW,
  tokens: 1234567,
  buckets: {
    uncachedInputTokens: 900000,
    outputTokens: 100000,
    cacheReadTokens: 200000,
    cacheWriteTokens: 34567,
  },
  sessions: [
    { id: 'session-a', cwd: 'D:\\work\\nova-web', subagent: false, tokens: 1000000 },
    { id: 'session-b', cwd: 'D:\\work\\design-lab', subagent: true, tokens: 234567 },
  ],
  sessionCount: 3,
  unresolved: 1,
  elapsedMs: 12,
}
const SNAPSHOT_TODAY = sanitizeSnapshot({ ...SNAPSHOT_RAW, today: TODAY_RAW })
const stripsOf = (tree) => collect(tree, (node) => hasClass(node, 'pq-dock-pill'))

const twoRows = render(state(SNAPSHOT_TODAY, null, false, NOW), { t })
const rows = stripsOf(twoRows)
check('一颗格子两颗胶囊', rows.length, 2)
check('左额度右今日', [texts(rows[0]).join(' '), texts(rows[1]).join(' ')], ['额度 14%', '今日 1.2M'])
check('两颗各带 data-role', rows.map((node) => node.props['data-role']), ['quota', 'today'])
check('今日胶囊状态 ok', rows[1].props['data-status'], 'ok')
check('今日行 title 三行（合计 / 区间 / 四个桶）', rows[1].props.title.split('\n'), [
  '今日 Token 总用量 1,234,567',
  '自 2026-09-26 00:00 起 · 3 个会话',
  '未缓存输入 900,000 · 输出 100,000 · 缓存读 200,000 · 缓存写 34,567',
])
check('今日行 aria-expanded=false', rows[1].props['aria-expanded'], false)

const todayOpen = render(state(SNAPSHOT_TODAY, null, 'today', NOW), { t, wide: true })
const todayPopover = first(todayOpen, 'pq-popover')
check('点今日行开的是今日弹层', todayPopover.props['aria-label'], '今日 Token 总用量')
check('今日弹层不再画套餐卡', collect(todayOpen, (node) => hasClass(node, 'pq-card')).length, 0)
check('今日弹层里的合计是大字', texts(first(todayOpen, 'pq-today-total')).join(''), '1,234,567')
const todayText = texts(todayPopover).join(' | ')
check('今日弹层四个桶都在', ['未缓存输入', '输出', '缓存读', '缓存写'].every((label) => todayText.includes(label)), true)
check('今日弹层带占比', todayText.includes('73%') && todayText.includes('3%'), true)
check('今日弹层按会话列（cwd 末段 + 子 agent 标注）', todayText.includes('nova-web') && todayText.includes('design-lab') && todayText.includes('子 agent'), true)
check('今日弹层标出没读到的会话', todayText.includes('另有 1 个会话这次没读到'), true)
check('今日弹层标注来源与统计时间', todayText.includes('Host 侧统计') && /统计于 \d{2}:\d{2}:\d{2}/.test(todayText), true)
check('今日弹层只有刷新按钮', collect(todayPopover, (node) => node.type === 'button' && hasClass(node, 'pq-btn')).map(buttonLabel), ['刷新'])
check('点开今日行时套餐那一行不展开', rows[0].props['aria-expanded'], false)

// 构成条：四个桶按占比拼一条，一眼看出「今天的量花在哪」；色块与行一一对应
const stackSegs = collect(todayOpen, (node) => hasClass(node, 'pq-stack-seg'))
check('构成条按四个桶的占比铺满', stackSegs.map((node) => node.props.style.width), ['73%', '8%', '16%', '3%'])
check('桶行前的色块与构成条同一顺序', collect(todayOpen, (node) => hasClass(node, 'pq-swatch')).map((node) => node.props['data-slot']), ['1', '2', '3', '4'])
check('桶行不是进度行（网格两列，不画进度条）', collect(todayOpen, (node) => hasClass(node, 'pq-row')).map((node) => node.props['data-kind']), ['bucket', 'bucket', 'bucket', 'bucket', 'session', 'session'])
// 小到不足 1% 的桶：四舍五入成 0 会读成「一点没用」，如实写 <1%
const tinyToday = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  today: { ...TODAY_RAW, tokens: 1000000, buckets: { uncachedInputTokens: 999000, outputTokens: 500, cacheReadTokens: 300, cacheWriteTokens: 200 } },
})
const tinyOpen = render(state(tinyToday, null, 'today', NOW), { t, wide: true })
const tinyPcts = collect(tinyOpen, (node) => hasClass(node, 'pq-pct')).map((node) => texts(node).join(''))
check('不足 1% 的桶写 <1% 而不是 0%', tinyPcts, ['100%', '<1%', '<1%', '<1%'])
// 同名会话（同一个 cwd 开了好几个）后面缀一小段 id，否则三行都叫 nova-web
check('会话名不重复时不加 id（省得满屏噪声）', collect(todayOpen, (node) => hasClass(node, 'pq-row-sid')).length, 0)
const dupToday = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  today: {
    ...TODAY_RAW,
    sessions: [
      { id: 'session-aaaa1111-2222', cwd: 'D:\\work\\nova-web', subagent: false, tokens: 500 },
      { id: 'session-bbbb2222-3333', cwd: 'D:\\work\\nova-web', subagent: false, tokens: 300 },
      { id: 'session-cccc3333-4444', cwd: 'D:\\work\\design-lab', subagent: false, tokens: 200 },
    ],
  },
})
const dupOpen = render(state(dupToday, null, 'today', NOW), { t, wide: true })
check('同名会话缀短 id（只有重名的那几行）', collect(dupOpen, (node) => hasClass(node, 'pq-row-sid')).map((node) => texts(node).join('')), [' aaaa1111', ' bbbb2222'])

// 老 Host（还没重启）：快照里没有 today 字段 → 如实说「需要重启」，绝不编一个 0
const noToday = stripsOf(render(state(SNAPSHOT, null, false, NOW), { t }))
check('没有 today 字段时今日胶囊给破折号', texts(noToday[1]).join(' '), '今日 —')
check('没有 today 字段时 title 说明重启', noToday[1].props.title.includes('需要重启 DSH'), true)
check('没有 today 字段时状态是 idle', noToday[1].props['data-status'], 'idle')
const noTodayOpen = render(state(SNAPSHOT, null, 'today', NOW), { t, wide: true })
check('没有 today 字段时弹层给一行说明', texts(first(noTodayOpen, 'pq-popover')).join(' | ').includes('需要重启 DSH'), true)

// 读失败 / 关掉：状态点与文案分开表达，不混成「0 tokens」
const todayError = sanitizeSnapshot({ ...SNAPSHOT_RAW, today: { ...TODAY_RAW, status: 'error', detail: 'listing-failed', tokens: null } })
const errorStrip = stripsOf(render(state(todayError, null, false, NOW), { t }))[1]
check('今日读失败：状态 error、值给破折号', [errorStrip.props['data-status'], texts(errorStrip).join(' ')], ['error', '今日 —'])
check('今日读失败：title 说原因', errorStrip.props.title.includes('listing-failed'), true)
const todayOff = sanitizeSnapshot({ ...SNAPSHOT_RAW, today: { ...TODAY_RAW, status: 'unavailable', detail: 'disabled', tokens: null } })
const offStrip = stripsOf(render(state(todayOff, null, false, NOW), { t }))[1]
check('今日关掉：状态 idle、title 说明', [offStrip.props['data-status'], offStrip.props.title.includes('已在插件配置里关掉')], ['idle', true])

// 脏 today：不崩、不出现 NaN（历史事故：渲染里抛一次 → slot 条目 abdicate）
const dirtyToday = sanitizeSnapshot({
  ...SNAPSHOT_RAW,
  today: {
    status: 'ok',
    tokens: 'x',
    buckets: { uncachedInputTokens: {}, outputTokens: 'nope' },
    sessions: [null, 'x', { id: 'session-y', tokens: 5 }],
    sessionCount: 'z',
    unresolved: 'y',
  },
})
const dirtyTodayTree = render(state(dirtyToday, null, 'today', NOW), { t, wide: true })
check('脏 today 仍可渲染', typeof dirtyTodayTree.type, 'string')
check('脏 today 不出现 NaN', texts(dirtyTodayTree).join(' | ').includes('NaN'), false)

// 两颗胶囊都在一行里：没有第二种窄栏形态（窄窗口由 dock 的省略号兜底）

// --- CSS 规则 -------------------------------------------------------------------------
const cssNode = collect(open, (node) => node.type === 'style')[0]
const css = cssNode.props.dangerouslySetInnerHTML.__html
function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(escaped + '\\{([^}]*)\\}'))
  return match === null ? '' : match[1]
}
check('css 没有写死颜色', /#[0-9a-fA-F]{3,8}\b/.test(css), false)
check('css 只用 --dsw-alias-* token', /--dsw-alias-[a-z0-9-]+/.test(css), true)
check('满档进度条用错误色 token', ruleBody('.pq-bar-fill[data-level=high]').includes('--dsw-alias-state-error-primary'), true)
check('警告档用警告色 token', ruleBody('.pq-bar-fill[data-level=warn]').includes('--dsw-alias-state-warn-primary'), true)
check('正常档用成功色 token', ruleBody('.pq-bar-fill[data-level=ok]').includes('--dsw-alias-state-success-primary'), true)
check('弹层用原生菜单面（不是自画的灰板）', ruleBody('.pq-popover').includes('--dsw-menu-surface-fill'), true)
check('状态点四态都有规则', ['idle', 'ok', 'warn', 'error'].every((status) => ruleBody('.pq-dot[data-status=' + status + ']').length > 0), true)
check('条目 id 独占（pq- 前缀）', css.includes('plan-quota') || css.includes('.pq-'), true)
check('「当前使用」徽标用模块面 token', ruleBody('.pq-inuse').includes('--dsw-alias-bg-module-platform'), true)
check('令牌输入框用原生字段几何（.5px border-l4 + layer-3 面）', ruleBody('.pq-set-input').includes('--dsw-alias-bg-layer-3') && ruleBody('.pq-set-input').includes('.5px solid var(--dsw-alias-border-l4)'), true)
check('表单报错用错误色 token', ruleBody('.pq-set-error').includes('--dsw-alias-state-error-primary'), true)
check('设置页按钮是 32px 一档（不是弹层的 28px 紧凑档）', ruleBody('.pq-set-btn').includes('height:32px') && ruleBody('.pq-set-btn').includes('--dsw-radius-md'), true)
check('千问授权按钮用主题 token 且无下划线', ruleBody('.pq-set-btn').includes('--dsw-alias-label-primary') && ruleBody('.pq-set-btn').includes('text-decoration:none'), true)
check('胶囊几何照这一行的统计胶囊（22px 高）', ruleBody('.pq-dock-pill').includes('height:22px'), true)
check('胶囊圆角走 radius-sm', ruleBody('.pq-dock-pill').includes('--dsw-radius-sm'), true)
check('悬停走交互态填充（不是 bg-layer）', ruleBody('.pq-dock-pill:hover').includes('--dsw-alias-interactive-bg-hover'), true)
check('读数可以省略、宽度夹在视口里（不把整行撑破）', ruleBody('.pq-dock-value').includes('text-overflow:ellipsis') && ruleBody('.pq-dock-pill').includes('max-width:min(260px,calc(100vw - 24px))'), true)
check('今日明细标签不按 56px 裁', ruleBody('.pq-today-label').includes('width:auto'), true)
// 观感这几条盯的是「面板像原生菜单面，而不是一块自画的灰板」：
check('弹层用原生菜单材质（半透明 + 背景模糊）', ruleBody('.pq-popover').includes('--dsw-menu-surface-fill') && ruleBody('.pq-popover').includes('backdrop-filter'), true)
check('弹层用原生阴影 token（prominent，菜单/弹层那一档）', ruleBody('.pq-popover').includes('--dsw-elevation-prominent'), true)
check('弹层不留 rgba 兜底（浅色主题下会发黑）', /rgba?\(/.test(css), false)
check('弹层宽度夹在视口里', ruleBody('.pq-popover').includes('calc(100vw - 24px)'), true)
check('卡片是「面上再分一层」而不是自画边框色', ruleBody('.pq-card').includes('--dsw-alias-bg-layer-1'), true)
check('进度条槽有颜色（不然只剩填充，条看着是断的）', ruleBody('.pq-bar').includes('--dsw-alias-bg-skeleton'), true)
check('数字行用 tabular-nums 对齐位数', ruleBody('.pq-row-value').includes('tabular-nums'), true)
check('顶栏细线分隔标题与内容', ruleBody('.pq-panel-head').includes('border-bottom'), true)
check('动效可关（prefers-reduced-motion）', css.includes('prefers-reduced-motion'), true)

// --- 重排后的结构（这些是「观感」的另一半：格子顺序错了会当场画歪）---------------------
const popoverText = texts(popover).join(' | ')
check('读不出来的原因只说一次（不再和明细行重复一遍）', (popoverText.match(/未登录/g) ?? []).length, 1)
check('正常不再占一行字（绿灯就是正常）', popoverText.includes('正常'), false)
check('不正常的才配胶囊：未配置 / 需要令牌', collect(open, (node) => hasClass(node, 'pq-pill')).map((node) => texts(node).join('')), ['未配置', '需要令牌'])
check('不正常的胶囊有语义色', collect(open, (node) => hasClass(node, 'pq-pill')).map((node) => node.props['data-tone']), ['warn', 'warn'])
// 进度行：四格固定 —— 没有重置时间也要占住那一格，否则进度条会滑进数字列（网格按顺序填格子）。
const hotRow = collect(hotOpen, (node) => hasClass(node, 'pq-row'))[0]
check('进度行四格固定', [
  hotRow.props.children.length,
  hotRow.props.children[0].props.className,
  texts(hotRow.props.children[1]).join(''),
  hotRow.props.children[2].props.className,
  hotRow.props.children[3],
], [4, 'pq-row-label', '', 'pq-bar-line', null])
check('百分比在进度条那一排的右端', texts(first(hotRow.props.children[2], 'pq-row-value')).join(''), '95%')
check('进度条与百分比同排（条能占满整行）', collect(hotRow.props.children[2], (node) => hasClass(node, 'pq-bar')).length, 1)

// --- 主数字：只有「确实是数」的第一行才放大 -------------------------------------------
const planRows = collect(planOpen, (node) => hasClass(node, 'pq-row'))
check('钱那一行放大（套餐额度）', planRows.map((node) => node.props['data-hero']), [true, false])
const noPlanRows = collect(noPlanOpen, (node) => hasClass(node, 'pq-row'))
check('说明性文字不当大字（「未订阅 Token Plan」不放大）', noPlanRows.map((node) => node.props['data-hero']), [false, false])

// --- 换模型：settings/document-updated → 立刻重拉快照（不穿透上游探测）----------------
const listeners = []
const fetches = []
const realFetch = globalThis.fetch
const liveQueue = state(SNAPSHOT, null, false, NOW)
const live = makeLiveReact(liveQueue)
// 这个替身每次重渲染都会重跑 effect（React 的 deps 语义不在测试范围内），
// 所以让 fetch 永不 resolve：否则「响应 → setState → 再渲染 → 再 fetch」会自激成死循环。
// 本用例只断言「请求发了几次、URL 是什么」，不需要响应回来。
globalThis.fetch = (url) => {
  fetches.push(String(url))
  return new Promise(() => {})
}
try {
  const liveRegistry = mount(liveQueue, {
    react: live.React,
    remote: { $on(event, callback) { listeners.push({ event, callback }); return () => listeners.push({ event: 'dispose' }) } },
  })
  const tree = live.start(liveRegistry.registrations[0].component, { t, wide: true })
  check('订阅了设置变更事件', listeners.map((entry) => entry.event), ['settings/document-updated'])
  check('挂载后拉一次快照，且不穿透缓存', fetches, ['/plugins/dsh-plan-quota/snapshot'])
  check('挂载期渲染树照常', typeof tree.type, 'string')
  listeners[0].callback()
  await new Promise((resolve) => setTimeout(resolve, logic.SELECTION_REFRESH_DEBOUNCE_MS + 80))
  check('换模型事件后防抖重拉一次，且不穿透缓存', fetches, ['/plugins/dsh-plan-quota/snapshot', '/plugins/dsh-plan-quota/snapshot'])
} finally {
  live.dispose()
  globalThis.fetch = realFetch
}

// --- 「其他套餐」折叠行：点击展开/收起，无在用时不画折叠行 ---------------------------------
// 用 makeLiveReact：点击 → setGroupOpen → 真的重渲染。fetch 永不 resolve、document 给最小替身（同上）。
const foldQueue = state(SNAPSHOT, null, true, NOW)
const foldLive = makeLiveReact(foldQueue)
const realFetchFold = globalThis.fetch
const realDocumentFold = globalThis.document
// fetch 永不 resolve：响应会触发 setState → 再渲染，在这个替身里会自激。
globalThis.fetch = () => new Promise(() => {})
globalThis.document = { addEventListener() {}, removeEventListener() {} }
try {
  const foldRegistry = mount(foldQueue, { react: foldLive.React })
  const foldComponent = foldRegistry.registrations[0].component
  const foldTree = () => foldLive.start(foldComponent, { t, wide: true })
  const foldRowOf = (tree) => collect(tree, (node) => hasClass(node, 'pq-fold'))[0]

  // 默认：无在用，三张卡直接列出，没有折叠行。先确认弹层真的渲染了（否则「没有折叠行」是假阳性）。
  check('交互前：弹层已渲染', first(foldTree(), 'pq-popover') === undefined ? 0 : 1, 1)
  check('交互前：无在用时没有折叠行', foldRowOf(foldTree()), undefined)
  // 有在用时才有折叠行：换成 demoapi 在用，初始折叠。
  const usingQueue = state(USING_DEMOAPI, null, true, NOW)
  const usingLive = makeLiveReact(usingQueue)
  const usingRegistry = mount(usingQueue, { react: usingLive.React })
  const usingTree = () => usingLive.start(usingRegistry.registrations[0].component, { t, wide: true })
  const usingFold = foldRowOf(usingTree())
  check('有在用：折叠行存在且初始 aria-expanded=false', [usingFold.props['aria-expanded'], texts(usingFold).join('')], [false, '其他套餐 · 2▾'])
  usingFold.props.onClick()
  const usingOpenTree = usingTree()
  check('点击后展开：aria-expanded=true、箭头翻转', [foldRowOf(usingOpenTree).props['aria-expanded'], texts(foldRowOf(usingOpenTree)).join('')], [true, '其他套餐 · 2▴'])
  check('点击后展开：其余两张卡出现（在用的仍在最上面）', collect(usingOpenTree, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key), ['demoapi', 'deepseek-account', 'opencodego'])
  foldRowOf(usingOpenTree).props.onClick()
  const usingClosedAgain = usingTree()
  check('再点一次收起：回到折叠态', [foldRowOf(usingClosedAgain).props['aria-expanded'], collect(usingClosedAgain, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key)], [false, ['demoapi']])
  usingLive.dispose()

  // 「每次打开都从折叠开始」：用户展开过 → 关掉弹层 → 再打开，折叠行应回到收起。
  // 重置发生在打开入口的 onClick（setGroupOpen(false) + setOpen('quota')），所以这里直接调用那个入口。
  const reopenQueue = state(USING_DEMOAPI, null, true, NOW, undefined, true)
  const reopenLive = makeLiveReact(reopenQueue)
  const reopenRegistry = mount(reopenQueue, { react: reopenLive.React })
  const reopenComponent = reopenRegistry.registrations[0].component
  const reopenTree = () => reopenLive.start(reopenComponent, { t, wide: true })
  check('前提：弹层开着且已展开', [foldRowOf(reopenTree()).props['aria-expanded'], collect(reopenTree(), (node) => hasClass(node, 'pq-card')).length], [true, 3])
  // 关弹层：直接写状态（等价于点外部 / Esc 的 setOpen(false)）。
  reopenQueue[2] = false
  reopenLive.start(reopenComponent, { t, wide: true })
  // 再打开：额度胶囊的 onClick，它走「打开」分支。
  const quotaTrigger = collect(reopenTree(), (node) => hasClass(node, 'pq-dock-pill-quota'))[0]
  quotaTrigger.props.onClick()
  const reopened = reopenTree()
  check('再打开后折叠行回到收起（每次打开从折叠开始）', [foldRowOf(reopened).props['aria-expanded'], collect(reopened, (node) => hasClass(node, 'pq-card')).map((node) => node.props.key)], [false, ['demoapi']])
  reopenLive.dispose()

  // 窄栏形态已撤掉：只有这两颗胶囊，没有第二种入口要单独验证。

  // 注意：这个替身对每个 effect 都「每次 flush 重跑」（不实现 deps 比较），所以快照请求数在这里会随交互增长。
  // 真实 React 只在 deps 变化时才重跑快照 effect，折叠交互不会多发请求；这一点本替身模拟不了，因此不在这里断言请求数。
  // 折叠的正确性由上面的树结构断言覆盖。
} finally {
  foldLive.dispose()
  globalThis.fetch = realFetchFold
  globalThis.document = realDocumentFold
}

// --- 会话/模型一变就重渲染：快照 state 一格没动，摘要已经换了 -----------------------------
// 这条专门盯「以发送按钮/配置写入事件为触发」的老毛病：换会话换模型不需要任何请求或事件，
// 会话投影一变就重渲染。快照 GET 永不 resolve —— 能换的只可能是实时选择那一路。
const followQueue = state(SNAPSHOT, null, false, NOW)
const follow = makeLiveReact(followQueue)
const realFetchFollow = globalThis.fetch
globalThis.fetch = () => new Promise(() => {})
try {
  const sessionState = { current: SESSION_A_DEMOAPI }
  const followRegistry = mount(followQueue, { react: follow.React, remote: { $on() { return () => {} } } })
  const followProps = { t, useSessions: (selector) => selector(sessionState.current) }
  const first = follow.start(followRegistry.registrations[0].component, followProps)
  check('实时跟随：挂载时 title 按当前会话显示', quotaPill(first).props.title.includes('demoapi · 账号余额需个人访问令牌'), true)
  sessionState.current = SESSION_B_GO
  const second = follow.start(followRegistry.registrations[0].component, followProps)
  check('换会话立刻换读数，且快照 state 没动过', [
    texts(quotaPill(second)).join(''),
    followQueue[0] === SNAPSHOT,
  ], ['额度14%', true])
  sessionState.current = listState('session-b', { 'session-b': { provider: 'deepseek-account', model: 'deepseek-flash' } })
  const third = follow.start(followRegistry.registrations[0].component, followProps)
  check('换成读不出来的那家也如实跟着走', quotaPill(third).props.title.includes('DeepSeek 账号 · 未登录'), true)
} finally {
  follow.dispose()
  globalThis.fetch = realFetchFollow
}

// --- 弹层必须挂到 document.body（composer 的 will-change: transform 会把 fixed 包含块换成卡片）---
// 留在输入框卡片里时，视口坐标的 left/bottom 会整体偏到卡片外 —— 用户报的「点开就超出边界」。
const bodyNode = { id: 'portal-body' }
const portalDocument = {
  body: bodyNode,
  addEventListener() {},
  removeEventListener() {},
}
const realDocumentPortal = globalThis.document
globalThis.document = portalDocument
try {
  const portalRegistry = mount([undefined, null, true, null, { key: 0, force: false }, NOW], {
    reactDom: {
      createPortal(node, layer) {
        return { ...node, __portalLayer: layer }
      },
    },
  })
  const portalTree = expand(portalRegistry.registrations[0].component({ t }))
  const portalPopover = first(portalTree, 'pq-popover')
  check('有 react-dom：弹层像官方 composer 浮层一样 createPortal 到 document.body', portalPopover === undefined ? null : portalPopover.__portalLayer, bodyNode)
} finally {
  if (realDocumentPortal === undefined) delete globalThis.document
  else globalThis.document = realDocumentPortal
}
const inlinePopover = first(open, 'pq-popover')
check('没有 react-dom / body（测试替身）：弹层就地渲染，不抛', [inlinePopover === undefined ? 0 : 1, inlinePopover === undefined ? null : inlinePopover.__portalLayer], [1, null])

// --- 设置页（settings.section）：显示偏好与凭据管理 -------------------------------------
const settingsState = (snapshot, error, reload) => [snapshot, error, reload === undefined ? { key: 0, force: false } : reload]
const settingsTree = renderSlot(settingsState(SNAPSHOT), 'settings.section', { t }, {})
check('设置页根壳', settingsTree.props.className, 'pq-set')
const settingsText = texts(settingsTree).join(' | ')
check('设置页标题与说明', [
  first(settingsTree, 'pq-set-title')?.props.children,
  settingsText.includes('管理余额来源、凭据与显示方式'),
], ['套餐余额', true])
check('设置页有两个分区：显示与刷新 / 服务与凭据', collect(settingsTree, (node) => hasClass(node, 'pq-set-section-title')).map((node) => texts(node).join('')), ['显示与刷新', '服务与凭据'])
const prefRows = collect(settingsTree, (node) => hasClass(node, 'pq-set-row'))
check('设置页偏好行（今日 / 自动刷新）', prefRows.map((node) => texts(first(node, 'pq-set-row-label')).join(' | ')), ['今日 Token 用量', '自动刷新间隔'])
const prefSwitch = first(settingsTree, 'pq-set-switch')
check('「今日 Token 用量」是开关，默认开', [prefSwitch.props.role, prefSwitch.props['aria-checked'], prefSwitch.props['aria-label']], ['switch', true, '今日 Token 用量'])
const prefSelect = collect(settingsTree, (node) => node.type === 'select')[0]
check('自动刷新是原生下拉，默认跟随插件配置', [prefSelect.props.value, collect(prefSelect, (node) => node.type === 'option').map((node) => texts(node).join('')), collect(prefSelect, (node) => node.type === 'option').map((node) => node.props.value)], ['default', ['跟随插件配置', '1 分钟', '5 分钟', '15 分钟', '30 分钟'], ['default', '60', '300', '900', '1800']])
const settingsCards = collect(settingsTree, (node) => hasClass(node, 'pq-set-provider'))
check('设置页列出全部发现的服务（不以选中为由折叠）', settingsCards.map((node) => node.props.key), ['opencodego', 'demoapi', 'deepseek-account'])
check('每个服务一个状态胶囊', collect(settingsTree, (node) => hasClass(node, 'pq-set-pill')).map((node) => [texts(node).join(''), node.props['data-tone']]), [
  ['已连接', 'ok'],
  ['需要令牌', 'warn'],
  ['未配置', 'warn'],
])
const settingsCounts = collect(settingsTree, (node) => hasClass(node, 'pq-set-count')).map((node) => texts(node).join(''))
check('设置页写出已连接数量', settingsCounts.includes('已连接 1 / 3'), true)
check('已连接的服务在设置页先给两个读数（不是只有状态灯）', collect(settingsTree, (node) => hasClass(node, 'pq-set-metric-label')).map((node) => texts(node).join('')).slice(0, 2), ['5 小时', '每周'])
check('没 PAT 时设置页给密码型令牌输入框', (() => {
  const input = collect(settingsTree, (node) => node.type === 'input')[0]
  return [input === undefined ? null : input.props.type, input === undefined ? null : input.props.placeholder, input === undefined ? null : input.props.value]
})(), ['password', '粘贴个人访问令牌（PAT）', ''])
const settingsForms = collect(settingsTree, (node) => hasClass(node, 'pq-set-form'))
check('设置页的令牌表单只出现一次（弹层里已没有）', settingsForms.length, 1)
check('令牌说明面向用户（控制台 → 个人访问令牌），不把 env 名当主流程', texts(settingsForms[0]).join(' | ').includes('个人访问令牌') && !texts(settingsForms[0]).join(' | ').includes('DEMOAPI_CONSOLE_TOKEN'), true)
const settingsSave = collect(settingsTree, (node) => hasClass(node, 'pq-form-save'))[0]
check('令牌没填时「保存」禁用', [settingsSave === undefined ? null : buttonLabel(settingsSave), settingsSave === undefined ? null : settingsSave.props.disabled], ['保存', true])
check('设置页写明凭据只在本机', settingsText.includes('凭据只保存在本机') && settingsText.includes('浏览器只提交凭据表单，不保存密钥'), true)
check('设置页不写死控制台接口地址', settingsText.includes('https://cli.qianwenai.com/data/v2/api.json'), false)

const patSettings = renderSlot(settingsState(SNAPSHOT_PAT), 'settings.section', { t }, {})
const demoapiPatCard = collect(patSettings, (node) => hasClass(node, 'pq-set-provider') && node.props.key === 'demoapi')[0]
check('已有 PAT：设置页显示「令牌已保存」', texts(collect(demoapiPatCard, (node) => hasClass(node, 'pq-set-auth-state'))[0]).join(''), '令牌已保存')
check('已有 PAT：设置页给更换 / 清除，不再默认亮输入框', [
  collect(demoapiPatCard, (node) => node.type === 'button' && hasClass(node, 'pq-set-btn')).map(buttonLabel),
  collect(demoapiPatCard, (node) => node.type === 'input').length,
], [['更换令牌', '清除令牌'], 0])

const qianwenSettingTree = renderSlot(settingsState(QIANWEN_LOGIN_REQUIRED), 'settings.section', { t }, {})
check('千问没登录：设置页给登录按钮', collect(qianwenSettingTree, (node) => hasClass(node, 'pq-qw-login')).map(buttonLabel), ['登录千问AI平台'])
check('千问没登录：设置页说明为什么（控制台登录态）', texts(qianwenSettingTree).join(' | ').includes('需要控制台登录'), true)
const qianwenOkSettings = renderSlot(settingsState(QIANWEN_SNAPSHOT), 'settings.section', { t }, {})
check('千问已登录：设置页显示已连接并允许重新登录', [
  collect(qianwenOkSettings, (node) => hasClass(node, 'pq-set-auth-state')).map((node) => texts(node).join('')),
  collect(qianwenOkSettings, (node) => hasClass(node, 'pq-qw-login')).map(buttonLabel),
], [['千问控制台已登录'], ['重新登录']])
const qianwenReadonlySettings = renderSlot(settingsState(QIANWEN_READONLY), 'settings.section', { t }, {})
check('千问凭据来自环境变量：设置页不给登录按钮，并说明来源', [
  collect(qianwenReadonlySettings, (node) => hasClass(node, 'pq-qw-login')).length,
  texts(qianwenReadonlySettings).join(' | ').includes('启动 DSH 的环境里更新'),
], [0, true])

check('设置页加载态', texts(renderSlot(settingsState(undefined, null), 'settings.section', { t }, {})).join(' | ').includes('正在读取服务状态'), true)
const settingsErrorTree = renderSlot(settingsState(null, 'HTTP 500'), 'settings.section', { t }, {})
const settingsErrorText = texts(settingsErrorTree).join(' | ')
check('设置页错误态给标题、原因与刷新', [settingsErrorText.includes('没能读取服务状态'), settingsErrorText.includes('HTTP 500'), collect(settingsErrorTree, (node) => node.type === 'button' && hasClass(node, 'pq-set-btn')).map(buttonLabel)], [true, true, ['刷新']])
const modelCalls = []
const emptySettingsTree = renderSlot(settingsState(sanitizeSnapshot({ providers: [] })), 'settings.section', { t }, { settingsNavigation: { open(payload) { modelCalls.push(payload) } } })
check('设置页空态给引导', texts(emptySettingsTree).join(' | ').includes('还没有发现可查询的服务'), true)
const openModels = collect(emptySettingsTree, (node) => node.type === 'button' && buttonLabel(node) === '打开模型设置')[0]
check('设置页空态有「打开模型设置」按钮', typeof openModels, 'object')
openModels.props.onClick()
check('「打开模型设置」跳到内置 models 分节', modelCalls, [{ section: 'models' }])
check('没有设置导航时不画「打开模型设置」', collect(renderSlot(settingsState(sanitizeSnapshot({ providers: [] })), 'settings.section', { t }, {}), (node) => node.type === 'button' && buttonLabel(node) === '打开模型设置').length, 0)
const dirtySettings = renderSlot(settingsState(sanitizeSnapshot({ providers: [{ id: 'x', kind: 'new-api', status: 'weird' }] })), 'settings.section', { t }, {})
check('脏 provider 进设置页也不崩', typeof dirtySettings.type, 'string')

// --- 设置页里填 PAT：POST 给 Host → 重新拉快照（与旧弹层表单同一条路由） -----------------
const oneDemoapi = sanitizeSnapshot({ ...SNAPSHOT_RAW, providers: [SNAPSHOT_RAW.providers[1]], selection: null })
// settings 的 state 队列：[snapshot, error, reload]，再往后是 ConsoleTokenForm 的 [value, editing, busy, error, saved, confirmClear]。
const formQueue = [oneDemoapi, null, { key: 0, force: false }, '', false, false, null, false, false]
const formLive = makeLiveReact(formQueue)
const formFetches = []
const realFetchForForm = globalThis.fetch
globalThis.fetch = (url, init) => {
  const method = init !== null && init !== undefined && typeof init.method === 'string' ? init.method : 'GET'
  formFetches.push({ url: String(url), method, body: init !== null && init !== undefined && typeof init.body === 'string' ? init.body : null })
  if (String(url).includes('console-token')) {
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, provider: 'demoapi', env: 'DEMOAPI_CONSOLE_TOKEN' }) })
  }
  // 快照 GET 永不 resolve（响应会触发 setState → 再渲染 → 再 fetch 自激）。
  return new Promise(() => {})
}
try {
  const formRegistry = mount(formQueue, { react: formLive.React })
  const settingsComponent = registrationOf(formRegistry, 'settings.section').component
  const formTree = formLive.start(settingsComponent, { t })
  const liveInput = collect(formTree, (node) => node.type === 'input')[0]
  check('设置页输入框是密码型且初始为空', [liveInput.props.type, liveInput.props.value], ['password', ''])
  liveInput.props.onChange({ target: { value: 'pat-live' } })
  const filled = formLive.start(settingsComponent, { t })
  const liveSave = collect(filled, (node) => hasClass(node, 'pq-form-save'))[0]
  check('填了令牌后设置页「保存」可点', liveSave.props.disabled, false)
  liveSave.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 60))
  const posted = formFetches.filter((call) => call.url === '/plugins/dsh-plan-quota/console-token')
  check('点保存就 POST 给 Host', [posted.length, posted[0].method, JSON.parse(posted[0].body)], [1, 'POST', { provider: 'demoapi', token: 'pat-live' }])
  check('保存成功后穿透缓存重拉快照', formFetches.some((call) => call.url === '/plugins/dsh-plan-quota/snapshot?refresh=1'), true)
  const afterSave = formLive.start(settingsComponent, { t })
  check('保存成功后清空输入框（令牌不留在界面）', collect(afterSave, (node) => node.type === 'input')[0].props.value, '')
  check('保存成功后给出反馈', texts(afterSave).join(' | ').includes('已保存，正在重新读取'), true)
  check('保存成功后不再把令牌留在任何 props 里', JSON.stringify(afterSave).includes('pat-live'), false)
} finally {
  formLive.dispose()
  globalThis.fetch = realFetchForForm
}

// --- 显示偏好：设置页开关 → localStorage → 统计行立刻少一颗胶囊 --------------------------
const prefsMemory = new Map()
const prefsGlobal = {
  getItem(key) { return prefsMemory.has(key) ? prefsMemory.get(key) : null },
  setItem(key, value) { prefsMemory.set(key, String(value)) },
}
const realLocalStorage = globalThis.localStorage
globalThis.localStorage = prefsGlobal
try {
  const defaultDock = render(state(SNAPSHOT, null, false, NOW), { t })
  check('默认两颗胶囊都在', pillsOf(defaultDock).map((node) => node.props['data-role']), ['quota', 'today'])
  const prefTree = renderSlot(settingsState(SNAPSHOT), 'settings.section', { t }, {})
  first(prefTree, 'pq-set-switch').props.onClick()
  check('关掉今日开关就写进 localStorage（不带任何密钥）', JSON.parse(prefsMemory.get(logic.PREFS_KEY)), { showToday: false, refreshSeconds: null })
  collect(prefTree, (node) => node.type === 'select')[0].props.onChange({ target: { value: '900' } })
  check('换刷新间隔也写进 localStorage', JSON.parse(prefsMemory.get(logic.PREFS_KEY)), { showToday: false, refreshSeconds: 900 })
  const hiddenDock = render(state(SNAPSHOT, null, false, NOW), { t })
  check('关掉今日后输入框下沿只剩额度胶囊', pillsOf(hiddenDock).map((node) => node.props['data-role']), ['quota'])
  const hiddenToday = render(state(SNAPSHOT, null, 'today', NOW), { t })
  check('关掉今日后即使之前开着今日弹层也不渲染', collect(hiddenToday, (node) => hasClass(node, 'pq-popover')).length, 0)
  const prefTreeAgain = renderSlot(settingsState(SNAPSHOT), 'settings.section', { t }, {})
  check('重开设置页读回偏好', [first(prefTreeAgain, 'pq-set-switch').props['aria-checked'], collect(prefTreeAgain, (node) => node.type === 'select')[0].props.value], [false, '900'])
} finally {
  if (realLocalStorage === undefined) delete globalThis.localStorage
  else globalThis.localStorage = realLocalStorage
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures > 0) process.exit(1)
