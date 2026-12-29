// 抽取 Client 半侧（plugins/dsh-plan-quota/client.js）的 pure-logic 区段在 Node 里求值，
// 断言格式化、快照消毒与摘要文案——就是发布出去的那段源码。
// Run: node tests/run.mjs
import fs from 'node:fs'
import path from 'node:path'

const CLIENT = path.join(process.cwd(), 'plugins', 'dsh-plan-quota', 'client.js')
const source = fs.readFileSync(CLIENT, 'utf8')
const start = source.indexOf('// #region pure-logic')
const end = source.indexOf('// #endregion pure-logic')
if (start < 0 || end < 0) throw new Error('pure-logic markers missing in client.js')
const region = source.slice(start, end)

const exported = [
  'NS',
  'ENDPOINT',
  'TOKEN_ENDPOINT',
  'WINDOW_IDS',
  'finite',
  'clampPercent',
  'formatPercent',
  'levelOf',
  'currencySymbol',
  'formatAmount',
  'formatDecimal',
  'formatDuration',
  'formatResetAt',
  'formatClock',
  'sanitizeSnapshot',
  'sanitizeProvider',
  'sanitizeSelection',
  'findSelectedProvider',
  'activeSessionIdOf',
  'sessionSelectionOf',
  'liveSelectionOf',
  'selectLiveProvider',
  'selectLiveModel',
  'useNoSessionList',
  'withSelection',
  'orderProviders',
  'statusOfSnapshot',
  'primaryProvider',
  'reasonText',
  'accountNote',
  'accountReadable',
  'accountFormVisible',
  'accountWritable',
  'setupStateOf',
  'setupLabel',
  'qianwenSettingsVisible',
  'newApiSettingsVisible',
  'sanitizePrefs',
  'createPrefsStore',
  'PREFS_KEY',
  'REFRESH_CHOICES',
  'settingsNavigationOf',
  'refreshChoicesFor',
  'tokenPayload',
  'stripText',
  'tooltipText',
  'detailRows',
  'cardTitle',
  'cardSubtitle',
  'PINYIN_INDEX',
  'initialLetterOf',
  'planGroupsOf',
  'statusLabel',
  'TOKEN_BUCKET_KEYS',
  'sanitizeTokenBuckets',
  'tokenTotal',
  'formatTokens',
  'formatCompactTokens',
  'round1',
  'sanitizeToday',
  'todayStatusOf',
  'todayValueText',
  'todayReasonText',
  'todayScopeText',
  'todayRows',
  'todaySessionRows',
  'todayTooltip',
  'basename',
  'shortId',
  'reasonRef',
  'formatDate',
  'formatCredits',
  'qianwenPlan',
  'qianwenBalance',
  'qianwenSummaryText',
  'qianwenLoginVisible',
  'qianwenLoginPayload',
  'quotaPillValue',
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

// 与 render.test.mjs / locale 字典同源的最小 t。
const zh = {
  'entry.noProvider': '未发现可查询的套餐',
  'panel.stale': '数据获取失败',
  'panel.loading': '读取中…',
  'plan.go': 'Go 订阅（$10/月）',
  'kind.newApi': 'new-api {version}',
  'kind.account': 'DSH 登录账号',
  'kind.deepseek': '开放平台 API Key',
  'win.rolling': '5 小时',
  'win.weekly': '每周',
  'win.monthly': '月度',
  'win.fiveHour': '5 小时',
  'kind.commandCode': 'Command Code 额度',
  'row.monthlyCredits': '月度余额',
  'row.accountBalance': '账号余额',
  'row.accountUsed': '账号已用',
  'row.balance': '余额',
  'row.bonus': '赠送',
  'row.granted': '赠送',
  'row.toppedUp': '充值',
  'value.accountUnlimited': '不限（账号额度）',
  'value.unknown': '—',
  'status.ok': '正常',
  'status.unconfigured': '未配置',
  'status.error': '读取失败',
  'reset.in': '{duration}后重置',
  'dur.none': '不到 1 分钟',
  'dur.days': '{n} 天',
  'dur.hours': '{n} 小时',
  'dur.minutes': '{n} 分钟',
  'reason.noApiKeyRef': '没有配置密钥引用',
  'reason.apiKeyAbsent': '密钥未配置（{ref}）',
  'reason.signedOut': '未登录',
  'reason.accountService': '账号服务不可用',
  'reason.balanceUnavailable': '账号余额接口不可用',
  'reason.readFailed': '读取失败',
  'reason.unsupportedKind': '暂不支持的网关',
  'reason.noBaseUrl': '缺少 baseURL',
  'reason.unexpectedPayload': '接口返回结构不认识',
  'reason.usageUnavailable': '已用量读取失败',
  'reason.methodNotAllowed': '接口方法不被允许',
  'reason.credentialReadFailed': '读密钥失败',
  'reason.consoleTokenNoRef': '账号余额未配置令牌引用',
  'reason.consoleTokenHttp': '账号余额读取失败（HTTP {status}）',
  'reason.consoleTokenRead': '账号余额读取失败（{detail}）',
  'hint.consoleToken': '账号余额需个人访问令牌（{ref}）',
  'reason.http': '接口返回 HTTP {status}',
  'reason.raw': '{detail}',
  'today.label': '今日 Token',
  'today.title': '今日 Token 总用量',
  'today.total': '合计',
  'today.since': '自 {day} 00:00 起',
  'today.count': '{n} 个会话',
  'today.updated': '统计于 {time}',
  'today.footer': '数据来源：会话日志里的模型用量（Host 侧统计，口径同 DSH 的 token 用量）',
  'today.bucket.uncachedInputTokens': '未缓存输入',
  'today.bucket.outputTokens': '输出',
  'today.bucket.cacheReadTokens': '缓存读',
  'today.bucket.cacheWriteTokens': '缓存写',
  'today.subagent': '子 agent',
  'today.unresolved': '另有 {n} 个会话这次没读到，不计入合计',
  'today.reason.pending': '需要重启 DSH：Host 半侧新增了统计',
  'today.reason.disabled': '已在插件配置里关掉',
  'today.reason.query': '这个组装没挂会话查询服务',
  'today.reason.failed': '统计失败',
  'today.reason.raw': '{detail}',
  'kind.qianwen': '千问AI平台控制台',
  'row.planCredits': '套餐额度',
  'row.walletBalance': '钱包余额',
  'qianwen.creditsLeft': '剩余 {remaining} / {total}',
  'qianwen.used': '已用',
  'qianwen.cycleEnds': '本周期到 {date}',
  'qianwen.noPlan': '未订阅 Token Plan',
  'qianwen.planInactive': '套餐状态 {status}',
  'reason.qianwenLoginRequired': '需要登录千问AI平台（{ref}）',
  'reason.qianwenNoTokenRef': '千问控制台没有可用的凭据引用',
  'reason.qianwenTokenExpired': '千问控制台登录已过期，请重新登录',
  'reason.qianwenTokenRejected': '千问控制台不认当前登录，请重新登录',
  'reason.qianwenUnexpectedPayload': '千问控制台返回结构不认识',
  'reason.qianwenUnexpectedCredential': '凭据存储里的千问登录态格式不认识',
  'reason.qianwenGateway': '千问控制台返回错误',
  'pill.loading': '读取中',
  'pill.unavailable': '不可用',
  'pill.noProvider': '未发现',
  'pill.setup': '需配置',
  'pill.needsToken': '需令牌',
  'pill.needsLogin': '需登录',
  'pill.failed': '读取失败',
  'pill.unsupported': '不支持',
  'value.unknown': '—',
  'setup.needsToken': '需要令牌',
  'setup.needsLogin': '需要登录',
  'setup.unsupported': '暂不支持',
  'status.unconfigured': '未配置',
  'status.ok': '正常',
  'panel.stale': '数据获取失败',
  'panel.loading': '读取中…',
  'entry.noProvider': '未发现可查询的套餐',
  'pill.unlimited': '不限',
}
const t = (key, params) => {
  const template = zh[key] ?? key
  return params ? template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : template
}

const NOW = Date.parse('2026-09-25T10:30:00Z')

// --- 百分比 / 档位 -------------------------------------------------------------------
check('formatPercent 整数', logic.formatPercent(14), '14%')
check('formatPercent 一位小数', logic.formatPercent(13.3333), '13.3%')
check('formatPercent 数字字符串', logic.formatPercent('7.5'), '7.5%')
check('formatPercent 越界夹取', [logic.formatPercent(140), logic.formatPercent(-3)], ['100%', '0%'])
check('formatPercent 非数值给破折号', [logic.formatPercent(null), logic.formatPercent(undefined), logic.formatPercent('abc'), logic.formatPercent({})], ['—', '—', '—', '—'])
check('clampPercent 拒对象', logic.clampPercent({ percent: 1 }), null)
check('levelOf 三档', [logic.levelOf(10), logic.levelOf(70), logic.levelOf(90), logic.levelOf(null)], ['ok', 'warn', 'high', 'idle'])

// --- 金额 / 时长 / 时间 ---------------------------------------------------------------
check('formatAmount 人民币千分位', logic.formatAmount(1234567.8, 'CNY'), '¥1,234,567.80')
check('formatAmount 美元', logic.formatAmount(12.3, 'USD'), '$12.30')
check('formatAmount tokens', logic.formatAmount(1234567.8, 'TOKENS'), '1,234,568 tokens')
check('formatAmount 非数值', logic.formatAmount(null, 'CNY'), '—')
check('formatDecimal 字符串余额', logic.formatDecimal('12.3', 'CNY'), '¥12.30')
check('formatDecimal 原样兜底', logic.formatDecimal('1e-9', 'CNY'), '¥0.00')
check('formatDecimal 非数值字符串原样', logic.formatDecimal('n/a', 'CNY'), 'n/a')
check('formatDuration 两级', logic.formatDuration(2 * 86400000 + 13 * 3600000, t), '2 天 13 小时')
check('formatDuration 只有分钟', logic.formatDuration(12 * 60000, t), '12 分钟')
check('formatDuration 不足一分钟', logic.formatDuration(30000, t), '不到 1 分钟')
check('formatDuration 负数兜底', logic.formatDuration(-5, t), '不到 1 分钟')
check('formatResetAt 正常', logic.formatResetAt('2026-09-25T12:46:19.948Z', NOW, t), '2 小时 16 分钟后重置')
check('formatResetAt 坏时间戳给 null', [logic.formatResetAt('nope', NOW, t), logic.formatResetAt(null, NOW, t)], [null, null])
check('formatClock 补零', logic.formatClock(Date.parse('2026-09-25T01:02:03'), t), (() => {
  const date = new Date(Date.parse('2026-09-25T01:02:03'))
  const pad = (part) => (part < 10 ? '0' + part : String(part))
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
})())
check('formatClock 无时间戳', logic.formatClock(null, t), '—')

// --- 快照消毒 ------------------------------------------------------------------------
check('快照：非对象返回 null', [logic.sanitizeSnapshot(null), logic.sanitizeSnapshot('x'), logic.sanitizeSnapshot(7)], [null, null, null])
const junk = logic.sanitizeSnapshot({
  refreshSeconds: 1,
  providers: [
    null,
    'x',
    { id: 'a', label: 'A', kind: 'opencode-go', status: 'weird', windows: [{ id: 'unknown-window', percent: 5 }, { id: 'rolling', percent: '14.5' }, null] },
    {},
  ],
})
check('快照：保留合法 provider', junk.providers.map((provider) => provider.id), ['a'])
check('快照：未知 status 降级为 error', junk.providers[0].status, 'error')
check('快照：未知窗口被丢掉（窗口形状恒带 used/cap，非 Command Code 窗口为 null）', junk.providers[0].windows, [{ id: 'rolling', percent: 14.5, status: null, resetsAt: null, used: null, cap: null }])
check('快照：refreshSeconds 夹到下限', junk.refreshSeconds, 60)
check('快照：缺 refreshSeconds 用默认', logic.sanitizeSnapshot({ providers: [] }).refreshSeconds, 300)

// --- 摘要 / 明细（用实测数值） --------------------------------------------------------
const RAW_SNAPSHOT = {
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
      // used 已是 Host 换算后的展示金额（new-api 的 total_usage 是「分」，Host 已 /100）。
      quota: { unlimited: true, limit: 100000000, used: 512.25, currency: 'CNY', displayType: 'CNY' },
      consoleTokenEnv: 'DEMOAPI_CONSOLE_TOKEN',
      meta: { serverName: '示例 API 管理平台', version: 'v1.0.0-rc.26', displayType: 'CNY', quotaPerUnit: 500000, usdExchangeRate: 6.9 },
    },
    { id: 'deepseek-account', label: 'DeepSeek 账号', kind: 'deepseek-account', status: 'unconfigured', detail: 'signed-out' },
  ],
}
const SNAPSHOT = logic.sanitizeSnapshot(RAW_SNAPSHOT)
check('主 provider 是 Go', logic.primaryProvider(SNAPSHOT).id, 'opencodego')
check('摘要行', logic.stripText(SNAPSHOT, null, t), 'opencode-go 14%/13%/6%')
check('摘要：读取失败时给提示', logic.stripText(SNAPSHOT, 'HTTP 500', t), '数据获取失败')
check('摘要：还没拿到快照时显示读取中', logic.stripText(null, null, t), '读取中…')
check('摘要：没有 provider', logic.stripText(logic.sanitizeSnapshot({ providers: [] }), null, t), '未发现可查询的套餐')
check('整体状态正常', logic.statusOfSnapshot(SNAPSHOT, null), 'ok')
const warned = logic.sanitizeSnapshot({
  providers: [
    { id: 'go', label: 'go', kind: 'opencode-go', status: 'ok', windows: [{ id: 'rolling', percent: 75 }] },
  ],
})
check('整体状态：75% 报警告', logic.statusOfSnapshot(warned, null), 'warn')
const critical = logic.sanitizeSnapshot({
  providers: [
    { id: 'go', label: 'go', kind: 'opencode-go', status: 'ok', windows: [{ id: 'rolling', percent: 95 }] },
  ],
})
check('整体状态：95% 报错误色', logic.statusOfSnapshot(critical, null), 'error')
check('整体状态：只有未配置时是 idle', logic.statusOfSnapshot(logic.sanitizeSnapshot({ providers: [{ id: 'x', kind: 'deepseek-account', status: 'unconfigured' }] }), null), 'idle')

