/**
 * Host half of the 「套餐额度」bundle.
 *
 * 职责：把各家的额度/余额查出来，聚合成一份 JSON 快照，挂在 `webServer` 的
 * 精确路由 `/plugins/dsh-plan-quota/snapshot` 上；浏览器半侧（./client）只做展示。
 *
 * 为什么不放在浏览器里查：API Key 存在 Host 侧（`ctx.credentials`），且各家网关
 * 不一定给 CORS 头。Host 查、Client 取，是唯一干净的分工。
 *
 * 已实测的数据源（2026-09-25）：
 * - OpenCode Go 套餐：`GET {baseURL}/usage`（baseURL 形如 https://opencode.ai/zen/go/v1）
 *   → {"usage":{"rolling":{status,percent,resetsAt},"weekly":{…},"monthly":{…}}}
 *   注意该网关会拒没有 User-Agent 的请求（401 AuthError），所以请求必须带 UA。
 * - new-api / one-api 网关：`GET {base}/dashboard/billing/subscription`（额度）
 *   与 `GET {base}/dashboard/billing/usage`（已用），base 形如 https://host/v1；
 *   `GET {origin}/api/status` 免鉴权，给出站点名/版本/展示币种/兑换率。
 *   new-api 源码（controller/billing.go）里额度与已用都按 quota_display_type 换算：
 *   CNY → quota / quota_per_unit × usd_exchange_rate。两个坑：
 *   ① subscription 返回的是 remain+used（**总额度**，不是剩余），并且当 relay token 勾了
 *      「无限额度」（token.UnlimitedQuota）时直接给 100000000 哨兵值——那是 token 级标记，
 *      **不代表账号没余额**；② usage 的 total_usage 在此基础上还 `× 100`（单位是「分」），
 *      所以必须 /100 才是站点展示金额。
 *   账号级真实余额只有 `GET {origin}/api/user/self` 有，而它走 UserAuth：relay key（sk-）
 *   读不到（401），要控制台生成的「个人访问令牌」（PAT）。PAT 的 env 名默认由 relay key 推：
 *   `MY_GATEWAY_API_KEY` → `MY_GATEWAY_CONSOLE_TOKEN`（也可在 provider 里显式写 `consoleTokenEnv`）。
 *   没配 PAT 时如实降级：只报 token 级的额度/已用，并在卡片上说明余额还需要令牌。
 * - Command Code（`api.commandcode.ai`）：`GET https://api.commandcode.ai/alpha/billing/credits`，Bearer 同一把 Provider API key；
 *   返回 5 小时 / 每周两个 USD 窗口（used/cap，resetAt 为毫秒）与月度余额 `credits.monthlyCredits`（2026-10-21 实测 HTTP 200）。
 * - DeepSeek 开放平台：`GET {origin}/user/balance` → balance_infos[]。
 * - DeepSeek 账号（DSH 登录态）：Host 服务 `ctx.deepseekAccount.getState()/getBalance()`。
 * - 千问AI平台（`*.qianwenai.com` / `maas.qianwenaiapi.com`）：**套餐额度（Token Plan Credits）**
 *   与**钱包余额**都在**控制台登录态**后面——拿 API Key 打控制台网关只会回
 *   `ConsoleNeedLogin`（这就是老版本卡片一直显示 HTTP 404 的原因：它按 new-api 去打
 *   `/dashboard/billing/*`，而这家根本没有那些路由）。这里的做法与官方 CLI
 *   （npm `@qianwenai/qianwen-cli`，1.9.0）一致：设备码授权拿到控制台 access_token，
 *   再打控制台网关 `POST https://cli.qianwenai.com/data/v2/api.json`：
 *   ① `GetFundAccountAvailableAmount` → 钱包余额；② `DescribeFrInstances`（Group=tokenPlan，
 *   商品码 personal/teams）→ 套餐 Credits 总额/剩余。没有订阅就只报钱包余额（如实说明未订阅）。
 *   **实测进度（2026-09-27）**：网关地址/请求形状/信封与 `ConsoleNeedLogin` 这条错误路径、
 *   以及设备码发起+轮询都在真接口上验过；**登录成功后的那两份成功报文还没有真实样本**
 *   （字段口径读自官方 CLI 的 buildTokenPlanDto / getAvailableBalance），解析对字段缺失、
 *   状态非 valid、信封非 200、结构不认识都做了降级。
 *
 * provider 的来源：① 插件行的 `config.providers`；② 自动发现——读 `ctx.configEditor`
 * 里所有 `@deepseek-ai/dsh-llm-*` 行的 providers 表（那里有 baseURL 与 apiKeyEnv），
 * 所以用户在 profile 里加一个模型 provider，这里就自动多一张卡。
 *
 * 快照里的 `selection`：用户「当前在用的模型路由」，读 Host 服务
 * `ctx.agentDefaultModel.currentSelection()`（`@deepseek-ai/dsh-agent-default-model`）。
 * 每次 `session.selectModel`（模型选择器 / `/model`）都会 `saveSelection`，所以它跟着
 * 用户的选择走；浏览器半侧据此把在用的那家排到第一位。服务缺失或读取失败一律给 null，
 * 前端退回「第一个可用」的老行为——这一路只加信息，不让快照失败。
 * 探测结果走 TTL 缓存，`selection` 则每次请求重新采样（Config 引用读取，零成本），
 * 这样前端收到 `settings/document-updated` 后拉一次就能立刻换顺序，不必等上游重探。
 *
 * `#region pure-logic` 与 `#endregion pure-logic` 之间不依赖 ctx/fetch/时间，
 * `tests/dsh-plan-quota/host.test.mjs` 抽取这段源码在 Node 里跑断言。
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'

export const inject = ['webServer']

/** 快照路由；client.js 用同一个常量。 */
const ENDPOINT = '/plugins/dsh-plan-quota/snapshot'

/**
 * 写「个人访问令牌」的精确路由：浏览器把用户在弹层里粘的 PAT POST 过来，
 * Host 用凭据服务的 `set(ref, value)` 存进凭据文档（原子写入 + 文件锁），
 * 所以用户不必手改 `.credentials.yaml`。令牌值一律不回显、不进日志。
 */
const TOKEN_ENDPOINT = '/plugins/dsh-plan-quota/console-token'

/**
 * 千问控制台的设备码登录两条路由（都只收本机 POST）：
 * `…/qianwen-login` 发起（回授权链接）、`…/qianwen-login/poll` 轮询（换到令牌就存进凭据存储）。
 */
const QIANWEN_LOGIN_ENDPOINT = '/plugins/dsh-plan-quota/qianwen-login'
const QIANWEN_LOGIN_POLL_ENDPOINT = '/plugins/dsh-plan-quota/qianwen-login/poll'

/**
 * Command Code 的用量与余额（与它的 CLI `cmd /usage` 读的是同一个接口）。
 * 鉴权就是 Provider API key（`Authorization: Bearer`），不需要控制台登录态。返回：
 * `windowLimits.fiveHour` / `weekly`（USD 的 used/cap，resetAt 为毫秒时间戳）与 `credits.monthlyCredits`（USD 余额）。
 * 来源：pi-sub 0.1.55 的 Command Code 适配（2026-08-09 实测）；2026-10-21 用真实 key 复核过，HTTP 200，字段一致。
 */
const COMMAND_CODE_CREDITS_URL = 'https://api.commandcode.ai/alpha/billing/credits'

// #region pure-logic
/** provider 类型：决定用哪个余额接口。 */
const KIND = {
  opencodeGo: 'opencode-go',
  newApi: 'new-api',
  deepseek: 'deepseek',
  qianwen: 'qianwen',
  commandCode: 'command-code',
  account: 'deepseek-account',
  unsupported: 'unsupported',
}

/**
 * 千问AI平台（千问AI平台控制台）。接口与登录流程照抄官方 CLI（`@qianwenai/qianwen-cli`
 * 1.9.0 的 dist/bin/qianwen.js）：
 * - 控制台网关：`POST {endpoint}`，body `{product, action, region, params}`，
 *   `Authorization: Bearer <控制台 access_token>`；信封 `{code:'200', data:{…}}`，
 *   `code !== '200'` 就是业务错误，未登录是 `ConsoleNeedLogin`。
 * - 设备码：`POST /cli/device/code?client_id=&code_challenge=&code_challenge_method=S256`
 *   → `{Success, Data:{Token, VerificationUrl, ExpiresIn, Interval}}`；
 *   轮询 `POST /cli/device/token?client_id=&token=&code_verifier=`
 *   → `Data.Status`（authorization_pending / slow_down / complete / expired_token / access_denied），
 *   `complete` 时 `Data.Credentials = {access_token, expires_at, user}`。
 */
const QIANWEN = {
  endpoint: 'https://cli.qianwenai.com/data/v2/api.json',
  authEndpoint: 'https://t.qianwenai.com',
  product: 'BssOpenAPI-V3',
  region: 'cn-beijing',
  /** Token Plan 商品码（官方 CLI 的 features.tokenPlanCommodityCodes）。 */
  personalCommodity: 'sfm_tokenplanpersonal_dp_cn',
  teamsCommodity: 'sfm_tokenplanteams_dp_cn',
  /** 钱包余额（可用金额）与 Token Plan 实例列表两个 action。 */
  balanceAction: 'GetFundAccountAvailableAmount',
  instancesAction: 'DescribeFrInstances',
  /** 网关的「你没登录」业务码。 */
  needLoginCode: 'ConsoleNeedLogin',
}

/**
 * new-api 用这个值表示「无限额度」。注意它的语义是 `token.UnlimitedQuota`：
 * 只说明当前这把 relay key 没设额度上限，跟账号余额是两码事。
 */
const UNLIMITED_SENTINEL = 100000000

/** new-api 的 /api/user/self 里 quota = -1 表示账号无限额度。 */
const USER_UNLIMITED = -1

/** relay key 的 env 名 → 账号级 PAT 的 env 名（约定：MY_GATEWAY_API_KEY → MY_GATEWAY_CONSOLE_TOKEN）。 */
const API_KEY_ENV_SUFFIX = '_API_KEY'
const CONSOLE_TOKEN_ENV_SUFFIX = '_CONSOLE_TOKEN'

/** 令牌与请求体的硬上限：这是本机小接口，不给它留被灌大包的机会。 */
const MAX_TOKEN_LENGTH = 512
const MAX_BODY_BYTES = 4096

/** 默认超时/缓存/刷新，单位分别毫秒、秒、秒。 */
const DEFAULT_TIMEOUT_MS = 10000
const DEFAULT_CACHE_SECONDS = 20
const DEFAULT_REFRESH_SECONDS = 300
const MIN_TIMEOUT_MS = 2000
const MAX_TIMEOUT_MS = 30000
const MIN_REFRESH_SECONDS = 60
const MAX_REFRESH_SECONDS = 7200

