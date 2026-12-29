// 抽取 Host 半侧（plugins/dsh-plan-quota/index.js）的 pure-logic 区段在 Node 里求值，
// 用真实抓到的网关报文当样例，断言解析、识别与配置规范化。
// Run: node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const HOST = path.join(process.cwd(), 'plugins', 'dsh-plan-quota', 'index.js')
const source = fs.readFileSync(HOST, 'utf8')
const start = source.indexOf('// #region pure-logic')
const end = source.indexOf('// #endregion pure-logic')
if (start < 0 || end < 0) throw new Error('pure-logic markers missing in index.js')
const region = source.slice(start, end)

const exported = [
  'KIND',
  'UNLIMITED_SENTINEL',
  'inferKind',
  'apiBase',
  'serviceOrigin',
  'goUsageUrl',
  'billingUrls',
  'deepseekBalanceUrl',
  'deriveConsoleTokenEnv',
  'consoleTokenEnvOf',
  'finiteNumber',
  'clampNumber',
  'parseGoUsage',
  'commandCodeWindow',
  'parseCommandCodeCredits',
  'parseNewApiSubscription',
  'parseNewApiUsage',
  'parseNewApiUserSelf',
  'parseGatewayStatus',
  'quotaToAmount',
  'displayCurrency',
  'parseDeepseekBalance',
  'parseAccountWallets',
  'currencySymbolFor',
  'providerRowsFromConfiguration',
  'normalizeExplicitProviders',
  'mergeProviderSpecs',
  'sanitizeConfig',
  'sanitizeSelection',
  'TOKEN_BUCKET_KEYS',
  'bucketsFromUsage',
  'readBucketValue',
  'addBuckets',
  'subBuckets',
  'totalBuckets',
  'foldUsageEvents',
  'usageOfEvent',
  'startOfLocalDay',
  'localDayKey',
  'QIANWEN',
  'isQianwenHost',
  'qianwenDeviceCodeUrl',
  'qianwenDeviceTokenUrl',
  'parseQianwenEnvelope',
  'parseQianwenBalance',
  'parseQianwenInstances',
  'qianwenEndTime',
  'parseQianwenPlan',
  'pickQianwenPlan',
  'parseQianwenDeviceStart',
  'parseQianwenDevicePoll',
  'parseQianwenUser',
  'qianwenCredentialOf',
  'qianwenCredentialValue',
  'qianwenCredentialExpired',
]
// eslint-disable-next-line no-new-func
const logic = new Function(`${region}\nreturn { ${exported.join(', ')} }`)()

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

// --- 实测报文（2026-09-25 抓自本机真实网关） ------------------------------------------
const GO_USAGE = {
  usage: {
    rolling: { status: 'ok', percent: 14, resetsAt: '2026-09-25T12:46:19.948Z' },
    weekly: { status: 'ok', percent: 13, resetsAt: '2026-09-28T00:00:00.000Z' },
    monthly: { status: 'ok', percent: 6, resetsAt: '2026-10-24T15:21:20.000Z' },
  },
}
const NEWAPI_SUBSCRIPTION = {
  object: 'billing_subscription',
  has_payment_method: true,
  soft_limit_usd: 100000000,
  hard_limit_usd: 100000000,
  system_hard_limit_usd: 100000000,
  access_until: 0,
}
const NEWAPI_USAGE = { object: 'list', total_usage: 1234567.8 }
// 账号级余额要「个人访问令牌」才读得到（relay key 打 /api/user/self 是 401）。
const NEWAPI_USER_SELF = { success: true, message: '', data: { id: 3, username: 'demo', quota: 500000, used_quota: 1000000 } }
const NEWAPI_USER_SELF_UNLIMITED = { success: true, message: '', data: { id: 3, username: 'demo', quota: -1, used_quota: 1000000 } }
const NEWAPI_STATUS = {
  data: {
    system_name: '示例 API 管理平台',
    version: 'v1.0.0-rc.26',
    quota_display_type: 'CNY',
    quota_per_unit: 500000,
    usd_exchange_rate: 6.9,
    custom_currency_symbol: '¤',
    display_in_currency: true,
  },
}
const DEEPSEEK_BALANCE = {
  is_available: true,
  balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }],
}

// --- 网关识别 ------------------------------------------------------------------------
check('Go 网关识别', logic.inferKind('https://opencode.ai/zen/go/v1'), 'opencode-go')
check('Zen（非 Go）暂不支持', logic.inferKind('https://opencode.ai/zen/v1'), 'unsupported')
check('DeepSeek 官方识别', logic.inferKind('https://api.deepseek.com/v1'), 'deepseek')
check('未知网关按 new-api 试', logic.inferKind('https://api.example.com/v1'), 'new-api')
check('空 baseURL 不支持', logic.inferKind(''), 'unsupported')
check('非字符串 baseURL 不支持', logic.inferKind(undefined), 'unsupported')
check('Command Code 识别为独立类型（不再按 new-api 探 billing）', logic.inferKind('https://api.commandcode.ai/provider/v1'), 'command-code')

check('apiBase 去掉尾斜杠', logic.apiBase('https://h/v1///'), 'https://h/v1')
check('serviceOrigin 去掉 /v1', logic.serviceOrigin('https://h/v1'), 'https://h')
check('serviceOrigin 保留端口', logic.serviceOrigin('https://api.example.com/v1'), 'https://api.example.com')
check('Go usage 地址', logic.goUsageUrl('https://opencode.ai/zen/go/v1'), 'https://opencode.ai/zen/go/v1/usage')
check('new-api 四个地址', logic.billingUrls('https://api.example.com/v1'), {
  subscription: 'https://api.example.com/v1/dashboard/billing/subscription',
  usage: 'https://api.example.com/v1/dashboard/billing/usage',
  status: 'https://api.example.com/api/status',
  self: 'https://api.example.com/api/user/self',
})
check('DeepSeek 余额地址', logic.deepseekBalanceUrl('https://api.deepseek.com/v1'), 'https://api.deepseek.com/user/balance')

// --- 解析 ----------------------------------------------------------------------------
// --- Command Code（/alpha/billing/credits）------------------------------------------------
// 形状与 pi-sub 0.1.55 的适配一致（2026-10-21 实测 HTTP 200）；数值是合成的，不带真实账号余额。
const COMMAND_CODE_CREDITS = {
  credits: { belowThreshold: false, creditThreshold: 0, monthlyCredits: 42.5, purchasedCredits: 0, freeCredits: 0 },
  windowLimits: {
    limited: true,
    exceeded: null,
    fiveHour: { used: 3.5, cap: 14, exceeded: false, resetAt: Date.parse('2026-09-25T13:00:00Z') },
    weekly: { used: 35, cap: 35, exceeded: true, resetAt: Date.parse('2026-10-01T00:00:00Z') },
  },
}
check('Command Code 解析：两个 USD 窗口换成百分比 + 月度余额', logic.parseCommandCodeCredits(COMMAND_CODE_CREDITS), {
  windows: [
    { id: 'fiveHour', status: 'ok', percent: 25, resetsAt: '2026-09-25T13:00:00.000Z', used: 3.5, cap: 14 },
    { id: 'weekly', status: 'exceeded', percent: 100, resetsAt: '2026-10-01T00:00:00.000Z', used: 35, cap: 35 },
  ],
  monthlyCredits: 42.5,
})
check('Command Code 窗口：超上限封顶 100%；cap 为 0 / 缺失 / 窗口为空都不给', [
  logic.commandCodeWindow('fiveHour', { used: 15, cap: 14 }).percent,
  logic.commandCodeWindow('fiveHour', { used: 1, cap: 0 }),
  logic.commandCodeWindow('weekly', { used: 1 }),
  logic.commandCodeWindow('weekly', null),
], [100, null, null, null])
check('Command Code：重置时间非法时 resetsAt 为 null（不抛）', logic.commandCodeWindow('weekly', { used: 1, cap: 2, resetAt: 1e20 }).resetsAt, null)
check('Command Code：只有余额也算读到', logic.parseCommandCodeCredits({ credits: { monthlyCredits: 5 } }), { windows: [], monthlyCredits: 5 })
check('Command Code：结构不认识 → null', [logic.parseCommandCodeCredits({}), logic.parseCommandCodeCredits(null)], [null, null])

check('Go 用量三窗口', logic.parseGoUsage(GO_USAGE), [
  { id: 'rolling', status: 'ok', percent: 14, resetsAt: '2026-09-25T12:46:19.948Z' },
  { id: 'weekly', status: 'ok', percent: 13, resetsAt: '2026-09-28T00:00:00.000Z' },
  { id: 'monthly', status: 'ok', percent: 6, resetsAt: '2026-10-24T15:21:20.000Z' },
])
check('Go 用量：坏结构返回 null', logic.parseGoUsage({ usage: null }), null)
check('Go 用量：字符串百分比也认', logic.parseGoUsage({ usage: { rolling: { percent: '7.5' } } }), [
  { id: 'rolling', status: 'unknown', percent: 7.5, resetsAt: null },
])
check('Go 用量：越界百分比夹到 0–100', logic.parseGoUsage({ usage: { rolling: { percent: 140 } } })[0].percent, 100)
check('Go 用量：非数值百分比给 null', logic.parseGoUsage({ usage: { rolling: { percent: 'x' } } })[0].percent, null)

