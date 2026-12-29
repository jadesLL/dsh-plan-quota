// 插件自带设置必须挂在**设置导航根级**（settings.section），
// 不挤进别人自带的「设置 → 通用」（settings.general.item）。
// 套餐余额的凭据与显示偏好放在这里，输入框下沿的弹层只负责看数。
//
// 这份测试直接把设置面板会投影出来的账本算一遍：每个插件注册在哪个 slot、id / order 是多少、
// 中文导航名解析成什么、有没有人还往「通用」里塞行。
// 为什么不用真 SlotCore：这里要验的是**注册项**（不是渲染），所以用最小 ctx 替身真跑 apply()，
// 真 React 只在渲染测试里有必要。
// Run: node tests/run.mjs（也可以单独 node tests/settings-sections/nav.test.mjs）
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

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

/** 真跑一个插件的 client.js apply()，收集它注册进 slot 的条目 / 字典 / 清理函数。 */
function mount(rel) {
  const source = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  let spec = null
  const cleanups = []
  const dicts = new Map()
  const registrations = []
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      const merged = { ...(props || {}) }
      if (children.length === 1) merged.children = children[0]
      else if (children.length > 1) merged.children = children
      return { type, props: merged }
    },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}] },
    useEffect() {},
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
    useCallback(fn) { return fn },
    memo(component) { return component },
    useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
  }
  const window = {
    __ModuleLoader__: { load(candidate) { spec = candidate } },
    addEventListener() {},
    removeEventListener() {},
  }
  const require = (id) => {
    if (id === 'react') return React
    throw new Error(`unexpected require(${id})`)
  }
  const previousWindow = globalThis.window
  const previousStorage = globalThis.localStorage
  const previousFetch = globalThis.fetch
  globalThis.window = window
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  // apply() 里的状态轮询会真 fetch：给个空回包，别让测试挂着等网络。
  globalThis.fetch = () => Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
  const ctx = {
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return () => {}
    },
    locale: {
      register(namespace, dictionaries) { dicts.set(namespace, dictionaries); return () => {} },
      bind(namespace) {
        return (key) => {
          const dictionaries = dicts.get(namespace)
          return dictionaries && dictionaries.zh && typeof dictionaries.zh[key] === 'string' ? dictionaries.zh[key] : key
        }
      },
      bind(namespace) {
        return (key) => {
          const dictionaries = dicts.get(namespace)
          return dictionaries && dictionaries.zh && typeof dictionaries.zh[key] === 'string' ? dictionaries.zh[key] : key
        }
      },
    },
    slots: {
      inject(_key, callback) { callback(); return () => {} },
      register(options, component) { registrations.push({ options, component }); return () => {} },
    },
    // 另外几个插件在 apply() 里碰一下的边界服务（这里只关心 slot 注册）。
    provide() { return () => {} },
    get() { return null },
    on() { return () => {} },
    inject() { return () => {} },
  }
  try {
    // eslint-disable-next-line no-new-func
    new Function('window', 'require', source)(window, require)
    if (spec === null) throw new Error('client.js did not call window.__ModuleLoader__.load')
    spec.factory(require).apply(ctx)
  } finally {
    globalThis.window = previousWindow
    globalThis.localStorage = previousStorage
    globalThis.fetch = previousFetch
  }
  return { registrations, dicts, cleanups }
}

/** 当前应出现在设置导航根级的插件设置页。 */
const SECTIONS = [
  { plugin: 'dsh-plan-quota', rel: 'plugins/dsh-plan-quota/client.js', ns: 'plan-quota', id: 'plan-quota', order: 40, label: '套餐余额' },
]

const ledger = []
for (const target of SECTIONS) {
  try {
    const app = mount(target.rel)
    const own = app.registrations.filter((entry) => entry.options && entry.options.name === 'settings.section' && entry.options.locale === target.ns)
    const general = app.registrations.filter((entry) => entry.options && entry.options.name === 'settings.general.item')
    const entry = own[0]
    const navLabel = entry !== undefined && typeof entry.options.label === 'function' ? entry.options.label() : null
    ledger.push({ ...target, entry, navLabel, generalRows: general.length, ok: own.length === 1 && typeof entry.component === 'function' })
    for (const cleanup of app.cleanups) {
      try { cleanup() } catch { /* 清理失败不影响结论 */ }
    }
  } catch (error) {
    ledger.push({ ...target, entry: undefined, navLabel: null, generalRows: -1, ok: false, error: String(error && error.message ? error.message : error) })
  }
}

for (const row of ledger) {
  check(`${row.plugin}: 注册在根级 settings.section（id / order）`, row.entry === undefined ? null : [row.entry.options.id, row.entry.options.order], [row.id, row.order])
  check(`${row.plugin}: 导航名是中文短名（label thunk 解析得出来）`, row.navLabel, row.label)
  check(`${row.plugin}: 不再往「通用」里塞设置行`, row.generalRows, 0)
  check(`${row.plugin}: 组件可直接交给 slot`, row.entry === undefined ? null : typeof row.entry.component, 'function')
  if (row.error !== undefined) check(`${row.plugin}: apply() 能跑`, row.error, undefined)
}

// 导航按 order 升序投影：只保留套餐余额一节。
const orders = ledger.map((row) => row.order).sort((a, b) => a - b)
check('设置导航顺序 = 套餐余额', orders, [40])
check('section id 互不重复（list slot 里顶掉别人就是事故）', new Set(ledger.map((row) => row.entry && row.entry.options.id)).size, 1)

// 字典：设置页标题、说明、空态与反馈的中英键必须齐（缺一个界面上就是一串 key）。
const REQUIRED_KEYS = [
  'settings.title', 'settings.desc', 'settings.preferences', 'settings.services',
  'settings.showToday', 'settings.refresh', 'settings.openModelSettings', 'settings.tokenConnected',
  'settings.tokenHelp', 'settings.qianwenConnected', 'settings.qianwenHelp', 'settings.privacyTitle',
]
for (const target of SECTIONS) {
  const app = mount(target.rel)
  const dictionaries = app.dicts.get(target.ns)
  check(`${target.plugin}: 设置页 zh/en 字典齐全`, [dictionaries.zh, dictionaries.en].map((d) => REQUIRED_KEYS.filter((key) => typeof d[key] !== 'string')), [[], []])
  for (const cleanup of app.cleanups) {
    try { cleanup() } catch { /* 同上 */ }
  }
}

console.log(`\n${checks - failures}/${checks} 项通过`)
process.exit(failures === 0 ? 0 : 1)