/** 带 UA 是硬要求：opencode.ai 对没有 User-Agent 的请求回 401。 */
const USER_AGENT = 'dsh-plan-quota/1.0 (dsh plugin)'

function stripTrailingSlashes(url) {
  return typeof url === 'string' ? url.replace(/\/+$/, '') : ''
}

/** API base，例如 https://host/v1。 */
function apiBase(baseUrl) {
  return stripTrailingSlashes(baseUrl)
}

/** 站点 origin，例如 https://host（把结尾的 /v1 去掉）。 */
function serviceOrigin(baseUrl) {
  return apiBase(baseUrl).replace(/\/v1$/, '')
}

/** 只有数值（含数字字符串）才算数；其余一律 null，绝不把 undefined 带进格式化。 */
function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function clampNumber(value, min, max, fallback) {
  const parsed = finiteNumber(value)
  if (parsed === null) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** 千问AI平台的域名：`maas.qianwenaiapi.com` 与 `*.qianwenai.com`（含控制台 cli./platform.）。 */
function isQianwenHost(baseUrl) {
  const url = typeof baseUrl === 'string' ? baseUrl.toLowerCase() : ''
  return url.includes('qianwenaiapi.com') || url.includes('qianwenai.com')
}

/**
 * 按 baseURL 猜网关类型。
 * commandcode（api.commandcode.ai）不是 new-api：它的用量在 `/alpha/billing/credits`（见 COMMAND_CODE_CREDITS_URL），
 * 按 new-api 去探 `/dashboard/billing/*` 只会得到 404，所以单独成类。
 */
function inferKind(baseUrl) {
  const url = typeof baseUrl === 'string' ? baseUrl.toLowerCase() : ''
  if (url === '') return KIND.unsupported
  if (url.includes('/zen/go')) return KIND.opencodeGo
  if (url.includes('/zen/')) return KIND.unsupported
  if (url.includes('api.commandcode.ai')) return KIND.commandCode
  if (url.includes('api.deepseek.com')) return KIND.deepseek
  if (isQianwenHost(url)) return KIND.qianwen
  return KIND.newApi
}

/** OpenCode Go 用量接口：baseURL 就是 .../zen/go/v1。 */
function goUsageUrl(baseUrl) {
  const base = apiBase(baseUrl)
  return base === '' ? '' : base + '/usage'
}

/** new-api 的额度、已用、站点信息、账号信息四个地址。 */
function billingUrls(baseUrl) {
  const base = apiBase(baseUrl)
  const origin = serviceOrigin(baseUrl)
  if (base === '' || origin === '') return { subscription: '', usage: '', status: '', self: '' }
  return {
    subscription: base + '/dashboard/billing/subscription',
    usage: base + '/dashboard/billing/usage',
    status: origin + '/api/status',
    // 账号级余额（余额/已用），需要「个人访问令牌」而不是 relay key。
    self: origin + '/api/user/self',
  }
}

/**
 * 由 relay key 的 env 名推账号级 PAT 的 env 名：`MY_GATEWAY_API_KEY` → `MY_GATEWAY_CONSOLE_TOKEN`。
 * 不是 `_API_KEY` 结尾就简单追加后缀。为什么要推：用户在 credentials 里只要多放一条
 * `MY_GATEWAY_CONSOLE_TOKEN`，无需改 profile 配置，插件就能读到账号余额。
 */
function deriveConsoleTokenEnv(apiKeyEnv) {
  const ref = nonEmptyString(apiKeyEnv)
  if (ref === null) return null
  if (ref.endsWith(API_KEY_ENV_SUFFIX)) return ref.slice(0, -API_KEY_ENV_SUFFIX.length) + CONSOLE_TOKEN_ENV_SUFFIX
  return ref + CONSOLE_TOKEN_ENV_SUFFIX
}

/** 一个 provider 最终用哪个 env 取 PAT：显式声明优先，否则按 relay key 的 env 名推。 */
function consoleTokenEnvOf(spec) {
  const declared = nonEmptyString(spec !== null && typeof spec === 'object' ? spec.consoleTokenEnv : null)
  if (declared !== null) return declared
  return deriveConsoleTokenEnv(spec !== null && typeof spec === 'object' ? spec.apiKeyEnv : null)
}

/** DeepSeek 开放平台余额地址。 */
function deepseekBalanceUrl(baseUrl) {
  const origin = serviceOrigin(baseUrl)
  return origin === '' ? '' : origin + '/user/balance'
}

/**
 * 解析 OpenCode Go 的用量：三个窗口，percent 取 0–100。
 * @returns 窗口数组；结构不符时返回 null。
 */
function parseGoUsage(payload) {
  const usage = payload !== null && typeof payload === 'object' ? payload.usage : undefined
  if (usage === null || typeof usage !== 'object') return null
  const windows = []
  for (const id of ['rolling', 'weekly', 'monthly']) {
    const raw = usage[id]
    if (raw === null || typeof raw !== 'object') continue
    const percent = finiteNumber(raw.percent)
    windows.push({
      id,
      status: nonEmptyString(raw.status) || 'unknown',
      percent: percent === null ? null : clampNumber(percent, 0, 100, 0),
      resetsAt: nonEmptyString(raw.resetsAt),
    })
  }
  return windows.length === 0 ? null : windows
}

/**
 * 一个 Command Code USD 窗口 → 统一形状 `{ id, status, percent, resetsAt, used, cap }`。
 * 百分比照 pi-sub 的口径：round(used / cap × 100)，封顶 100；cap ≤ 0 或数值缺失 = 这一窗口不给。
 * `exceeded` 为真时状态记 exceeded（额度已打满）。resetAt 是毫秒时间戳，转成 ISO 与其它窗口同形。
 */
function commandCodeWindow(id, raw) {
  if (raw === null || typeof raw !== 'object') return null
  const used = finiteNumber(raw.used)
  const cap = finiteNumber(raw.cap)
  if (used === null || cap === null || cap <= 0) return null
  const resetAt = finiteNumber(raw.resetAt)
  const date = resetAt === null ? null : new Date(resetAt)
  const validDate = date !== null && !Number.isNaN(date.getTime())
  return {
    id,
    status: raw.exceeded === true ? 'exceeded' : 'ok',
    percent: clampNumber(Math.round((used / cap) * 100), 0, 100, 0),
    resetsAt: validDate ? date.toISOString() : null,
    used: Math.max(0, used),
    cap,
  }
}

/**
 * 解析 `/alpha/billing/credits`：5 小时、每周两个 USD 窗口 + 月度余额。
 * 某一项缺失就只是不给那一项（不编数）；窗口与余额都读不到才算结构不对（返回 null）。
 */
function parseCommandCodeCredits(payload) {
  if (payload === null || typeof payload !== 'object') return null
  const limits = payload.windowLimits !== null && typeof payload.windowLimits === 'object' ? payload.windowLimits : {}
  const credits = payload.credits !== null && typeof payload.credits === 'object' ? payload.credits : {}
  const windows = []
  const fiveHour = commandCodeWindow('fiveHour', limits.fiveHour)
  if (fiveHour !== null) windows.push(fiveHour)
  const weekly = commandCodeWindow('weekly', limits.weekly)
  if (weekly !== null) windows.push(weekly)
  const monthlyCredits = finiteNumber(credits.monthlyCredits)
  if (windows.length === 0 && monthlyCredits === null) return null
  return { windows, monthlyCredits }
}

/** 解析 new-api 的 subscription：额度与「无限额度」标记。 */
function parseNewApiSubscription(payload) {
  const source = payload !== null && typeof payload === 'object' ? payload : {}
  const hard = finiteNumber(source.hard_limit_usd)
  const limit = hard === null ? null : hard
  return {
    unlimited: hard !== null && hard >= UNLIMITED_SENTINEL,
    limit,
    accessUntil: finiteNumber(source.access_until),
  }
}

/**
 * 解析 new-api 的 usage：`total_usage` 是「分」。
 * new-api 先按站点展示口径（CNY → /quota_per_unit × usd_exchange_rate）换算，
 * 再 `× 100` 塞进 OpenAI 兼容字段（controller/billing.go 的 `TotalUsage: amount * 100`），
 * 所以这里要除以 100 才是站点展示金额。
 */
function parseNewApiUsage(payload) {
  const source = payload !== null && typeof payload === 'object' ? payload : {}
  const cents = finiteNumber(source.total_usage)
  return { used: cents === null ? null : cents / 100 }
}

/**
 * 解析 new-api 的 `/api/user/self`（需要 PAT）：账号剩余额度与账号已用。
 * 都是原始 quota 单位，要再按站点口径换算成钱；`quota === -1` 表示账号无限额度。
 * 结构不认识就返回 null，绝不把半个对象带进快照。
 */
function parseNewApiUserSelf(payload) {
  const source = payload !== null && typeof payload === 'object' ? payload : {}
  if (source.success === false) return null
  const data = source.data !== null && typeof source.data === 'object' ? source.data : null
  if (data === null) return null
  const quota = finiteNumber(data.quota)
  if (quota === null) return null
  const usedQuota = finiteNumber(data.used_quota)
  const unlimited = quota <= USER_UNLIMITED
  return { unlimited, quota, usedQuota }
}

/**
 * 原始 quota 单位 → 站点展示金额。缺 quota_per_unit（或 <= 0）给 null——宁可显示「—」，
 * 也不拿一个编出来的数糊弄人。展示口径与 new-api 前端一致：
 * CNY → /quota_per_unit × usd_exchange_rate；USD → /quota_per_unit；TOKENS → 原值。
 */
function quotaToAmount(rawQuota, displayType, quotaPerUnit, usdExchangeRate) {
  const quota = finiteNumber(rawQuota)
  const unit = finiteNumber(quotaPerUnit)
  if (quota === null || unit === null || unit <= 0) return null
  if (displayType === 'TOKENS') return quota
  const usd = quota / unit
  if (displayType === 'CNY') {
    const rate = finiteNumber(usdExchangeRate)
    return rate === null ? null : usd * rate
  }
  return usd
}

/** 解析 new-api 的 /api/status：站点名、版本与展示口径。 */
function parseGatewayStatus(payload) {
  const data = payload !== null && typeof payload === 'object' ? payload.data : undefined
  if (data === null || typeof data !== 'object') return null
  return {
    serverName: nonEmptyString(data.system_name),
    version: nonEmptyString(data.version),
    displayType: nonEmptyString(data.quota_display_type),
    quotaPerUnit: finiteNumber(data.quota_per_unit),
    usdExchangeRate: finiteNumber(data.usd_exchange_rate),
    currencySymbol: nonEmptyString(data.custom_currency_symbol),
  }
}

/** 解析 DeepSeek 开放平台余额：余额都是字符串，保持原样给前端格式化。 */
function parseDeepseekBalance(payload) {
  const source = payload !== null && typeof payload === 'object' ? payload : {}
  const infos = Array.isArray(source.balance_infos) ? source.balance_infos : []
  const wallets = []
  for (const info of infos) {
    if (info === null || typeof info !== 'object') continue
    wallets.push({
      currency: nonEmptyString(info.currency) || '',
      total: nonEmptyString(info.total_balance),
      granted: nonEmptyString(info.granted_balance),
      toppedUp: nonEmptyString(info.topped_up_balance),
    })
  }
  return { available: source.is_available === true, wallets }
}

/** DeepSeek 账号服务返回的钱包：{currency, balance}，balance 是十进制字符串。 */
function parseAccountWallets(list) {
  if (!Array.isArray(list)) return []
  const wallets = []
  for (const wallet of list) {
    if (wallet === null || typeof wallet !== 'object') continue
    const currency = nonEmptyString(wallet.currency)
    const balance = nonEmptyString(wallet.balance)
    if (currency === null || balance === null) continue
    wallets.push({ currency, balance })
  }
  return wallets
}

/** 币种符号：只认最常见的两种，其余直接显示代码。 */
function currencySymbolFor(code) {
  const currency = typeof code === 'string' ? code.toUpperCase() : ''
  if (currency === 'CNY' || currency === 'RMB') return '¥'
  if (currency === 'USD') return '$'
  return currency === '' ? '' : currency + ' '
}

/* ---------------------------------------------------------------------------------------
 * 千问AI平台：控制台网关 + 设备码登录
 *
 * 「套餐额度 / 钱包余额」是账号级数据，只有控制台登录态读得到；API Key（relay 用的
 * `sk-ws-…`）打控制台网关只会被回 `ConsoleNeedLogin`。所以这里的凭据是**设备码授权拿到的
 * 控制台 access_token**，沿用与 new-api PAT 一样的约定：默认从 relay key 的 env 名推
 * （`QIANWEN_API_KEY` → `QIANWEN_CONSOLE_TOKEN`），也可以显式写 `consoleTokenEnv`。
 * 凭据里存的是 JSON（access_token + expires_at + user），裸令牌串也认（手写进凭据文件的情况）。
 * ------------------------------------------------------------------------------------- */

/** 控制台网关请求头：Bearer 令牌 + JSON。 */
function qianwenHeaders(token) {
  return {
    authorization: 'Bearer ' + token,
    accept: 'application/json',
    'content-type': 'application/json',
    'user-agent': USER_AGENT,
  }
}

/** 设备码地址（官方 CLI 用的就是这个形状；challenge 为空时不带 PKCE 参数）。 */
function qianwenDeviceCodeUrl(clientId, challenge) {
  const id = nonEmptyString(clientId)
  if (id === null) return ''
  const base = QIANWEN.authEndpoint.replace(/\/+$/, '')
  const query = ['client_id=' + encodeURIComponent(id)]
  const code = nonEmptyString(challenge)
  if (code !== null) query.push('code_challenge=' + encodeURIComponent(code), 'code_challenge_method=S256')
  return base + '/cli/device/code?' + query.join('&')
}

/** 轮询设备码的地址。 */
function qianwenDeviceTokenUrl(clientId, deviceToken, verifier) {
  const id = nonEmptyString(clientId)
  const token = nonEmptyString(deviceToken)
  if (id === null || token === null) return ''
  const base = QIANWEN.authEndpoint.replace(/\/+$/, '')
  const query = ['client_id=' + encodeURIComponent(id), 'token=' + encodeURIComponent(token)]
  const code = nonEmptyString(verifier)
  if (code !== null) query.push('code_verifier=' + encodeURIComponent(code))
  return base + '/cli/device/token?' + query.join('&')
}

/**
 * 控制台网关的信封：`{ code, message, data }`。`code` 可能是字符串也可能是数字（都按字符串比），
 * 只有 `'200'` 算成功；`data` 不是对象就按 null（调用方据此报「结构不认识」）。
 */
function parseQianwenEnvelope(payload) {
  if (payload === null || typeof payload !== 'object') return null
  const raw = payload.code
  const code = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : ''
  const data = payload.data !== null && typeof payload.data === 'object' && !Array.isArray(payload.data) ? payload.data : null
  return {
    code,
    message: nonEmptyString(payload.message) || '',
    ok: code === '200',
    needLogin: code === QIANWEN.needLoginCode,
    data,
  }
}

/** 钱包余额：`GetFundAccountAvailableAmount` → `data.AvailableAmount` / `data.Currency`。 */
function parseQianwenBalance(envelope) {
  if (envelope === null || envelope.ok !== true || envelope.data === null) return null
  const amount = finiteNumber(envelope.data.AvailableAmount)
  if (amount === null) return null
  return { amount, currency: nonEmptyString(envelope.data.Currency) || 'CNY' }
}

/** Token Plan 实例列表：`DescribeFrInstances` → `data.Data[]`。结构不认识给空数组。 */
function parseQianwenInstances(envelope) {
  if (envelope === null || envelope.ok !== true || envelope.data === null) return []
  const list = Array.isArray(envelope.data.Data) ? envelope.data.Data : Array.isArray(envelope.data.data) ? envelope.data.data : []
  return list.filter((item) => item !== null && typeof item === 'object')
}

/** `EndTime` 是毫秒时间戳（字符串日期也认）；认不出给 null。 */
function qianwenEndTime(value) {
  const ms = finiteNumber(value)
  if (ms !== null) {
    if (ms <= 0) return null
    const date = new Date(ms)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }
  return null
}

/** 一组候选里第一个能当数用的（用于「优先 A、缺失时退回 B」的字段口径）。 */
function firstFiniteNumber(values) {
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = finiteNumber(value)
    if (parsed !== null) return parsed
  }
  return null
}