check('new-api 无限额度哨兵', logic.parseNewApiSubscription(NEWAPI_SUBSCRIPTION), {
  unlimited: true,
  limit: 100000000,
  accessUntil: 0,
})
check('new-api 有限额度', logic.parseNewApiSubscription({ hard_limit_usd: 12.5, access_until: 1 }), {
  unlimited: false,
  limit: 12.5,
  accessUntil: 1,
})
// new-api 的 total_usage 是「分」（controller/billing.go：TotalUsage = amount * 100），
// 所以 1234567.8 实际是 ¥12,345.678 —— 老版本插件少了这个 /100，显示放大了一百倍。
check('new-api 已用（分 → 展示金额）', logic.parseNewApiUsage(NEWAPI_USAGE).used, 12345.678)
check('new-api 已用缺字段给 null', logic.parseNewApiUsage({}).used, null)
check('账号余额（PAT）', logic.parseNewApiUserSelf(NEWAPI_USER_SELF), { unlimited: false, quota: 500000, usedQuota: 1000000 })
check('账号无限额度（quota=-1）', logic.parseNewApiUserSelf(NEWAPI_USER_SELF_UNLIMITED), { unlimited: true, quota: -1, usedQuota: 1000000 })
check('账号余额：success=false 给 null', logic.parseNewApiUserSelf({ success: false, data: null }), null)
check('账号余额：缺 quota 给 null', logic.parseNewApiUserSelf({ success: true, data: { used_quota: 1 } }), null)
check('账号余额：401 结构给 null', logic.parseNewApiUserSelf({ code: 'AUTH_UNAUTHORIZED', message: 'nope' }), null)
check('账号已用缺失也不炸', logic.parseNewApiUserSelf({ success: true, data: { quota: 10 } }), { unlimited: false, quota: 10, usedQuota: null })
check('quota → 展示金额', [
  logic.quotaToAmount(500000, 'CNY', 500000, 6.9),
  logic.quotaToAmount(1000000, 'USD', 500000, 6.9),
  logic.quotaToAmount(42, 'TOKENS', 500000, 6.9),
  logic.quotaToAmount(500000, 'CNY', null, 6.9),
  logic.quotaToAmount(500000, 'CNY', 0, 6.9),
  logic.quotaToAmount(null, 'CNY', 500000, 6.9),
], [6.9, 2, 42, null, null, null])
check('展示币种白名单', [logic.displayCurrency('CNY'), logic.displayCurrency('USD'), logic.displayCurrency('TOKENS'), logic.displayCurrency('EUR'), logic.displayCurrency(null)], [
  'CNY',
  'USD',
  'TOKENS',
  null,
  null,
])
check('账号 PAT 的 env 名按约定推导', [
  logic.deriveConsoleTokenEnv('DEMOAPI_API_KEY'),
  logic.deriveConsoleTokenEnv('ACME_KEY'),
  logic.deriveConsoleTokenEnv('  '),
  logic.deriveConsoleTokenEnv(null),
], ['DEMOAPI_CONSOLE_TOKEN', 'ACME_KEY_CONSOLE_TOKEN', null, null])
check('显式 consoleTokenEnv 优先', logic.consoleTokenEnvOf({ apiKeyEnv: 'DEMOAPI_API_KEY', consoleTokenEnv: 'MY_PAT' }), 'MY_PAT')
check('没声明才推导', logic.consoleTokenEnvOf({ apiKeyEnv: 'DEMOAPI_API_KEY', consoleTokenEnv: null }), 'DEMOAPI_CONSOLE_TOKEN')
check('站点信息', logic.parseGatewayStatus(NEWAPI_STATUS), {
  serverName: '示例 API 管理平台',
  version: 'v1.0.0-rc.26',
  displayType: 'CNY',
  quotaPerUnit: 500000,
  usdExchangeRate: 6.9,
  currencySymbol: '¤',
})
check('站点信息缺 data 给 null', logic.parseGatewayStatus({}), null)
check('DeepSeek 余额', logic.parseDeepseekBalance(DEEPSEEK_BALANCE), {
  available: true,
  wallets: [{ currency: 'CNY', total: '110.00', granted: '10.00', toppedUp: '100.00' }],
})
check('DeepSeek 余额缺字段给空表', logic.parseDeepseekBalance({}), { available: false, wallets: [] })
check('账号钱包过滤坏项', logic.parseAccountWallets([{ currency: 'CNY', balance: '1.5' }, { currency: 'CNY' }, null, 'x']), [
  { currency: 'CNY', balance: '1.5' },
])
check('币种符号', [logic.currencySymbolFor('CNY'), logic.currencySymbolFor('usd'), logic.currencySymbolFor('EUR'), logic.currencySymbolFor(null)], [
  '¥',
  '$',
  'EUR ',
  '',
])

// --- 数值防御（历史上 "toFixed is not a function" 崩过整个 slot 条目） ----------------
check('finiteNumber 收数字', logic.finiteNumber(14), 14)
check('finiteNumber 收数字字符串', logic.finiteNumber(' 12.34 '), 12.34)
check('finiteNumber 拒 NaN', logic.finiteNumber(NaN), null)
check('finiteNumber 拒对象', logic.finiteNumber({ rate: 1 }), null)
check('finiteNumber 拒布尔', logic.finiteNumber(true), null)
check('clampNumber 夹取', [logic.clampNumber(99999, 2000, 30000, 10000), logic.clampNumber('abc', 2000, 30000, 10000)], [30000, 10000])