// --- 千问AI平台：套餐额度 / 钱包余额的消毒与文案 --------------------------------------
// Host 侧读到的形状见 index.js 的 probeQianwenConsole；这里只验客户端的消毒与显示口径。
const QIANWEN_ENDS = new Date(2026, 9, 1, 12, 0, 0).toISOString()
const QIANWEN_RAW = {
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
    user: { aliyunId: 'demo', email: 'demo@example.com' },
    subscription: {
      product: 'personal',
      subscribed: true,
      status: 'valid',
      planName: 'Token Plan 个人版',
      totalCredits: 25000,
      remainingCredits: 21000,
      usedPct: 16,
      endsAt: QIANWEN_ENDS,
    },
    balance: { amount: 128.5, currency: 'CNY' },
  },
}
const QIANWEN = logic.sanitizeProvider(QIANWEN_RAW)
check('千问：数据块消毒', [QIANWEN.qianwen.status, QIANWEN.qianwen.env, QIANWEN.qianwen.subscription.remainingCredits, QIANWEN.qianwen.balance.amount], ['ok', 'QIANWEN_CONSOLE_TOKEN', 21000, 128.5])
check('千问：格式化的额度 / 日期', [logic.formatCredits(21000), logic.formatDate(QIANWEN_ENDS), logic.formatDate('nope'), logic.formatCredits(undefined)], ['21,000', '2026-10-01', null, '—'])
check('千问：订阅中 → 摘要报套餐 Credits', logic.stripText(logic.sanitizeSnapshot({ providers: [QIANWEN_RAW] }), null, t), '千问 套餐额度 21,000/25,000 · 16%')
check('千问：订阅中的明细行', logic.detailRows(QIANWEN, t, NOW).map((row) => [row.label, row.value, row.note]), [
  ['套餐额度', '剩余 21,000 / 25,000', '已用 16% · 本周期到 2026-10-01'],
  ['钱包余额', '¥128.50', null],
])
check('千问：卡片副标题带账号名', logic.cardSubtitle(QIANWEN, t), '千问AI平台控制台 · demo')