/**
 * 一个 Token Plan 实例 → 套餐额度。字段口径照抄官方 CLI 的 `buildTokenPlanDto`：
 * `Status`（或 `StatusCode`）等于 `valid` 才算在订阅中；`InitCapacityBaseValue` 是总额度，
 * 剩余优先 `CurrCapacityBaseValue`（`CapacityTypeCode === 'periodMonthlyShift'` 时先看
 * `periodCapacityBaseValue`）；`EndTime` 是本周期结束时间。
 */
function parseQianwenPlan(raw, product) {
  if (raw === null || typeof raw !== 'object') return null
  const nested = raw.Status !== null && typeof raw.Status === 'object' ? raw.Status.Code : raw.Status
  const status = nonEmptyString(raw.StatusCode) || nonEmptyString(nested) || ''
  const total = firstFiniteNumber([raw.InitCapacityBaseValue]) || 0
  const remainingRaw = raw.CapacityTypeCode === 'periodMonthlyShift'
    ? firstFiniteNumber([raw.periodCapacityBaseValue, raw.CurrCapacityBaseValue])
    : firstFiniteNumber([raw.CurrCapacityBaseValue])
  const remaining = remainingRaw === null ? 0 : remainingRaw
  return {
    product,
    subscribed: status === 'valid',
    status,
    planName: nonEmptyString(raw.TemplateName) || nonEmptyString(raw.CommodityName),
    totalCredits: total,
    remainingCredits: remaining,
    usedPct: total > 0 ? clampNumber(((total - remaining) / total) * 100, 0, 100, 0) : 0,
    endsAt: qianwenEndTime(raw.EndTime),
  }
}

/** 从一批实例里挑「在订阅中的那个」；没有就返回第一个（状态照实报，绝不假装订阅了）。 */
function pickQianwenPlan(list, product) {
  const plans = []
  for (const item of Array.isArray(list) ? list : []) {
    const plan = parseQianwenPlan(item, product)
    if (plan !== null) plans.push(plan)
  }
  if (plans.length === 0) return null
  const subscribed = plans.find((plan) => plan.subscribed === true)
  return subscribed === undefined ? plans[0] : subscribed
}

/** 设备码发起响应 → `{token, verificationUrl, expiresIn, interval}`。 */
function parseQianwenDeviceStart(payload) {
  if (payload === null || typeof payload !== 'object' || payload.Success !== true) return null
  const data = payload.Data !== null && typeof payload.Data === 'object' ? payload.Data : null
  if (data === null) return null
  const token = nonEmptyString(data.Token)
  const verificationUrl = nonEmptyString(data.VerificationUrl)
  if (token === null || verificationUrl === null) return null
  return {
    token,
    verificationUrl,
    expiresIn: clampNumber(data.ExpiresIn, 30, 3600, 300),
    interval: clampNumber(data.Interval, 1, 60, 2),
  }
}

/** 授权用户信息：只留能显示的两个字段。 */
function parseQianwenUser(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const aliyunId = nonEmptyString(raw.aliyunId) || nonEmptyString(raw.AliyunId) || nonEmptyString(raw.Organization)
  const email = nonEmptyString(raw.email) || nonEmptyString(raw.Email)
  if (aliyunId === null && email === null) return null
  return { aliyunId, email }
}

/** 轮询响应 → `{status, token, expiresAt, user}`；结构不认识给 null。 */
function parseQianwenDevicePoll(payload) {
  if (payload === null || typeof payload !== 'object') return null
  const data = payload.Data !== null && typeof payload.Data === 'object' ? payload.Data : null
  if (data === null) return null
  const status = (nonEmptyString(data.Status) || '').toLowerCase()
  const credentials = data.Credentials !== null && typeof data.Credentials === 'object'
    ? data.Credentials
    : data.credentials !== null && typeof data.credentials === 'object' ? data.credentials : null
  return {
    status: status === '' ? 'unknown' : status,
    token: credentials === null ? null : nonEmptyString(credentials.access_token) || nonEmptyString(credentials.AccessToken),
    expiresAt: credentials === null ? null : nonEmptyString(credentials.expires_at) || nonEmptyString(credentials.expiresAt),
    user: credentials === null ? null : parseQianwenUser(credentials.user !== undefined ? credentials.user : credentials.User),
  }
}

/**
 * 凭据里的控制台登录态：存的是 JSON `{access_token, expires_at, user}`；
 * 也认裸令牌串（用户手写进 `.credentials.yaml` 的 access_token，没有过期时间就不判过期）。
 */
function qianwenCredentialOf(raw) {
  const value = nonEmptyString(raw)
  if (value === null) return null
  if (value.startsWith('{')) {
    let parsed = null
    try {
      parsed = JSON.parse(value)
    } catch {
      return null
    }
    if (parsed === null || typeof parsed !== 'object') return null
    const token = nonEmptyString(parsed.access_token)
    if (token === null) return null
    return { token, expiresAt: nonEmptyString(parsed.expires_at), user: parseQianwenUser(parsed.user) }
  }
  return { token: value, expiresAt: null, user: null }
}

/** 存进凭据存储的字符串（JSON）：令牌 + 过期时间 + 显示用的账号。 */
function qianwenCredentialValue(login) {
  return JSON.stringify({
    access_token: login.token,
    expires_at: login.expiresAt === null || login.expiresAt === undefined ? '' : login.expiresAt,
    user: login.user === null || login.user === undefined ? null : login.user,
  })
}