// --- provider 发现（configEditor 行 → specs） ----------------------------------------
// 行的真实形状：configEditor.entries() 返回 Loader Entry，配置在 entry.options 里
// （dsh-config-editor/lib/index.js：`entry.options.id` / `.name` / `.config`）。
const ROWS = [
  {
    entry: {
      options: {
        id: 'llm-pi-ai',
        name: '@deepseek-ai/dsh-llm-pi-ai',
        config: { providers: { fromEntryConfig: { baseURL: 'https://from-entry/v1', apiKeyEnv: 'ENTRY_KEY' } } },
      },
    },
    inherited: { providers: { shipped: { baseURL: 'https://shipped.example/v1', apiKeyEnv: 'SHIPPED_KEY' } } },
    override: {
      providers: {
        opencodego: {
          displayName: 'opencode-go',
          apiKeyEnv: 'OPENCODEGO_API_KEY',
          api: 'openai-responses',
          baseURL: 'https://opencode.ai/zen/go/v1',
        },
        demoapi: { displayName: 'demoapi', apiKeyEnv: 'DEMOAPI_API_KEY', api: 'openai-completions', baseURL: 'https://api.example.com/v1' },
      },
    },
  },
  { entry: { options: { id: 'web-app', name: '@deepseek-ai/dsh-web-app' } }, override: { providers: { nope: { baseURL: 'https://nope/v1' } } } },
  { entry: { options: { id: 'llm-other', name: '@deepseek-ai/dsh-llm-other' } }, override: { unrelated: true } },
  null,
]
const discovered = logic.providerRowsFromConfiguration(ROWS)
check('发现的行名只含 llm-*', discovered.rows, ['@deepseek-ai/dsh-llm-pi-ai', '@deepseek-ai/dsh-llm-other'])
// override 整块替换 providers（Loader 语义：匹配的 override 替换完整 config），
// 所以 inherited / entry.options.config 里那几批只在 override 没写 providers 时才出现。
check('发现的 provider', discovered.specs, [
  { id: 'opencodego', label: 'opencode-go', kind: 'opencode-go', baseUrl: 'https://opencode.ai/zen/go/v1', apiKeyEnv: 'OPENCODEGO_API_KEY', consoleTokenEnv: 'OPENCODEGO_CONSOLE_TOKEN' },
  { id: 'demoapi', label: 'demoapi', kind: 'new-api', baseUrl: 'https://api.example.com/v1', apiKeyEnv: 'DEMOAPI_API_KEY', consoleTokenEnv: 'DEMOAPI_CONSOLE_TOKEN' },
])
check('只有 inherited 的行用 inherited', logic.providerRowsFromConfiguration([
  { entry: { options: { name: '@deepseek-ai/dsh-llm-defaults' } }, inherited: { providers: { shipped: { baseURL: 'https://shipped.example/v1', apiKeyEnv: 'SHIPPED_KEY' } } }, override: {} },
]).specs, [
  { id: 'shipped', label: 'shipped', kind: 'new-api', baseUrl: 'https://shipped.example/v1', apiKeyEnv: 'SHIPPED_KEY', consoleTokenEnv: 'SHIPPED_KEY_CONSOLE_TOKEN' },
])
check('只有 entry.options.config 的行也认', logic.providerRowsFromConfiguration([
  { entry: { options: { name: '@deepseek-ai/dsh-llm-y', config: { providers: { y: { baseURL: 'https://y/v1', apiKeyEnv: 'Y_KEY' } } } } } },
]).specs, [{ id: 'y', label: 'y', kind: 'new-api', baseUrl: 'https://y/v1', apiKeyEnv: 'Y_KEY', consoleTokenEnv: 'Y_KEY_CONSOLE_TOKEN' }])
check('provider 里显式声明的 consoleTokenEnv 优先', logic.providerRowsFromConfiguration([
  { entry: { options: { name: '@deepseek-ai/dsh-llm-z' } }, override: { providers: { z: { baseURL: 'https://z/v1', apiKeyEnv: 'Z_API_KEY', consoleTokenEnv: 'Z_PAT' } } } },
]).specs[0].consoleTokenEnv, 'Z_PAT')
check('老式 entry.name 形状仍兼容', logic.providerRowsFromConfiguration([
  { entry: { name: '@deepseek-ai/dsh-llm-legacy' }, override: { providers: { legacy: { baseURL: 'https://legacy/v1' } } } },
]).specs.map((spec) => spec.id), ['legacy'])
check('override 覆盖 inherited', logic.providerRowsFromConfiguration([
  { entry: { options: { name: '@deepseek-ai/dsh-llm-x' } }, inherited: { providers: { a: { baseURL: 'https://old/v1' } } }, override: { providers: { a: { baseURL: 'https://new/v1' } } } },
]).specs[0].baseUrl, 'https://new/v1')
check('非数组行给空结果', logic.providerRowsFromConfiguration(null), { rows: [], specs: [] })
check('显式 provider 规范化', logic.normalizeExplicitProviders([
  { id: 'acme', label: 'ACME', baseUrl: 'https://acme.example/v1', apiKeyEnv: 'ACME_KEY' },
  { id: 'nourl' },
  { id: 'ds', kind: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' },
  { id: 'gw', baseUrl: 'https://gw.example/v1', apiKeyEnv: 'GW_API_KEY', consoleTokenEnv: 'GW_PAT' },
]), [
  { id: 'acme', label: 'ACME', kind: 'new-api', baseUrl: 'https://acme.example/v1', apiKeyEnv: 'ACME_KEY', consoleTokenEnv: 'ACME_KEY_CONSOLE_TOKEN' },
  { id: 'ds', label: 'ds', kind: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKeyEnv: null, consoleTokenEnv: null },
  { id: 'gw', label: 'gw', kind: 'new-api', baseUrl: 'https://gw.example/v1', apiKeyEnv: 'GW_API_KEY', consoleTokenEnv: 'GW_PAT' },
])
const merged = logic.mergeProviderSpecs(
  [{ id: 'opencodego', label: '显式胜出', kind: 'opencode-go', baseUrl: 'https://opencode.ai/zen/go/v1', apiKeyEnv: 'OPENCODEGO_API_KEY' }],
  logic.providerRowsFromConfiguration(ROWS).specs,
)
check('合并去重且显式在前', merged.map((spec) => spec.id), ['opencodego', 'demoapi'])
check('显式项内容不被发现项覆盖', merged[0].label, '显式胜出')

// --- 配置规范化 ----------------------------------------------------------------------
const defaults = logic.sanitizeConfig(undefined)
check('默认配置', [defaults.discover, defaults.includeAccount, defaults.timeoutMs, defaults.cacheSeconds, defaults.refreshSeconds], [true, true, 10000, 20, 300])
const clamped = logic.sanitizeConfig({ timeoutMs: 1, cacheSeconds: 9999, refreshSeconds: -5, discover: false, includeAccount: false, accountLocale: 'en_US' })
check('配置夹取', [clamped.timeoutMs, clamped.cacheSeconds, clamped.refreshSeconds, clamped.discover, clamped.includeAccount, clamped.accountLocale], [
  2000,
  600,
  60,
  false,
  false,
  'en_US',
])
check('非对象配置不炸', logic.sanitizeConfig('x').providers, [])

// --- 「当前在用的模型路由」消毒 ------------------------------------------------------
check('selection 全字段', logic.sanitizeSelection({ provider: 'demoapi', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }), {
  provider: 'demoapi',
  model: 'deepseek-v4.1-flash',
  reasoningEffort: 'max',
})
check('selection 不带 reasoningEffort 也行', logic.sanitizeSelection({ provider: 'demoapi', model: 'deepseek-v4.1-flash' }), {
  provider: 'demoapi',
  model: 'deepseek-v4.1-flash',
})
check('selection 缺字段给 null', [
  logic.sanitizeSelection({ provider: 'demoapi' }),
  logic.sanitizeSelection({ model: 'x' }),
  logic.sanitizeSelection({ provider: '  ', model: 'x' }),
  logic.sanitizeSelection(null),
  logic.sanitizeSelection('demoapi'),
], [null, null, null, null, null])

// --- 千问AI平台：识别、地址、解析（报文形状照抄官方 CLI 读的字段） ----------------------
check('千问 maas 域识别', logic.inferKind('https://maas.qianwenaiapi.com/compatible-mode/v1'), 'qianwen')
check('千问控制台域识别', logic.inferKind('https://platform.qianwenai.com/v1'), 'qianwen')
check('千问识别大小写无关', logic.isQianwenHost('HTTPS://CLI.QIANWENAI.COM'), true)
check('别的域名不算千问', [logic.isQianwenHost('https://api.example.com/v1'), logic.isQianwenHost(undefined)], [false, false])

check('设备码地址（带 PKCE）', logic.qianwenDeviceCodeUrl('cid-1', 'chal-1'), 'https://t.qianwenai.com/cli/device/code?client_id=cid-1&code_challenge=chal-1&code_challenge_method=S256')
check('设备码地址：没有 challenge 就不带 PKCE 参数', logic.qianwenDeviceCodeUrl('cid-1', null), 'https://t.qianwenai.com/cli/device/code?client_id=cid-1')
check('轮询地址', logic.qianwenDeviceTokenUrl('cid-1', 'dev-1', 'ver-1'), 'https://t.qianwenai.com/cli/device/token?client_id=cid-1&token=dev-1&code_verifier=ver-1')
check('设备码地址：缺 clientId 给空串', logic.qianwenDeviceCodeUrl('', 'chal'), '')

// 2026-09-27 实测：假令牌打控制台网关 → HTTP 200 + {"code":"ConsoleNeedLogin","message":"You need to log in."}
const QIANWEN_NEED_LOGIN = { code: 'ConsoleNeedLogin', message: 'You need to log in.', requestId: 'x', successResponse: false }
check('信封：未登录识别为 needLogin', logic.parseQianwenEnvelope(QIANWEN_NEED_LOGIN), {
  code: 'ConsoleNeedLogin',
  message: 'You need to log in.',
  ok: false,
  needLogin: true,
  data: null,
})
check('信封：数字 200 也算成功', logic.parseQianwenEnvelope({ code: 200, data: { a: 1 } }).ok, true)
check('信封：结构不认识给 null', [logic.parseQianwenEnvelope(null), logic.parseQianwenEnvelope('nope')], [null, null])

const QIANWEN_BALANCE_OK = { code: '200', data: { AvailableAmount: '128.50', Currency: 'CNY' } }
check('钱包余额', logic.parseQianwenBalance(logic.parseQianwenEnvelope(QIANWEN_BALANCE_OK)), { amount: 128.5, currency: 'CNY' })
check('钱包余额：缺金额给 null', logic.parseQianwenBalance(logic.parseQianwenEnvelope({ code: '200', data: { Currency: 'CNY' } })), null)
check('钱包余额：业务错误给 null', logic.parseQianwenBalance(logic.parseQianwenEnvelope(QIANWEN_NEED_LOGIN)), null)

const QIANWEN_PERSONAL_OK = {
  code: '200',
  data: {
    Data: [
      {
        InstanceId: 'tp-1',
        CommodityName: 'Token Plan 个人版',
        StatusCode: 'valid',
        InitCapacityBaseValue: 25000,
        CurrCapacityBaseValue: 21000,
        EndTime: Date.UTC(2026, 9, 1),
      },
    ],
  },
}
check('实例列表', logic.parseQianwenInstances(logic.parseQianwenEnvelope(QIANWEN_PERSONAL_OK)).length, 1)
check('实例列表：业务错误给空数组', logic.parseQianwenInstances(logic.parseQianwenEnvelope(QIANWEN_NEED_LOGIN)), [])
check('套餐额度：valid 实例', logic.parseQianwenPlan(logic.parseQianwenInstances(logic.parseQianwenEnvelope(QIANWEN_PERSONAL_OK))[0], 'personal'), {
  product: 'personal',
  subscribed: true,
  status: 'valid',
  planName: 'Token Plan 个人版',
  totalCredits: 25000,
  remainingCredits: 21000,
  usedPct: 16,
  endsAt: new Date(Date.UTC(2026, 9, 1)).toISOString(),
})
check('套餐额度：Status 是对象也认（Status.Code）', logic.parseQianwenPlan({ Status: { Code: 'valid' }, InitCapacityBaseValue: 100, CurrCapacityBaseValue: 100 }, 'teams').subscribed, true)
check('套餐额度：非 valid 不算订阅', logic.parseQianwenPlan({ StatusCode: 'expired', InitCapacityBaseValue: 100, CurrCapacityBaseValue: 100 }, 'personal'), {
  product: 'personal',
  subscribed: false,
  status: 'expired',
  planName: null,
  totalCredits: 100,
  remainingCredits: 100,
  usedPct: 0,
  endsAt: null,
})
check('套餐额度：periodMonthlyShift 优先 periodCapacityBaseValue', logic.parseQianwenPlan({ StatusCode: 'valid', CapacityTypeCode: 'periodMonthlyShift', InitCapacityBaseValue: 100, periodCapacityBaseValue: 40, CurrCapacityBaseValue: 90 }, 'personal').remainingCredits, 40)
check('套餐额度：字段缺失按 0，不出现 NaN/负百分比', logic.parseQianwenPlan({ StatusCode: 'valid' }, 'personal'), {
  product: 'personal',
  subscribed: true,
  status: 'valid',
  planName: null,
  totalCredits: 0,
  remainingCredits: 0,
  usedPct: 0,
  endsAt: null,
})
check('挑套餐：优先在订阅中的', logic.pickQianwenPlan([{ StatusCode: 'expired', InitCapacityBaseValue: 1 }, { StatusCode: 'valid', InitCapacityBaseValue: 2 }], 'teams').subscribed, true)
check('挑套餐：都没有就报第一个（状态照实）', logic.pickQianwenPlan([{ StatusCode: 'expired', InitCapacityBaseValue: 1 }], 'teams').status, 'expired')
check('挑套餐：空列表给 null', logic.pickQianwenPlan([], 'personal'), null)

const DEVICE_CODE = {
  Data: { Token: 'dev-token-1', ExpiresIn: 300, VerificationUrl: 'https://account.qianwenai.com/sso/OIDCAuth?auth_token=dev-token-1', Interval: 2 },
  Success: true,
}
check('设备码解析', logic.parseQianwenDeviceStart(DEVICE_CODE), {
  token: 'dev-token-1',
  verificationUrl: 'https://account.qianwenai.com/sso/OIDCAuth?auth_token=dev-token-1',
  expiresIn: 300,
  interval: 2,
})
check('设备码：Success=false 给 null', logic.parseQianwenDeviceStart({ Success: false, Data: DEVICE_CODE.Data }), null)
check('设备码：节奏越界夹到安全区间', [
  logic.parseQianwenDeviceStart({ Success: true, Data: { ...DEVICE_CODE.Data, ExpiresIn: 1, Interval: 999 } }).expiresIn,
  logic.parseQianwenDeviceStart({ Success: true, Data: { ...DEVICE_CODE.Data, ExpiresIn: 1, Interval: 999 } }).interval,
], [30, 60])
check('轮询：还没授权', logic.parseQianwenDevicePoll({ Success: true, Data: { Status: 'authorization_pending' } }), { status: 'authorization_pending', token: null, expiresAt: null, user: null })
check('轮询：授权完成带凭据', logic.parseQianwenDevicePoll({
  Success: true,
  Data: { Status: 'complete', Credentials: { access_token: 'acc-1', expires_at: '2026-10-27T00:00:00.000Z', user: { aliyunId: 'demo', email: 'demo@example.com' } } },
}), { status: 'complete', token: 'acc-1', expiresAt: '2026-10-27T00:00:00.000Z', user: { aliyunId: 'demo', email: 'demo@example.com' } })
check('轮询：结构不认识给 null', logic.parseQianwenDevicePoll({ Success: true }), null)
check('账号名：Aliyun 驼峰也认', logic.parseQianwenUser({ AliyunId: 'bob' }), { aliyunId: 'bob', email: null })
check('账号名：都没有给 null', logic.parseQianwenUser({}), null)

// 过期时间用**相对未来**：以前写死 2026-10-27，到了那天「读到了 → ok」就自己变红（时间炸弹）。
const QIANWEN_EXPIRES_AT = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
const QIANWEN_CREDENTIAL = logic.qianwenCredentialValue({ token: 'acc-1', expiresAt: QIANWEN_EXPIRES_AT, user: { aliyunId: 'demo', email: null } })
check('凭据落盘：JSON（令牌 + 过期 + 账号）', JSON.parse(QIANWEN_CREDENTIAL), { access_token: 'acc-1', expires_at: QIANWEN_EXPIRES_AT, user: { aliyunId: 'demo', email: null } })
check('凭据解析：JSON 串', logic.qianwenCredentialOf(QIANWEN_CREDENTIAL), { token: 'acc-1', expiresAt: QIANWEN_EXPIRES_AT, user: { aliyunId: 'demo', email: null } })
check('凭据解析：裸令牌也认（手写进凭据文件的情况）', logic.qianwenCredentialOf('acc-raw'), { token: 'acc-raw', expiresAt: null, user: null })
check('凭据解析：坏 JSON 给 null', [logic.qianwenCredentialOf('{oops'), logic.qianwenCredentialOf(''), logic.qianwenCredentialOf(null)], [null, null, null])
const NOW_MS = Date.parse('2026-09-27T12:00:00.000Z')
check('凭据过期判断', [
  logic.qianwenCredentialExpired({ token: 'a', expiresAt: '2026-09-27T11:59:59.000Z', user: null }, NOW_MS),
  logic.qianwenCredentialExpired({ token: 'a', expiresAt: '2026-09-27T12:00:01.000Z', user: null }, NOW_MS),
  logic.qianwenCredentialExpired({ token: 'a', expiresAt: null, user: null }, NOW_MS),
  logic.qianwenCredentialExpired({ token: 'a', expiresAt: 'not-a-date', user: null }, NOW_MS),
], [true, false, false, false])
check('网关配置常量与官方 CLI 一致', [
  logic.QIANWEN.endpoint,
  logic.QIANWEN.authEndpoint,
  logic.QIANWEN.product,
  logic.QIANWEN.region,
  logic.QIANWEN.personalCommodity,
  logic.QIANWEN.needLoginCode,
], [
  'https://cli.qianwenai.com/data/v2/api.json',
  'https://t.qianwenai.com',
  'BssOpenAPI-V3',
  'cn-beijing',
  'sfm_tokenplanpersonal_dp_cn',
  'ConsoleNeedLogin',
])

// --- 今日 Token 用量：折叠口径与 DSH 的 tokenUsage 投影一致 ---------------------------
// 样例事件照抄会话日志里的真实形状（seq/time/data.usage 都是 dsh-session 写下的字段）。
const usage = (input, output, cacheRead, cacheWrite) => ({
  inputTokens: input,
  outputTokens: output,
  ...(cacheRead === undefined ? {} : { cacheReadTokens: cacheRead }),
  ...(cacheWrite === undefined ? {} : { cacheWriteTokens: cacheWrite }),
})
const sample = (seq, time, turn, step, reported) => ({
  type: 'assistant/message',
  seq,
  time,
  data: { turn, step, message: { role: 'assistant', content: [] }, usage: reported },
})

check('用量 → 四桶（与 tokenUsage 投影同字段）', logic.bucketsFromUsage(usage(16091, 1522, 2560)), {
  uncachedInputTokens: 16091,
  outputTokens: 1522,
  cacheReadTokens: 2560,
  cacheWriteTokens: 0,
})
check('缺 input/output 不算样本', [logic.bucketsFromUsage({ outputTokens: 1 }), logic.bucketsFromUsage({ inputTokens: 1 }), logic.bucketsFromUsage(null), logic.bucketsFromUsage('x')], [null, null, null, null])
check('负数字段按 0（脏数据不把总数拉下去）', logic.bucketsFromUsage(usage(-5, -6, -7)), {
  uncachedInputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})
check('投影 wire view → 四桶', logic.readBucketValue({ uncachedInputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 }), {
  uncachedInputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})
check('空对象 / 非对象读不到', [logic.readBucketValue({}), logic.readBucketValue(null)], [null, null])
check('四桶加减小数', [
  logic.totalBuckets(logic.addBuckets(
    { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 },
    { uncachedInputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40 },
  )),
  logic.totalBuckets(logic.subBuckets(
    { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 },
    { uncachedInputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40 },
  )),
], [110, -90])

const usageOf = (event) => logic.usageOfEvent(event)
check('用量取 data.usage', usageOf(sample(1, 0, 1, 1, usage(10, 1))), { uncachedInputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })
check('没有 data.usage 时看流里最后一个 usage 块', usageOf({
  type: 'assistant/message',
  data: { turn: 1, step: 1, stream: [{ type: 'text-delta' }, { type: 'usage', usage: usage(7, 3) }, { type: 'usage', usage: usage(8, 4) }] },
}), { uncachedInputTokens: 8, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 })
check('assistant/attempt 的流也认', usageOf({ type: 'assistant/attempt', data: { turn: 1, step: 1, stream: [{ usage: usage(5, 5) }] } }), {
  uncachedInputTokens: 5,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})
check('无关事件 / 脏事件一律 null', [
  usageOf({ type: 'user/message', data: { usage: usage(1, 1) } }),
  usageOf({ type: 'assistant/message' }),
  usageOf({ type: 'assistant/message', data: { stream: 'x' } }),
  usageOf(null),
], [null, null, null, null])

// 本地零点：用例里用本地时间构造，跑在哪个时区都自洽。
const DAY = new Date(2026, 8, 26, 0, 0, 0, 0).getTime()
const NOON = new Date(2026, 8, 26, 12, 30, 15, 0).getTime()
check('本地零点', logic.startOfLocalDay(NOON), DAY)
check('本地日期键', logic.localDayKey(NOON), '2026-09-26')
check('本地日期键补零', logic.localDayKey(new Date(2026, 0, 5, 9, 0, 0, 0).getTime()), '2026-01-05')
check('零点那一刻算今天（含边界）', logic.foldUsageEvents([sample(0, DAY, 1, 1, usage(1, 1))], DAY).today, {
  uncachedInputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

// 一整段日志：昨天一笔、今天两笔（第二笔是同一 (turn,step) 的重报 → 替换）、
// 重试后同一 (turn,step) 另算一笔。
const LOG = [
  sample(0, DAY - 1800000, 0, 0, usage(1000, 100)),
  sample(1, DAY + 60000, 1, 1, usage(2000, 200, 500)),
  sample(2, DAY + 70000, 1, 1, usage(2100, 220, 600)),
  { type: 'llm/retry-started', seq: 3, time: DAY + 71000, data: { turn: 1, step: 1 } },
  sample(4, DAY + 80000, 1, 1, usage(300, 30)),
  { type: 'user/message', seq: 5, time: DAY + 90000, data: { source: { kind: 'user' } } },
]
const folded = logic.foldUsageEvents(LOG, DAY)
check('今日：同一 (turn,step) 重报是替换、重试后另算', folded.today, {
  uncachedInputTokens: 2400,
  outputTokens: 250,
  cacheReadTokens: 600,
  cacheWriteTokens: 0,
})
check('终身：含昨天那一笔', folded.lifetime, {
  uncachedInputTokens: 3400,
  outputTokens: 350,
  cacheReadTokens: 600,
  cacheWriteTokens: 0,
})
// samples 数的是「见过几个用量样本」（含被替换掉的那次重报），不是折叠后的笔数。
check('用量样本计数与最后一个时间戳', [folded.samples, folded.lastTime], [4, DAY + 90000])
check('fork 继承的前缀不算（否则父会话的用量会被计两遍）', logic.foldUsageEvents(LOG, DAY, 2).lifetime, {
  uncachedInputTokens: 2400,
  outputTokens: 250,
  cacheReadTokens: 600,
  cacheWriteTokens: 0,
})
check('跨天：昨天那笔不进今日', logic.foldUsageEvents(LOG, DAY).today.uncachedInputTokens, 2400)
check('脏日志不抛', logic.foldUsageEvents([null, 'x', {}, sample(9, DAY + 1, 2, 2, usage(2, 2))], DAY).today, {
  uncachedInputTokens: 2,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})
check('日志不是数组也不抛', logic.foldUsageEvents(null, DAY).today.uncachedInputTokens, 0)

// --- 配置：今日统计的开关与卡片会话数 -------------------------------------------------
check('今日统计默认开', logic.sanitizeConfig(undefined).today, true)
check('今日统计可关掉', logic.sanitizeConfig({ today: false }).today, false)
check('默认列 5 个会话', logic.sanitizeConfig(undefined).todaySessions, 5)
check('会话数夹取', [logic.sanitizeConfig({ todaySessions: 999 }).todaySessions, logic.sanitizeConfig({ todaySessions: -3 }).todaySessions], [20, 0])


// --- 路由：快照里带上 selection，且缓存期内每次请求都重新采样 --------------------------
// 直接 import 发布代码，用假 ctx / 假 webServer 把 handler 抓出来跑（不走网络：
// 关掉 discover 与 includeAccount，就没有任何 provider 要探）。
const hostModule = await import(pathToFileURL(HOST).href)
let current = { provider: 'demoapi', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' }
const makeCtx = (service) => ({
  get: (name) => (name === 'agentDefaultModel' ? service : undefined),
  effect(callback) {
    callback()
    return () => {}
  },
  webServer: {
    register(candidate) {
      return () => {}
    },
  },
})
const SNAPSHOT_PATH = '/plugins/dsh-plan-quota/snapshot'
const TOKEN_PATH = '/plugins/dsh-plan-quota/console-token'
function pickRoute(routes, path) {
  const found = routes.find((candidate) => candidate.path === path)
  if (found === undefined) throw new Error('route not registered: ' + path)
  return found
}
function captureRoutes(service) {
  const routes = []
  const ctx = makeCtx(service)
  ctx.webServer.register = (candidate) => {
    routes.push(candidate)
    return () => {}
  }
  hostModule.apply(ctx, { discover: false, includeAccount: false })
  return routes
}
function captureRoute(service) {
  return pickRoute(captureRoutes(service), SNAPSHOT_PATH)
}
const respond = async (route, url) => {
  const response = {
    status: 0,
    body: null,
    writeHead(status) {
      this.status = status
    },
    end(body) {
      this.body = body
    },
  }
  await route.handler({ method: 'GET', url }, response)
  return { status: response.status, payload: JSON.parse(response.body) }
}
/** 假请求：把 body 分块喂给 handler，模拟 Node 的 IncomingMessage。 */
function makeRequest(method, body, remoteAddress) {
  const listeners = new Map()
  return {
    method,
    socket: remoteAddress === undefined ? undefined : { remoteAddress },
    on(event, callback) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(callback)
      return this
    },
    emit(event, payload) {
      for (const callback of listeners.get(event) || []) callback(payload)
    },
    body,
  }
}
async function postJson(route, payload, options) {
  const opts = options === undefined ? {} : options
  const response = {
    status: 0,
    body: null,
    writeHead(status) {
      this.status = status
    },
    end(body) {
      this.body = body
    },
  }
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const req = makeRequest(opts.method === undefined ? 'POST' : opts.method, raw, opts.remoteAddress)
  const pending = route.handler(req, response)
  if (opts.noBody !== true) {
    req.emit('data', Buffer.from(raw, 'utf8'))
    req.emit('end')
  }
  await pending
  return { status: response.status, payload: response.body === null ? null : JSON.parse(response.body) }
}

const routes = captureRoutes({ currentSelection: () => current })
const route = pickRoute(routes, SNAPSHOT_PATH)
check('注册了四条精确路由（快照 / 写 PAT / 千问登录两条）', routes.map((candidate) => [candidate.kind, candidate.path]), [
  ['exact', SNAPSHOT_PATH],
  ['exact', TOKEN_PATH],
  ['exact', '/plugins/dsh-plan-quota/qianwen-login'],
  ['exact', '/plugins/dsh-plan-quota/qianwen-login/poll'],
])
const first = await respond(route, '/plugins/dsh-plan-quota/snapshot')
check('路由回 200', first.status, 200)
check('快照带 selection', first.payload.selection, { provider: 'demoapi', model: 'deepseek-v4.1-flash', reasoningEffort: 'max' })
check('没有 provider 也不炸', first.payload.providers, [])
current = { provider: 'opencodego', model: 'deepseek-v4.1-flash' }
const second = await respond(route, '/plugins/dsh-plan-quota/snapshot')
check('缓存期内 selection 仍是新采的', second.payload.selection, { provider: 'opencodego', model: 'deepseek-v4.1-flash' })
check('缓存期内没有重探上游（generatedAt 不变）', second.payload.generatedAt, first.payload.generatedAt)

// 服务缺失 / 读的时候抛错：selection 给 null，快照照常 200
const missing = await respond(captureRoute(undefined), '/')
check('agentDefaultModel 缺失时 selection 为 null', [missing.status, missing.payload.selection], [200, null])
const throwing = await respond(captureRoute({ currentSelection: () => { throw new Error('boom') } }), '/')
check('currentSelection 抛错也不影响快照', [throwing.status, throwing.payload.selection], [200, null])

// --- 今日 Token 用量：整条链路（假 sessionQuery / 假投影缓存 / 假会话列表） -------------
// 不碰真日志：把发布代码里的 collectTodayUsage 跑一遍，断言「读一次日志 + 之后只走增量」。
const today0 = logic.startOfLocalDay(Date.now())
function captureRoutesWithServices(services, config) {
  const routes = []
  const ctx = {
    get: (name) => (services === undefined ? undefined : services[name]),
    effect(callback) {
      callback()
      return () => {}
    },
    webServer: {
      register(candidate) {
        routes.push(candidate)
        return () => {}
      },
    },
  }
  hostModule.apply(ctx, config === undefined ? { discover: false, includeAccount: false } : config)
  return routes
}

/** 一个可演进的假数据面：会话规格 + 调用计数。 */
function todayHarness(specs) {
  const map = new Map(specs.map((spec) => [spec.id, spec]))
  const calls = { listSessions: 0, readSession: [], liveSnapshot: 0, cachedSnapshot: 0 }
  const valuesOf = (spec) => ({
    tokenUsage: spec.totals,
    sessionListMetadata: { blank: false, lastPromptAt: spec.lastPromptAt === undefined ? null : spec.lastPromptAt },
  })
  const services = {
    sessionQuery: {
      async listSessions() {
        calls.listSessions += 1
        if (services.sessionQuery.fail === true) throw new Error('listing-failed')
        return [...map.values()].map((spec) => ({ header: spec.header, live: spec.live === true, persisted: true }))
      },
      async readSession(id) {
        calls.readSession.push(id)
        const spec = map.get(id)
        if (spec === undefined || spec.events === undefined) throw new Error('no-such-session')
        return { session: spec.header, inheritedEventCount: spec.inherited === undefined ? 0 : spec.inherited, events: spec.events }
      },
      fail: false,
    },
    sessionProjectionCache: {
      cachedSnapshot(header) {
        calls.cachedSnapshot += 1
        const spec = map.get(header.id)
        if (spec === undefined || spec.totals === undefined) return undefined
        return { asOfSeq: 10, values: valuesOf(spec) }
      },
    },
    sessionProjections: {
      snapshot(session) {
        calls.liveSnapshot += 1
        const spec = map.get(session.id)
        return { asOfSeq: 10, values: valuesOf(spec) }
      },
    },
    sessions: { get: (id) => (map.get(id)?.live === true ? { id, header: map.get(id).header } : undefined) },
  }
  return { services, calls, map }
}

const OLD_HEADER = { id: 'session-old', createdAt: today0 - 86400000, cwd: 'D:\\work\\nova-web', isSeeded: false, version: 4 }
const NEW_HEADER = { id: 'session-new', createdAt: today0 + 3600000, cwd: 'D:\\work\\design-lab', isSeeded: false, version: 4 }
const harness = todayHarness([
  {
    id: 'session-old',
    header: OLD_HEADER,
    lastPromptAt: today0 + 60000,
    // 昨天一笔 + 今天一笔：今日只算后者，终身是两笔之和。
    events: [sample(0, today0 - 1800000, 0, 0, usage(5000, 50)), sample(1, today0 + 60000, 1, 1, usage(1000, 100, 200))],
    totals: { uncachedInputTokens: 6000, outputTokens: 150, cacheReadTokens: 200, cacheWriteTokens: 0 },
  },
  {
    id: 'session-new',
    header: NEW_HEADER,
    lastPromptAt: today0 + 3700000,
    // 今天才建的会话：终身四桶就是今日用量，不用读日志。
    totals: { uncachedInputTokens: 300, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 },
  },
  {
    id: 'session-idle',
    header: { ...OLD_HEADER, id: 'session-idle', cwd: 'D:\\work\\idle' },
    lastPromptAt: today0 - 86400000,
    // 今天没动过的老会话：只记基线，不该被读日志，也不该进今日合计。
    totals: { uncachedInputTokens: 999999, outputTokens: 999999, cacheReadTokens: 0, cacheWriteTokens: 0 },
  },
])
const todayRoute = pickRoute(captureRoutesWithServices(harness.services), SNAPSHOT_PATH)
const firstToday = await respond(todayRoute, '/plugins/dsh-plan-quota/snapshot')
check('今日：算出来了', firstToday.payload.today.status, 'ok')
check('今日：只统计今天那段（老会话读一次日志）', firstToday.payload.today.tokens, 1650)
check('今日：四个桶', firstToday.payload.today.buckets, {
  uncachedInputTokens: 1300,
  outputTokens: 150,
  cacheReadTokens: 200,
  cacheWriteTokens: 0,
})
check('今日：按会话降序、带 cwd', firstToday.payload.today.sessions, [
  { id: 'session-old', cwd: 'D:\\work\\nova-web', subagent: false, tokens: 1300 },
  { id: 'session-new', cwd: 'D:\\work\\design-lab', subagent: false, tokens: 350 },
])
check('今日：只读了一次日志（今天没动过的老会话不读）', harness.calls.readSession, ['session-old'])
check('今日：本地零点与日期键', [firstToday.payload.today.dayStart, firstToday.payload.today.day, firstToday.payload.today.sessionCount], [today0, logic.localDayKey(Date.now()), 2])

// 会话继续跑：投影的终身总量涨了 → 增量补进今日，不用再读日志
harness.map.get('session-old').totals = { uncachedInputTokens: 6000, outputTokens: 550, cacheReadTokens: 200, cacheWriteTokens: 0 }
const secondToday = await respond(todayRoute, '/plugins/dsh-plan-quota/snapshot')
check('今日：增量补上（不再读日志）', [secondToday.payload.today.tokens, harness.calls.readSession.length], [2050, 1])
check('今日：也没有重新列会话（selection 之外每请求一次）', harness.calls.listSessions, 2)

// 今天新建的会话后来居上：新会话也走增量
harness.map.set('session-third', {
  id: 'session-third',
  header: { ...NEW_HEADER, id: 'session-third', cwd: 'D:\\work\\other' },
  totals: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 4000 },
})
const thirdToday = await respond(todayRoute, '/plugins/dsh-plan-quota/snapshot')
check('今日：新会话一起算', thirdToday.payload.today.tokens, 6050)
check('今日：会话排序仍按量降序', thirdToday.payload.today.sessions.map((row) => row.id), ['session-third', 'session-old', 'session-new'])
check('今日：今天新建的会话不读日志', harness.calls.readSession.length, 1)

// 只有 live 会话才走注册表（同步、完整）；纯 cold 会话走投影缓存
const liveHarness = todayHarness([
  {
    id: 'session-live',
    header: { ...OLD_HEADER, id: 'session-live', cwd: 'D:\\work\\live' },
    live: true,
    lastPromptAt: today0 - 86400000,
    // 跨天那一轮：昨天开始、今天还在跑——live 会话照样读一次日志，把今天那段折出来。
    events: [sample(0, today0 - 60000, 0, 0, usage(900, 90)), sample(1, today0 + 30000, 1, 1, usage(400, 40))],
    totals: { uncachedInputTokens: 1300, outputTokens: 130, cacheReadTokens: 0, cacheWriteTokens: 0 },
  },
])
const liveToday = await respond(pickRoute(captureRoutesWithServices(liveHarness.services), SNAPSHOT_PATH), '/')
check('今日：live 会话跨天也有今天那段', [liveToday.payload.today.tokens, liveHarness.calls.liveSnapshot], [440, 1])
check('今日：live 会话读一次日志', liveHarness.calls.readSession, ['session-live'])

// 读日志失败：如实记进 unresolved，合计不受影响，快照照常
const brokenHarness = todayHarness([
  {
    id: 'session-broken',
    header: { ...OLD_HEADER, id: 'session-broken' },
    live: true,
    lastPromptAt: today0 + 1000,
    totals: { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
  },
])
const brokenToday = await respond(pickRoute(captureRoutesWithServices(brokenHarness.services), SNAPSHOT_PATH), '/')
check('今日：读日志失败只记 unresolved', [brokenToday.payload.today.status, brokenToday.payload.today.tokens, brokenToday.payload.today.unresolved], ['ok', 0, 1])

// 列会话失败 / 服务没挂 / 配置关掉：三种都收敛成可展示的状态，不抛
const failing = todayHarness([])
failing.services.sessionQuery.fail = true
const failedToday = await respond(pickRoute(captureRoutesWithServices(failing.services), SNAPSHOT_PATH), '/')
check('今日：列会话失败给 error', [failedToday.status, failedToday.payload.today.status, failedToday.payload.today.detail], [200, 'error', 'listing-failed'])
const noQuery = await respond(pickRoute(captureRoutesWithServices({}), SNAPSHOT_PATH), '/')
check('今日：没挂会话查询服务给 unavailable', [noQuery.payload.today.status, noQuery.payload.today.detail, noQuery.payload.today.tokens], ['unavailable', 'session-query-unavailable', null])
const disabled = await respond(pickRoute(captureRoutesWithServices(harness.services, { discover: false, includeAccount: false, today: false }), SNAPSHOT_PATH), '/')
check('今日：配置关掉给 disabled', [disabled.payload.today.status, disabled.payload.today.detail], ['unavailable', 'disabled'])
check('今日：老 Host 之外的东西照旧（providers / selection 仍在）', [Array.isArray(noQuery.payload.providers), 'selection' in noQuery.payload, 'today' in noQuery.payload], [true, true, true])

// --- new-api 探测链路（假 fetch：subscription / usage / status / user-self 四份报文） ----
// 不走真网络：用替身把发布代码的 probeNewApi + probeNewApiAccount 整条链路跑一遍。
const GATEWAY = 'https://gw.example/v1'
const newApiPayload = (url) => {
  if (url.endsWith('/dashboard/billing/subscription')) return NEWAPI_SUBSCRIPTION
  if (url.endsWith('/dashboard/billing/usage')) return NEWAPI_USAGE
  if (url.endsWith('/api/status')) return NEWAPI_STATUS
  if (url.endsWith('/api/user/self')) return NEWAPI_USER_SELF
  return { error: 'unexpected-url' }
}
function probeWith(credentials, options) {
  const opts = options === undefined ? {} : options
  const seen = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    seen.push({ url: target, authorization: init !== null && init !== undefined && init.headers ? init.headers.authorization : null })
    if (opts.failSelf === true && target.endsWith('/api/user/self')) {
      return { ok: false, status: 401, text: async () => JSON.stringify({ code: 'AUTH_UNAUTHORIZED' }) }
    }
    const body = newApiPayload(target)
    return { ok: true, status: 200, text: async () => JSON.stringify(body) }
  }
  return { seen, restore: () => { globalThis.fetch = realFetch } }
}
function captureRouteWith(credentials) {
  return pickRoute(captureRoutesWith(credentials), SNAPSHOT_PATH)
}
function captureRoutesWith(credentials) {
  const routes = []
  const ctx = {
    get: (name) => (name === 'credentials' ? credentials : undefined),
    effect(callback) { callback(); return () => {} },
    webServer: { register(candidate) { routes.push(candidate); return () => {} } },
  }
  hostModule.apply(ctx, {
    providers: [{ id: 'demoapi', label: 'demoapi', baseUrl: GATEWAY, apiKeyEnv: 'DEMOAPI_API_KEY' }],
    discover: false,
    includeAccount: false,
  })
  return routes
}
const CONFIGURED = {
  resolve: async (ref) => {
    if (ref === 'DEMOAPI_API_KEY') return { value: 'sk-relay' }
    if (ref === 'DEMOAPI_CONSOLE_TOKEN') return { value: 'pat-1' }
    return undefined
  },
  describe: async (ref) => (ref === 'DEMOAPI_CONSOLE_TOKEN' ? { configured: true, source: 'file', writable: true } : { configured: false, writable: true }),
}
const withPat = probeWith(CONFIGURED)
try {
  const payload = (await respond(captureRouteWith(CONFIGURED), '/plugins/dsh-plan-quota/snapshot')).payload
  const provider = payload.providers[0]
  check('new-api 探测：状态 ok', provider.status, 'ok')
check('new-api 探测：已用 分→金额', Math.round(provider.quota.used * 100) / 100, 12345.68)
  check('new-api 探测：账号走 PAT', withPat.seen.filter((call) => call.url.endsWith('/api/user/self')).map((call) => call.authorization), ['Bearer pat-1'])
  check('new-api 探测：relay key 只打 relay 接口', withPat.seen.filter((call) => !call.url.endsWith('/api/status') && !call.url.endsWith('/api/user/self')).map((call) => call.authorization), ['Bearer sk-relay', 'Bearer sk-relay'])
  check('new-api 探测：账号余额换算', [provider.account.status, provider.account.balance, provider.account.used, provider.account.currency, provider.account.env], ['ok', 6.9, 13.8, 'CNY', 'DEMOAPI_CONSOLE_TOKEN'])
  check('new-api 探测：带上凭据服务的 describe 视图', [provider.account.configured, provider.account.writable, provider.account.source], [true, true, 'file'])
  check('new-api 探测：快照带 consoleUrl', provider.consoleUrl, GATEWAY.replace(/\/v1$/, '') + '/api/user/self')
  check('new-api 探测：快照带 consoleTokenEnv', provider.consoleTokenEnv, 'DEMOAPI_CONSOLE_TOKEN')
  check('new-api 探测：站点信息照旧', provider.meta.serverName, '示例 API 管理平台')
} finally {
  withPat.restore()
}

// 没配 PAT：不发 user/self，账号如实降级，token 级结果照旧
const relayOnly = {
  resolve: async (ref) => (ref === 'DEMOAPI_API_KEY' ? { value: 'sk-relay' } : undefined),
  describe: async () => ({ configured: false, writable: true }),
}
const noPat = probeWith(relayOnly)
try {
  const provider = (await respond(captureRouteWith(relayOnly), '/')).payload.providers[0]
  check('没配 PAT：账号降级', [provider.account.status, provider.account.detail, provider.account.env], ['unconfigured', 'console-token-absent', 'DEMOAPI_CONSOLE_TOKEN'])
  check('没配 PAT：describe 说没配但可写', [provider.account.configured, provider.account.writable], [false, true])
  check('没配 PAT：不发 user/self 请求', noPat.seen.filter((call) => call.url.endsWith('/api/user/self')).length, 0)
check('没配 PAT：token 级结果仍在', Math.round(provider.quota.used), 12346)
} finally {
  noPat.restore()
}

// PAT 无效：账号读失败不拖垮 token 级结果
const badPat = probeWith({ resolve: async (ref) => (ref === 'DEMOAPI_API_KEY' ? { value: 'sk-relay' } : { value: 'pat-bad' }) }, { failSelf: true })
try {
  const provider = (await respond(captureRouteWith({ resolve: async (ref) => (ref === 'DEMOAPI_API_KEY' ? { value: 'sk-relay' } : { value: 'pat-bad' }) }), '/')).payload.providers[0]
  check('PAT 401：账号报错但不影响额度', [provider.status, provider.account.status, provider.account.detail], ['ok', 'error', 'HTTP 401'])
} finally {
  badPat.restore()
}

// --- 写令牌路由：用户自己填的 PAT 由凭据服务落盘 ---------------------------------------
const stored = []
const writeCredentials = {
  resolve: async (ref) => (ref === 'DEMOAPI_API_KEY' ? { value: 'sk-relay' } : undefined),
  describe: async () => ({ configured: false, writable: true }),
  set: async (ref, value) => { stored.push(['set', ref, value]) },
  unset: async (ref) => { stored.push(['unset', ref]) },
}
const tokenRoute = pickRoute(captureRoutesWith(writeCredentials), TOKEN_PATH)
check('写令牌路由是精确路由', [tokenRoute.kind, tokenRoute.path], ['exact', TOKEN_PATH])
const notPost = await postJson(tokenRoute, { provider: 'demoapi', token: 'pat-1' }, { method: 'GET' })
check('只收 POST', [notPost.status, notPost.payload.error], [405, 'method-not-allowed'])
const foreign = await postJson(tokenRoute, { provider: 'demoapi', token: 'pat-1' }, { remoteAddress: '10.0.0.9' })
check('拒绝非本机来源', [foreign.status, foreign.payload.error], [403, 'loopback-only'])
const badBody = await postJson(tokenRoute, 'not-json')
check('坏请求体给 400', [badBody.status, badBody.payload.error], [400, 'invalid-body'])
const unknown = await postJson(tokenRoute, { provider: 'nope', token: 'pat-1' })
check('未知 provider 给 404', [unknown.status, unknown.payload.error], [404, 'unknown-provider'])
check('未知 provider 不写凭据', stored.length, 0)
const saved = await postJson(tokenRoute, { provider: 'demoapi', token: '  pat-1  ' })
check('保存成功且响应里没有令牌', [saved.status, saved.payload, stored], [
  200,
  { ok: true, provider: 'demoapi', env: 'DEMOAPI_CONSOLE_TOKEN', cleared: false },
  [['set', 'DEMOAPI_CONSOLE_TOKEN', 'pat-1']],
])
const cleared = await postJson(tokenRoute, { provider: 'demoapi', token: '' })
check('空令牌 = 清除', [cleared.status, cleared.payload.cleared, stored[1]], [200, true, ['unset', 'DEMOAPI_CONSOLE_TOKEN']])
const controlChars = await postJson(tokenRoute, { provider: 'demoapi', token: 'a\nb' })
check('令牌带控制字符给 400', [controlChars.status, controlChars.payload.error], [400, 'invalid-input'])
const tooLong = await postJson(tokenRoute, { provider: 'demoapi', token: 'x'.repeat(600) })
check('超长令牌给 400', tooLong.status, 400)
const shadowed = {
  resolve: async () => undefined,
  set: async () => { throw new Error('is supplied read-only by the launching environment') },
  unset: async () => {},
}
const shadowedResult = await postJson(pickRoute(captureRoutesWith(shadowed), TOKEN_PATH), { provider: 'demoapi', token: 'pat-1' })
check('凭据服务拒绝时如实报错（含 detail）', [shadowedResult.status, shadowedResult.payload.error, shadowedResult.payload.detail.includes('read-only')], [400, 'store-failed', true])
const noService = await postJson(pickRoute(captureRoutesWith({ resolve: async () => undefined }), TOKEN_PATH), { provider: 'demoapi', token: 'pat-1' })
check('凭据服务不可用给 503', [noService.status, noService.payload.error], [503, 'credentials-unavailable'])

// --- 千问AI平台：探测链路（假 fetch）与设备码登录两条路由 ------------------------------
// 不走真网络：控制台网关与 t.qianwenai.com 都用替身；报文形状照抄官方 CLI 读的字段。
const QIANWEN_BASE = 'https://maas.qianwenaiapi.com/compatible-mode/v1'
const QIANWEN_ENDPOINT = 'https://cli.qianwenai.com/data/v2/api.json'
const QIANWEN_AUTH = 'https://t.qianwenai.com'
const QIANWEN_LOGIN_PATH = '/plugins/dsh-plan-quota/qianwen-login'
const QIANWEN_POLL_PATH = '/plugins/dsh-plan-quota/qianwen-login/poll'

/** 假控制台网关：按 action（和商品码）回答，并把请求记下来供断言。 */
function qianwenFetch(options) {
  const opts = options === undefined ? {} : options
  const seen = []
  const realFetch = globalThis.fetch
  const reply = (payload, status) => ({
    ok: status === undefined || status < 400,
    status: status === undefined ? 200 : status,
    text: async () => JSON.stringify(payload),
  })
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    const init_ = init === undefined ? {} : init
    const body = init_.body === undefined ? null : JSON.parse(init_.body)
    seen.push({
      url: target,
      method: init_.method === undefined ? 'GET' : init_.method,
      authorization: init_.headers === undefined ? null : init_.headers.authorization,
      action: body === null ? null : body.action,
      commodity: body === null || body.params === undefined ? null : body.params.CommodityCode,
    })
    if (target.startsWith(QIANWEN_AUTH + '/cli/device/code')) return reply(opts.code === undefined ? DEVICE_CODE : opts.code)
    if (target.startsWith(QIANWEN_AUTH + '/cli/device/token')) return reply(opts.device === undefined ? { Success: true, Data: { Status: 'authorization_pending' } } : opts.device)
    if (target === QIANWEN_ENDPOINT) {
      if (opts.needLogin === true) return reply(QIANWEN_NEED_LOGIN)
      if (body.action === 'GetFundAccountAvailableAmount') return reply(opts.balance === undefined ? QIANWEN_BALANCE_OK : opts.balance)
      if (body.action === 'DescribeFrInstances') {
        const personal = logic.QIANWEN.personalCommodity
        if (body.params.CommodityCode === personal) return reply(opts.personal === undefined ? QIANWEN_PERSONAL_OK : opts.personal)
        return reply(opts.teams === undefined ? { code: '200', data: { Data: [] } } : opts.teams)
      }
    }
    return reply({ code: '404', message: 'unexpected-url' }, 404)
  }
  return { seen, restore: () => { globalThis.fetch = realFetch } }
}

/** 挂一次插件（同一个实例），交回路由表与写凭据的记录。 */
function mountQianwen(credentials) {
  const routes = []
  const stored = []
  const service = {
    resolve: credentials.resolve,
    describe: credentials.describe === undefined ? async () => ({ configured: false, writable: true, source: 'file' }) : credentials.describe,
    set: async (ref, value) => { stored.push(['set', ref, value]) },
    unset: async (ref) => { stored.push(['unset', ref]) },
  }
  const ctx = {
    get: (name) => (name === 'credentials' ? service : undefined),
    effect(callback) { callback(); return () => {} },
    webServer: { register(candidate) { routes.push(candidate); return () => {} } },
  }
  hostModule.apply(ctx, {
    providers: [{ id: 'qianwen', label: '千问', baseUrl: QIANWEN_BASE, apiKeyEnv: 'QIANWEN_API_KEY' }],
    discover: false,
    includeAccount: false,
  })
  return { routes, stored }
}
const snapshotOf = async (routes) => (await respond(pickRoute(routes, SNAPSHOT_PATH), '/')).payload.providers[0]

// 没配控制台凭据：不发任何请求，如实说「需要登录」，并给出登录按钮需要的信息。
const notLoggedIn = mountQianwen({ resolve: async () => undefined })
const emptyProbe = qianwenFetch({})
try {
  const provider = await snapshotOf(notLoggedIn.routes)
  check('千问：没登录 → unconfigured + login-required', [provider.status, provider.detail], ['unconfigured', 'qianwen-login-required'])
  check('千问：登录按钮需要的字段（env/可写/接口地址）', [provider.consoleTokenEnv, provider.qianwen.env, provider.qianwen.writable, provider.qianwen.endpoint], [
    'QIANWEN_CONSOLE_TOKEN',
    'QIANWEN_CONSOLE_TOKEN',
    true,
    QIANWEN_ENDPOINT,
  ])
  check('千问：没登录就不打上游', emptyProbe.seen.length, 0)
} finally {
  emptyProbe.restore()
}

// 有登录态 + 个人版在订阅中：报套餐额度与钱包余额。
const loggedIn = mountQianwen({
  resolve: async (ref) => (ref === 'QIANWEN_CONSOLE_TOKEN' ? { value: QIANWEN_CREDENTIAL } : undefined),
  describe: async () => ({ configured: true, writable: true, source: 'file' }),
})
const planProbe = qianwenFetch({})
try {
  const provider = await snapshotOf(loggedIn.routes)
  check('千问：读到了 → ok', [provider.status, provider.detail], ['ok', null])
  check('千问：套餐额度（25,000 里的 21,000）', [provider.qianwen.subscription.totalCredits, provider.qianwen.subscription.remainingCredits, provider.qianwen.subscription.usedPct, provider.qianwen.subscription.subscribed], [25000, 21000, 16, true])
  check('千问：钱包余额', provider.qianwen.balance, { amount: 128.5, currency: 'CNY' })
  check('千问：账号名来自登录态', provider.qianwen.user, { aliyunId: 'demo', email: null })
  check('千问：两个 action 都打控制台网关、带 Bearer 控制台令牌', planProbe.seen.map((call) => [call.method, call.url, call.authorization, call.action]), [
    ['POST', QIANWEN_ENDPOINT, 'Bearer acc-1', 'GetFundAccountAvailableAmount'],
    ['POST', QIANWEN_ENDPOINT, 'Bearer acc-1', 'DescribeFrInstances'],
  ])
  check('千问：先问个人版，个人版有订阅就不再问团队版', planProbe.seen.filter((call) => call.action === 'DescribeFrInstances').map((call) => call.commodity), ['sfm_tokenplanpersonal_dp_cn'])
} finally {
  planProbe.restore()
}

// 个人版没订阅：自动去问团队版，报团队版的额度（用户要的「没个人订阅也要读出来」）。
const teamsProbe = qianwenFetch({
  personal: { code: '200', data: { Data: [] } },
  teams: {
    code: '200',
    data: { Data: [{ StatusCode: 'valid', CommodityName: 'Token Plan 团队版', InitCapacityBaseValue: 50000, CurrCapacityBaseValue: 42000 }] },
  },
})
try {
  const provider = await snapshotOf(mountQianwen({
    resolve: async (ref) => (ref === 'QIANWEN_CONSOLE_TOKEN' ? { value: QIANWEN_CREDENTIAL } : undefined),
    describe: async () => ({ configured: true, writable: true, source: 'file' }),
  }).routes)
  check('千问：个人版没有 → 团队版顶上', [provider.qianwen.subscription.product, provider.qianwen.subscription.remainingCredits], ['teams', 42000])
  check('千问：确实多问了一次团队版', teamsProbe.seen.filter((call) => call.action === 'DescribeFrInstances').length, 2)
} finally {
  teamsProbe.restore()
}

// 一个套餐都没有：订阅为 null，但钱包余额照读（这就是卡片要显示的那一行）。
const noPlanProbe = qianwenFetch({ personal: { code: '200', data: { Data: [] } }, teams: { code: '200', data: { Data: [] } } })
try {
  const provider = await snapshotOf(mountQianwen({
    resolve: async (ref) => (ref === 'QIANWEN_CONSOLE_TOKEN' ? { value: QIANWEN_CREDENTIAL } : undefined),
    describe: async () => ({ configured: true, writable: true }),
  }).routes)
  check('千问：没有套餐也照常 ok（有余额可读）', [provider.status, provider.qianwen.subscription, provider.qianwen.balance.amount], ['ok', null, 128.5])
} finally {
  noPlanProbe.restore()
}

// 网关不认这把登录态（实测的 ConsoleNeedLogin）：回「需要重新登录」，而不是一个错的数。
const rejectedProbe = qianwenFetch({ needLogin: true })
try {
  const provider = await snapshotOf(mountQianwen({
    resolve: async (ref) => (ref === 'QIANWEN_CONSOLE_TOKEN' ? { value: QIANWEN_CREDENTIAL } : undefined),
    describe: async () => ({ configured: true, writable: true, source: 'file' }),
  }).routes)
  check('千问：ConsoleNeedLogin → 请重新登录', [provider.status, provider.detail], ['unconfigured', 'qianwen-token-rejected'])
} finally {
  rejectedProbe.restore()
}

// 本地就能看出过期：不打上游，直接让用户重新登录。
const expiredProbe = qianwenFetch({})
try {
  const provider = await snapshotOf(mountQianwen({
    resolve: async (ref) => (ref === 'QIANWEN_CONSOLE_TOKEN' ? { value: logic.qianwenCredentialValue({ token: 'acc-old', expiresAt: '2020-01-01T00:00:00.000Z', user: null }) } : undefined),
    describe: async () => ({ configured: true, writable: true }),
  }).routes)
  check('千问：凭据过期 → 不打上游', [provider.status, provider.detail, expiredProbe.seen.length], ['unconfigured', 'qianwen-token-expired', 0])
} finally {
  expiredProbe.restore()
}

// HTTP 失败如实报 HTTP 码
const httpFailProbe = qianwenFetch({ balance: { code: '500', message: 'boom' }, personal: { code: '200', data: { Data: [] } }, teams: { code: '200', data: { Data: [] } } })
try {
  const provider = await snapshotOf(mountQianwen({
    resolve: async (ref) => (ref === 'QIANWEN_CONSOLE_TOKEN' ? { value: 'acc-1' } : undefined),
    describe: async () => ({ configured: true, writable: true }),
  }).routes)
  check('千问：网关业务错误且没有别的数 → error，带原文', [provider.status, provider.detail], ['error', 'qianwen-gateway-error: 500 boom'])
} finally {
  httpFailProbe.restore()
}

// 设备码两条路由：发起 → 轮询（pending）→ 授权完成 → 写凭据（响应里没有令牌）。
const loginMount = mountQianwen({ resolve: async () => undefined, describe: async () => ({ configured: false, writable: true, source: null }) })
const loginRoute = pickRoute(loginMount.routes, QIANWEN_LOGIN_PATH)
const pollRoute = pickRoute(loginMount.routes, QIANWEN_POLL_PATH)
check('千问登录路由已注册', [loginRoute.kind, loginRoute.path, pollRoute.path], ['exact', QIANWEN_LOGIN_PATH, QIANWEN_POLL_PATH])
const loginNotPost = await postJson(loginRoute, { provider: 'qianwen' }, { method: 'GET' })
check('千问登录：只收 POST', [loginNotPost.status, loginNotPost.payload.error], [405, 'method-not-allowed'])
const loginForeign = await postJson(loginRoute, { provider: 'qianwen' }, { remoteAddress: '10.0.0.9' })
check('千问登录：拒绝非本机来源', [loginForeign.status, loginForeign.payload.error], [403, 'loopback-only'])
const loginUnknown = await postJson(loginRoute, { provider: 'nope' })
check('千问登录：未知 provider 给 404', [loginUnknown.status, loginUnknown.payload.error], [404, 'unknown-provider'])
const pollIdle = await postJson(pollRoute, { provider: 'qianwen' })
check('千问登录：没发起过就轮询 → idle', [pollIdle.status, pollIdle.payload], [200, { ok: false, status: 'idle' }])

const deviceProbe = qianwenFetch({
  device: { Success: true, Data: { Status: 'complete', Credentials: { access_token: 'acc-new', expires_at: '2026-10-27T00:00:00.000Z', user: { aliyunId: 'demo' } } } },
})
try {
  const started = await postJson(loginRoute, { provider: 'qianwen' })
  check('千问登录：发起 → 回授权链接与节奏', [started.status, started.payload.ok, started.payload.verificationUrl, started.payload.expiresIn, started.payload.interval, started.payload.env], [
    200,
    true,
    DEVICE_CODE.Data.VerificationUrl,
    300,
    2,
    'QIANWEN_CONSOLE_TOKEN',
  ])
  check('千问登录：发起时用的是 POST（t.qianwenai.com 只认 POST）', deviceProbe.seen.map((call) => call.method), ['POST'])
  // 授权链接里带的 auth_token 是官方流程的一部分（浏览器拿它去授权）；响应里不能再有别的设备码字段。
  check('千问登录：设备码只留在 Host（响应里没有 token 字段）', [started.payload.token, started.payload.deviceToken, started.payload.verifier], [undefined, undefined, undefined])
  const polled = await postJson(pollRoute, { provider: 'qianwen' })
  check('千问登录：轮询换到令牌 → 存进凭据存储', [polled.status, polled.payload, loginMount.stored], [
    200,
    { ok: true, status: 'ok', provider: 'qianwen', env: 'QIANWEN_CONSOLE_TOKEN', user: { aliyunId: 'demo', email: null } },
    [['set', 'QIANWEN_CONSOLE_TOKEN', JSON.stringify({ access_token: 'acc-new', expires_at: '2026-10-27T00:00:00.000Z', user: { aliyunId: 'demo', email: null } })]],
  ])
  check('千问登录：响应里没有令牌', JSON.stringify(polled.payload).includes('acc-new'), false)
  const after = await postJson(pollRoute, { provider: 'qianwen' })
  check('千问登录：办结后再轮询回到 idle（待办已清）', after.payload.status, 'idle')
} finally {
  deviceProbe.restore()
}

// slow_down 要把节奏放慢；授权被拒如实报
const slowMount = mountQianwen({ resolve: async () => undefined, describe: async () => ({ configured: false, writable: true }) })
const slowProbe = qianwenFetch({ device: { Success: true, Data: { Status: 'slow_down' } } })
try {
  await postJson(pickRoute(slowMount.routes, QIANWEN_LOGIN_PATH), { provider: 'qianwen' })
  const slowed = await postJson(pickRoute(slowMount.routes, QIANWEN_POLL_PATH), { provider: 'qianwen' })
  check('千问登录：slow_down 仍报 pending', [slowed.status, slowed.payload.ok, slowed.payload.status], [200, true, 'pending'])
  const tooSoon = await postJson(pickRoute(slowMount.routes, QIANWEN_POLL_PATH), { provider: 'qianwen' })
  check('千问登录：没到 interval 就先别打上游', [tooSoon.payload.ok, tooSoon.payload.retryAfterMs > 0], [true, true])
} finally {
  slowProbe.restore()
}

const deniedMount = mountQianwen({ resolve: async () => undefined, describe: async () => ({ configured: false, writable: true }) })
const deniedProbe = qianwenFetch({ device: { Success: true, Data: { Status: 'access_denied' } } })
try {
  await postJson(pickRoute(deniedMount.routes, QIANWEN_LOGIN_PATH), { provider: 'qianwen' })
  const denied = await postJson(pickRoute(deniedMount.routes, QIANWEN_POLL_PATH), { provider: 'qianwen' })
  check('千问登录：拒绝授权如实报 access_denied', [denied.status, denied.payload.ok, denied.payload.status], [200, false, 'access_denied'])
} finally {
  deniedProbe.restore()
}

const noServiceMount = (() => {
  const routes = []
  const ctx = {
    get: (name) => (name === 'credentials' ? { resolve: async () => undefined, describe: async () => ({ configured: false, writable: true }) } : undefined),
    effect(callback) { callback(); return () => {} },
    webServer: { register(candidate) { routes.push(candidate); return () => {} } },
  }
  hostModule.apply(ctx, {
    providers: [{ id: 'qianwen', label: '千问', baseUrl: QIANWEN_BASE, apiKeyEnv: 'QIANWEN_API_KEY' }],
    discover: false,
    includeAccount: false,
  })
  return routes
})()
const storeFailProbe = qianwenFetch({
  device: { Success: true, Data: { Status: 'complete', Credentials: { access_token: 'acc-new', expires_at: '', user: null } } },
})
try {
  await postJson(pickRoute(noServiceMount, QIANWEN_LOGIN_PATH), { provider: 'qianwen' })
  const written = await postJson(pickRoute(noServiceMount, QIANWEN_POLL_PATH), { provider: 'qianwen' })
  check('千问登录：没有凭据存储 → 503，不假装成功', [written.status, written.payload.error], [503, 'credentials-unavailable'])
} finally {
  storeFailProbe.restore()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures > 0) process.exit(1)