// 没有个人订阅：「套餐额度」这一行如实说未订阅，钱包余额照读（用户要的那条兜底路径）。
const QIANWEN_NO_PLAN = logic.sanitizeProvider({ ...QIANWEN_RAW, qianwen: { ...QIANWEN_RAW.qianwen, subscription: null } })
check('千问：没订阅 → 摘要报钱包余额', logic.stripText(logic.sanitizeSnapshot({ providers: [{ ...QIANWEN_RAW, qianwen: { ...QIANWEN_RAW.qianwen, subscription: null } }] }), null, t), '千问 钱包余额 ¥128.50')
check('千问：没订阅 → 明细两行（未订阅说明 + 钱包余额）', logic.detailRows(QIANWEN_NO_PLAN, t, NOW).map((row) => [row.label, row.value]), [
  ['套餐额度', '未订阅 Token Plan'],
  ['钱包余额', '¥128.50'],
])
check('千问：套餐状态不是 valid 时照实报状态', logic.detailRows(logic.sanitizeProvider({
  ...QIANWEN_RAW,
  qianwen: { ...QIANWEN_RAW.qianwen, subscription: { ...QIANWEN_RAW.qianwen.subscription, subscribed: false, status: 'expired' } },
}), t, NOW)[0].value, '套餐状态 expired')
check('千问：悬停 title 把套餐与钱包都写全', logic.tooltipText(logic.sanitizeSnapshot({ providers: [QIANWEN_RAW] }), null, t, NOW), [
  '千问 套餐额度 剩余 21,000 / 25,000 · 已用 16% · 本周期到 2026-10-01',
  '千问 钱包余额 ¥128.50',
].join('\n'))

// 没登录 / 登录过期 / 网关不认：都指向「去登录」，且凭据名显示的是控制台引用而不是 relay key。
const QIANWEN_DETAILS = ['qianwen-login-required', 'qianwen-token-expired', 'qianwen-token-rejected', 'qianwen-no-token-ref']
const QIANWEN_UNCONFIGURED = logic.sanitizeProvider({
  id: 'qianwen',
  label: '千问',
  kind: 'qianwen',
  status: 'unconfigured',
  detail: 'qianwen-login-required',
  apiKeyEnv: 'QIANWEN_API_KEY',
  consoleTokenEnv: 'QIANWEN_CONSOLE_TOKEN',
  qianwen: { status: 'login-required', detail: 'qianwen-login-required', env: 'QIANWEN_CONSOLE_TOKEN', writable: true, configured: false, subscription: null, balance: null, user: null },
})
check('千问：没登录的摘要给原因（且引用的是控制台 env）', logic.stripText(logic.sanitizeSnapshot({ providers: [{
  id: 'qianwen',
  label: '千问',
  kind: 'qianwen',
  status: 'unconfigured',
  detail: 'qianwen-login-required',
  apiKeyEnv: 'QIANWEN_API_KEY',
  consoleTokenEnv: 'QIANWEN_CONSOLE_TOKEN',
  qianwen: { status: 'login-required', detail: 'qianwen-login-required', env: 'QIANWEN_CONSOLE_TOKEN', writable: true, configured: false, subscription: null, balance: null, user: null },
}] }), null, t), '千问 · 需要登录千问AI平台（QIANWEN_CONSOLE_TOKEN）')
check('千问：四种「去登录」原因都有文案', QIANWEN_DETAILS.map((detail) => logic.reasonText({ ...QIANWEN_UNCONFIGURED, detail }, t)), [
  '需要登录千问AI平台（QIANWEN_CONSOLE_TOKEN）',
  '千问控制台登录已过期，请重新登录',
  '千问控制台不认当前登录，请重新登录',
  '千问控制台没有可用的凭据引用',
])
check('千问：网关业务错误带原文', logic.reasonText({ ...QIANWEN_UNCONFIGURED, detail: 'qianwen-gateway-error: 500 boom' }, t), '千问控制台返回错误（500 boom）')
check('千问：登录按钮的出现条件', [
  logic.qianwenLoginVisible(QIANWEN_UNCONFIGURED),
  logic.qianwenLoginVisible(QIANWEN),
  logic.qianwenLoginVisible({ ...QIANWEN_UNCONFIGURED, qianwen: { ...QIANWEN_UNCONFIGURED.qianwen, writable: false } }),
  logic.qianwenLoginVisible({ ...QIANWEN_UNCONFIGURED, qianwen: { ...QIANWEN_UNCONFIGURED.qianwen, env: null } }),
  logic.qianwenLoginVisible({ id: 'demoapi', kind: 'new-api', qianwen: null }),
], [true, false, false, false, false])
check('千问：登录请求只带 provider id', logic.qianwenLoginPayload(QIANWEN_UNCONFIGURED), { provider: 'qianwen' })
check('千问：脏数据块降级（status 白名单 / 没钱数 / 没订阅）', (() => {
  const provider = logic.sanitizeProvider({ id: 'q', kind: 'qianwen', status: 'ok', qianwen: { status: 'weird', balance: { amount: 'x' } } })
  return [provider.qianwen.status, provider.qianwen.balance, provider.qianwen.subscription]
})(), ['error', null, null])

// --- 「我用哪个就把哪个调成第一个」（快照里的 selection） ------------------------------
check('快照带上了 selection', logic.sanitizeSnapshot({ ...RAW_SNAPSHOT, selection: { provider: 'demoapi', model: 'deepseek-v4.1-flash' } }).selection, {
  provider: 'demoapi',
  model: 'deepseek-v4.1-flash',
})
check('坏 selection 一律丢掉', [
  logic.sanitizeSnapshot({ providers: [], selection: 'x' }).selection,
  logic.sanitizeSnapshot({ providers: [], selection: { provider: 'a' } }).selection,
  logic.sanitizeSnapshot({ providers: [], selection: { provider: 'a', model: '   ' } }).selection,
  logic.sanitizeSnapshot({ providers: [] }).selection,
], [null, null, null, null])
check('selection 的 reasoningEffort 可选', logic.sanitizeSelection({ provider: 'a', model: 'b', reasoningEffort: 'max' }), { provider: 'a', model: 'b', reasoningEffort: 'max' })

const USING_DEMOAPI = logic.sanitizeSnapshot({ ...RAW_SNAPSHOT, selection: { provider: 'demoapi', model: 'deepseek-v4.1-flash' } })
check('在用的那家排第一', logic.orderProviders(USING_DEMOAPI).map((provider) => provider.id), ['demoapi', 'opencodego', 'deepseek-account'])
check('摘要在用哪家显示哪家（没 PAT 就只说原因）', logic.stripText(USING_DEMOAPI, null, t), 'demoapi · 账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）')
check('title 里没 PAT 的 demoapi 只有一行说明且在用的排第一', logic.tooltipText(USING_DEMOAPI, null, t, NOW).split('\n'), [
  'demoapi · 账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）',
  'opencode-go 5 小时 14% · 2 小时 16 分钟后重置',
  'opencode-go 每周 13% · 2 天 13 小时后重置',
  'opencode-go 月度 6% · 29 天 4 小时后重置',
  'DeepSeek 账号 · 未登录',
])
check('primary 是在用的那家', logic.primaryProvider(USING_DEMOAPI).id, 'demoapi')
const USING_GO = logic.sanitizeSnapshot({ ...RAW_SNAPSHOT, selection: { provider: 'opencodego', model: 'deepseek-v4.1-flash' } })
check('选 Go 时摘要回到三窗口', logic.stripText(USING_GO, null, t), 'opencode-go 14%/13%/6%')
check('选 Go 时顺序不变', logic.orderProviders(USING_GO).map((provider) => provider.id), ['opencodego', 'demoapi', 'deepseek-account'])
check('provider id 大小写不敏感', logic.findSelectedProvider(USING_DEMOAPI.providers, { provider: 'DEMOAPI' }).id, 'demoapi')
check('未知路由不改变顺序', logic.orderProviders(logic.sanitizeSnapshot({ ...RAW_SNAPSHOT, selection: { provider: 'nope', model: 'x' } })).map((provider) => provider.id), ['opencodego', 'demoapi', 'deepseek-account'])
check('未知路由退回第一个可用', logic.primaryProvider(logic.sanitizeSnapshot({ ...RAW_SNAPSHOT, selection: { provider: 'nope', model: 'x' } })).id, 'opencodego')