/** 登录态过期了没：没有 `expires_at` 就当没过期（服务端会以 ConsoleNeedLogin 回答）。 */
function qianwenCredentialExpired(credential, now) {
  if (credential === null || credential === undefined) return false
  const expiresAt = nonEmptyString(credential.expiresAt)
  if (expiresAt === null) return false
  const ms = Date.parse(expiresAt)
  if (!Number.isFinite(ms)) return false
  return ms <= now
}

/**
 * 从 configEditor 的行里抽出 llm-* 行声明的 provider（baseURL + apiKeyEnv）。
 *
 * 行的形状以 DSH 实现为准（dsh-config-editor/lib/index.js：`entries()` 返回 Loader Entry）：
 * `entry.options = { id, name, config }`，`name` 是包名、`id` 是 patch id；
 * 另外兼容把 id/name 直接挂在 entry 上的写法。只认名字里带 `dsh-llm-` 的行；
 * Loader 的语义是「匹配的 override 整块替换 config」，所以合并顺序是 inherited → entry.config → override。
 * @returns `{ rows, specs }`，rows 是命中的行名（用于快照里自证发现结果）。
 */
function providerRowsFromConfiguration(rows) {
  const specs = []
  const rowNames = []
  if (!Array.isArray(rows)) return { rows: rowNames, specs }
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    const entry = row.entry !== null && typeof row.entry === 'object' ? row.entry : {}
    const options = entry.options !== null && typeof entry.options === 'object' ? entry.options : {}
    const name = nonEmptyString(options.name) || nonEmptyString(entry.name)
    if (name === null || !name.includes('dsh-llm-')) continue
    rowNames.push(name)
    const inherited = row.inherited !== null && typeof row.inherited === 'object' ? row.inherited : {}
    const override = row.override !== null && typeof row.override === 'object' ? row.override : {}
    const entryConfig = options.config !== null && typeof options.config === 'object' ? options.config : {}
    const merged = { ...inherited, ...entryConfig, ...override }
    const table = merged.providers !== null && typeof merged.providers === 'object' ? merged.providers : null
    if (table === null) continue
    for (const [id, value] of Object.entries(table)) {
      if (value === null || typeof value !== 'object') continue
      const baseUrl = nonEmptyString(value.baseURL) || nonEmptyString(value.baseUrl) || nonEmptyString(value.base_url)
      if (baseUrl === null) continue
      const apiKeyEnv = nonEmptyString(value.apiKeyEnv) || nonEmptyString(value.apiKey) || null
      specs.push({
        id,
        label: nonEmptyString(value.displayName) || nonEmptyString(value.name) || id,
        kind: inferKind(baseUrl),
        baseUrl,
        apiKeyEnv,
        // 账号级 PAT：provider 里可以显式写 consoleTokenEnv，没写就按 relay key 的 env 名推。
        consoleTokenEnv: consoleTokenEnvOf({ apiKeyEnv, consoleTokenEnv: nonEmptyString(value.consoleTokenEnv) }),
      })
    }
  }
  return { rows: rowNames, specs }
}

/** 显式配置的 provider 规范化；缺 baseURL 的直接丢掉。 */
function normalizeExplicitProviders(list) {
  const specs = []
  if (!Array.isArray(list)) return specs
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue
    const baseUrl = nonEmptyString(item.baseUrl) || nonEmptyString(item.baseURL)
    const id = nonEmptyString(item.id)
    if (id === null || baseUrl === null) continue
    const declaredKind = nonEmptyString(item.kind)
    const apiKeyEnv = nonEmptyString(item.apiKeyEnv) || null
    specs.push({
      id,
      label: nonEmptyString(item.label) || id,
      kind: declaredKind === null ? inferKind(baseUrl) : declaredKind,
      baseUrl,
      apiKeyEnv,
      consoleTokenEnv: consoleTokenEnvOf({ apiKeyEnv, consoleTokenEnv: nonEmptyString(item.consoleTokenEnv) }),
    })
  }
  return specs
}

/** 显式配置在前、自动发现补充在后，按 id 去重（先到者胜）。 */
function mergeProviderSpecs(explicit, discovered) {
  const out = []
  const seen = new Set()
  for (const spec of [...(Array.isArray(explicit) ? explicit : []), ...(Array.isArray(discovered) ? discovered : [])]) {
    if (spec === null || typeof spec !== 'object') continue
    const id = nonEmptyString(spec.id)
    if (id === null || seen.has(id)) continue
    seen.add(id)
    out.push(spec)
  }
  return out
}

/** 插件行 config 的规范化（本插件不声明 Config schema，容错读取即可）。 */
function sanitizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    providers: normalizeExplicitProviders(source.providers),
    discover: source.discover !== false,
    includeAccount: source.includeAccount !== false,
    timeoutMs: clampNumber(source.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    cacheSeconds: clampNumber(source.cacheSeconds, 0, 600, DEFAULT_CACHE_SECONDS),
    refreshSeconds: clampNumber(source.refreshSeconds, MIN_REFRESH_SECONDS, MAX_REFRESH_SECONDS, DEFAULT_REFRESH_SECONDS),
    accountClientVersion: nonEmptyString(source.accountClientVersion) || '1.0.0',
    accountLocale: source.accountLocale === 'en_US' ? 'en_US' : 'zh_CN',
    // 今日 Token 用量：默认开（读会话日志/投影，不花上游额度）；关掉就给前端一个「未接入」。
    today: source.today !== false,
    todaySessions: clampNumber(source.todaySessions, 0, MAX_TODAY_SESSIONS, DEFAULT_TODAY_SESSIONS),
  }
}

/**
 * 规范化「当前在用的模型路由」：`{ provider, model, reasoningEffort? }`。
 * provider 与 model 缺一个就不算数（宁可给 null，也不让前端按半个选择乱排）。
 */
function sanitizeSelection(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const provider = nonEmptyString(raw.provider)
  const model = nonEmptyString(raw.model)
  if (provider === null || model === null) return null
  const reasoningEffort = nonEmptyString(raw.reasoningEffort)
  return reasoningEffort === null ? { provider, model } : { provider, model, reasoningEffort }
}

/** 构造一个 provider 结果骨架，保证前端拿到的字段永远存在。 */
function makeProvider(spec, status, detail) {
  return {
    id: spec.id,
    label: spec.label,
    kind: spec.kind,
    status,
    detail: detail === undefined ? null : detail,
    baseUrl: spec.baseUrl === undefined ? null : spec.baseUrl,
    apiKeyEnv: spec.apiKeyEnv === undefined ? null : spec.apiKeyEnv,
    consoleTokenEnv: spec.consoleTokenEnv === undefined ? null : spec.consoleTokenEnv,
  }
}

/** 展示币种白名单：只认 /api/status 报的三种口径，其余给 null（前端就不带符号）。 */
function displayCurrency(displayType) {
  if (displayType === 'CNY' || displayType === 'USD' || displayType === 'TOKENS') return displayType
  return null
}

/**
 * 校验前端提交的令牌：`{ provider, token }`。
 * `token` 必须是字符串；trim 后为空 = 清除（`unset`），否则长度与字符集要过关——
 * 不猜令牌格式（各家网关不一样），只挡控制字符、换行与超长。结构不对给 null。
 */
function sanitizeTokenInput(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const provider = nonEmptyString(source.provider)
  if (provider === null) return null
  if (typeof source.token !== 'string') return null
  const token = source.token.trim()
  if (token === '') return { provider, token: null }
  if (token.length > MAX_TOKEN_LENGTH) return null
  if (/[\u0000-\u001f\u007f]/.test(token)) return null
  return { provider, token }
}

/** 只认本机来源；判不出来（没有 remoteAddress，例如测试替身）就放行。 */
function isLoopbackAddress(value) {
  const address = nonEmptyString(value)
  if (address === null) return true
  const normalized = address.toLowerCase()
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1' || normalized === 'localhost'
}

/* ---------------------------------------------------------------------------------------
 * 今日 Token 用量
 *
 * 口径与 DSH 自己的 `tokenUsage` 投影（@deepseek-ai/dsh-token-meter）完全一致：
 * 只认 `assistant/message` / `assistant/attempt` 上的用量样本（`data.usage`，没有就看流里
 * 最后一个 usage 块），折进四个互不重叠的桶
 * `uncachedInputTokens / outputTokens / cacheReadTokens / cacheWriteTokens`
 * （`bucketsFrom`/`addReplacing` 就是该投影 state 的形状，见 usage-projection.js）。
 * 同一 `(turn, step)` 的后续样本**替换**前一个（重试、attempt 结算都会重报），
 * `llm/retry-started` 结束替换窗口；fork 继承来的前缀（`inheritedEventCount`）不算——
 * 投影的 init 也从继承切面之后开始，重复计一次会把父会话的用量算两遍。
 *
 * 「今日」= Host 本地时区的今天零点起（`startOfLocalDay`），所以跨天会话只算今天那段。
 * ------------------------------------------------------------------------------------- */

/** 四个互不重叠的 token 桶，顺序固定（前端/日志都按这个顺序读）。 */
const TOKEN_BUCKET_KEYS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']

/** 今日卡片默认列几个会话、最多列几个。 */
const DEFAULT_TODAY_SESSIONS = 5
const MAX_TODAY_SESSIONS = 20

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function emptyBuckets() {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

/**
 * provider 报的用量 → 四个桶。`inputTokens`/`outputTokens` 缺一个就不算数（不给半个样本），
 * cache 两个字段可缺（缺 = 0）；负数按 0 处理，别让脏数据把总数拉下去。
 */
function bucketsFromUsage(usage) {
  if (!isPlainObject(usage)) return null
  const input = finiteNumber(usage.inputTokens)
  const output = finiteNumber(usage.outputTokens)
  if (input === null || output === null) return null
  return {
    uncachedInputTokens: Math.max(0, input),
    outputTokens: Math.max(0, output),
    cacheReadTokens: Math.max(0, finiteNumber(usage.cacheReadTokens) ?? 0),
    cacheWriteTokens: Math.max(0, finiteNumber(usage.cacheWriteTokens) ?? 0),
  }
}

/** 投影 wire view（就是四个桶本身）→ 四桶；一个数值字段都没有就给 null（= 读不到）。 */
function readBucketValue(raw) {
  if (!isPlainObject(raw)) return null
  const buckets = emptyBuckets()
  let found = false
  for (const key of TOKEN_BUCKET_KEYS) {
    const value = finiteNumber(raw[key])
    if (value === null) continue
    found = true
    buckets[key] = Math.max(0, value)
  }
  return found ? buckets : null
}

function addBuckets(left, right) {
  const out = emptyBuckets()
  for (const key of TOKEN_BUCKET_KEYS) out[key] = left[key] + right[key]
  return out
}

function subBuckets(left, right) {
  const out = emptyBuckets()
  for (const key of TOKEN_BUCKET_KEYS) out[key] = left[key] - right[key]
  return out
}

function totalBuckets(buckets) {
  let total = 0
  for (const key of TOKEN_BUCKET_KEYS) total += finiteNumber(buckets[key]) ?? 0
  return total
}

function bucketsAreZero(buckets) {
  return TOKEN_BUCKET_KEYS.every((key) => buckets[key] === 0)
}

/** 上报前夹一遍：折出来的数不该是负的，也不该是 NaN。 */
function clampBuckets(buckets) {
  const out = emptyBuckets()
  for (const key of TOKEN_BUCKET_KEYS) out[key] = Math.max(0, finiteNumber(buckets[key]) ?? 0)
  return out
}

/**
 * 一个事件带的用量样本：`assistant/message` 的 `data.usage` 优先；
 * 拿不到就看 `assistant/message` / `assistant/attempt` 的流里最后一个带 usage 的块
 * （与 token-meter 的 `usageOf` 同一口径）。其余事件一律 null。
 */
function usageOfEvent(event) {
  if (!isPlainObject(event)) return null
  const data = isPlainObject(event.data) ? event.data : null
  if (data === null) return null
  if (event.type === 'assistant/message' && data.usage !== undefined) return bucketsFromUsage(data.usage)
  if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return null
  const stream = Array.isArray(data.stream) ? data.stream : null
  if (stream === null) return null
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const chunk = stream[index]
    if (isPlainObject(chunk) && chunk.usage !== undefined) {
      const buckets = bucketsFromUsage(chunk.usage)
      if (buckets !== null) return buckets
    }
  }
  return null
}