// 内置路由 id（deepseek-official / deepseek-account）不在 llm 行的 providers 表里，
// 快照里的 id 未必同名，按 kind 兜一层。
const OFFICIAL = logic.sanitizeSnapshot({
  providers: [
    { id: 'opencodego', label: 'opencode-go', kind: 'opencode-go', status: 'ok', windows: [{ id: 'rolling', percent: 10 }] },
    { id: 'official', label: 'DeepSeek', kind: 'deepseek', status: 'ok', deepseek: { available: true, wallets: [{ currency: 'CNY', total: '110.00' }] } },
  ],
  selection: { provider: 'deepseek-official', model: 'deepseek-chat' },
})
check('内置路由 id 按 kind 兜底匹配', logic.findSelectedProvider(OFFICIAL.providers, OFFICIAL.selection).id, 'official')
check('兜底匹配的排第一', logic.orderProviders(OFFICIAL)[0].id, 'official')
check('id 精确匹配优先于 kind 兜底', logic.findSelectedProvider(
  logic.sanitizeSnapshot({ providers: [{ id: 'deepseek-official', kind: 'new-api', status: 'ok' }, { id: 'other', kind: 'deepseek', status: 'ok' }] }).providers,
  { provider: 'deepseek-official', model: 'x' },
).id, 'deepseek-official')

// 在用的那家读不出来：如实报它的原因，而不是偷偷换成别人
const BROKEN_DEMOAPI = logic.sanitizeSnapshot({
  ...RAW_SNAPSHOT,
  selection: { provider: 'demoapi', model: 'deepseek-v4.1-flash' },
  providers: [RAW_SNAPSHOT.providers[0], { ...RAW_SNAPSHOT.providers[1], status: 'error', detail: 'api-key-absent', apiKeyEnv: 'DEMOAPI_API_KEY' }],
})
check('在用的那家失败也排第一', logic.primaryProvider(BROKEN_DEMOAPI).id, 'demoapi')
check('失败时摘要照实给原因', logic.stripText(BROKEN_DEMOAPI, null, t), 'demoapi · 密钥未配置（DEMOAPI_API_KEY）')
check('整体状态跟着在用的那家', logic.statusOfSnapshot(BROKEN_DEMOAPI, null), 'error')

const goRows = logic.detailRows(SNAPSHOT.providers[0], t, NOW)
check('Go 明细三行', goRows.map((row) => [row.label, row.value, row.level]), [
  ['5 小时', '14%', 'ok'],
  ['每周', '13%', 'ok'],
  ['月度', '6%', 'ok'],
])
check('Go 明细带重置时间', goRows[0].note, '2 小时 16 分钟后重置')
const demoapiRows = logic.detailRows(SNAPSHOT.providers[1], t, NOW)
// --- Command Code：宿主快照里的形状（窗口带美元口径，余额单列） ---------------------------------
// 合成数值（不带真实余额）；resetsAt 相对 NOW 取 2 小时 30 分钟与 5 天，便于断言文案。
const COMMAND_CODE_RAW = {
  id: 'commandcode',
  label: 'commandcode',
  kind: 'command-code',
  status: 'ok',
  detail: null,
  baseUrl: 'https://api.commandcode.ai/provider/v1',
  apiKeyEnv: 'COMMANDCODE_API_KEY',
  consoleTokenEnv: 'COMMANDCODE_CONSOLE_TOKEN',
  monthlyCredits: 42.5,
  windows: [
    { id: 'fiveHour', status: 'ok', percent: 25, resetsAt: new Date(NOW + 150 * 60000).toISOString(), used: 3.5, cap: 14 },
    { id: 'weekly', status: 'exceeded', percent: 100, resetsAt: new Date(NOW + 5 * 86400000).toISOString(), used: 35, cap: 35 },
  ],
}
const COMMAND_CODE = logic.sanitizeSnapshot({ providers: [COMMAND_CODE_RAW] }).providers[0]
check('Command Code 摘要：两窗口百分比', logic.stripText(logic.sanitizeSnapshot({ providers: [COMMAND_CODE_RAW] }), null, t), 'commandcode 25%/100%')
check('Command Code 摘要：没有窗口限额时退回月度余额（不只剩名字）', logic.stripText(logic.sanitizeSnapshot({ providers: [{ ...COMMAND_CODE_RAW, windows: [] }] }), null, t), 'commandcode 月度余额 $42.50')
check('Command Code 副标题', logic.cardSubtitle(COMMAND_CODE, t), 'Command Code 额度')
check('Command Code 明细：窗口带美元口径与重置时间，余额单列', logic.detailRows(COMMAND_CODE, t, NOW).map((row) => [row.key, row.label, row.value, row.note]), [
  ['fiveHour', '5 小时', '25%', '$3.50 / $14.00 · 2 小时 30 分钟后重置'],
  ['weekly', '每周', '100%', '$35.00 / $35.00 · 5 天后重置'],
  ['monthly-credits', '月度余额', '$42.50', null],
])
check('Command Code 悬停提示：两窗口 + 月度余额', logic.tooltipText(logic.sanitizeSnapshot({ providers: [COMMAND_CODE_RAW] }), null, t, NOW).split('\n'), [
  'commandcode 5 小时 25% · 2 小时 30 分钟后重置',
  'commandcode 每周 100% · 5 天后重置',
  'commandcode 月度余额 $42.50',
])

check('new-api 明细：没 PAT 时只说原因（不拿 token 级冒充账号）', demoapiRows, [
  { key: 'reason', label: null, value: '账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）', note: null },
])

// 配了 PAT：只画账号级两行
const WITH_ACCOUNT = logic.sanitizeSnapshot({
  ...RAW_SNAPSHOT,
  providers: [
    RAW_SNAPSHOT.providers[0],
    {
      ...RAW_SNAPSHOT.providers[1],
      account: { status: 'ok', detail: null, env: 'DEMOAPI_CONSOLE_TOKEN', unlimited: false, balance: 128.5, used: 1024.5, currency: 'CNY' },
    },
    RAW_SNAPSHOT.providers[2],
  ],
})
const accountRows = logic.detailRows(WITH_ACCOUNT.providers[1], t, NOW)
check('new-api 明细：PAT 可读时只给账号两行', accountRows.map((row) => [row.label, row.value]), [
  ['账号余额', '¥128.50'],
  ['账号已用', '¥1,024.50'],
])
check('摘要跟着用 PAT 的账号余额', logic.stripText(logic.sanitizeSnapshot({ ...WITH_ACCOUNT, selection: { provider: 'demoapi', model: 'kimi-k3' } }), null, t), 'demoapi 账号余额 ¥128.50')
check('title 首行也是账号余额', logic.tooltipText(logic.sanitizeSnapshot({ ...WITH_ACCOUNT, selection: { provider: 'demoapi', model: 'kimi-k3' } }), null, t, NOW).split('\n')[0], 'demoapi 账号余额 ¥128.50')
const ACCOUNT_UNLIMITED = logic.sanitizeSnapshot({
  ...RAW_SNAPSHOT,
  providers: [RAW_SNAPSHOT.providers[0], { ...RAW_SNAPSHOT.providers[1], account: { status: 'unlimited', env: 'DEMOAPI_CONSOLE_TOKEN', used: 100, currency: 'CNY' } }, RAW_SNAPSHOT.providers[2]],
})
check('账号无限额度照实说', logic.detailRows(ACCOUNT_UNLIMITED.providers[1], t, NOW).map((row) => [row.label, row.value]), [
  ['账号余额', '不限（账号额度）'],
  ['账号已用', '¥100.00'],
])
const ACCOUNT_BROKEN = logic.sanitizeSnapshot({
  ...RAW_SNAPSHOT,
  providers: [RAW_SNAPSHOT.providers[0], { ...RAW_SNAPSHOT.providers[1], account: { status: 'error', detail: 'HTTP 401', env: 'DEMOAPI_CONSOLE_TOKEN' } }, RAW_SNAPSHOT.providers[2]],
})
check('PAT 失效时说明原因（不假装余额为 0）', logic.detailRows(ACCOUNT_BROKEN.providers[1], t, NOW).map((row) => row.value), [
  '账号余额读取失败（HTTP 401）',
])
check('账号说明：无令牌引用', logic.accountNote(logic.sanitizeProvider({ id: 'x', kind: 'new-api', status: 'ok', account: { status: 'unconfigured', detail: 'no-console-token-ref' } }), t), '账号余额未配置令牌引用')