/**
 * 折叠一段事件日志：今日用量 + 终身用量（终身那半用来跟投影对表，只走增量）。
 * @param events - 按 seq 升序的完整事件日志。
 * @param dayStart - 本地零点（epoch ms）；`time >= dayStart` 的事件计入今日。
 * @param fromIndex - 从第几个事件开始折（fork 会话传 `inheritedEventCount`）。
 * @returns `{ today, lifetime, samples, lastTime }`；结构脏的事件跳过，绝不抛。
 */
function foldUsageEvents(events, dayStart, fromIndex) {
  const list = Array.isArray(events) ? events : []
  const start = Math.max(0, finiteNumber(fromIndex) ?? 0)
  const since = finiteNumber(dayStart) ?? 0
  let today = emptyBuckets()
  let lifetime = emptyBuckets()
  let slot = null
  let samples = 0
  let lastTime = null
  for (let index = start; index < list.length; index += 1) {
    const event = list[index]
    if (!isPlainObject(event)) continue
    const time = finiteNumber(event.time)
    if (time !== null) lastTime = time
    const data = isPlainObject(event.data) ? event.data : null
    const turn = data === null ? null : finiteNumber(data.turn)
    const step = data === null ? null : finiteNumber(data.step)
    if (event.type === 'llm/retry-started') {
      if (slot !== null && slot.turn === turn && slot.step === step) slot = null
      continue
    }
    const buckets = usageOfEvent(event)
    if (buckets === null) continue
    const previous = slot !== null && slot.turn === turn && slot.step === step ? slot : null
    if (previous !== null) {
      lifetime = subBuckets(lifetime, previous.buckets)
      if (previous.today) today = subBuckets(today, previous.buckets)
    }
    lifetime = addBuckets(lifetime, buckets)
    const isToday = time !== null && time >= since
    if (isToday) today = addBuckets(today, buckets)
    slot = { turn, step, buckets, today: isToday }
    samples += 1
  }
  return { today, lifetime, samples, lastTime }
}

/** Host 本地时区的今天零点（epoch ms）。 */
function startOfLocalDay(now) {
  const date = new Date(finiteNumber(now) ?? Date.now())
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** Host 本地时区的日期键 `2026-09-26`；换天就重置账本。 */
function localDayKey(now) {
  const date = new Date(finiteNumber(now) ?? Date.now())
  const pad = (part) => (part < 10 ? '0' + part : String(part))
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}
// #endregion pure-logic

/** 请求 JSON：状态码 + 解析结果都给调用方，HTTP 非 2xx 不抛异常。 */
async function requestJson(url, headers, timeoutMs, init) {
  if (typeof fetch !== 'function') throw new Error('host runtime has no fetch')
  const signal = timeoutSignal(timeoutMs)
  const extra = init === undefined || init === null ? {} : init
  const response = await fetch(url, { ...extra, headers, signal })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  return { ok: response.ok, status: response.status, json, text }
}

/** Node 18+ 有 AbortSignal.timeout；没有就退回 AbortController。 */
function timeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(timeoutMs)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  if (typeof timer.unref === 'function') timer.unref()
  return controller.signal
}

function authHeaders(key) {
  return {
    authorization: 'Bearer ' + key,
    accept: 'application/json',
    'user-agent': USER_AGENT,
  }
}

function publicHeaders() {
  return { accept: 'application/json', 'user-agent': USER_AGENT }
}

function errorDetail(error) {
  const message = error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : String(error)
  const cause = error !== null && typeof error === 'object' && error.cause !== undefined && error.cause !== null
    ? String(error.cause.code || error.cause.message || '')
    : ''
  return cause === '' ? message : message + ' (' + cause + ')'
}

/** 取某个 env 引用的密钥；未配置返回 undefined。 */
async function resolveKey(ctx, ref) {
  if (ref === null || ref === undefined) return undefined
  const service = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
  if (service === undefined || service === null || typeof service.resolve !== 'function') return undefined
  const resolved = await service.resolve(ref)
  const value = resolved !== null && typeof resolved === 'object' ? resolved.value : undefined
  return nonEmptyString(value) === null ? undefined : value
}

/**
 * 问凭据服务某个引用「配没配、能不能写」——`describe` 只回答这三个字段，**绝不返回值**。
 * 服务缺失或抛错都给 null（快照里就少这几个字段，前端退回「显示原因」的老样子）。
 */
async function describeKey(ctx, ref) {
  if (ref === null || ref === undefined) return null
  const service = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
  if (service === undefined || service === null || typeof service.describe !== 'function') return null
  try {
    const info = await service.describe(ref)
    if (info === null || typeof info !== 'object') return null
    return {
      configured: info.configured === true,
      writable: info.writable !== false,
      source: nonEmptyString(info.source),
    }
  } catch {
    return null
  }
}

/** 逐个 provider 探测；任何失败都收敛成 status，不向上抛。 */
async function probeProvider(ctx, spec, options) {
  const provider = makeProvider(spec, 'unsupported', 'unsupported-kind')
  if (spec.kind === KIND.unsupported) return provider
  // 千问的额度是**控制台登录态**读的（relay key 打控制台网关只会回 ConsoleNeedLogin），
  // 所以它不走下面那套「必须有 apiKeyEnv / 必须先解析出 relay key」的检查。
  if (spec.kind === KIND.qianwen) return await probeQianwenConsole(ctx, spec, options)
  if (spec.apiKeyEnv === null) return makeProvider(spec, 'unconfigured', 'no-api-key-ref')

  let key
  try {
    key = await resolveKey(ctx, spec.apiKeyEnv)
  } catch (error) {
    return makeProvider(spec, 'error', 'credential-read-failed: ' + errorDetail(error))
  }
  if (key === undefined) return makeProvider(spec, 'unconfigured', 'api-key-absent')

  try {
    if (spec.kind === KIND.opencodeGo) return await probeOpenCodeGo(spec, key, options)
    if (spec.kind === KIND.commandCode) return await probeCommandCode(spec, key, options)
    if (spec.kind === KIND.newApi) return await probeNewApi(ctx, spec, key, options)
    if (spec.kind === KIND.deepseek) return await probeDeepseek(spec, key, options)
    return provider
  } catch (error) {
    return makeProvider(spec, 'error', errorDetail(error))
  }
}

async function probeOpenCodeGo(spec, key, options) {
  const url = goUsageUrl(spec.baseUrl)
  if (url === '') return makeProvider(spec, 'error', 'no-base-url')
  const response = await requestJson(url, authHeaders(key), options.timeoutMs)
  if (!response.ok) return makeProvider(spec, 'error', 'HTTP ' + response.status)
  const windows = parseGoUsage(response.json)
  if (windows === null) return makeProvider(spec, 'error', 'unexpected-payload')
  const result = makeProvider(spec, 'ok', null)
  result.windows = windows
  return result
}

/**
 * Command Code：用量与余额都走 Provider API key（Bearer），不需要控制台登录态，也不需要账号级令牌。
 * HTTP 非 2xx 或结构不对都收敛成 error 状态，detail 说明原因。
 */
async function probeCommandCode(spec, key, options) {
  const response = await requestJson(COMMAND_CODE_CREDITS_URL, authHeaders(key), options.timeoutMs)
  if (!response.ok) return makeProvider(spec, 'error', 'HTTP ' + response.status)
  const parsed = parseCommandCodeCredits(response.json)
  if (parsed === null) return makeProvider(spec, 'error', 'unexpected-payload')
  const result = makeProvider(spec, 'ok', null)
  result.windows = parsed.windows
  result.monthlyCredits = parsed.monthlyCredits
  return result
}

async function probeNewApi(ctx, spec, key, options) {
  const urls = billingUrls(spec.baseUrl)
  if (urls.subscription === '') return makeProvider(spec, 'error', 'no-base-url')
  const [subscription, usage] = await Promise.all([
    requestJson(urls.subscription, authHeaders(key), options.timeoutMs),
    requestJson(urls.usage, authHeaders(key), options.timeoutMs),
  ])
  if (!subscription.ok) return makeProvider(spec, 'error', 'HTTP ' + subscription.status)
  const parsed = parseNewApiSubscription(subscription.json)
  const used = usage.ok ? parseNewApiUsage(usage.json).used : null

  // /api/status 免鉴权，只用来给卡片补站点名与展示口径；失败不影响主结果。
  let meta = null
  if (urls.status !== '') {
    try {
      const status = await requestJson(urls.status, publicHeaders(), options.timeoutMs)
      if (status.ok) meta = parseGatewayStatus(status.json)
    } catch {
      meta = null
    }
  }
  const displayType = meta !== null && meta.displayType !== null ? meta.displayType : null
  const result = makeProvider(spec, 'ok', usage.ok ? null : 'usage-unavailable')
  result.quota = {
    unlimited: parsed.unlimited,
    limit: parsed.unlimited ? null : parsed.limit,
    used,
    currency: displayCurrency(displayType),
    displayType,
  }
  if (meta !== null) result.meta = meta
  // 账号余额的接口地址：卡片上只读显示它，用户就知道填进去的令牌会被送到哪里。
  result.consoleUrl = urls.self === '' ? null : urls.self
  // 账号级余额：只有「个人访问令牌」读得到；没配/读失败都如实降级，不影响 token 级结果。
  result.account = await probeNewApiAccount(ctx, spec, urls.self, options, meta)
  return result
}

/**
 * 读 new-api 的账号级余额（`/api/user/self`，需要 PAT）。
 * 终态：`ok`（余额/已用换算成展示金额）、`unlimited`（账号无限额度）、
 * `unconfigured` / `error`（没配令牌或读失败，detail 说明原因）。
 * 每个终态都带上凭据服务的 `describe` 视图（configured/writable/source），
 * 前端据此决定给不给输入框、以及是不是「环境变量只读、这里改不了」。
 */
async function probeNewApiAccount(ctx, spec, url, options, meta) {
  const env = spec.consoleTokenEnv === undefined ? null : spec.consoleTokenEnv
  const state = env === null ? null : await describeKey(ctx, env)
  const describe = state === null
    ? { configured: null, writable: null, source: null }
    : { configured: state.configured, writable: state.writable, source: state.source }
  if (url === '') return { status: 'unconfigured', detail: 'no-console-url', env, ...describe }
  if (env === null) return { status: 'unconfigured', detail: 'no-console-token-ref', env, ...describe }
  let token
  try {
    token = await resolveKey(ctx, env)
  } catch (error) {
    return { status: 'error', detail: 'credential-read-failed: ' + errorDetail(error), env, ...describe }
  }
  if (token === undefined) return { status: 'unconfigured', detail: 'console-token-absent', env, ...describe }
  const response = await requestJson(url, authHeaders(token), options.timeoutMs)
  if (!response.ok) return { status: 'error', detail: 'HTTP ' + response.status, env, ...describe }
  const parsed = parseNewApiUserSelf(response.json)
  if (parsed === null) return { status: 'error', detail: 'unexpected-payload', env, ...describe }
  const displayType = meta !== null ? meta.displayType : null
  const quotaPerUnit = meta !== null ? meta.quotaPerUnit : null
  const usdExchangeRate = meta !== null ? meta.usdExchangeRate : null
  return {
    status: parsed.unlimited ? 'unlimited' : 'ok',
    detail: null,
    env,
    ...describe,
    unlimited: parsed.unlimited,
    balance: parsed.unlimited ? null : quotaToAmount(parsed.quota, displayType, quotaPerUnit, usdExchangeRate),
    used: quotaToAmount(parsed.usedQuota, displayType, quotaPerUnit, usdExchangeRate),
    currency: displayCurrency(displayType),
  }
}

/**
 * 把用户在弹层里填的 PAT 存进凭据存储（`credentials.set(ref, value)`；
 * 空令牌 = `unset`）。只能写快照里出现过的那几个 new-api provider 的 env，
 * 前端传什么 id 都行不通——这里自己按发现/显式配置重算一遍目标 env。
 * 令牌值不进响应、不进日志。
 */
async function handleConsoleToken(ctx, config, rawBody) {
  const input = sanitizeTokenInput(rawBody)
  if (input === null) return { status: 400, payload: { ok: false, error: 'invalid-input' } }
  const discovery = discoverProviders(ctx, config)
  const specs = mergeProviderSpecs(config.providers, discovery.specs)
  const spec = specs.find((candidate) => candidate.id === input.provider && candidate.kind === KIND.newApi && candidate.consoleTokenEnv !== null)
  if (spec === undefined) return { status: 404, payload: { ok: false, error: 'unknown-provider' } }
  const service = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
  const clearing = input.token === null
  const method = clearing ? 'unset' : 'set'
  if (service === undefined || service === null || typeof service[method] !== 'function') {
    return { status: 503, payload: { ok: false, error: 'credentials-unavailable' } }
  }
  try {
    if (clearing) await service.unset(spec.consoleTokenEnv)
    else await service.set(spec.consoleTokenEnv, input.token)
  } catch (error) {
    // 典型失败：该引用由启动环境提供，凭据存储写得进去也会被遮蔽（服务自己会拒绝）。
    return { status: 400, payload: { ok: false, error: 'store-failed', detail: errorDetail(error) } }
  }
  return { status: 200, payload: { ok: true, provider: spec.id, env: spec.consoleTokenEnv, cleared: clearing } }
}

/** 读请求体：只收 JSON，硬上限 MAX_BODY_BYTES；超限/读失败都给 null。 */
function readJsonBody(req) {
  return new Promise((resolve) => {
    let size = 0
    const chunks = []
    const finish = (value) => resolve(value)
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        finish(null)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (size === 0) {
        finish(null)
        return
      }
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        finish(null)
      }
    })
    req.on('error', () => finish(null))
  })
}

async function probeDeepseek(spec, key, options) {
  const url = deepseekBalanceUrl(spec.baseUrl)
  if (url === '') return makeProvider(spec, 'error', 'no-base-url')
  const response = await requestJson(url, authHeaders(key), options.timeoutMs)
  if (!response.ok) return makeProvider(spec, 'error', 'HTTP ' + response.status)
  const parsed = parseDeepseekBalance(response.json)
  const result = makeProvider(spec, 'ok', null)
  result.deepseek = parsed
  return result
}

/** 打一次千问控制台网关；HTTP 层失败由调用方处理，业务码在信封里。 */
async function callQianwenConsole(token, action, params, options) {
  const body = JSON.stringify({ product: QIANWEN.product, action, region: QIANWEN.region, params })
  return await requestJson(QIANWEN.endpoint, qianwenHeaders(token), options.timeoutMs, { method: 'POST', body })
}

/**
 * 千问AI平台：套餐额度（Token Plan）+ 钱包余额。
 *
 * 终态：
 * - `ok`：至少一个数读到了（`qianwen.subscription` / `qianwen.balance`，读不到的字段给 null）；
 * - `unconfigured` + `qianwen.status = 'login-required'`：没登录 / 登录过期 / 网关说没登录——
 *   三种都如实给不同 detail，卡片据此显示「登录千问AI平台」按钮；
 * - `error`：HTTP 或结构问题。
 *
 * 每个终态都带上凭据服务的 describe 视图（configured/writable/source），前端据此决定
 * 给不给登录按钮、以及是不是「环境变量提供、这里改不了」。
 */
async function probeQianwenConsole(ctx, spec, options) {
  const env = spec.consoleTokenEnv === undefined ? null : spec.consoleTokenEnv
  const state = env === null ? null : await describeKey(ctx, env)
  const base = {
    env,
    configured: state === null ? null : state.configured,
    writable: state === null ? null : state.writable,
    source: state === null ? null : state.source,
    endpoint: QIANWEN.endpoint,
  }
  const unconfigured = (detail) => {
    const result = makeProvider(spec, 'unconfigured', detail)
    result.qianwen = { status: 'login-required', detail, subscription: null, balance: null, user: null, ...base }
    return result
  }
  const failed = (detail) => {
    const result = makeProvider(spec, 'error', detail)
    result.qianwen = { status: 'error', detail, subscription: null, balance: null, user: null, ...base }
    return result
  }
  if (env === null) return unconfigured('qianwen-no-token-ref')
  let raw
  try {
    raw = await resolveKey(ctx, env)
  } catch (error) {
    return failed('credential-read-failed: ' + errorDetail(error))
  }
  if (raw === undefined) return unconfigured('qianwen-login-required')
  const credential = qianwenCredentialOf(raw)
  if (credential === null) return failed('qianwen-unexpected-credential')
  // 本地就能看出来的过期不用打上游：卡片直接给「重新登录」。
  if (qianwenCredentialExpired(credential, Date.now())) return unconfigured('qianwen-token-expired')

  const [balanceCall, personalCall] = await Promise.all([
    callQianwenConsole(credential.token, QIANWEN.balanceAction, {}, options),
    callQianwenConsole(credential.token, QIANWEN.instancesAction, {
      Group: 'tokenPlan',
      CommodityCode: QIANWEN.personalCommodity,
      PageNum: 1,
      PageSize: 10,
    }, options),
  ])
  if (!balanceCall.ok) return failed('HTTP ' + balanceCall.status)
  const balanceEnvelope = parseQianwenEnvelope(balanceCall.json)
  if (balanceEnvelope === null) return failed('qianwen-unexpected-payload')
  const personalEnvelope = personalCall.ok ? parseQianwenEnvelope(personalCall.json) : null
  // 网关以 ConsoleNeedLogin 回答 = 这把控制台登录态已经不认了（被撤销/换账号），要重新授权。
  if (balanceEnvelope.needLogin || (personalEnvelope !== null && personalEnvelope.needLogin)) {
    return unconfigured('qianwen-token-rejected')
  }

  let plan = personalEnvelope !== null && personalEnvelope.ok ? pickQianwenPlan(parseQianwenInstances(personalEnvelope), 'personal') : null
  // 个人版没有在订阅中的套餐才去问团队版：省掉大多数账号的一次往返。
  if (plan === null || plan.subscribed !== true) {
    const teamsCall = await callQianwenConsole(credential.token, QIANWEN.instancesAction, {
      Group: 'tokenPlan',
      CommodityCode: QIANWEN.teamsCommodity,
      PageNum: 1,
      PageSize: 10,
    }, options)
    if (teamsCall.ok) {
      const teamsEnvelope = parseQianwenEnvelope(teamsCall.json)
      if (teamsEnvelope !== null && teamsEnvelope.ok) {
        const teamsPlan = pickQianwenPlan(parseQianwenInstances(teamsEnvelope), 'teams')
        if (teamsPlan !== null && teamsPlan.subscribed === true) plan = teamsPlan
        else if (plan === null) plan = teamsPlan
      }
    }
  }
  const balance = parseQianwenBalance(balanceEnvelope)
  // 两个数都没读出来才是错误；只要有一个能读就照常出卡片（读不到的字段如实留空）。
  if (!balanceEnvelope.ok && plan === null) {
    const code = balanceEnvelope.code === '' ? 'unknown' : balanceEnvelope.code
    return failed('qianwen-gateway-error: ' + code + (balanceEnvelope.message === '' ? '' : ' ' + balanceEnvelope.message))
  }
  const result = makeProvider(spec, 'ok', null)
  result.qianwen = {
    status: 'ok',
    detail: null,
    subscription: plan,
    balance,
    user: credential.user,
    ...base,
  }
  return result
}

/** DeepSeek 账号（DSH 登录态）：没登录就如实显示未登录，不猜。 */
async function probeAccount(ctx, options) {
  const spec = { id: 'deepseek-account', label: 'DeepSeek 账号', kind: KIND.account, baseUrl: null, apiKeyEnv: null }
  const service = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : undefined
  if (service === undefined || service === null) return makeProvider(spec, 'unsupported', 'account-service-unavailable')
  try {
    const state = await service.getState()
    const status = state !== null && typeof state === 'object' ? nonEmptyString(state.status) : null
    const links = state !== null && typeof state === 'object' && state.links !== null && typeof state.links === 'object' ? state.links : {}
    const result = makeProvider(spec, 'unconfigured', 'signed-out')
    result.links = { usageUrl: nonEmptyString(links.usageUrl), topUpUrl: nonEmptyString(links.topUpUrl) }
    if (status !== 'credential-stored') return result
    if (typeof service.getBalance !== 'function') return makeProvider(spec, 'unsupported', 'balance-unavailable')
    const balance = await service.getBalance({
      version: options.accountClientVersion,
      locale: options.accountLocale,
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    })
    if (balance === null || balance === undefined) return result
    if (balance.status !== 'ready') {
      const failed = makeProvider(spec, 'error', 'read-failed')
      failed.links = result.links
      return failed
    }
    const ok = makeProvider(spec, 'ok', null)
    ok.wallets = parseAccountWallets(balance.value)
    ok.bonusWallets = parseAccountWallets(balance.bonusWallets)
    ok.links = result.links
    return ok
  } catch (error) {
    return makeProvider(spec, 'error', errorDetail(error))
  }
}