// --- 「个人访问令牌」输入框的出现条件与提交载荷 ----------------------------------------
const TOKEN_PROVIDER = logic.sanitizeProvider({
  id: 'demoapi',
  label: 'demoapi',
  kind: 'new-api',
  status: 'ok',
  quota: { unlimited: true, used: 512.25, currency: 'CNY', displayType: 'CNY' },
  consoleTokenEnv: 'DEMOAPI_CONSOLE_TOKEN',
  consoleUrl: 'https://api.example.com/api/user/self',
  account: { status: 'unconfigured', detail: 'console-token-absent', env: 'DEMOAPI_CONSOLE_TOKEN', configured: false, writable: true },
})
check('令牌接口与 Host 同址', logic.TOKEN_ENDPOINT, '/plugins/dsh-plan-quota/console-token')
check('没账号数据时给输入框', logic.accountFormVisible(TOKEN_PROVIDER), true)
check('输入框可写', logic.accountWritable(TOKEN_PROVIDER), true)
check('提交载荷只带 provider 与令牌', logic.tokenPayload(TOKEN_PROVIDER, 'pat-1'), { provider: 'demoapi', token: 'pat-1' })
check('空令牌也照发（= 清除）', logic.tokenPayload(TOKEN_PROVIDER, ''), { provider: 'demoapi', token: '' })
check('非字符串令牌收敛成空串', logic.tokenPayload(TOKEN_PROVIDER, undefined), { provider: 'demoapi', token: '' })
check('账号读得到就不给输入框', logic.accountFormVisible(WITH_ACCOUNT.providers[1]), false)
check('缺 consoleUrl 不给输入框', logic.accountFormVisible(logic.sanitizeProvider({ ...TOKEN_PROVIDER, consoleUrl: null })), false)
check('缺 env 名不给输入框', logic.accountFormVisible(logic.sanitizeProvider({ ...TOKEN_PROVIDER, consoleTokenEnv: null })), false)
check('非 new-api 不给输入框', logic.accountFormVisible(logic.sanitizeProvider({ ...TOKEN_PROVIDER, kind: 'opencode-go' })), false)
const READ_ONLY_TOKEN = logic.sanitizeProvider({ ...TOKEN_PROVIDER, account: { status: 'error', detail: 'HTTP 401', env: 'DEMOAPI_CONSOLE_TOKEN', configured: true, writable: false, source: 'env' } })
check('环境变量提供时输入框置灰', logic.accountWritable(READ_ONLY_TOKEN), false)
check('读失败（token 存在但不认）时仍给输入框', logic.accountFormVisible(READ_ONLY_TOKEN), true)
check('老 Host 缺 writable 字段按可写处理', logic.accountWritable(logic.sanitizeProvider({ ...TOKEN_PROVIDER, account: { status: 'unconfigured', detail: 'console-token-absent' } })), true)
check('未配置 provider 只给原因', logic.detailRows(SNAPSHOT.providers[2], t, NOW), [{ key: 'reason', label: null, value: '未登录', note: null }])
check('卡片标题优先站点名', logic.cardTitle(SNAPSHOT.providers[1]), '示例 API 管理平台')
check('卡片副标题带版本', logic.cardSubtitle(SNAPSHOT.providers[1], t), 'new-api v1.0.0-rc.26')
check('Go 卡片副标题是套餐名', logic.cardSubtitle(SNAPSHOT.providers[0], t), 'Go 订阅（$10/月）')

// --- 实时跟随：主视图会话的 modelSelection 投影 ---------------------------------------
// 形状照抄 DSH 真实会话列表快照（@deepseek-ai/dsh-api-session-controller 的 SessionListState：
// { ids, byId, projectionsBySession }，wire view 是 { lastUsed, next }），不是自造的简化结构。
function listState(mainViewId, projections) {
  const byId = {}
  for (const id of ['session-a', 'session-b']) {
    byId[id] = { id, retainedBy: id === mainViewId ? { mainView: 1 } : {} }
  }
  const projectionsBySession = {}
  for (const [id, modelSelection] of Object.entries(projections)) projectionsBySession[id] = { values: { modelSelection } }
  return { ids: Object.keys(byId), byId, projectionsBySession }
}
const picked = (provider, model) => ({ lastUsed: null, next: { provider, model } })

check('主视图会话：retainedBy.mainView 是判据', logic.activeSessionIdOf(listState('session-b', {})), 'session-b')
check('没有会话显示在主视图时给 null', logic.activeSessionIdOf(listState(null, {})), null)
check('脏列表状态一律 null、绝不抛', [
  logic.activeSessionIdOf(null),
  logic.activeSessionIdOf('x'),
  logic.activeSessionIdOf({ byId: { a: null } }),
  logic.activeSessionIdOf({ byId: { a: { retainedBy: { mainView: 'x' } } } }),
  logic.activeSessionIdOf({ byId: { a: { retainedBy: 7 } } }),
], [null, null, null, null, null])
check('实时选择取主视图会话的 next', logic.liveSelectionOf(listState('session-a', { 'session-a': picked('demoapi', 'claude-opus-5.5') })), { provider: 'demoapi', model: 'claude-opus-5.5' })
check('切到另一个会话就是另一个套餐', logic.liveSelectionOf(listState('session-b', {
  'session-a': picked('demoapi', 'claude-opus-5.5'),
  'session-b': picked('opencodego', 'deepseek-v4.1-flash'),
})), { provider: 'opencodego', model: 'deepseek-v4.1-flash' })
check('刚切了还没跑：next 优先于 lastUsed', logic.sessionSelectionOf(listState('session-a', {
  'session-a': { lastUsed: { provider: 'opencodego', model: 'm' }, next: { provider: 'demoapi', model: 'kimi-k3' } },
}), 'session-a'), { provider: 'demoapi', model: 'kimi-k3' })
check('老形状只有 lastUsed 也认', logic.sessionSelectionOf(listState('session-a', {
  'session-a': { lastUsed: { provider: 'demoapi', model: 'kimi-k3' }, next: null },
}), 'session-a'), { provider: 'demoapi', model: 'kimi-k3' })
check('投影还没到给 null（退回 Host 的 selection）', [
  logic.liveSelectionOf(listState('session-a', {})),
  logic.liveSelectionOf(listState('session-a', { 'session-a': {} })),
  logic.liveSelectionOf(listState('session-a', { 'session-a': { lastUsed: null, next: null } })),
  logic.sessionSelectionOf(listState('session-a', {}), 'nope'),
], [null, null, null, null])
check('选择器只给原始值（uSES 按 Object.is 比快照，给对象会反复重渲染）', [
  logic.selectLiveProvider(listState('session-a', { 'session-a': picked('demoapi', 'kimi-k3') })),
  logic.selectLiveModel(listState('session-a', { 'session-a': picked('demoapi', 'kimi-k3') })),
  logic.selectLiveProvider(listState('session-a', {})),
], ['demoapi', 'kimi-k3', null])
check('没有 useSessions 席位时的替身稳定返回 null', logic.useNoSessionList(), null)