/**
 * 读「用户当前在用的模型路由」。`agentDefaultModel` 是可选依赖：
 * 服务没挂、没有 currentSelection、读的时候抛错，都收敛成 null。
 */
function readSelection(ctx) {
  const service = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
  if (service === undefined || service === null || typeof service.currentSelection !== 'function') return null
  try {
    return sanitizeSelection(service.currentSelection())
  } catch {
    return null
  }
}

/** 取可选服务：`ctx.get` 没有、服务没挂、读的时候抛错，都收敛成 null（这一路只加信息）。 */
function optionalService(ctx, name) {
  if (ctx === null || ctx === undefined || typeof ctx.get !== 'function') return null
  try {
    const service = ctx.get(name)
    return service === undefined || service === null ? null : service
  } catch {
    return null
  }
}

/**
 * 今日用量的账本：每个会话一条 `{ today, lifetime }`。
 *
 * 为什么不每次请求都把日志重读一遍：会话日志是 zstd 的几 MB 文件，`readSession` 还要
 * 深拷贝整份事件图；一天下来几十个会话，逐次全读会把 Host 的事件循环按住好几秒。
 * 于是：**每个会话每天最多读一次日志**（拿到「今日已用量」+「终身用量」两条基线），
 * 之后每次刷新只用 DSH 自己的 `tokenUsage` 投影读出终身总量、把**增量**记到今日上。
 * 增量法对采样频率不敏感（两次刷新之间产生的用量会在下一次刷新一次性补上），
 * 所以数字始终是准的；换天时把账本清空重建。
 *
 * 并发请求（两个窗口/手动刷新撞一起）是安全的：只有「读投影 → 记增量」之间没有 await，
 * 每次增量都相对上一次记下的基线算，重复/乱序最多让某一次少记，下一次刷新就补回来，
 * 不会把同一笔用量记两遍。
 */
function createTodayTracker() {
  return { day: null, dayStart: 0, sessions: new Map() }
}

/**
 * 读一个会话的投影块（`tokenUsage` + `sessionListMetadata`）：
 * - live 会话走注册表的 `snapshot(session)`（同步、完整）；
 * - cold 会话走投影缓存的 `cachedSnapshot(header)`（零 I/O，可能落后于日志但绝不会超前）。
 *   `cachedSnapshot` 用 header 的生命周期身份（`version`/`createdAt`/`cwd`/`isSeeded`）认记录，
 *   所以这里必须原样递 `listSessions` 给的那份 header。
 * 都读不到返回 null——调用方据此决定「这次先不记账」。
 */
function readProjectionBlock(ctx, header, live) {
  try {
    if (live) {
      const projections = optionalService(ctx, 'sessionProjections')
      const sessions = optionalService(ctx, 'sessions')
      if (projections !== null && typeof projections.snapshot === 'function' && sessions !== null && typeof sessions.get === 'function') {
        const session = sessions.get(header.id)
        if (session !== undefined && session !== null) {
          const block = projections.snapshot(session, ['tokenUsage', 'sessionListMetadata'])
          if (block !== undefined && block !== null) return block
        }
      }
    }
    const cache = optionalService(ctx, 'sessionProjectionCache')
    if (cache !== null && typeof cache.cachedSnapshot === 'function') {
      const block = cache.cachedSnapshot(header, ['tokenUsage', 'sessionListMetadata'])
      return block === undefined ? null : block
    }
  } catch {
    return null
  }
  return null
}

/** 会话日志的「今日 + 终身」用量；读不到（服务没挂 / 日志坏了）返回 null。 */
async function readSessionUsage(query, id, dayStart) {
  if (query === null || typeof query.readSession !== 'function') return null
  const read = await query.readSession(id)
  if (!isPlainObject(read) || !Array.isArray(read.events)) return null
  return foldUsageEvents(read.events, dayStart, read.inheritedEventCount)
}

/**
 * 统计今天的 Token 用量。任何一步失败都收敛成带 `status` 的对象（绝不让快照路由失败）：
 * - `ok`：算出来了（`unresolved > 0` 表示另有几个会话这次没读到，前端会如实标出来）；
 * - `unavailable`：这个组装没挂 `sessionQuery`，或插件配置里关掉了；
 * - `error`：列会话/读日志失败。
 */
async function collectTodayUsage(ctx, config, tracker) {
  const now = Date.now()
  const day = localDayKey(now)
  if (tracker.day !== day) {
    tracker.day = day
    tracker.dayStart = startOfLocalDay(now)
    tracker.sessions.clear()
  }
  const dayStart = tracker.dayStart
  const base = { day, dayStart, sampledAt: now, tokens: null, buckets: emptyBuckets(), sessions: [], sessionCount: 0, unresolved: 0, elapsedMs: 0 }
  if (config.today === false) return { ...base, status: 'unavailable', detail: 'disabled' }
  const query = optionalService(ctx, 'sessionQuery')
  if (query === null || typeof query.listSessions !== 'function') {
    return { ...base, status: 'unavailable', detail: 'session-query-unavailable' }
  }
  const startedAt = Date.now()
  let records
  try {
    records = await query.listSessions()
  } catch (error) {
    return { ...base, status: 'error', detail: errorDetail(error), elapsedMs: Date.now() - startedAt }
  }
  if (!Array.isArray(records)) {
    return { ...base, status: 'error', detail: 'unexpected-payload', elapsedMs: Date.now() - startedAt }
  }
  const info = new Map()
  let unresolved = 0
  let folded = 0
  for (const record of records) {
    if (!isPlainObject(record)) continue
    const header = isPlainObject(record.header) ? record.header : null
    const id = header === null ? null : nonEmptyString(header.id)
    if (id === null) continue
    const live = record.live === true
    const createdAt = finiteNumber(header.createdAt) ?? 0
    if (!info.has(id)) info.set(id, { cwd: nonEmptyString(header.cwd), parentSession: nonEmptyString(header.parentSession) })
    const block = readProjectionBlock(ctx, header, live)
    const values = block !== null && isPlainObject(block.values) ? block.values : null
    const totals = values === null ? null : readBucketValue(values.tokenUsage)
    const metadata = values === null ? null : values.sessionListMetadata
    const lastPromptAt = isPlainObject(metadata) ? finiteNumber(metadata.lastPromptAt) : null
    const entry = tracker.sessions.get(id)
    if (entry === undefined) {
      if (createdAt >= dayStart && totals !== null) {
        // 整个会话都发生在今天：终身四桶就是今日用量，连日志都不用读。
        tracker.sessions.set(id, { today: totals, lifetime: totals })
      } else if (live || createdAt >= dayStart || (lastPromptAt !== null && lastPromptAt >= dayStart)) {
        // 今天动过（或有可能是跨天那一轮）：读一次日志，把「今天已发生的」如实折出来。
        let fold = null
        try {
          fold = await readSessionUsage(query, id, dayStart)
        } catch {
          fold = null
        }
        if (fold === null) {
          unresolved += 1
          continue
        }
        tracker.sessions.set(id, { today: fold.today, lifetime: fold.lifetime })
        folded += 1
      } else if (totals !== null) {
        // 今天没动过的老会话：只记终身基线，今日从 0 起——之后它真动了，增量会照算。
        tracker.sessions.set(id, { today: emptyBuckets(), lifetime: totals })
      } else {
        unresolved += 1
      }
      continue
    }
    if (totals === null) {
      unresolved += 1
      continue
    }
    const delta = subBuckets(totals, entry.lifetime)
    entry.lifetime = totals
    if (!bucketsAreZero(delta)) entry.today = addBuckets(entry.today, delta)
  }
  let totals = emptyBuckets()
  const rows = []
  for (const [id, entry] of tracker.sessions) {
    const buckets = clampBuckets(entry.today)
    const tokens = totalBuckets(buckets)
    if (tokens <= 0) continue
    totals = addBuckets(totals, buckets)
    const meta = info.get(id)
    rows.push({
      id,
      cwd: meta === undefined ? null : meta.cwd,
      subagent: meta !== undefined && meta.parentSession !== null,
      tokens,
    })
  }
  rows.sort((left, right) => right.tokens - left.tokens)
  return {
    status: 'ok',
    detail: null,
    day,
    dayStart,
    sampledAt: Date.now(),
    tokens: totalBuckets(totals),
    buckets: totals,
    sessions: rows.slice(0, config.todaySessions),
    sessionCount: rows.length,
    unresolved,
    folded,
    elapsedMs: Date.now() - startedAt,
  }
}

/** 自动发现：读 configEditor 的活跃行，找出 llm-* 行里的 provider 声明。 */
function discoverProviders(ctx, options) {
  if (!options.discover) return { source: 'disabled', rows: [], specs: [] }
  const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
  if (editor === undefined || editor === null || typeof editor.configuration !== 'function') {
    return { source: 'none', rows: [], specs: [] }
  }
  try {
    const found = providerRowsFromConfiguration(editor.configuration())
    return { source: 'configEditor', rows: found.rows, specs: found.specs }
  } catch (error) {
    return { source: 'error', rows: [], specs: [], note: errorDetail(error) }
  }
}

/** 组装快照：每个 provider 独立并行，互不拖累。`selection` 由路由每次请求现采（见下）。 */
async function buildSnapshot(ctx, config) {
  const discovery = discoverProviders(ctx, config)
  const specs = mergeProviderSpecs(config.providers, discovery.specs)
  const jobs = specs.map((spec) => probeProvider(ctx, spec, config))
  if (config.includeAccount) jobs.push(probeAccount(ctx, config))
  const settled = await Promise.all(jobs)
  return {
    generatedAt: Date.now(),
    refreshSeconds: config.refreshSeconds,
    discovery: { source: discovery.source, rows: discovery.rows, providers: specs.map((spec) => spec.id), note: discovery.note === undefined ? null : discovery.note },
    providers: settled,
  }
}

/** 把快照路由挂上；带一个短 TTL 缓存，`?refresh=1` 强制穿透。 */
function registerRoute(ctx, config) {
  let cache = { at: 0, value: null }
  // 今日用量的账本挂在路由闭包里：与插件同生命周期，换天自己清空（见 createTodayTracker）。
  const todayTracker = createTodayTracker()
  const handler = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', allow: 'GET, HEAD' })
      res.end('{"error":"method-not-allowed"}')
      return
    }
    const force = typeof req.url === 'string' && req.url.includes('refresh=1')
    try {
      const now = Date.now()
      if (force || cache.value === null || now - cache.at > config.cacheSeconds * 1000) {
        cache = { at: now, value: await buildSnapshot(ctx, config) }
      }
      // 上游探测结果走 TTL 缓存；`selection` 与 `today` 每次请求重新采——
      // 前者只读 Config 引用（换模型立刻换顺序），后者只读投影：读一次日志就够一天，
      // 之后靠账本里的增量跟上来，所以「正在跑的这一轮」下次刷新就会计入。
      let today = null
      try {
        today = await collectTodayUsage(ctx, config, todayTracker)
      } catch (error) {
        today = {
          status: 'error',
          detail: errorDetail(error),
          day: localDayKey(Date.now()),
          dayStart: startOfLocalDay(Date.now()),
          sampledAt: Date.now(),
          tokens: null,
          buckets: emptyBuckets(),
          sessions: [],
          sessionCount: 0,
          unresolved: 0,
          elapsedMs: 0,
        }
      }
      const body = JSON.stringify({ ...cache.value, selection: readSelection(ctx), today })
      const headers = {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(body),
      }
      res.writeHead(200, headers)
      res.end(req.method === 'HEAD' ? undefined : body)
    } catch (error) {
      const body = JSON.stringify({ error: errorDetail(error), generatedAt: Date.now(), providers: [] })
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(body)
    }
  }
  return ctx.webServer.register({ kind: 'exact', path: ENDPOINT, handler })
}

/**
 * 千问控制台的设备码登录（两条本机路由共用）。
 *
 * 为什么走设备码而不是「粘一个令牌」：千问控制台没有给用户生成长期令牌的入口，
 * 只有 OAuth 设备码（官方 CLI `qianwen auth login` 用的就是它）。所以这里：
 * ① 浏览器点「登录千问AI平台」→ 本机 `…/qianwen-login` → Host 生成 PKCE + 设备码，
 *    把 `VerificationUrl` 回给浏览器（用户在浏览器里登录 + 确认授权）；
 * ② 浏览器每 `interval` 秒轮询 `…/qianwen-login/poll` → Host 打一次设备码换令牌，
 *    `complete` 就把 `{access_token, expires_at, user}` 存进凭据存储（`credentials.set`），
 *    之后快照走正常探测路径；**令牌值不回显给浏览器，也不进日志**。
 * 待办只存在内存里，`ExpiresIn`（默认 300s）到了自然作废——与官方 CLI 行为一致。
 */
function registerQianwenLoginRoutes(ctx, config, store) {
  const handlerFor = (kind) => async (req, res) => {
    const send = (status, payload) => {
      const body = JSON.stringify(payload)
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) })
      res.end(body)
    }
    const remote = req.socket !== undefined && req.socket !== null ? req.socket.remoteAddress : undefined
    if (!isLoopbackAddress(remote)) {
      send(403, { ok: false, error: 'loopback-only' })
      return
    }
    if (req.method !== 'POST') {
      send(405, { ok: false, error: 'method-not-allowed' })
      return
    }
    try {
      const body = await readJsonBody(req)
      if (body === null) {
        send(400, { ok: false, error: 'invalid-body' })
        return
      }
      const outcome = kind === 'start'
        ? await startQianwenLogin(ctx, config, store, body)
        : await pollQianwenLogin(ctx, config, store, body)
      send(outcome.status, outcome.payload)
    } catch (error) {
      send(500, { ok: false, error: 'handler-failed', detail: errorDetail(error) })
    }
  }
  const disposers = [
    ctx.webServer.register({ kind: 'exact', path: QIANWEN_LOGIN_ENDPOINT, handler: handlerFor('start') }),
    ctx.webServer.register({ kind: 'exact', path: QIANWEN_LOGIN_POLL_ENDPOINT, handler: handlerFor('poll') }),
  ]
  return () => {
    for (const dispose of disposers) if (typeof dispose === 'function') dispose()
  }
}

/** 按 id 找一个「千问类型 + 有 PAT 引用」的 spec；找不到返回 undefined。 */
function findQianwenSpec(ctx, config, providerId) {
  const discovery = discoverProviders(ctx, config)
  const specs = mergeProviderSpecs(config.providers, discovery.specs)
  return specs.find((candidate) => candidate.id === providerId && candidate.kind === KIND.qianwen && candidate.consoleTokenEnv !== null)
}

/** 发起设备码：回授权链接与节奏，设备码本身留在 Host 内存里。 */
async function startQianwenLogin(ctx, config, store, rawBody) {
  const input = rawBody !== null && typeof rawBody === 'object' ? rawBody : {}
  const provider = nonEmptyString(input.provider)
  const spec = provider === null ? undefined : findQianwenSpec(ctx, config, provider)
  if (spec === undefined) return { status: 404, payload: { ok: false, error: 'unknown-provider' } }
  const clientId = randomUUID()
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  let response
  try {
    response = await requestJson(qianwenDeviceCodeUrl(clientId, challenge), publicHeaders(), config.timeoutMs, { method: 'POST' })
  } catch (error) {
    return { status: 502, payload: { ok: false, error: 'network-failed', detail: errorDetail(error) } }
  }
  if (!response.ok) return { status: 502, payload: { ok: false, error: 'http-failed', detail: 'HTTP ' + response.status } }
  const started = parseQianwenDeviceStart(response.json)
  if (started === null) return { status: 502, payload: { ok: false, error: 'unexpected-payload' } }
  store.set(provider, {
    clientId,
    verifier,
    deviceToken: started.token,
    interval: started.interval,
    expiresAt: Date.now() + started.expiresIn * 1000,
    lastPollAt: 0,
  })
  return {
    status: 200,
    payload: {
      ok: true,
      provider,
      env: spec.consoleTokenEnv,
      verificationUrl: started.verificationUrl,
      expiresIn: started.expiresIn,
      interval: started.interval,
    },
  }
}

/** 轮询一次设备码；拿到令牌就写凭据存储（只回状态与账号名，不回令牌）。 */
async function pollQianwenLogin(ctx, config, store, rawBody) {
  const input = rawBody !== null && typeof rawBody === 'object' ? rawBody : {}
  const provider = nonEmptyString(input.provider)
  const spec = provider === null ? undefined : findQianwenSpec(ctx, config, provider)
  if (spec === undefined) return { status: 404, payload: { ok: false, error: 'unknown-provider' } }
  const pending = store.get(provider)
  if (pending === undefined) return { status: 200, payload: { ok: false, status: 'idle' } }
  const now = Date.now()
  if (now >= pending.expiresAt) {
    store.delete(provider)
    return { status: 200, payload: { ok: false, status: 'expired' } }
  }
  // 上一次轮询还没到 interval（服务端要求）：如实回 pending + 该等多久，不抢跑。
  const waitMs = pending.lastPollAt + pending.interval * 1000 - now
  if (waitMs > 0) return { status: 200, payload: { ok: true, status: 'pending', retryAfterMs: waitMs } }
  pending.lastPollAt = now
  let response
  try {
    response = await requestJson(qianwenDeviceTokenUrl(pending.clientId, pending.deviceToken, pending.verifier), publicHeaders(), config.timeoutMs, { method: 'POST' })
  } catch (error) {
    return { status: 200, payload: { ok: false, status: 'error', detail: errorDetail(error) } }
  }
  if (!response.ok) return { status: 200, payload: { ok: false, status: 'error', detail: 'HTTP ' + response.status } }
  const polled = parseQianwenDevicePoll(response.json)
  if (polled === null) return { status: 200, payload: { ok: false, status: 'error', detail: 'unexpected-payload' } }
  if (polled.status === 'slow_down') {
    pending.interval = Math.min(60, pending.interval + 2)
    return { status: 200, payload: { ok: true, status: 'pending' } }
  }
  if (polled.status !== 'complete') {
    const dead = polled.status === 'expired_token' || polled.status === 'access_denied'
    if (dead) store.delete(provider)
    return { status: 200, payload: dead ? { ok: false, status: polled.status } : { ok: true, status: 'pending' } }
  }
  if (polled.token === null) return { status: 200, payload: { ok: false, status: 'error', detail: 'missing-token' } }
  const service = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
  if (service === undefined || service === null || typeof service.set !== 'function') {
    return { status: 503, payload: { ok: false, error: 'credentials-unavailable' } }
  }
  try {
    await service.set(spec.consoleTokenEnv, qianwenCredentialValue({ token: polled.token, expiresAt: polled.expiresAt, user: polled.user }))
  } catch (error) {
    // 典型失败：该引用由启动环境提供，凭据存储写得进去也会被遮蔽（服务自己会拒绝）。
    return { status: 400, payload: { ok: false, error: 'store-failed', detail: errorDetail(error) } }
  }
  store.delete(provider)
  return { status: 200, payload: { ok: true, status: 'ok', provider, env: spec.consoleTokenEnv, user: polled.user } }
}

/** 写令牌路由：只收本机 POST，凭据存储是唯一落点。 */
function registerTokenRoute(ctx, config) {
  const handler = async (req, res) => {
    const send = (status, payload) => {
      const body = JSON.stringify(payload)
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) })
      res.end(body)
    }
    const remote = req.socket !== undefined && req.socket !== null ? req.socket.remoteAddress : undefined
    if (!isLoopbackAddress(remote)) {
      send(403, { ok: false, error: 'loopback-only' })
      return
    }
    if (req.method !== 'POST') {
      send(405, { ok: false, error: 'method-not-allowed' })
      return
    }
    try {
      const body = await readJsonBody(req)
      if (body === null) {
        send(400, { ok: false, error: 'invalid-body' })
        return
      }
      const outcome = await handleConsoleToken(ctx, config, body)
      send(outcome.status, outcome.payload)
    } catch (error) {
      send(500, { ok: false, error: 'handler-failed', detail: errorDetail(error) })
    }
  }
  return ctx.webServer.register({ kind: 'exact', path: TOKEN_ENDPOINT, handler })
}

export function apply(ctx, config) {
  const resolved = sanitizeConfig(config)
  // 设备码登录的待办：与插件同生命周期，只在内存里（5 分钟没人授权自然作废）。
  const qianwenLogins = new Map()
  ctx.effect(
    () => registerRoute(ctx, resolved),
    'plan-quota: ' + ENDPOINT,
  )
  ctx.effect(
    () => registerTokenRoute(ctx, resolved),
    'plan-quota: ' + TOKEN_ENDPOINT,
  )
  ctx.effect(
    () => registerQianwenLoginRoutes(ctx, resolved, qianwenLogins),
    'plan-quota: ' + QIANWEN_LOGIN_ENDPOINT,
  )
}