// 实时选择盖过 Host 快照：快照说 Go，会话说 demoapi → 界面显示 demoapi
const HOST_SAYS_GO = logic.sanitizeSnapshot({ ...RAW_SNAPSHOT, selection: { provider: 'opencodego', model: 'deepseek-v4.1-flash' } })
check('Host 的 selection 只是兜底', logic.primaryProvider(HOST_SAYS_GO).id, 'opencodego')
const LIVE_DEMOAPI = logic.withSelection(HOST_SAYS_GO, { provider: 'demoapi', model: 'claude-opus-5.5' })
check('实时选择盖过快照：排第一的是会话在用的那家', logic.primaryProvider(LIVE_DEMOAPI).id, 'demoapi')
check('实时选择盖过快照：摘要跟着换', logic.stripText(LIVE_DEMOAPI, null, t), 'demoapi · 账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）')
check('实时选择盖过快照：卡片顺序跟着换', logic.orderProviders(LIVE_DEMOAPI).map((provider) => provider.id), ['demoapi', 'opencodego', 'deepseek-account'])
check('实时选择盖过快照：其余字段原样', [LIVE_DEMOAPI.providers.length, LIVE_DEMOAPI.refreshSeconds, LIVE_DEMOAPI.generatedAt], [3, 300, NOW])
check('没有实时选择时原样返回（引用都不换）', logic.withSelection(HOST_SAYS_GO, null) === HOST_SAYS_GO, true)
check('实时选择形状不对时也原样返回', [
  logic.withSelection(HOST_SAYS_GO, {}) === HOST_SAYS_GO,
  logic.withSelection(HOST_SAYS_GO, { provider: 'demoapi' }) === HOST_SAYS_GO,
  logic.withSelection(HOST_SAYS_GO, 'demoapi') === HOST_SAYS_GO,
], [true, true, true])
check('快照为 null 时给 null', logic.withSelection(null, { provider: 'demoapi', model: 'm' }), null)

// --- 悬停 title / 原因文案 ------------------------------------------------------------
const tooltip = logic.tooltipText(SNAPSHOT, null, t, NOW)
check('title 每个 provider 一到两行', tooltip.split('\n'), [
  'opencode-go 5 小时 14% · 2 小时 16 分钟后重置',
  'opencode-go 每周 13% · 2 天 13 小时后重置',
  'opencode-go 月度 6% · 29 天 4 小时后重置',
  'demoapi · 账号余额需个人访问令牌（DEMOAPI_CONSOLE_TOKEN）',
  'DeepSeek 账号 · 未登录',
])
check('原因：HTTP 状态码', logic.reasonText(logic.sanitizeProvider({ id: 'x', status: 'error', detail: 'HTTP 401' }), t), '接口返回 HTTP 401')
check('原因：密钥未配置带引用名', logic.reasonText(logic.sanitizeProvider({ id: 'x', status: 'unconfigured', detail: 'api-key-absent', apiKeyEnv: 'ACME_KEY' }), t), '密钥未配置（ACME_KEY）')
check('原因：未登录', logic.reasonText(logic.sanitizeProvider({ id: 'x', status: 'unconfigured', detail: 'signed-out' }), t), '未登录')
check('原因：未知 detail 原样显示', logic.reasonText(logic.sanitizeProvider({ id: 'x', status: 'error', detail: 'boom' }), t), 'boom')
check('原因：空 detail 给空串', logic.reasonText(logic.sanitizeProvider({ id: 'x', status: 'error' }), t), '')
check('状态文案', [logic.statusLabel(SNAPSHOT.providers[0], t), logic.statusLabel(SNAPSHOT.providers[2], t)], ['正常', '未配置'])

// --- 今日 Token 总用量：消毒、格式化与文案 --------------------------------------------
check('四个桶的字段名与 Host / token-meter 同序', logic.TOKEN_BUCKET_KEYS, ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'])
check('formatTokens 千分位', [logic.formatTokens(1234567), logic.formatTokens(0), logic.formatTokens('42'), logic.formatTokens(null), logic.formatTokens('abc')], ['1,234,567', '0', '42', '—', '—'])
check('formatCompactTokens 紧凑写法', [
  logic.formatCompactTokens(1240000),
  logic.formatCompactTokens(1000000),
  logic.formatCompactTokens(12345),
  logic.formatCompactTokens(9999),
  logic.formatCompactTokens(2500000000),
  logic.formatCompactTokens(345),
  logic.formatCompactTokens(null),
], ['1.2M', '1M', '12.3K', '9,999', '2.5B', '345', '—'])
check('round1 整数不带 .0', [logic.round1(1.24), logic.round1(1), logic.round1(12.34)], ['1.2', '1', '12.3'])

const TODAY_RAW = {
  status: 'ok',
  detail: null,
  day: '2026-09-26',
  dayStart: 1790352000000,
  sampledAt: 1790355000000,
  tokens: 1500,
  buckets: { uncachedInputTokens: 1000, outputTokens: 300, cacheReadTokens: 150, cacheWriteTokens: 50 },
  sessions: [
    { id: 'session-a', cwd: 'D:\\work\\nova-web', subagent: false, tokens: 1200 },
    { id: 'session-b', cwd: 'D:\\work\\design-lab', subagent: true, tokens: 300 },
    { id: 'session-zero', cwd: 'C:\\nothing', tokens: 0 },
    'junk',
  ],
  sessionCount: 2,
  unresolved: 1,
  elapsedMs: 12,
}
const TODAY = logic.sanitizeToday(TODAY_RAW)
check('today 消毒：字段齐', [TODAY.status, TODAY.day, TODAY.tokens, TODAY.sessionCount, TODAY.unresolved], ['ok', '2026-09-26', 1500, 2, 1])
check('today 消毒：丢掉没有量的会话行', TODAY.sessions.map((session) => session.id), ['session-a', 'session-b'])
check('today 消毒：形状不对给 null（= 老 Host 没有这个字段）', [logic.sanitizeToday(null), logic.sanitizeToday('x'), logic.sanitizeToday(7)], [null, null, null])
check('today 消毒：空对象按读失败处理，不是「有数」', [logic.sanitizeToday({}).status, logic.sanitizeToday({}).tokens], ['error', null])
check('today 消毒：未知 status 收敛成 error', logic.sanitizeToday({ status: 'weird' }).status, 'error')
check('today 消毒：tokens 缺失时按四个桶求和', logic.sanitizeToday({ status: 'ok', buckets: { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 } }).tokens, 10)
check('today 消毒：负数与脏值夹到 0', logic.sanitizeToday({ status: 'ok', tokens: -5, buckets: { uncachedInputTokens: -1, outputTokens: 'x' }, unresolved: -3 }).tokens, 0)
check('today 消毒：桶里一个数值都没有 → buckets 为 null', logic.sanitizeToday({ status: 'ok', buckets: { uncachedInputTokens: 'x' } }).buckets, null)
check('today 消毒：sessionCount 不会小于列出的行数', logic.sanitizeToday({ status: 'ok', sessions: [{ id: 'a', tokens: 1 }, { id: 'b', tokens: 2 }] }).sessionCount, 2)

check('圆点：有数给 ok、没接入给 idle、读失败给 error', [
  logic.todayStatusOf(TODAY),
  logic.todayStatusOf(logic.sanitizeToday({ status: 'ok', tokens: 0 })),
  logic.todayStatusOf(logic.sanitizeToday({ status: 'unavailable', detail: 'disabled' })),
  logic.todayStatusOf(logic.sanitizeToday({ status: 'error', detail: 'boom' })),
  logic.todayStatusOf(null),
], ['ok', 'idle', 'idle', 'error', 'idle'])
check('摘要值：紧凑写法 / 没数据给破折号', [
  logic.todayValueText(TODAY),
  logic.todayValueText(logic.sanitizeToday({ status: 'ok', tokens: 0 })),
  logic.todayValueText(logic.sanitizeToday({ status: 'unavailable', detail: 'disabled' })),
  logic.todayValueText(null),
], ['1,500', '0', '—', '—'])
check('原因文案：老 Host / 配置关掉 / 服务缺失 / 原始 detail / HTTP', [
  logic.todayReasonText(null, t),
  logic.todayReasonText(logic.sanitizeToday({ status: 'unavailable', detail: 'disabled' }), t),
  logic.todayReasonText(logic.sanitizeToday({ status: 'unavailable', detail: 'session-query-unavailable' }), t),
  logic.todayReasonText(logic.sanitizeToday({ status: 'error', detail: 'listing-failed' }), t),
  logic.todayReasonText(logic.sanitizeToday({ status: 'error', detail: 'HTTP 500' }), t),
  logic.todayReasonText(logic.sanitizeToday({ status: 'error' }), t),
], [
  '需要重启 DSH：Host 半侧新增了统计',
  '已在插件配置里关掉',
  '这个组装没挂会话查询服务',
  'listing-failed',
  '接口返回 HTTP 500',
  '统计失败',
])

check('区间文案', [
  logic.todayScopeText(TODAY, t),
  logic.todayScopeText(logic.sanitizeToday({ status: 'unavailable', detail: 'disabled', day: '2026-09-26' }), t),
  logic.todayScopeText(null, t),
], ['自 2026-09-26 00:00 起 · 2 个会话', '自 2026-09-26 00:00 起', ''])
check('明细行：合计 + 非零的桶，各带占比', logic.todayRows(TODAY, t), [
  { key: 'total', label: '合计', value: '1,500', percent: null },
  { key: 'uncachedInputTokens', label: '未缓存输入', value: '1,000', percent: 67 },
  { key: 'outputTokens', label: '输出', value: '300', percent: 20 },
  { key: 'cacheReadTokens', label: '缓存读', value: '150', percent: 10 },
  { key: 'cacheWriteTokens', label: '缓存写', value: '50', percent: 3 },
])
check('明细行：读不到时一行都不给', [logic.todayRows(null, t), logic.todayRows(logic.sanitizeToday({ status: 'error' }), t)], [[], []])
check('按会话行：cwd 末段当名字、子 agent 标注', logic.todaySessionRows(TODAY, t), [
  { key: 'session-a', label: 'nova-web', value: '1,200', note: null },
  { key: 'session-b', label: 'design-lab', value: '300', note: '子 agent' },
])
check('按会话行：没有 cwd 时用短 id', logic.todaySessionRows(logic.sanitizeToday({
  status: 'ok',
  sessions: [{ id: 'session-0ffe4456-f13b-4a91-a4d9-7adb4055317a', tokens: 10 }],
}), t), [{ key: 'session-0ffe4456-f13b-4a91-a4d9-7adb4055317a', label: '0ffe4456', value: '10', note: null }])
check('basename 处理 Windows 路径与结尾斜杠', [logic.basename('D:\\work\\nova-web'), logic.basename('/home/me/proj/'), logic.basename(''), logic.basename(null)], ['nova-web', 'proj', '', ''])
check('shortId 去掉 session- 前缀', [logic.shortId('session-0ffe4456-f13b', t), logic.shortId('', t), logic.shortId(null, t)], ['0ffe4456', '—', '—'])
check('悬停 title：合计 / 区间 / 四个桶三行', logic.todayTooltip(TODAY, t).split('\n'), [
  '今日 Token 总用量 1,500',
  '自 2026-09-26 00:00 起 · 2 个会话',
  '未缓存输入 1,000 · 输出 300 · 缓存读 150 · 缓存写 50',
])
check('悬停 title：读不到时只说原因', [
  logic.todayTooltip(null, t),
  logic.todayTooltip(logic.sanitizeToday({ status: 'unavailable', detail: 'disabled' }), t),
], ['今日 Token 总用量 · 需要重启 DSH：Host 半侧新增了统计', '今日 Token 总用量 · 已在插件配置里关掉'])

// 快照把 today 一起带出来；老 Host 没有这个字段时是 null（界面如实说「需要重启」）
check('快照带上 today', logic.sanitizeSnapshot({ providers: [], today: TODAY_RAW }).today.tokens, 1500)
check('快照没有 today 字段时给 null', logic.sanitizeSnapshot({ providers: [] }).today, null)
check('脏 today 不会污染快照的其余部分', [
  logic.sanitizeSnapshot({ providers: [], today: 'x' }).today,
  logic.sanitizeSnapshot({ providers: [], today: 'x' }).providers,
], [null, []])


// --- 按首字母分组（套餐卡：在用的置顶，其余 A→Z，# 最后）------------------------------------
// 字母来自 pinyin@4 的 first-letter，已逐字核对 GB2312 全部 6763 个汉字（只有覃例外，见下）。
check('索引覆盖 GB2312 全部 6763 个汉字', logic.PINYIN_INDEX.size, 6763)
check('拉丁字母：大小写都取大写首字母', [logic.initialLetterOf('demoapi'), logic.initialLetterOf('Zebra')], ['D', 'Z'])
check('常用汉字按拼音首字母', ['千问AI平台控制台', '示例 API 管理平台', '阿里', '曾'].map(logic.initialLetterOf), ['Q', 'S', 'A', 'Z'])
// 朝、嘲在 GB2312 里紧挨着（区位相邻），但拼音分别是 zhao / chao：按区位排会把它们排错。
check('朝 与 嘲 相邻但字母不同（不能按区位排）', [logic.initialLetterOf('朝'), logic.initialLetterOf('嘲')], ['Z', 'C'])
// 已知例外：覃在 pinyin 库与本表里都是 T，但它的实际读音是 qin（Q）。这里如实钉住表值，不悄悄改。
check('覃：表里是 T（已知与读音 qin 不一致，见 client.js 的表注释）', logic.initialLetterOf('覃'), 'T')
check('非字母非汉字归 #', ['12go', '#tag', 'あ', '', '  x'].map(logic.initialLetterOf), ['#', '#', '#', '#', '#'])
check('GB2312 之外的字（代理对）归 # 且不抛', logic.initialLetterOf('𠀀x'), '#')

const planProvider = (label, extra = {}) => ({ id: label, label, kind: 'opencode-go', ...extra })
const planA = planProvider('demoapi', { kind: 'new-api', meta: { serverName: '示例 API 管理平台' } })
const planB = planProvider('commandcode')
const planC = planProvider('DeepSeek 账号')
const planD = planProvider('opencodego')
const planE = planProvider('千问AI平台控制台')
const planF = planProvider('12go')
const all = [planA, planB, planC, planD, planE, planF]

// 有在用的那家：它单独置顶，不进任何字母组。
const withSelected = logic.planGroupsOf(all, planB)
check('在用的那家单独置顶（selected）', withSelected.selected, planB)
check('其余按 A→Z，# 组最后；在用的不在组里（组内取卡片标题，new-api 是站点名）', withSelected.groups.map((group) => [group.letter, group.providers.map((provider) => logic.cardTitle(provider))]), [
  ['D', ['DeepSeek 账号']],
  ['O', ['opencodego']],
  ['Q', ['千问AI平台控制台']],
  ['S', ['示例 API 管理平台']],
  ['#', ['12go']],
])
// 没有在用的那家：全部进字母组，selected = null（不折叠的依据）。
const noneSelected = logic.planGroupsOf(all, null)
check('没有在用的那家时 selected 为 null', noneSelected.selected, null)
check('没有在用时全部进字母组（6 个 provider 全在组里）', noneSelected.groups.reduce((sum, group) => sum + group.providers.length, 0), 6)
// 组内保持快照顺序（稳定）：三张都以 O 开头，先出现的在前，不因字母相同而重排。
const sameLetter = [planProvider('opencodego'), planProvider('opencode-zen'), planProvider('Ollama')]
check('同字母组内保持快照顺序（O 组三张，按输入顺序）', logic.planGroupsOf(sameLetter, null).groups.find((group) => group.letter === 'O').providers.map((provider) => provider.label), ['opencodego', 'opencode-zen', 'Ollama'])
check('空列表：没有组', logic.planGroupsOf([], null).groups, [])

// 降级：运行环境没有 TextDecoder（或它不认 'gbk'）时，索引为空、汉字都归 #，但绝不抛异常。
// 用 new Function 的参数遮蔽全局 TextDecoder，测的就是发布源码里那段建索引的 IIFE。
const buildLogic = (textDecoder) => new Function('TextDecoder', `${region}\nreturn { PINYIN_INDEX, initialLetterOf, planGroupsOf }`)(textDecoder)
const noDecoder = buildLogic(undefined)
check('没有 TextDecoder：索引为空、不抛', [noDecoder.PINYIN_INDEX.size, noDecoder.initialLetterOf('千问')], [0, '#'])
check('没有 TextDecoder：ASCII 仍按首字母分组（只有汉字归 #）', [noDecoder.initialLetterOf('demoapi'), noDecoder.initialLetterOf('DeepSeek 账号')], ['D', 'D'])
const throwingDecoder = buildLogic(class { constructor() { throw new RangeError('unsupported label') } })
check('解码器不认 gbk（构造即抛）：索引为空、不抛', [throwingDecoder.PINYIN_INDEX.size, throwingDecoder.initialLetterOf('示例')], [0, '#'])

// --- 新界面用到的状态口径 / 设置入口 / 浏览器偏好 ---------------------------------------
check('服务状态：Go 读得通是 ok', logic.setupStateOf(SNAPSHOT.providers[0]), 'ok')
check('服务状态：new-api 有控制台地址与凭据引用但缺 PAT 是 needs-token', logic.setupStateOf(TOKEN_PROVIDER), 'needs-token')
check('服务状态：new-api 连控制台地址都没有是 unconfigured', logic.setupStateOf(SNAPSHOT.providers[1]), 'unconfigured')
check('服务状态：有账号余额后是 ok', logic.setupStateOf(WITH_ACCOUNT.providers[1]), 'ok')
check('服务状态：new-api 整体读取失败优先报 error', logic.setupStateOf(BROKEN_DEMOAPI.providers[1]), 'error')
check('服务状态：DSH 账号未登录是 unconfigured', logic.setupStateOf(SNAPSHOT.providers[2]), 'unconfigured')
check('服务状态：千问已登录是 ok', logic.setupStateOf(QIANWEN), 'ok')
check('服务状态：千问未登录 / 只读都指向 needs-login', [
  logic.setupStateOf(QIANWEN_UNCONFIGURED),
  logic.setupStateOf({ ...QIANWEN_UNCONFIGURED, qianwen: { ...QIANWEN_UNCONFIGURED.qianwen, writable: false } }),
], ['needs-login', 'needs-login'])
check('服务状态：不支持的网关保持 unsupported', logic.setupStateOf({ id: 'x', label: 'x', kind: 'mystery', status: 'unsupported' }), 'unsupported')
check('状态短标签', ['ok', 'needs-token', 'needs-login', 'unconfigured', 'unsupported', 'error'].map((state) => logic.setupLabel(state, t)), [
  '正常', '需要令牌', '需要登录', '未配置', '暂不支持', '读取失败',
])
check('额度胶囊：缺 PAT 显示「需令牌」，不再一律显示破折号', logic.quotaPillValue(logic.sanitizeSnapshot({ providers: [TOKEN_PROVIDER], selection: { provider: 'demoapi', model: 'm' } }), null, t), '需令牌')
check('额度胶囊：连令牌入口都推不出来时显示「需配置」', logic.quotaPillValue(USING_DEMOAPI, null, t), '需配置')
check('额度胶囊：千问没登录显示「需登录」', logic.quotaPillValue(logic.sanitizeSnapshot({ providers: [{ ...QIANWEN_UNCONFIGURED }] }), null, t), '需登录')
check('额度胶囊：在用的服务读失败显示「读取失败」', logic.quotaPillValue(BROKEN_DEMOAPI, null, t), '读取失败')
check('额度胶囊：宿主失败 / 加载中 / 未发现都有短文案', [
  logic.quotaPillValue(null, 'HTTP 500', t),
  logic.quotaPillValue(null, null, t),
  logic.quotaPillValue(logic.sanitizeSnapshot({ providers: [] }), null, t),
], ['不可用', '读取中', '未发现'])
check('额度胶囊：正常余额仍直接给数', logic.quotaPillValue(logic.sanitizeSnapshot({ ...WITH_ACCOUNT, selection: { provider: 'demoapi', model: 'kimi-k3' } }), null, t), '¥128.50')
check('在用的那家缺 PAT 时整体状态是 warn（不是绿点正常）', logic.statusOfSnapshot(USING_DEMOAPI, null), 'warn')
check('设置页的凭据区出现条件（不受只读来源影响，组件里再解释）', [
  logic.qianwenSettingsVisible(QIANWEN),
  logic.qianwenSettingsVisible(QIANWEN_UNCONFIGURED),
  logic.qianwenSettingsVisible({ ...QIANWEN_UNCONFIGURED, qianwen: { ...QIANWEN_UNCONFIGURED.qianwen, env: null } }),
  logic.qianwenSettingsVisible(SNAPSHOT.providers[1]),
  logic.newApiSettingsVisible(TOKEN_PROVIDER),
  logic.newApiSettingsVisible(logic.sanitizeProvider({ ...TOKEN_PROVIDER, consoleUrl: null })),
  logic.newApiSettingsVisible(SNAPSHOT.providers[0]),
], [true, true, false, false, true, false, false])

const fakeNav = { open() {} }
check('settingsNavigation 存在时拿得到打开入口', logic.settingsNavigationOf({ get(name) { return name === 'settingsNavigation' ? fakeNav : null } }), fakeNav)
check('旧宿主 / 脏宿主没有 settingsNavigation 时返回 null 不抛', [
  logic.settingsNavigationOf({}),
  logic.settingsNavigationOf({ get() { throw new Error('boom') } }),
  logic.settingsNavigationOf({ get() { return { open: 'nope' } } }),
  logic.settingsNavigationOf(null),
], [null, null, null, null])
check('刷新间隔选项：默认四档 + 跟随插件配置', logic.refreshChoicesFor(300), [null, 60, 300, 900, 1800])
check('Host 配了自定义间隔时补一项（不悄悄覆盖）', logic.refreshChoicesFor(120), [null, 60, 120, 300, 900, 1800])
check('偏好消毒：默认显示今日、跟随插件刷新', logic.sanitizePrefs(undefined), { showToday: true, refreshSeconds: null })
check('偏好消毒：保留合法值', logic.sanitizePrefs({ showToday: false, refreshSeconds: 300 }), { showToday: false, refreshSeconds: 300 })
check('偏好消毒：非法刷新间隔回到跟随插件', [logic.sanitizePrefs({ showToday: 'x', refreshSeconds: 123 }), logic.sanitizePrefs({ refreshSeconds: '900' })], [
  { showToday: true, refreshSeconds: null },
  { showToday: true, refreshSeconds: 900 },
])

const prefsMap = new Map()
const prefsStorage = {
  getItem(key) { return prefsMap.has(key) ? prefsMap.get(key) : null },
  setItem(key, value) { prefsMap.set(key, String(value)) },
}
const prefs = logic.createPrefsStore(prefsStorage)
let prefsNotifications = 0
const unsubscribeGood = prefs.subscribe(() => { prefsNotifications += 1 })
prefs.subscribe(() => { throw new Error('listener blew up') })
check('偏好 store 默认值', prefs.getSnapshot(), { showToday: true, refreshSeconds: null })
prefs.set({ showToday: false })
check('偏好落 localStorage（只存显示开关与刷新间隔）', JSON.parse(prefsMap.get(logic.PREFS_KEY)), { showToday: false, refreshSeconds: null })
check('偏好更新通知订阅者（坏订阅者不能打断别人）', prefsNotifications, 1)
prefs.set({ showToday: false })
check('同值写入不重复通知', prefsNotifications, 1)
prefs.set({ refreshSeconds: 900 })
check('刷新间隔更新并通知', [prefs.getSnapshot().refreshSeconds, prefsNotifications], [900, 2])
unsubscribeGood()
prefs.set({ showToday: true })
check('退订后不再收到通知，但状态仍更新', [prefsNotifications, prefs.getSnapshot().showToday], [2, true])
check('坏 localStorage 不抛：读坏了退回默认', [
  logic.createPrefsStore({ getItem() { return '{broken' } }).getSnapshot(),
  logic.createPrefsStore({ getItem() { throw new Error('denied') } }).getSnapshot(),
], [{ showToday: true, refreshSeconds: null }, { showToday: true, refreshSeconds: null }])
check('不可写 localStorage 也不影响本次会话内更新', (() => {
  const store = logic.createPrefsStore({ getItem() { return null }, setItem() { throw new Error('quota') } })
  store.set({ showToday: false })
  return store.getSnapshot().showToday
})(), false)

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures > 0) process.exit(1)
