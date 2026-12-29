/**
 * Client half of the 「套餐额度」bundle.
 *
 * 落点：`conversation.composer.dock`（输入框卡片下沿那一行统计：轮次/步数、tok/s、Token 用量、上下文环）。
 * 这一格里放**两颗统计胶囊**：一颗「额度」（摘要 + 状态）、一颗「今日」Token；各自点开自己的明细弹层。
 * 胶囊照这一行自带的统计胶囊几何（12px / 22px 高 / padding 1px 8px / radius-sm），只加不盖。
 *
 * **摘要与卡片顺序跟着「我此刻在用的那家」走，而且是实时的**。两个来源，前者优先：
 *
 * 1. **当前会话的 `modelSelection` 投影**（实时、逐会话）：左栏底部是根作用域 slot，拿不到
 *    会话投影，但标准 kit 里有全局 `useSessions`（会话列表快照）——里面既有「哪个会话正显示
 *    在主视图」（`byId[id].retainedBy.mainView > 0`，与内置 sidebar/layout 同一判据），也有
 *    「那个会话的投影值」（`projectionsBySession[id].values.modelSelection`，wire view 是
 *    `{ lastUsed, next }`，`next` 已含待生效选择）。投影帧一到就重渲染：**换模型、换会话
 *    立刻换，不发请求、不等事件、更不用先发一条消息**。
 * 2. **Host 快照里的 `selection`**（`ctx.agentDefaultModel.currentSelection()`，进程级默认路由）
 *    只作兜底：没有主视图会话（例如停在设置面板）或投影还没到，就按它排。
 *
 * 命中哪个 provider，哪个就排第一并标上「当前使用」；命中不了就退回「第一个可用的」。
 * 另外仍订阅 `settings/document-updated` 重拉一次快照（防抖 300ms），那只是为了刷新上游数据，
 * 换谁排在前面已经不依赖它了。
 *
 * 数据来自 Host 半侧的快照路由 `/plugins/dsh-plan-quota/snapshot`（见 index.js）：
 * 浏览器只做展示与格式化，密钥永远不进浏览器。
 *
 * `#region pure-logic` 与 `#endregion pure-logic` 之间不依赖 React/浏览器：
 * `tests/dsh-plan-quota/logic.test.mjs` 抽取这段源码在 Node 里跑断言。
 */
window.__ModuleLoader__.load({
  id: 'dsh-plan-quota',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    /**
     * `react-dom`：只用来把弹层 `createPortal` 到**框架级浮层**（`[data-shell-overlay]`）。
     * 为什么非搬不可：输入框卡片所在的 `.composerSeat` 在会话进行中会带 `will-change: transform`，
     * 它会把 `position: fixed` 的包含块从视口改成**那张卡片**；弹层按视口坐标算的 left / bottom
     * 于是整体偏移、跑到卡片外面（用户报的「一点击就超出边界」）。挂到 layout 的公开浮层后，
     * 弹层不再受任何会话容器 / 滚动容器影响。拿不到 react-dom 或浮层（测试替身 / 旧布局）→ 就地渲染。
     */
    const reactDom = (() => {
      try {
        const mod = require('react-dom')
        return mod !== null && typeof mod === 'object' ? mod : null
      } catch {
        return null
      }
    })()

    /**
     * 弹层的 portal 容器：`document.body`。和 DSH 自带的 composer 浮层（ContextMeter、activity /
     * usage 的统计弹层）完全同一个落法 —— 它们都是 `createPortal(panel, document.body)`。
     * 留在输入框卡片里的话，卡片祖先的 `will-change: transform` 会把 `fixed` 的包含块从视口换成卡片，
     * 视口坐标的 left / top 就整体偏掉（点开超出窗口）。拿不到 body（测试替身）→ 就地渲染。
     */
    function portalLayer() {
      try {
        if (typeof document === 'undefined' || document === null) return null
        return document.body === undefined || document.body === null ? null : document.body
      } catch {
        return null
      }
    }

    // #region pure-logic
    /** locale 命名空间；同时作为 slot 注册的 `locale` 选项。 */
    const NS = 'plan-quota'
    /** 与 index.js 的 ENDPOINT 保持一致。 */
    const ENDPOINT = '/plugins/dsh-plan-quota/snapshot'
    /** 与 index.js 的 TOKEN_ENDPOINT 保持一致：用户在这里填的 PAT 由 Host 存进凭据存储。 */
    const TOKEN_ENDPOINT = '/plugins/dsh-plan-quota/console-token'
    /** 与 index.js 的 QIANWEN_LOGIN_ENDPOINT / …POLL_ENDPOINT 保持一致：千问控制台设备码登录。 */
    const QIANWEN_LOGIN_ENDPOINT = '/plugins/dsh-plan-quota/qianwen-login'
    const QIANWEN_LOGIN_POLL_ENDPOINT = '/plugins/dsh-plan-quota/qianwen-login/poll'
    /** 设置导航根级的 section id；弹层里的「管理服务」与设置页注册共用这张牌。 */
    const SETTINGS_SECTION_ID = 'plan-quota'
    /** 浏览器本地偏好（只影响怎么显示，不存任何密钥）。 */
    const PREFS_KEY = 'dsh-plan-quota/preferences/v1'
    /** 自动刷新间隔的可选档位（秒）。null = 跟随 Host 快照里的 refreshSeconds。 */
    const REFRESH_CHOICES = [60, 300, 900, 1800]
    /** 轮询节奏的兜底与上下限（Host 回的服务端 interval 更优先）。 */
    const QIANWEN_POLL_FALLBACK_MS = 2000
    const QIANWEN_POLL_MIN_MS = 1000
    const QIANWEN_POLL_MAX_MS = 15000
    const DEFAULT_REFRESH_SECONDS = 300
    const MIN_REFRESH_SECONDS = 60
    const MAX_REFRESH_SECONDS = 7200
    /** 重置倒计时的重绘节奏。 */
    const COUNTDOWN_INTERVAL_MS = 30000
    /**
     * 收到 `settings/document-updated`（换模型会写配置）后重拉快照的防抖窗口。
     * 只是把一串设置写入合并成一次本地 GET，探测结果仍由 Host 的 TTL 缓存兜着。
     */
    const SELECTION_REFRESH_DEBOUNCE_MS = 300
    /**
     * 弹层的宽度（与 CSS 里 `.pq-popover` 的 `min(400px, 100vw - 24px)` 对齐）：
     * 量锚点时要靠它算「右边还剩多少」，好把弹层夹在视口里。
     * 视口高度拿不到时（非标准渲染环境的兜底）按 720 算。
     */
    const POPOVER_WIDTH = 400
    /** 弹层与触发器之间的间距、与视口边缘的最小距离（官方 useAnchoredPosition 的 gap / margin 同值）。 */
    const POPOVER_GAP = 8
    const POPOVER_MARGIN = 12
    /**
     * 内置模型路由 id → 快照里的 provider kind。
     * 路由 id 与 llm 行 `providers` 表的键同源时按 id 精确匹配即可；但 DSH 自带的
     * 两条 DeepSeek 路由（`deepseek-account` / `deepseek-official`）不在 providers 表里，
     * 快照里的 id 未必同名，这里按 kind 兜一层。用 Map 而不是对象字面量：
     * 选择里的 provider 是外部字符串，`Map.get` 不会被原型上的键（constructor 之类）骗到。
     */
    const PROVIDER_ROUTE_KINDS = new Map([
      ['deepseek-account', 'deepseek-account'],
      ['deepseek-official', 'deepseek'],
    ])
    /** 认得的窗口 id（白名单）：OpenCode Go 的三个窗口 + Command Code 的 5 小时窗口。 */
    const WINDOW_IDS = ['rolling', 'weekly', 'monthly', 'fiveHour']
    /** Host 报告的 detail → 文案键；未命中的按原文显示。 */
    const REASON_KEYS = {
      'no-api-key-ref': 'reason.noApiKeyRef',
      'api-key-absent': 'reason.apiKeyAbsent',
      'signed-out': 'reason.signedOut',
      'account-service-unavailable': 'reason.accountService',
      'balance-unavailable': 'reason.balanceUnavailable',
      'read-failed': 'reason.readFailed',
      'unsupported-kind': 'reason.unsupportedKind',
      'no-base-url': 'reason.noBaseUrl',
      'unexpected-payload': 'reason.unexpectedPayload',
      'usage-unavailable': 'reason.usageUnavailable',
      'method-not-allowed': 'reason.methodNotAllowed',
      'credential-read-failed': 'reason.credentialReadFailed',
      // 千问AI平台：额度/余额都在控制台登录态后面，这几种 detail 都指向「去登录」。
      'qianwen-login-required': 'reason.qianwenLoginRequired',
      'qianwen-no-token-ref': 'reason.qianwenNoTokenRef',
      'qianwen-token-expired': 'reason.qianwenTokenExpired',
      'qianwen-token-rejected': 'reason.qianwenTokenRejected',
      'qianwen-unexpected-payload': 'reason.qianwenUnexpectedPayload',
      'qianwen-unexpected-credential': 'reason.qianwenUnexpectedCredential',
      'qianwen-gateway-error': 'reason.qianwenGateway',
    }

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    /** 只有真正的有限数（含数字字符串）才算数，其他一律 null —— 格式化函数只收 null 或数。 */
    function finite(value) {
      if (typeof value === 'number') return Number.isFinite(value) ? value : null
      if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : null
      }
      return null
    }

    function text(value) {
      return typeof value === 'string' && value.trim() !== '' ? value : null
    }

    function clampPercent(value) {
      const parsed = finite(value)
      if (parsed === null) return null
      return Math.min(100, Math.max(0, parsed))
    }

    /** 百分比文案；非数值给 '—'，绝不出现 NaN%。 */
    function formatPercent(value) {
      const percent = clampPercent(value)
      if (percent === null) return '—'
      const rounded = Math.round(percent * 10) / 10
      return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)) + '%'
    }

    /** 用量档位：>=90 危险、>=70 警告，其余正常。 */
    function levelOf(value) {
      const percent = clampPercent(value)
      if (percent === null) return 'idle'
      if (percent >= 90) return 'high'
      if (percent >= 70) return 'warn'
      return 'ok'
    }

    function currencySymbol(code) {
      const currency = typeof code === 'string' ? code.toUpperCase() : ''
      if (currency === 'CNY' || currency === 'RMB') return '¥'
      if (currency === 'USD') return '$'
      return ''
    }

    /** 金额：两位小数 + 千分位；币种未知就不带符号。 */
    function formatAmount(value, currency) {
      const amount = finite(value)
      if (amount === null) return '—'
      if (typeof currency === 'string' && currency.toUpperCase() === 'TOKENS') {
        return amount.toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' tokens'
      }
      const body = amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return currencySymbol(currency) + body
    }

    /** 后端给的十进制字符串（钱包余额）；解析不了就原样显示，不丢信息。 */
    function formatDecimal(value, currency) {
      const amount = finite(value)
      if (amount === null) {
        const raw = text(value)
        return raw === null ? '—' : raw
      }
      const body = amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return currencySymbol(currency) + body
    }

    /** 时长文案：有天就两级（天 + 小时），没有天就（小时 + 分钟）。 */
    function formatDuration(ms, t) {
      const total = finite(ms)
      if (total === null || total < 60000) return t('dur.none')
      const minutes = Math.floor(total / 60000)
      const days = Math.floor(minutes / 1440)
      const hours = Math.floor((minutes % 1440) / 60)
      const rest = minutes % 60
      const parts = []
      if (days > 0) parts.push(t('dur.days', { n: days }))
      if (hours > 0) parts.push(t('dur.hours', { n: hours }))
      if (days === 0 && rest > 0) parts.push(t('dur.minutes', { n: rest }))
      return parts.length === 0 ? t('dur.none') : parts.join(' ')
    }

    /** 重置文案；时间戳不合法返回 null（前端就不画这一格）。 */
    function formatResetAt(iso, now, t) {
      const raw = text(iso)
      if (raw === null) return null
      const at = Date.parse(raw)
      if (!Number.isFinite(at)) return null
      return t('reset.in', { duration: formatDuration(at - (finite(now) === null ? 0 : now), t) })
    }

    /** 更新时间文案；没有时间戳就显示 '—'。 */
    function formatClock(ms, t) {
      const value = finite(ms)
      if (value === null) return t('value.unknown')
      const date = new Date(value)
      const pad = (part) => (part < 10 ? '0' + part : String(part))
      return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
    }

    function sanitizeWindow(raw) {
      if (!isObject(raw)) return null
      const id = text(raw.id)
      if (id === null || !WINDOW_IDS.includes(id)) return null
      return {
        id,
        percent: clampPercent(raw.percent),
        status: text(raw.status),
        resetsAt: text(raw.resetsAt),
        // 只有 Command Code 的 USD 窗口带这两个数（其余窗口给 null）。
        used: finite(raw.used),
        cap: finite(raw.cap),
      }
    }

    function sanitizeWallet(raw) {
      if (!isObject(raw)) return null
      const currency = text(raw.currency)
      const balance = text(raw.balance)
      if (currency === null || balance === null) return null
      return { currency, balance }
    }

    function sanitizeProvider(raw) {
      if (!isObject(raw)) return null
      const kind = text(raw.kind)
      const id = text(raw.id)
      if (kind === null && id === null) return null
      const status = text(raw.status)
      const known = ['ok', 'unconfigured', 'unsupported', 'error']
      const provider = {
        id: id === null ? kind : id,
        label: text(raw.label) || (id === null ? kind : id),
        kind: kind === null ? 'unsupported' : kind,
        status: status !== null && known.includes(status) ? status : 'error',
        detail: text(raw.detail),
        apiKeyEnv: text(raw.apiKeyEnv),
        consoleTokenEnv: text(raw.consoleTokenEnv),
        consoleUrl: text(raw.consoleUrl),
        baseUrl: text(raw.baseUrl),
        // Command Code 的月度余额（USD）；其余 provider 没有这个字段，给 null。
        monthlyCredits: finite(raw.monthlyCredits),
        windows: [],
        wallets: [],
        bonusWallets: [],
        quota: null,
        account: null,
        meta: null,
        deepseek: null,
        links: null,
      }
      if (Array.isArray(raw.windows)) {
        for (const item of raw.windows) {
          const window_ = sanitizeWindow(item)
          if (window_ !== null) provider.windows.push(window_)
        }
      }
      if (Array.isArray(raw.wallets)) {
        for (const item of raw.wallets) {
          const wallet = sanitizeWallet(item)
          if (wallet !== null) provider.wallets.push(wallet)
        }
      }
      if (Array.isArray(raw.bonusWallets)) {
        for (const item of raw.bonusWallets) {
          const wallet = sanitizeWallet(item)
          if (wallet !== null) provider.bonusWallets.push(wallet)
        }
      }
      if (isObject(raw.quota)) {
        provider.quota = {
          unlimited: raw.quota.unlimited === true,
          limit: finite(raw.quota.limit),
          used: finite(raw.quota.used),
          currency: text(raw.quota.currency),
          displayType: text(raw.quota.displayType),
        }
      }
      if (isObject(raw.account)) {
        const accountStatus = text(raw.account.status)
        const knownAccount = ['ok', 'unlimited', 'unconfigured', 'error']
        provider.account = {
          status: accountStatus !== null && knownAccount.includes(accountStatus) ? accountStatus : 'error',
          detail: text(raw.account.detail),
          env: text(raw.account.env),
          configured: raw.account.configured === true,
          // 缺字段（老 Host）按「可写」处理：最坏情况是保存时报错，好过把输入框藏掉。
          writable: raw.account.writable !== false,
          source: text(raw.account.source),
          unlimited: raw.account.unlimited === true,
          balance: finite(raw.account.balance),
          used: finite(raw.account.used),
          currency: text(raw.account.currency),
        }
      }
      if (isObject(raw.meta)) {
        provider.meta = {
          serverName: text(raw.meta.serverName),
          version: text(raw.meta.version),
          displayType: text(raw.meta.displayType),
          quotaPerUnit: finite(raw.meta.quotaPerUnit),
          usdExchangeRate: finite(raw.meta.usdExchangeRate),
        }
      }
      if (isObject(raw.deepseek)) {
        const wallets = []
        if (Array.isArray(raw.deepseek.wallets)) {
          for (const item of raw.deepseek.wallets) {
            if (!isObject(item)) continue
            wallets.push({
              currency: text(item.currency) || '',
              total: text(item.total),
              granted: text(item.granted),
              toppedUp: text(item.toppedUp),
            })
          }
        }
        provider.deepseek = { available: raw.deepseek.available === true, wallets }
      }
      if (isObject(raw.links)) {
        provider.links = { usageUrl: text(raw.links.usageUrl), topUpUrl: text(raw.links.topUpUrl) }
      }
      // 千问AI平台：套餐额度（Token Plan Credits）+ 钱包余额，都是控制台登录态读出来的。
      provider.qianwen = null
      if (isObject(raw.qianwen)) {
        const login = text(raw.qianwen.status)
        const knownLogin = ['ok', 'login-required', 'error']
        const subscription = isObject(raw.qianwen.subscription)
          ? {
              product: text(raw.qianwen.subscription.product),
              subscribed: raw.qianwen.subscription.subscribed === true,
              status: text(raw.qianwen.subscription.status),
              planName: text(raw.qianwen.subscription.planName),
              totalCredits: finite(raw.qianwen.subscription.totalCredits),
              remainingCredits: finite(raw.qianwen.subscription.remainingCredits),
              usedPct: clampPercent(raw.qianwen.subscription.usedPct),
              endsAt: text(raw.qianwen.subscription.endsAt),
            }
          : null
        const amount = isObject(raw.qianwen.balance) ? finite(raw.qianwen.balance.amount) : null
        provider.qianwen = {
          status: login !== null && knownLogin.includes(login) ? login : 'error',
          detail: text(raw.qianwen.detail),
          env: text(raw.qianwen.env),
          configured: raw.qianwen.configured === true,
          // 缺字段（老 Host）按「可写」处理：最坏情况是登录时报错，好过把登录按钮藏掉。
          writable: raw.qianwen.writable !== false,
          source: text(raw.qianwen.source),
          endpoint: text(raw.qianwen.endpoint),
          user: isObject(raw.qianwen.user)
            ? { aliyunId: text(raw.qianwen.user.aliyunId), email: text(raw.qianwen.user.email) }
            : null,
          subscription,
          balance: amount === null ? null : { amount, currency: text(raw.qianwen.balance.currency) },
        }
      }
      return provider
    }

    /** 模型选择消毒：provider + model 齐全才算数，其余一律 null。 */
    function sanitizeSelection(raw) {
      if (!isObject(raw)) return null
      const provider = text(raw.provider)
      const model = text(raw.model)
      if (provider === null || model === null) return null
      const reasoningEffort = text(raw.reasoningEffort)
      return reasoningEffort === null ? { provider, model } : { provider, model, reasoningEffort }
    }

    /** 快照消毒：任何形状都不抛，永远给出可渲染的结构。 */
    function sanitizeSnapshot(raw) {
      if (!isObject(raw)) return null
      const providers = []
      if (Array.isArray(raw.providers)) {
        for (const item of raw.providers) {
          const provider = sanitizeProvider(item)
          if (provider !== null) providers.push(provider)
        }
      }
      const seconds = finite(raw.refreshSeconds)
      return {
        generatedAt: finite(raw.generatedAt),
        refreshSeconds: seconds === null ? DEFAULT_REFRESH_SECONDS : Math.min(MAX_REFRESH_SECONDS, Math.max(MIN_REFRESH_SECONDS, seconds)),
        selection: sanitizeSelection(raw.selection),
        providers,
        today: sanitizeToday(raw.today),
      }
    }

    function okProviders(snapshot) {
      if (snapshot === null) return []
      return snapshot.providers.filter((provider) => provider.status === 'ok')
    }

    /** 找出「当前在用」的那个 provider：先按 id 精确匹配，再按内置路由 id → kind 兜底。 */
    function findSelectedProvider(providers, selection) {
      if (!Array.isArray(providers) || !isObject(selection)) return null
      const wanted = text(selection.provider)
      if (wanted === null) return null
      const lower = wanted.toLowerCase()
      const exact = providers.find((provider) => typeof provider.id === 'string' && provider.id.toLowerCase() === lower)
      if (exact !== undefined) return exact
      const kind = PROVIDER_ROUTE_KINDS.get(lower)
      if (kind === undefined) return null
      const byKind = providers.find((provider) => provider.kind === kind)
      return byKind === undefined ? null : byKind
    }

    /**
     * 「主视图正在显示的那个会话」的 id：会话列表里 `retainedBy.mainView > 0` 的那一行。
     * 判据与内置插件一致（`client-ui-layout` / `client-ui-cordis` / `client-ui-session` 都这么找
     * 当前会话）。多个（理论上不会）按列表顺序取第一个；脏数据一律 null，绝不抛。
     */
    function activeSessionIdOf(listState) {
      if (!isObject(listState)) return null
      const byId = isObject(listState.byId) ? listState.byId : null
      if (byId === null) return null
      const ids = Array.isArray(listState.ids) ? listState.ids : Object.keys(byId)
      for (const id of ids) {
        if (typeof id !== 'string' || id === '') continue
        const row = byId[id]
        if (!isObject(row)) continue
        const retained = isObject(row.retainedBy) ? row.retainedBy : null
        if (retained === null) continue
        const count = finite(retained.mainView)
        if (count !== null && count > 0) return id
      }
      return null
    }

    /**
     * 某个会话此刻的模型选择：`projectionsBySession[id].values.modelSelection`。
     * wire view 的 `next` 已经是「待生效选择 ?? 上次实际用的」（Host 侧 `pending ?? lastUsed`），
     * 所以取 `next` 就同时覆盖「刚切了还没跑」和「正在跑」两种状态；老形状只给 `lastUsed` 也认。
     * 读不出来返回 null，调用方退回 Host 快照里的 selection。
     */
    function sessionSelectionOf(listState, sessionId) {
      if (!isObject(listState) || typeof sessionId !== 'string' || sessionId === '') return null
      const all = isObject(listState.projectionsBySession) ? listState.projectionsBySession : null
      if (all === null) return null
      const entry = all[sessionId]
      const values = isObject(entry) && isObject(entry.values) ? entry.values : null
      if (values === null) return null
      const projection = values.modelSelection
      if (!isObject(projection)) return null
      const next = sanitizeSelection(projection.next)
      return next === null ? sanitizeSelection(projection.lastUsed) : next
    }

    /** 实时选择 = 主视图会话 + 它的 modelSelection 投影；任一环缺失都返回 null。 */
    function liveSelectionOf(listState) {
      return sessionSelectionOf(listState, activeSessionIdOf(listState))
    }

    /**
     * `useSessions` 的选择器：**只返回原始值**。
     * `useSyncExternalStoreWithSelector` 默认按 Object.is 比快照，返回对象的话每次都是新引用、
     * 会反复重渲染，所以拆成两个各给一个字符串的选择器。
     */
    function selectLiveProvider(listState) {
      const selection = liveSelectionOf(listState)
      return selection === null ? null : selection.provider
    }

    function selectLiveModel(listState) {
      const selection = liveSelectionOf(listState)
      return selection === null ? null : selection.model
    }

    /** 没有 `useSessions` 席位时的替身：一个 hook 都不调，稳定返回 null（调用顺序不变）。 */
    function useNoSessionList() {
      return null
    }

    /**
     * 把实时选择盖到快照上：摘要、卡片顺序、「当前使用」徽标全按它算。
     * 读不到实时选择就原样返回（引用都不换），退回 Host 的进程级默认路由。
     */
    function withSelection(snapshot, selection) {
      if (snapshot === null) return null
      const live = sanitizeSelection(selection)
      if (live === null) return snapshot
      return { ...snapshot, selection: live }
    }

    /** 卡片/明细顺序：在用的 provider 排第一，其余保持快照顺序。 */
    function orderProviders(snapshot) {
      if (snapshot === null) return []
      const providers = snapshot.providers
      const selected = findSelectedProvider(providers, snapshot.selection)
      if (selected === null) return providers
      return [selected, ...providers.filter((provider) => provider !== selected)]
    }

    /**
     * 摘要看「当前在用的那家」：模型选择命中谁就是谁（哪怕它此刻读不出来，
     * 也要如实报它的原因）；命中不了就退回第一个可用的，再不行给第一个。
     */
    function primaryProvider(snapshot) {
      const ordered = orderProviders(snapshot)
      if (ordered.length === 0) return null
      const selected = findSelectedProvider(ordered, snapshot.selection)
      if (selected !== null) return selected
      const usable = ordered.filter((provider) => provider.status === 'ok')
      return usable.length > 0 ? usable[0] : ordered[0]
    }

    function statusOfSnapshot(snapshot, error) {
      if (error !== null && error !== undefined) return 'error'
      if (snapshot === null) return 'idle'
      // 在用的那家读不出来 / 还缺凭据时，状态点必须和摘要说的是同一件事；
      // 没命中 selection 时仍是老口径：只要有能读的就不算错。
      const selected = findSelectedProvider(snapshot.providers, snapshot.selection)
      if (selected !== null) {
        const setup = setupStateOf(selected)
        if (setup === 'error') return 'error'
        if (setup !== 'ok') return 'warn'
      }
      const usable = okProviders(snapshot)
      if (usable.length === 0) {
        return snapshot.providers.some((provider) => provider.status === 'error') ? 'error' : 'idle'
      }
      const levels = usable.map((provider) => {
        if (provider.windows.length === 0) return 'ok'
        let worst = 'ok'
        for (const window_ of provider.windows) {
          const level = levelOf(window_.percent)
          if (level === 'high') return 'high'
          if (level === 'warn') worst = 'warn'
        }
        return worst
      })
      if (levels.includes('high')) return 'error'
      if (levels.includes('warn')) return 'warn'
      return 'ok'
    }

    function reasonText(provider, t) {
      const detail = text(provider.detail)
      if (detail === null) return ''
      if (detail.startsWith('HTTP ')) return t('reason.http', { status: detail.slice(5) })
      const parts = detail.split(':')
      const key = REASON_KEYS[parts[0].trim()]
      if (key === undefined) return t('reason.raw', { detail })
      const head = t(key, { ref: reasonRef(provider) })
      const extra = parts.slice(1).join(':').trim()
      return extra === '' ? head : head + '（' + extra + '）'
    }

    /**
     * 账号级余额读不出来时的一行说明：告诉用户该把「个人访问令牌」放进哪个 env。
     * （relay key 只能读 token 级数据，`/api/user/self` 会 401——这是网关设计，不是坏了。）
     */
    function accountNote(provider, t) {
      const account = provider.account
      const ref = provider.consoleTokenEnv === null ? '' : provider.consoleTokenEnv
      if (account === null) return t('hint.consoleToken', { ref })
      if (account.status === 'error') {
        const detail = account.detail === null ? '' : account.detail
        if (detail.startsWith('HTTP ')) return t('reason.consoleTokenHttp', { status: detail.slice(5) })
        return t('reason.consoleTokenRead', { detail })
      }
      if (account.detail === 'no-console-token-ref') return t('reason.consoleTokenNoRef')
      return t('hint.consoleToken', { ref })
    }

    /** 账号级余额是否可读（ok / unlimited 才算）。 */
    function accountReadable(provider) {
      const account = provider.account
      return account !== null && (account.status === 'ok' || account.status === 'unlimited')
    }

    /**
     * 要不要给「个人访问令牌」输入框：new-api、有 env 名和接口地址、且账号数据读不出来。
     * 读得出来就不打扰用户（要换令牌可以走控制台或凭据文件）。
     */
    function accountFormVisible(provider) {
      if (provider === null || typeof provider !== 'object') return false
      if (provider.kind !== 'new-api') return false
      if (provider.consoleTokenEnv === null || provider.consoleUrl === null) return false
      return !accountReadable(provider)
    }

    /** POST 给 Host 的载荷：provider id + 令牌（空串 = 清除）。 */
    function tokenPayload(provider, token) {
      return { provider: provider.id, token: typeof token === 'string' ? token : '' }
    }

    /** 输入框能不能用：凭据服务说不可写（例如环境变量提供、无法覆盖）时禁用。 */
    function accountWritable(provider) {
      const account = provider.account
      return account === null || account.writable !== false
    }

    /**
     * 设置页/弹层共用的「这家服务到底能不能用」：它和 provider.status 不是一回事——
     * new-api 的连通性可以是 ok，但账号余额还缺 PAT；千问没登录时 Host 给的是 unconfigured。
     * 返回 ok / needs-token / needs-login / unconfigured / unsupported / error。
     */
    function setupStateOf(provider) {
      if (!isObject(provider)) return 'error'
      if (provider.kind === 'new-api') {
        // 连通性/relay key 先坏了就别再让用户去填账号 PAT：那是两件事，失败的先算失败。
        if (provider.status === 'unsupported') return 'unsupported'
        if (provider.status === 'error') return 'error'
        if (accountReadable(provider)) return 'ok'
        if (accountFormVisible(provider)) {
          return provider.account !== null && provider.account.status === 'error' ? 'error' : 'needs-token'
        }
        return 'unconfigured'
      }
      if (provider.kind === 'qianwen') {
        if (provider.qianwen !== null && provider.qianwen.status === 'ok') return 'ok'
        if (qianwenLoginVisible(provider)) {
          return provider.qianwen !== null && provider.qianwen.status === 'error' ? 'error' : 'needs-login'
        }
        if (provider.status === 'unsupported') return 'unsupported'
        if (provider.status === 'error') return 'error'
        if (provider.status === 'unconfigured') return 'needs-login'
        return 'ok'
      }
      if (provider.status === 'ok') return 'ok'
      if (provider.status === 'unsupported') return 'unsupported'
      if (provider.status === 'unconfigured') return 'unconfigured'
      return 'error'
    }

    /** 把 setupStateOf 翻成短状态标签（胶囊与卡片右上角用）。 */
    function setupLabel(state, t) {
      if (state === 'ok') return t('status.ok')
      if (state === 'needs-token') return t('setup.needsToken')
      if (state === 'needs-login') return t('setup.needsLogin')
      if (state === 'unsupported') return t('setup.unsupported')
      if (state === 'unconfigured') return t('status.unconfigured')
      return t('status.error')
    }

    /** 设置页里千问的登录区要不要出现：有登录位就展示；只读来源由组件自己说明，不能静默藏掉。 */
    function qianwenSettingsVisible(provider) {
      if (!isObject(provider) || provider.kind !== 'qianwen') return false
      const qianwen = provider.qianwen
      if (qianwen === null || qianwen.env === null) return false
      return true
    }

    /** 设置页里 new-api 的令牌区要不要出现：推得出控制台地址与凭据引用就展示（只读来源也能说明原因）。 */
    function newApiSettingsVisible(provider) {
      if (!isObject(provider) || provider.kind !== 'new-api') return false
      if (provider.consoleTokenEnv === null || provider.consoleUrl === null) return false
      return true
    }

    /** 浏览器本地偏好：只存「显示今日 / 刷新间隔」，不存 API Key、令牌或余额。 */
    function sanitizePrefs(raw) {
      const source = isObject(raw) ? raw : {}
      const seconds = finite(source.refreshSeconds)
      return {
        showToday: source.showToday !== false,
        refreshSeconds: seconds !== null && REFRESH_CHOICES.includes(seconds) ? seconds : null,
      }
    }

    /**
     * 一个极小的 external store：组件用 useSyncExternalStore 订阅，传同一个 storage 只为测试注入。
     * 读坏数据 / storage 抛错都退回默认值；订阅回调自己抛错也不能连带把别的监听者打断。
     */
    function createPrefsStore(storage) {
      let target = storage
      if (target === undefined) {
        try {
          target = typeof localStorage === 'undefined' || localStorage === null ? null : localStorage
        } catch {
          target = null
        }
      }
      let current
      const listeners = new Set()
      const load = () => {
        try {
          if (target === null || typeof target.getItem !== 'function') return sanitizePrefs(undefined)
          const raw = target.getItem(PREFS_KEY)
          return raw === null || raw === undefined ? sanitizePrefs(undefined) : sanitizePrefs(JSON.parse(raw))
        } catch {
          return sanitizePrefs(undefined)
        }
      }
      const get = () => {
        if (current === undefined) current = load()
        return current
      }
      const set = (patch) => {
        const previous = get()
        const next = sanitizePrefs({ ...previous, ...(isObject(patch) ? patch : {}) })
        if (next.showToday === previous.showToday && next.refreshSeconds === previous.refreshSeconds) return
        current = next
        try {
          if (target !== null && typeof target.setItem === 'function') target.setItem(PREFS_KEY, JSON.stringify(next))
        } catch {
          // 隐身模式 / 配额满：本次会话仍然生效，只是下次打开回到默认。
        }
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            // 一个订阅者坏了不影响其它订阅者。
          }
        }
      }
      const subscribe = (listener) => {
        if (typeof listener !== 'function') return () => {}
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
      return { getSnapshot: get, subscribe, set }
    }

    const prefsStore = createPrefsStore()

    /** 设置页/弹层里点「管理服务」时，经 DSH 的 settingsNavigation 打开套餐余额设置分节。 */
    function settingsNavigationOf(host) {
      try {
        if (!isObject(host) || typeof host.get !== 'function') return null
        const nav = host.get('settingsNavigation')
        return isObject(nav) && typeof nav.open === 'function' ? nav : null
      } catch {
        return null
      }
    }

    /** 刷新间隔选项：前四档固定，Host 自己配置了不同值就多给一项，避免覆盖管理员参数。 */
    function refreshChoicesFor(hostSeconds) {
      const host = finite(hostSeconds)
      const choices = REFRESH_CHOICES.slice()
      if (host !== null && host > 0 && !choices.includes(host)) choices.push(host)
      choices.sort((a, b) => a - b)
      return [null, ...choices]
    }

    /* -----------------------------------------------------------------------------------
     * 千问AI平台（套餐额度 + 钱包余额）
     *
     * 两个数都在控制台登录态后面：relay key（`sk-ws-…`）打控制台网关只会被回
     * `ConsoleNeedLogin`，所以宿主半侧要么用已有的控制台凭据，要么走一次设备码授权
     * （点「登录千问AI平台」→ 浏览器确认 → 令牌由 Host 存进凭据存储，不进浏览器）。
     * 这里只做展示：订阅中就先报套餐 Credits，没有订阅就只报钱包余额——绝不拿 0 冒充。
     * ---------------------------------------------------------------------------------- */

    /** 原因文案里要显示的凭据名：千问看控制台引用，其他家看 relay key。 */
    function reasonRef(provider) {
      const name = provider.kind === 'qianwen' ? provider.consoleTokenEnv : provider.apiKeyEnv
      return name === null ? '' : name
    }

    /** ISO → YYYY-MM-DD（本地时区）；认不出给 null。 */
    function formatDate(iso) {
      const value = text(iso)
      if (value === null) return null
      const ms = Date.parse(value)
      if (!Number.isFinite(ms)) return null
      const date = new Date(ms)
      const pad = (part) => String(part).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    }

    /** 在订阅中的套餐；没有订阅（或没有这个数据块）给 null。 */
    function qianwenPlan(provider) {
      const qianwen = provider.qianwen
      if (qianwen === null || qianwen.subscription === null) return null
      return qianwen.subscription.subscribed === true ? qianwen.subscription : null
    }

    /** 钱包余额（{amount, currency}）或 null。 */
    function qianwenBalance(provider) {
      const qianwen = provider.qianwen
      return qianwen === null ? null : qianwen.balance
    }

    /** Credits 用千分位整数显示（与今天 Token 用量同一套写法）。 */
    function formatCredits(value) {
      return formatTokens(value)
    }

    /** 摘要/明细共用的一行：套餐优先，没有套餐就报钱包余额。 */
    function qianwenSummaryText(provider, t) {
      const plan = qianwenPlan(provider)
      if (plan !== null) {
        return t('row.planCredits') + ' ' + formatCredits(plan.remainingCredits) + '/' + formatCredits(plan.totalCredits) + ' · ' + formatPercent(plan.usedPct)
      }
      const balance = qianwenBalance(provider)
      if (balance !== null) return t('row.walletBalance') + ' ' + formatAmount(balance.amount, balance.currency)
      return t('value.unknown')
    }

    /**
     * 要不要给「登录千问AI平台」按钮：千问卡片、登录态没读通（或压根没有）、凭据可写时给。
     * 读得通就不打扰；不可写（启动环境提供的凭据）时只显示原因。
     */
    function qianwenLoginVisible(provider) {
      if (provider === null || typeof provider !== 'object') return false
      if (provider.kind !== 'qianwen') return false
      const qianwen = provider.qianwen
      if (qianwen === null) return false
      if (qianwen.status === 'ok') return false
      if (qianwen.env === null) return false
      return qianwen.writable !== false
    }

    /** POST 给 Host 的载荷：只要 provider id（设备码/令牌都留在 Host 里）。 */
    function qianwenLoginPayload(provider) {
      return { provider: provider.id }
    }

    /** 摘要行：形状取决于 provider 类型，非 ok 时直接给原因。 */
    function stripText(snapshot, error, t) {
      if (error !== null && error !== undefined) return t('panel.stale')
      if (snapshot === null) return t('panel.loading')
      const provider = primaryProvider(snapshot)
      if (provider === null) return t('entry.noProvider')
      if (provider.status !== 'ok') return provider.label + ' · ' + reasonText(provider, t)
      if ((provider.kind === 'opencode-go' || provider.kind === 'command-code') && provider.windows.length > 0) {
        return provider.label + ' ' + provider.windows.map((window_) => formatPercent(window_.percent)).join('/')
      }
      // Command Code 没有窗口限额（windowLimits 缺失）时，摘要退回月度余额，不只剩一个名字。
      if (provider.kind === 'command-code' && provider.monthlyCredits !== null) {
        return provider.label + ' ' + t('row.monthlyCredits') + ' ' + formatAmount(provider.monthlyCredits, 'USD')
      }
      if (provider.kind === 'new-api' && provider.quota !== null) {
        // 只报账号级数据：token 级额度/已用不是「账号的钱」，读不到账号余额就只说原因。
        const account = provider.account
        if (account !== null && account.status === 'unlimited') {
          return provider.label + ' ' + t('row.accountBalance') + ' ' + t('value.accountUnlimited')
        }
        if (account !== null && account.status === 'ok' && account.balance !== null) {
          return provider.label + ' ' + t('row.accountBalance') + ' ' + formatAmount(account.balance, account.currency)
        }
        return provider.label + ' · ' + accountNote(provider, t)
      }
      if (provider.kind === 'qianwen') {
        return provider.label + ' ' + qianwenSummaryText(provider, t)
      }
      const wallet = provider.wallets[0]
      if (wallet !== undefined) return provider.label + ' ' + formatDecimal(wallet.balance, wallet.currency)
      return provider.label
    }

    /** 悬停 title：每个 provider 一行，带重置时间；在用的那家排第一。 */
    function tooltipText(snapshot, error, t, now) {
      if (error !== null && error !== undefined) return t('panel.stale') + '：' + error
      if (snapshot === null) return t('panel.loading')
      const lines = []
      for (const provider of orderProviders(snapshot)) {
        if (provider.status !== 'ok') {
          lines.push(provider.label + ' · ' + reasonText(provider, t))
          continue
        }
        if (provider.kind === 'opencode-go' || provider.kind === 'command-code') {
          for (const window_ of provider.windows) {
            const reset = formatResetAt(window_.resetsAt, now, t)
            lines.push(provider.label + ' ' + t('win.' + window_.id) + ' ' + formatPercent(window_.percent) + (reset === null ? '' : ' · ' + reset))
          }
          if (provider.kind === 'command-code' && provider.monthlyCredits !== null) {
            lines.push(provider.label + ' ' + t('row.monthlyCredits') + ' ' + formatAmount(provider.monthlyCredits, 'USD'))
          }
          continue
        }
        if (provider.kind === 'new-api' && provider.quota !== null) {
          const account = provider.account
          if (accountReadable(provider)) {
            lines.push(provider.label + ' ' + t('row.accountBalance') + ' ' + (account.status === 'unlimited' ? t('value.accountUnlimited') : formatAmount(account.balance, account.currency)))
            lines.push(provider.label + ' ' + t('row.accountUsed') + ' ' + formatAmount(account.used, account.currency))
          } else {
            lines.push(provider.label + ' · ' + accountNote(provider, t))
          }
          continue
        }
        if (provider.kind === 'qianwen') {
          const plan = qianwenPlan(provider)
          if (plan !== null) {
            const endsAt = formatDate(plan.endsAt)
            lines.push(provider.label + ' ' + t('row.planCredits') + ' ' + t('qianwen.creditsLeft', {
              remaining: formatCredits(plan.remainingCredits),
              total: formatCredits(plan.totalCredits),
            }) + ' · ' + t('qianwen.used') + ' ' + formatPercent(plan.usedPct) + (endsAt === null ? '' : ' · ' + t('qianwen.cycleEnds', { date: endsAt })))
          } else if (provider.qianwen !== null && provider.qianwen.subscription !== null && provider.qianwen.subscription.status !== null) {
            lines.push(provider.label + ' ' + t('qianwen.planInactive', { status: provider.qianwen.subscription.status }))
          } else {
            lines.push(provider.label + ' · ' + t('qianwen.noPlan'))
          }
          const balance = qianwenBalance(provider)
          if (balance !== null) lines.push(provider.label + ' ' + t('row.walletBalance') + ' ' + formatAmount(balance.amount, balance.currency))
          continue
        }
        lines.push(provider.label + ' · ' + stripProviderLine(provider, t))
      }
      return lines.length === 0 ? t('entry.noProvider') : lines.join('\n')
    }

    function stripProviderLine(provider, t) {
      const wallet = provider.wallets[0]
      if (wallet !== undefined) return t('row.balance') + ' ' + formatDecimal(wallet.balance, wallet.currency)
      return t('value.unknown')
    }

    function cardTitle(provider) {
      if (provider.kind === 'new-api' && provider.meta !== null && provider.meta.serverName !== null) return provider.meta.serverName
      return provider.label
    }

    /**
     * GB2312 全部汉字（6763 个：一级 3755 + 二级 3008）的拼音首字母，按区位排列，每 94 个一段（一个区，共 72 段）。
     * 字母集合 = A–Z 去掉 I、U、V（它们没有以之开头的常用字，表中也确实没有）；`#` = 不是 GB2312 汉字（数字、符号、假名等）。
     * 由 pinyin@4 的 first-letter 生成（2026-10-21）。已知不一致：覃（库给 T，实际读 qin，应为 Q）——以下表里覃是 T。
     */
    const PINYIN_INITIAL_ROWS = [
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
      'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
      'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
      'CCCCCCCCCCCCCCZCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC',
      'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCDDDDDDDDDDDDDDDDD',
      'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDTDDDDDDD',
      'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDEEEEEEEEEEEEEEEEEEEEE',
      'EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF',
      'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
      'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGH',
      'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH',
      'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHJJJJJJJJ',
      'JJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJ',
      'JJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJ',
      'JJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJ',
      'JJJJJKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKHKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK',
      'KKKKKKKKKKKLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLMLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL',
      'LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL',
      'LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLSLLLLLLLLLLLLLLLLLLLLLLLLLLLLLMMMMMMMMMMMMMMMMMMMMMMM',
      'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM',
      'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN',
      'NNNNNNNNNNNNNNNNNNNNNOOOOOOOOPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP',
      'PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ',
      'QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ',
      'QQQQQQQQQQQQQQQQQQQQQQQQQQRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRSSSSSSSSS',
      'SSSSSSSSSSSSSSSSSCSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSCSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSS',
      'SSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSS',
      'SSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSTTTTT',
      'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
      'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW',
      'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWZWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWXXXXXXXXXXX',
      'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXSXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
      'XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXHXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
      'XXXXXXXXXXXXXXXXXXXXXXXXYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYY',
      'YYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYY',
      'YYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYXYYYYYYYYY',
      'YYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZY',
      'ZZZZZZZZZZZZZZZZZZNZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ',
      'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ',
      'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ#####',
      'CQWGNSPGCGNEGYPBTYYZDXYKYGTZJNMJQMBSGZSCYJSYYFPGKBZGYDYWJKGKLJYWKPJQHYJWRDZLSYMRYPYWWCCKZNKYYG',
      'TTNQJEYKKZYTCJNMCYLQLYPYSFQRPZSLWBTGKJFYXJWZLTBNCXJJJJTXDTTSQZYCDXXHGCKBPHFFSSTYBGMXLPBYLLBHLX',
      'SMZMYJHSOJNGHDZQYKLGJHSGQZHXQGKEZZWYSCSCJXYEYXADZPMDSSMZJZQJYZCJJFWQJBDZBXGZNZCPWHWXHQKMWFBPBY',
      'DTJZZKQXYLYGXFPTYJYYZPSZLFCHMQSHGMXXSXJYKDCSBBQBEFSJYHWWGZKPYLQBGLDLCDTNMAYDDKYSNGYCSGXLYZAYPN',
      'PTSDKDYLHGYMYLCXPYAJNDQJWXQXFYYFJLEJBZRXCCQWQQSBZKYMGPLBMJRQCFLNYMYQMTQYRBZJTHZTQFRXQHXMJJCJLX',
      'QGJMSHZKBSWYEMYLTXFSYDSGLYCJQXSJNQBSCTYHBFTDCYZDJWYGHQFSXWCKQKXEBPTLPXJZSRMEBWHJLBJSLYYSMDXLCL',
      'QKXLHXJRZJMFQHXHWYWSBHTRXXGLHQHFNMGYKLDYXZPYLGGSMTCFPAJJZYLJTYANJGBJPLQGSZYQYAXBKYSECJSZNSLYZH',
      'ZXLZCGHPXZHZNYTDSBCJKTLZYYFFYDLEPBWQYZKXGLDNDNYSKJSHDLYXBZGYXYPKDJMMZNGMMCLGWZSZXZJFZNMLZZTHCS',
      'YDBDLLSCDTNLKJYKJSYCJLKOHQASDKNHCSGSNHDAYSHTCPLCPQYBSDMPJLPZJOQLCDHJJYSPRCHNWJNLHLYYQYHWZPTCZG',
      'WWMZFFJQQQQYXACLBHKDJXDGMMYTJXZLLSYGXGKJRYWZWYCLZMSSJZLDBYDCPCXYHLXCHYZJQSQQHGMNYXPFRKSSBJLYXY',
      'SYGLNSCMHCWWMNZJJLXXHCHSYZSXTXRYCYXBYHCSMXJSZNPWGPXXTAYBGAJCXLYXDCCWZOCWKCCSBNHCPDYZNFCYYTYCKX',
      'KYBSQKKYTQQXFCWCHCYKELZQBSQYJQCCLMTHSYWHMKTLKJLYCXWHEQQHTQKPPQSQSCFYMMDMGBWHWLGSLLYSTLMLXPTHMJ',
      'HWLJZYHZJXKTXJLHXRSWLWZJCBXMHZQXSDZPMGFCSGLSXYMQSHXPJXWMYZKSMYPLRTHBXFTPMHYXLCHLHLZYLXGSSSSTCL',
      'SLDCLRPBHZHXYYFHBMGDMYCNQQWLQHJJCYWJZYEJJDHPBLQXTQKWHLCHQXAGTLXLJXMSLJHTZKZJECXJCJNMFBYCSFYWYB',
      'JZGNYSDZSQYRSLJPCLPWXSDWEJBJCBCNAYTWGMPAPCLYQPCLZXSBNMSGGFNZJJBZSFZYNTXHPLQKZCZWALSPCCJXSYZHWK',
      'YPSGXFZFCDKHJGXTLQFSGDSLQWZKXTMHSBGZMJZRGLYJBPMLMSXLZJQQHZYJCZYDJWBMJKLDDPMJEGXYHYLXHLQYQHKYCW',
      'CJMYYXNATJHYCCXZPCQLBZWWYTWSQCMLPMYRJCCCXFPZNZZLJPLXXYZTZLJDLTCKLYRZZGQTGJHHGJLJAXFGFJZSLCFDQZ',
      'LCLGJDJCZNZLLJPJQDCCLCJXMYZFTSXGCGSBRZXJQQCTZHGYQTJQQLZXJYLYLBCYAMCSTYLPDJBYREGKLZYZHLYSZQLZNW',
      'CZCLLWJQJJJKDGJZOLBBZPPGLGHTGZXYJHZMYCNQSYCYHBHGXKAMTXYXNBSKYZZGJZLQJDFCJXDYGJQJJPMGWGJJJPKQSB',
      'GBMMCJSSCLPQPDXCDYYKYPCJDDYYGYWRHJRTGZNYQLDKLJSZZGZQZJGDYKSHPZMTLCPWNJAFYZDJCNMWESCYGLBTZCGMSS',
      'LLYXQSXXBSJSBBSGGHFJLYPMZJNLYYWDQSHZXTYYWHMZYHYWDBXBTLMSYYYFSXJCHDXXLHJHFSSXZQHFZMZCZTQCXZXRTT',
      'DJHNNYZQQMTQDMMGYYTXMJGDXCDYZBFFALLZTDLTFXMXQZDNLWQDBDCZJDXBZGSQQDDJCMBKZFFXMKDMDSYYGZCMLJDSYN',
      'HBRSKMKMPCKLGTBQTFZSWTFGGLYPLLJZHGJJGYPZLTCSMCNBTJBQFKDHBYZGKPBBYMTDSSXTBNPDKLEYCJNYDDYKZTDHQH',
      'SDZSCTARLLTKZLGECLLKJLQJAQNBDKKGHPJTZQKSECSHALQFMMGJNLYJBBTMLYZXDXJPLDLPCQDHZYCBZSCZBZMSLJFLKR',
      'ZJSNFRGJHXPDHYJYBZGDLQCSEZGXLBLHYXTWMABCHECMWYJYZLLJJYHLGNDJLSLYGKDZPZXJYYZLWCXSZFGWYYDLYHCLJS',
      'CMBJHBLYZLYCBLYDPDQYSXQZBYTDKYYJYYCNRJMPDJGKLCLJBZXBJDDBBLBLCZQRPPXJCJLZCSHLTOLJNMDDDLNGKATHQH',
      'JHYKHEZNMSHRPHQQJCHGMFPRXHJGDYCHGKLYRZQLCYQJNZSQTKQJYMSZXWLCFQQQXYFGGYPTQWLMCRNFKKFSYYLQBMQAMM',
      'MYXCTPSHCPTXXZZSMPHPSHMCLMLDQFYQXSZYJDJJZZHQPDSZGLSTJBCKBXYQZYSGPSXQZQZRQTBDKWXZKHHGFLBCSMDLDG',
      'DZDBLZYYCXNNCSYBZBFGLZZXSWMSCCMQNJQSBDQSJTXXMBLTXZCLZSHZCXRQJGJYLXZFJPHYMZQQYDFQJQLZZNZJCDGZYG',
      'ZTXMZYSCTLKPHTXHTLBJXJLXSCDQXCBBTJFQZFSLTJBTKQBXXJJLJCHCZDBZJDCZJDCPRNPQCJPFCZLCLZXZDMXMPHJSGZ',
      'GSZZQJYLWTJPFSYAXMCJBTZYYCWMYTZSJJLQCQLWZMALBXYFBPNLSFHTGJWEJJXXGLLJSTGSHJQLZFKCGNNDSZFDEQFHBS',
      'AQTGYLBXMMYGSZLDYDQMJJRGBJTKGDHGKBLQKBDMBYLXWCXYTTYBKMRTJZXQJBHLMHMJJZMQASLDCYXYQDLQCAFYWYXQHZ',
    ]

    /**
     * 汉字 → 表里的字母的索引，加载时由 PINYIN_INITIAL_ROWS 推导：第 r 行第 c 位 = GB2312 区 r+0xB0、位 c+0xA1。
     * 用 TextDecoder('gbk') 把字节解成字符（浏览器按 WHATWG 编码规范实现它；Node 22 实测可用，本机 Chromium 里未单独实测）。
     * 解码器不可用或某个位置解码不出单个汉字时，那一位不进索引——汉字会归入 `#` 组，绝不抛异常（渲染永不抛）。
     */
    const PINYIN_INDEX = (() => {
      const index = new Map()
      let decoder = null
      try {
        decoder = typeof TextDecoder === 'function' ? new TextDecoder('gbk') : null
      } catch {
        decoder = null
      }
      if (decoder === null) return index
      for (let row = 0; row < PINYIN_INITIAL_ROWS.length; row += 1) {
        const letters = PINYIN_INITIAL_ROWS[row]
        for (let col = 0; col < letters.length; col += 1) {
          if (letters.charAt(col) === '#') continue
          const ch = decoder.decode(Uint8Array.of(0xb0 + row, 0xa1 + col))
          // 解码失败会得到空串或替换符，长度不是 1 的一律跳过。
          if (ch.length !== 1 || !/\p{Script=Han}/u.test(ch)) continue
          index.set(ch, letters.charAt(col))
        }
      }
      return index
    })()

    /**
     * 名字的分组字母：ASCII 字母取大写；GB2312 汉字查 PINYIN_INDEX；其余是 `#`。
     * 只看第一个码点（不拆代理对）。按字母分组，不依赖区位顺序——区位不是拼音顺序（「朝」在 Z 段，「嘲」在 C 段）。
     */
    function initialLetterOf(name) {
      const source = typeof name === 'string' ? name : ''
      if (source.length === 0) return '#'
      const first = String.fromCodePoint(source.codePointAt(0))
      if (/^[a-zA-Z]$/.test(first)) return first.toUpperCase()
      const letter = PINYIN_INDEX.get(first)
      return letter === undefined ? '#' : letter
    }

    /**
     * 卡片按「在用的优先，其余按首字母 A→Z」分组。
     * 返回 `{ selected, groups }`：selected = 在用的那张（没有则 null）；groups = [{ letter, providers }]，
     * 字母组按 A→Z 排，`#` 组放最后；组内保持快照顺序（稳定，不依赖排序算法的不稳定性）。
     */
    function planGroupsOf(providers, selected) {
      const rest = providers.filter((provider) => provider !== selected)
      const byLetter = new Map()
      for (const provider of rest) {
        const letter = initialLetterOf(cardTitle(provider))
        if (!byLetter.has(letter)) byLetter.set(letter, [])
        byLetter.get(letter).push(provider)
      }
      const letters = [...byLetter.keys()].sort((a, b) => {
        if (a === '#') return 1
        if (b === '#') return -1
        return a < b ? -1 : a > b ? 1 : 0
      })
      return { selected: selected === undefined ? null : selected, groups: letters.map((letter) => ({ letter, providers: byLetter.get(letter) })) }
    }

    function cardSubtitle(provider, t) {
      if (provider.kind === 'opencode-go') return t('plan.go')
      if (provider.kind === 'command-code') return t('kind.commandCode')
      if (provider.kind === 'new-api') {
        return t('kind.newApi', { version: provider.meta !== null && provider.meta.version !== null ? provider.meta.version : t('value.unknown') })
      }
      if (provider.kind === 'qianwen') {
        const user = provider.qianwen === null ? null : provider.qianwen.user
        const account = user === null ? null : user.aliyunId === null ? user.email : user.aliyunId
        return account === null ? t('kind.qianwen') : t('kind.qianwen') + ' · ' + account
      }
      if (provider.kind === 'deepseek-account') return t('kind.account')
      if (provider.kind === 'deepseek') return t('kind.deepseek')
      return ''
    }

    function statusLabel(provider, t) {
      if (provider.status === 'ok') return t('status.ok')
      if (provider.status === 'unconfigured') return t('status.unconfigured')
      if (provider.status === 'unsupported') return t('reason.unsupportedKind')
      return t('status.error')
    }

    /** 明细行数据（纯数据，交给组件渲染）；每项 { key, label, value, note }。 */
    function detailRows(provider, t, now) {
      if (provider.status !== 'ok') {
        return [{ key: 'reason', label: null, value: reasonText(provider, t), note: null }]
      }
      if (provider.kind === 'command-code') {
        // 美元口径：每个窗口画「已用 / 上限」与重置时间；百分比照常进度条。月度余额单独一行。
        const rows = provider.windows.map((window_) => {
          const reset = formatResetAt(window_.resetsAt, now, t)
          const dollars = window_.used === null || window_.cap === null
            ? null
            : formatAmount(window_.used, 'USD') + ' / ' + formatAmount(window_.cap, 'USD')
          const note = [dollars, reset].filter((part) => part !== null).join(' · ')
          return {
            key: window_.id,
            label: t('win.' + window_.id),
            value: formatPercent(window_.percent),
            note: note === '' ? null : note,
            percent: window_.percent,
            level: levelOf(window_.percent),
          }
        })
        if (provider.monthlyCredits !== null) {
          rows.push({ key: 'monthly-credits', label: t('row.monthlyCredits'), value: formatAmount(provider.monthlyCredits, 'USD'), note: null })
        }
        return rows.length === 0 ? [{ key: 'none', label: null, value: t('value.unknown'), note: null }] : rows
      }
      if (provider.kind === 'opencode-go') {
        return provider.windows.map((window_) => ({
          key: window_.id,
          label: t('win.' + window_.id),
          value: formatPercent(window_.percent),
          note: formatResetAt(window_.resetsAt, now, t),
          percent: window_.percent,
          level: levelOf(window_.percent),
        }))
      }
      if (provider.kind === 'new-api') {
        if (provider.quota === null) return [{ key: 'unknown', label: null, value: t('value.unknown'), note: null }]
        // 只画账号级两行；没有账号数据就给一行说明，token 级数据不进明细。
        if (!accountReadable(provider)) {
          return [{ key: 'reason', label: null, value: accountNote(provider, t), note: null }]
        }
        const account = provider.account
        return [
          {
            key: 'account-balance',
            label: t('row.accountBalance'),
            value: account.status === 'unlimited' ? t('value.accountUnlimited') : formatAmount(account.balance, account.currency),
            note: null,
          },
          { key: 'account-used', label: t('row.accountUsed'), value: formatAmount(account.used, account.currency), note: null },
        ]
      }
      if (provider.kind === 'qianwen') {
        const qianwen = provider.qianwen
        if (qianwen === null) return [{ key: 'unknown', label: null, value: t('value.unknown'), note: null }]
        const rows = []
        const plan = qianwenPlan(provider)
        if (plan !== null) {
          const endsAt = formatDate(plan.endsAt)
          rows.push({
            key: 'plan',
            label: t('row.planCredits'),
            value: t('qianwen.creditsLeft', { remaining: formatCredits(plan.remainingCredits), total: formatCredits(plan.totalCredits) }),
            note: t('qianwen.used') + ' ' + formatPercent(plan.usedPct) + (endsAt === null ? '' : ' · ' + t('qianwen.cycleEnds', { date: endsAt })),
          })
        } else if (qianwen.subscription !== null && qianwen.subscription.status !== null) {
          // 有实例但状态不是 valid（例如 expired）：照实报状态，不假装订阅着。
          rows.push({ key: 'plan', label: t('row.planCredits'), value: t('qianwen.planInactive', { status: qianwen.subscription.status }), note: null })
        } else {
          rows.push({ key: 'plan', label: t('row.planCredits'), value: t('qianwen.noPlan'), note: null })
        }
        if (qianwen.balance !== null) {
          rows.push({ key: 'wallet', label: t('row.walletBalance'), value: formatAmount(qianwen.balance.amount, qianwen.balance.currency), note: null })
        }
        return rows
      }
      if (provider.kind === 'deepseek') {
        const wallets = provider.deepseek === null ? [] : provider.deepseek.wallets
        const rows = []
        for (const [index, wallet] of wallets.entries()) {
          rows.push({ key: 'total-' + index, label: t('row.balance'), value: formatDecimal(wallet.total, wallet.currency), note: null })
          if (wallet.granted !== null) rows.push({ key: 'granted-' + index, label: t('row.granted'), value: formatDecimal(wallet.granted, wallet.currency), note: null })
          if (wallet.toppedUp !== null) rows.push({ key: 'topped-' + index, label: t('row.toppedUp'), value: formatDecimal(wallet.toppedUp, wallet.currency), note: null })
        }
        return rows.length === 0 ? [{ key: 'none', label: null, value: t('value.unknown'), note: null }] : rows
      }
      const rows = []
      for (const [index, wallet] of provider.wallets.entries()) {
        rows.push({ key: 'balance-' + index, label: t('row.balance'), value: formatDecimal(wallet.balance, wallet.currency), note: null })
      }
      for (const [index, wallet] of provider.bonusWallets.entries()) {
        rows.push({ key: 'bonus-' + index, label: t('row.bonus'), value: formatDecimal(wallet.balance, wallet.currency), note: null })
      }
      return rows.length === 0 ? [{ key: 'none', label: null, value: t('value.unknown'), note: null }] : rows
    }

    /* -----------------------------------------------------------------------------------
     * 今日 Token 总用量
     *
     * Host 半侧（index.js 的 collectTodayUsage）把「今天零点到此刻」的用量折成四个桶塞进
     * 快照的 `today` 字段；这里只做消毒与展示。老 Host（还没重启）没有这个字段 → `today`
     * 为 null，界面如实显示「—」并说明需要重启，绝不编一个数出来。
     * ---------------------------------------------------------------------------------- */

    /** 四个互不重叠的桶，与 DSH 的 tokenUsage 投影同名同序。 */
    const TOKEN_BUCKET_KEYS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
    /** Host 报的 `today.status` 白名单。 */
    const TODAY_STATUS = ['ok', 'unavailable', 'error']
    /** `today.detail` → 文案键；未命中的按原文显示。 */
    const TODAY_REASON_KEYS = {
      disabled: 'today.reason.disabled',
      'session-query-unavailable': 'today.reason.query',
    }

    /** 四个桶：字段缺失按 0、负数按 0；一个数值字段都没有 → null（= 没数据）。 */
    function sanitizeTokenBuckets(raw) {
      if (!isObject(raw)) return null
      const buckets = {}
      let found = false
      for (const key of TOKEN_BUCKET_KEYS) {
        const value = finite(raw[key])
        if (value === null) {
          buckets[key] = 0
          continue
        }
        found = true
        buckets[key] = Math.max(0, value)
      }
      return found ? buckets : null
    }

    /** 四个桶相加；桶缺失给 null。 */
    function tokenTotal(buckets) {
      if (!isObject(buckets)) return null
      let total = 0
      for (const key of TOKEN_BUCKET_KEYS) total += finite(buckets[key]) === null ? 0 : finite(buckets[key])
      return total
    }

    /** 千分位整数；非数值给 '—'（绝不出现 NaN）。 */
    function formatTokens(value) {
      const tokens = finite(value)
      if (tokens === null) return '—'
      return Math.round(tokens).toLocaleString('en-US')
    }

    /** 一位小数、整数不带 .0：1.2 / 12。 */
    function round1(value) {
      const rounded = Math.round(value * 10) / 10
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
    }

    /** 摘要条用的紧凑写法：1.2M / 12.3K / 9,999。 */
    function formatCompactTokens(value) {
      const tokens = finite(value)
      if (tokens === null) return '—'
      const abs = Math.abs(tokens)
      if (abs >= 1e9) return round1(tokens / 1e9) + 'B'
      if (abs >= 1e6) return round1(tokens / 1e6) + 'M'
      if (abs >= 1e4) return round1(tokens / 1e3) + 'K'
      return Math.round(tokens).toLocaleString('en-US')
    }

    /** `today` 快照消毒：形状不对给 null（= Host 还没有这个字段）。 */
    function sanitizeToday(raw) {
      if (!isObject(raw)) return null
      const status = text(raw.status)
      const buckets = sanitizeTokenBuckets(raw.buckets)
      const reported = finite(raw.tokens)
      const sessions = []
      if (Array.isArray(raw.sessions)) {
        for (const item of raw.sessions) {
          if (!isObject(item)) continue
          const tokens = finite(item.tokens)
          if (tokens === null || tokens <= 0) continue
          sessions.push({
            id: text(item.id) || '',
            cwd: text(item.cwd),
            subagent: item.subagent === true,
            tokens,
          })
        }
      }
      const count = finite(raw.sessionCount)
      return {
        status: status !== null && TODAY_STATUS.includes(status) ? status : 'error',
        detail: text(raw.detail),
        day: text(raw.day),
        dayStart: finite(raw.dayStart),
        sampledAt: finite(raw.sampledAt),
        tokens: reported === null ? tokenTotal(buckets) : Math.max(0, reported),
        buckets,
        sessions,
        sessionCount: Math.max(sessions.length, count === null ? 0 : Math.max(0, count)),
        unresolved: Math.max(0, finite(raw.unresolved) === null ? 0 : finite(raw.unresolved)),
        elapsedMs: finite(raw.elapsedMs),
      }
    }

    /** 今日列的圆点：有数 = ok，没接入 = idle，读失败 = error。 */
    function todayStatusOf(today) {
      if (today === null) return 'idle'
      if (today.status === 'ok') return today.tokens !== null && today.tokens > 0 ? 'ok' : 'idle'
      return today.status === 'unavailable' ? 'idle' : 'error'
    }

    /** 今日列的值文案：`1.2M` / `0` / `—`。 */
    function todayValueText(today) {
      if (today === null || today.status !== 'ok' || today.tokens === null) return '—'
      return formatCompactTokens(today.tokens)
    }

    /** 读不出来时的一行原因（如实说明是没接入还是读失败，不假装是 0）。 */
    function todayReasonText(today, t) {
      if (today === null) return t('today.reason.pending')
      if (today.status === 'ok') return ''
      const detail = today.detail
      if (detail === null) return t('today.reason.failed')
      const key = TODAY_REASON_KEYS[detail]
      if (key !== undefined) return t(key)
      if (detail.startsWith('HTTP ')) return t('reason.http', { status: detail.slice(5) })
      return t('today.reason.raw', { detail })
    }

    /** `自 2026-09-26 00:00 起 · 3 个会话`。 */
    function todayScopeText(today, t) {
      if (today === null) return ''
      const day = today.day === null ? t('value.unknown') : today.day
      const parts = [t('today.since', { day })]
      if (today.status === 'ok' && today.sessionCount > 0) parts.push(t('today.count', { n: today.sessionCount }))
      return parts.join(' · ')
    }

    /** 明细行：合计 + 四个桶（每行带占比）。 */
    function todayRows(today, t) {
      if (today === null || today.status !== 'ok') return []
      const rows = [{ key: 'total', label: t('today.total'), value: formatTokens(today.tokens), percent: null }]
      if (today.buckets !== null && today.tokens !== null && today.tokens > 0) {
        for (const key of TOKEN_BUCKET_KEYS) {
          const value = finite(today.buckets[key])
          if (value === null || value <= 0) continue
          rows.push({
            key,
            label: t('today.bucket.' + key),
            value: formatTokens(value),
            percent: Math.round((value / today.tokens) * 100),
          })
        }
      }
      return rows
    }

    /** 按会话的几行：cwd 的末段当名字（没 cwd 就给短 id）。 */
    function todaySessionRows(today, t) {
      if (today === null || today.status !== 'ok') return []
      const rows = []
      for (const [index, session] of today.sessions.entries()) {
        rows.push({
          key: session.id === '' ? 'session-' + index : session.id,
          label: session.cwd === null ? shortId(session.id, t) : basename(session.cwd),
          value: formatTokens(session.tokens),
          note: session.subagent ? t('today.subagent') : null,
        })
      }
      return rows
    }

    /** 路径末段：`D:\work\nova-web` → `nova-web`。 */
    function basename(value) {
      const path = text(value)
      if (path === null) return ''
      const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/)
      return parts[parts.length - 1] || path
    }

    /** 会话 id 的短写法：`session-0ffe4456-…` → `0ffe4456`。 */
    function shortId(value, t) {
      const id = text(value)
      if (id === null) return t('value.unknown')
      const parts = id.split('-').filter((part) => part !== '' && part !== 'session')
      return parts.length === 0 ? id : parts[0].slice(0, 8)
    }

    /** 今日列的悬停 title：合计 / 区间 / 四个桶。 */
    function todayTooltip(today, t) {
      if (today === null) return t('today.title') + ' · ' + t('today.reason.pending')
      if (today.status !== 'ok') return t('today.title') + ' · ' + todayReasonText(today, t)
      const lines = [t('today.title') + ' ' + formatTokens(today.tokens)]
      const scope = todayScopeText(today, t)
      if (scope !== '') lines.push(scope)
      const parts = []
      if (today.buckets !== null) {
        for (const key of TOKEN_BUCKET_KEYS) {
          const value = finite(today.buckets[key])
          if (value === null || value <= 0) continue
          parts.push(t('today.bucket.' + key) + ' ' + formatTokens(value))
        }
      }
      if (parts.length > 0) lines.push(parts.join(' · '))
      return lines.join('\n')
    }

    /**
     * 统计行里那颗「额度」胶囊的读数：一屏只放一个数，全部细节留给 title / 弹层。
     * 窗口类套餐取最紧的那个窗口（已用百分比最高）；余额类给金额；
     * 缺凭据 / 登录失效 / 接口失败时给短原因（「需令牌」「需登录」「读取失败」），
     * 不再一律缩成一个 '—'（那看起来像没装好）。
     */
    function quotaPillValue(snapshot, error, t) {
      if (error !== null && error !== undefined) return t('pill.unavailable')
      if (snapshot === null) return t('pill.loading')
      const provider = primaryProvider(snapshot)
      if (provider === null) return t('pill.noProvider')
      const setup = setupStateOf(provider)
      if (setup !== 'ok') {
        if (setup === 'needs-token') return t('pill.needsToken')
        if (setup === 'needs-login') return t('pill.needsLogin')
        if (setup === 'unsupported') return t('pill.unsupported')
        if (setup === 'error') return t('pill.failed')
        return t('pill.setup')
      }
      if ((provider.kind === 'opencode-go' || provider.kind === 'command-code') && provider.windows.length > 0) {
        let worst = null
        for (const window_ of provider.windows) {
          const percent = clampPercent(window_.percent)
          if (percent === null) continue
          if (worst === null || percent > worst) worst = percent
        }
        if (worst !== null) return formatPercent(worst)
      }
      if (provider.kind === 'command-code' && provider.monthlyCredits !== null) {
        return formatAmount(provider.monthlyCredits, 'USD')
      }
      if (provider.kind === 'new-api' && provider.quota !== null) {
        const account = provider.account
        if (account !== null && account.status === 'unlimited') return t('pill.unlimited')
        if (account !== null && account.status === 'ok' && account.balance !== null) {
          return formatAmount(account.balance, account.currency)
        }
        return t('pill.unknown')
      }
      if (provider.kind === 'qianwen') {
        const plan = qianwenPlan(provider)
        if (plan !== null) return formatPercent(plan.usedPct)
        const balance = qianwenBalance(provider)
        if (balance !== null) return formatAmount(balance.amount, balance.currency)
        return t('pill.unknown')
      }
      const wallet = provider.wallets[0]
      if (wallet !== undefined) return formatDecimal(wallet.balance, wallet.currency)
      return t('pill.unknown')
    }

    // #endregion pure-logic

    const CSS = `
/* -----------------------------------------------------------------------------------
 * 观感：两侧（侧栏那几行 / 弹层）都按 DSH 设计系统来（基准：primitives 的 Menu / MenuSurface /
 * Button / StateDot / Input + ui-theme 的 token 阶梯）：
 *   · 弹层 = 原生菜单面（--dsw-menu-surface-fill + backdrop-filter + --dsw-elevation-prominent
 *     + radius-lg）；阴影不再写 rgba 兜底 —— 那颗 token 一定在，兜底值只会让浅色主题里发黑；
 *   · 悬停一律 --dsw-alias-interactive-bg-hover（bg-layer-* 在浅色主题里就是纯白，等于没反应）；
 *   · 字号只走 11/12/13/14/16/20/24 阶梯（原来的 10.5 / 11.5 / 12.5 / 22 是自造档位）；
 *   · 发丝线一律 .5px；状态点照 StateDot；每颗可点的键都有 focus-visible 环。
 * 弹层里只有两类行：数字行（右对齐、tabular-nums 对齐位数）和进度行（标签 + 重置时间
 * 一行，进度条与百分比一行）—— 「标签 56px 固定宽 + 数字和注释挤在一行」那版就是在这里散架的。
 * ---------------------------------------------------------------------------------- */
.pq-root{display:inline-flex;min-width:0;max-width:100%;font:inherit}
/* 输入框下沿统计行里的两颗胶囊：几何照这一行自带的统计胶囊（12px / 22px 高 / radius-sm / 1px 8px 内边距）。 */
.pq-dock{display:inline-flex;align-items:center;gap:12px;min-width:0;max-width:100%}
.pq-dock-pill{display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;height:22px;padding:1px 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-variant-numeric:tabular-nums;line-height:20px;white-space:nowrap;cursor:pointer;min-width:0;max-width:min(260px,calc(100vw - 24px));transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),color var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-dock-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.pq-dock-pill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.pq-dock-pill:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.pq-dock-label{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px}
.pq-dock-value{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:20px;font-variant-numeric:tabular-nums}
.pq-dock-pill[data-status=warn] .pq-dock-value{color:var(--dsw-alias-state-warn-primary)}
.pq-dock-pill[data-status=error] .pq-dock-value{color:var(--dsw-alias-state-error-primary)}
.pq-dock-pill[data-status=idle] .pq-dock-value{color:var(--dsw-alias-label-tertiary)}
/* 状态点：StateDot（10px 槽位、currentColor 画 6px 芯）—— 额度卡与弹层头还在用。 */
.pq-dot{position:relative;display:inline-block;flex:none;width:10px;height:10px;color:var(--dsw-alias-state-idle-primary)}
.pq-dot::after{content:'';position:absolute;inset:20%;border-radius:50%;background:currentColor}
.pq-dot[data-status=idle]{color:var(--dsw-alias-state-idle-primary)}
.pq-dot[data-status=ok]{color:var(--dsw-alias-state-success-primary)}
.pq-dot[data-status=warn]{color:var(--dsw-alias-state-warn-primary)}
.pq-dot[data-status=error]{color:var(--dsw-alias-state-error-primary)}
.pq-today-total{color:var(--dsw-alias-label-primary);font-size:20px;font-weight:500;line-height:28px;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.pq-caret{margin-left:auto;flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}

/* 弹层：原生菜单面（半透明材质 + 背景模糊 + prominent 阴影 + lg 圆角）。
   竖向节奏统一交给 gap（9px）——整块整块地掉，不在每块上再写一遍 margin。 */
.pq-popover{position:fixed;z-index:1100;box-sizing:border-box;width:min(400px,calc(100vw - 24px));display:flex;flex-direction:column;gap:9px;padding:12px 14px;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);font-size:12px;line-height:18px;overflow:auto;overscroll-behavior:contain;max-height:70vh;animation:pq-in var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
@keyframes pq-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.pq-popover{animation:none}}
.pq-panel-head{display:flex;align-items:center;gap:8px;padding:0 0 10px;border-bottom:.5px solid var(--dsw-alias-border-l1)}
.pq-title{flex:none;font-size:13px;font-weight:500;letter-spacing:.01em;line-height:20px}
.pq-head-note{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.pq-spacer{margin-left:auto}
/* 动作键：Button.sm（28px / radius-sm / outline）；主行动（保存）走 primary 填充。 */
.pq-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;text-decoration:none;transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pq-btn:active{background:var(--dsw-alias-interactive-bg-active)}
.pq-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.pq-btn:disabled{opacity:.4;cursor:not-allowed}
.pq-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-weight:500}
.pq-btn-primary:hover{background:var(--dsw-alias-button-primary-hover)}
/* 图标键：28px 方形（原生 .close / .iconButton 同档），只有悬停才显形（刷新这类高频小动作不该抢标题的视线）。 */
.pq-icon-btn{display:grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-caption);cursor:pointer;transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out),color var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
.pq-icon-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.pq-icon-btn svg{display:block}

/* 卡：一张 provider 一块面（layer-1 压在弹层材质上），只在读失败时留一圈红细线。 */
.pq-cards{display:flex;flex-direction:column;gap:8px}
/* 「其他套餐 · N」折叠行：幽灵键（无边框、radius-sm），与摘要条同一套悬停/焦点规则；展开时 aria-expanded=true 留底色。 */
.pq-fold{display:flex;align-items:center;gap:7px;box-sizing:border-box;width:100%;min-height:28px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;text-align:left;cursor:pointer;transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-fold:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pq-fold[aria-expanded=true]{color:var(--dsw-alias-label-primary)}
.pq-fold:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}
.pq-fold-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 字母标题：与段标题同档（11px / 三级标签色）+ 一条延伸细线，把每个字母组分开。 */
.pq-group-letter{display:flex;align-items:center;gap:8px;margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;letter-spacing:.06em}
.pq-group-letter::after{content:'';flex:1;height:1px;background:var(--dsw-alias-border-l1)}
.pq-card{display:flex;flex-direction:column;gap:9px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.pq-card[data-status=ok]{border-color:var(--dsw-alias-border-l1)}
.pq-card[data-status=error]{border-color:var(--dsw-alias-state-error-primary)}
.pq-card[data-status=unconfigured]{border-color:var(--dsw-alias-border-l2)}
.pq-card-head{display:flex;align-items:center;gap:7px;min-width:0}
.pq-card-title{flex:none;font-size:13px;font-weight:500;letter-spacing:.01em;line-height:20px}
.pq-card-sub{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.pq-card-status{margin-left:auto}
.pq-tags{display:flex;align-items:center;gap:6px;flex:none}
/* 徽标与状态胶囊：都照 primitives 的 Tag —— 胶囊几何固定（999px + 11/17），只有配色变。 */
.pq-inuse{padding:1px 8px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;font-weight:500;white-space:nowrap}
/* 「正常」不再占一行字：绿灯就是正常；不正常的才配一枚描边小胶囊。 */
.pq-pill{padding:1px 8px;border:.5px solid var(--dsw-alias-border-l4);border-radius:999px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;font-weight:500;white-space:nowrap}
.pq-pill[data-tone=warn]{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}
.pq-pill[data-tone=error]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
/* 一行两列：左边标签，右边数字。进度行多两格 —— 第 1 行「标签 + 重置时间」，第 2 行「进度条 + 百分比」。 */
.pq-rows{display:flex;flex-direction:column;gap:8px;min-width:0}
.pq-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:10px;row-gap:6px;min-width:0}
.pq-row-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.pq-row-value{justify-self:end;color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px;white-space:nowrap;font-variant-numeric:tabular-nums}
.pq-bar-line .pq-row-value{flex:none}
.pq-row[data-hero=true] .pq-row-value{font-size:16px;line-height:24px;letter-spacing:-.01em}
.pq-row-note{justify-self:end;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
/* 数字行的附注：另起一行，横跨两列，不跟数字抢那一格。 */
.pq-row-sub{grid-column:1/-1;justify-self:start;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
/* 今日明细行的标签比窗口名长（「未缓存输入」），别按 56px 裁掉。 */
.pq-today-label{width:auto;min-width:0}
/* 同名会话的区分符（短 id）：跟在名字后面，别跟名字抢粗细。 */
.pq-row-sid{color:var(--dsw-alias-label-tertiary);font-weight:400;font-variant-numeric:tabular-nums}
.pq-bar-line{grid-column:1/-1;display:flex;align-items:center;gap:10px;min-width:0}
.pq-bar{position:relative;flex:1;min-width:0;height:5px;border-radius:999px;background:var(--dsw-alias-bg-skeleton);overflow:hidden}
.pq-bar-fill{display:block;height:100%;border-radius:999px;background:var(--dsw-alias-brand-primary);transition:width var(--ds-transition-duration) var(--ds-ease-in-out)}
.pq-bar-fill[data-level=ok]{background:var(--dsw-alias-state-success-primary)}
.pq-bar-fill[data-level=warn]{background:var(--dsw-alias-state-warn-primary)}
.pq-bar-fill[data-level=high]{background:var(--dsw-alias-state-error-primary)}
/* 页脚：一整块（一条细线在上），里面几行小字 —— 「当前使用」+ 更新时间 + 数据来源。 */
.pq-foot{display:flex;flex-direction:column;gap:5px;padding-top:9px;border-top:.5px solid var(--dsw-alias-border-l1)}
.pq-src{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.pq-now{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-primary);font-size:12px;font-weight:500;line-height:18px}
.pq-now-model{color:var(--dsw-alias-label-secondary);font-weight:400}
/* 段标题：一行小字 + 一条延伸的细线，把「四个桶」和「按会话」两段分开。 */
.pq-section{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;letter-spacing:.06em}
.pq-section::after{content:'';flex:1;height:1px;background:var(--dsw-alias-border-l1)}
/* 构成条：四个桶按占比拼一条，段与段之间留 2px 缝，靠同一颗 token 的透明度分深浅。 */
.pq-stack{display:flex;gap:2px;width:100%;height:6px;border-radius:999px;overflow:hidden;background:var(--dsw-alias-bg-skeleton)}
.pq-stack-seg{height:100%;background:var(--dsw-alias-brand-primary);opacity:.95}
.pq-stack-seg:nth-child(2){opacity:.62}
.pq-stack-seg:nth-child(3){opacity:.38}
.pq-stack-seg:nth-child(4){opacity:.2}
.pq-hero{display:flex;flex-direction:column;gap:2px}
.pq-hero-cap{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px}
.pq-row[data-kind=bucket]{grid-template-columns:10px minmax(0,1fr) auto 42px;column-gap:8px}
.pq-row[data-kind=session]{grid-template-columns:minmax(0,1fr) auto auto}
.pq-swatch{width:8px;height:8px;border-radius:2px;background:var(--dsw-alias-brand-primary);opacity:.95}
.pq-swatch[data-slot='2']{opacity:.62}
.pq-swatch[data-slot='3']{opacity:.38}
.pq-swatch[data-slot='4']{opacity:.2}
.pq-pct{justify-self:end;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px;font-variant-numeric:tabular-nums}
/* 提示块与表单：都压在卡面上的一层「模块面」（bg-module-platform），配 .5px 发丝线。 */
.pq-callout{padding:7px 10px;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.pq-callout[data-tone=error]{border-left:2px solid var(--dsw-alias-state-error-primary)}
.pq-callout[data-tone=warn]{border-left:2px solid var(--dsw-alias-state-warn-primary)}
.pq-empty{padding:12px;border:.5px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.pq-foot-row{display:flex;align-items:center;gap:10px;min-width:0}
.pq-foot-row .pq-src{flex:1;min-width:0}
.pq-foot-row .pq-btn{flex:none}
.pq-card-cta{align-self:flex-start}

/* -----------------------------------------------------------------------------------
 * 设置页（settings.section 的根级一节）：沿用自定义设置节的整页壳，640px 内容宽。
 * 结构与层级：页标题（16/24）→ 分区标题 + 状态计数 → 一张「列表卡」；
 * 偏好与凭据都是同一张圆角卡里的行，卡内分区用发丝线，不再给每个字段套一层框。
 * 控件走设置页原生档（34px 字段 / 32px 按钮 / 13px 字）；弹层仍是紧凑档。
 * ---------------------------------------------------------------------------------- */
.pq-set{display:flex;flex-direction:column;gap:22px;box-sizing:border-box;padding:4px 0 28px;max-width:640px;color:var(--dsw-alias-label-primary)}
.pq-set-head{display:flex;flex-direction:column;gap:2px;min-width:0}
.pq-set-title{margin:0;font-size:16px;font-weight:500;line-height:24px;letter-spacing:0}
.pq-set-desc{margin:2px 0 0;font-size:13px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.pq-set-section{display:flex;flex-direction:column;gap:10px;min-width:0}
.pq-set-section-head{display:flex;align-items:center;gap:10px;min-width:0;min-height:32px}
.pq-set-section-title{flex:none;font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}
.pq-set-count{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.pq-set-section-tools{display:flex;align-items:center;gap:8px;margin-left:auto;flex:none}
.pq-set-card{box-sizing:border-box;min-width:0;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.pq-set-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:20px;row-gap:8px;padding:14px 16px}
.pq-set-row + .pq-set-row{border-top:.5px solid var(--dsw-alias-border-l1)}
.pq-set-row-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.pq-set-row-label{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}
.pq-set-row-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.pq-set-control{display:flex;align-items:center;gap:8px;min-width:0}
.pq-set-select{box-sizing:border-box;height:34px;min-width:168px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px}
.pq-set-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-business-primary)}
.pq-set-select:disabled{opacity:.4;cursor:not-allowed}
.pq-set-select option{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.pq-set-switch{position:relative;box-sizing:border-box;width:36px;height:20px;flex:none;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer;transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-set-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.pq-set-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.pq-set-switch:disabled{opacity:.4;cursor:not-allowed}
.pq-set-switch::after{content:'';display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground);transition:transform var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-set-switch[aria-checked=true]::after{transform:translateX(16px)}
/* 设置页动作键：原生一档（32px / radius-md / 13px），与 plugin-manager 的 addButton 同几何。 */
.pq-set-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:32px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;white-space:nowrap;cursor:pointer;text-decoration:none;transition:background var(--ds-transition-duration-fast) var(--ds-ease-in-out)}
.pq-set-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pq-set-btn:active{background:var(--dsw-alias-interactive-bg-active)}
.pq-set-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.pq-set-btn:disabled{opacity:.4;cursor:not-allowed}
.pq-set-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-weight:500}
.pq-set-btn-primary:hover{background:var(--dsw-alias-button-primary-hover)}
.pq-set-btn-quiet{border-color:transparent;padding:0 8px;color:var(--dsw-alias-label-secondary)}
.pq-set-btn-danger{color:var(--dsw-alias-state-error-primary)}
.pq-set-btn-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.pq-set-provider{display:flex;flex-direction:column;gap:10px;padding:14px 16px}
.pq-set-provider-head{display:flex;align-items:center;gap:10px;min-width:0}
.pq-set-provider-main{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.pq-set-provider-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-size:14px;font-weight:500;line-height:22px}
.pq-set-provider-sub{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.pq-set-pill{flex:none;padding:1px 8px;border:.5px solid var(--dsw-alias-border-l4);border-radius:999px;color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:500;line-height:17px;white-space:nowrap}
.pq-set-pill[data-tone=ok]{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary)}
.pq-set-pill[data-tone=warn]{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary)}
.pq-set-pill[data-tone=error]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.pq-set-form{display:flex;flex-direction:column;gap:8px;min-width:0}
.pq-set-form-hint{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.pq-set-form-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.pq-set-input{box-sizing:border-box;flex:1 1 220px;min-width:0;height:34px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px}
.pq-set-input::placeholder{color:var(--dsw-alias-label-tertiary)}
.pq-set-input:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-business-primary)}
.pq-set-input:disabled{opacity:.4;cursor:not-allowed}
.pq-set-auth{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.pq-set-auth-note{min-width:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.pq-set-auth-state{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-state-success-primary);font-size:12px;line-height:18px}
.pq-set-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}
.pq-set-ok{color:var(--dsw-alias-state-success-primary);font-size:12px;line-height:18px}
.pq-set-wait{color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.pq-set-url{word-break:break-all;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;user-select:all}
.pq-set-loading,.pq-set-empty{display:flex;flex-direction:column;gap:4px;padding:18px 16px}
.pq-set-loading{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:20px}
.pq-set-empty-title{color:var(--dsw-alias-label-secondary);font-size:13px;font-weight:500;line-height:20px}
.pq-set-empty-desc{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.pq-set-empty .pq-set-btn{align-self:flex-start;margin-top:6px}
.pq-set-list{display:flex;flex-direction:column;gap:10px;min-width:0}
.pq-set-metrics{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:9px 10px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);min-width:0}
.pq-set-metric{display:inline-flex;align-items:baseline;gap:6px;min-width:0}
.pq-set-metric-label{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:17px}
.pq-set-metric-value{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px;font-variant-numeric:tabular-nums}
.pq-set-privacy{display:flex;flex-direction:column;gap:2px;padding:0 2px}
.pq-set-privacy-title{color:var(--dsw-alias-label-secondary);font-size:13px;font-weight:500;line-height:20px}
.pq-set-privacy-desc{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.pq-set-btn svg{display:block;flex:none}
@media (max-width:520px){
  .pq-set-row{grid-template-columns:minmax(0,1fr);align-items:start}
  .pq-set-control{justify-content:flex-start}
  .pq-set-select{width:100%;min-width:0}
  .pq-set-section-head{flex-wrap:wrap}
  .pq-set-section-tools{margin-left:0}
}
`

    /**
     * 刷新键的图标（24 网格的环形箭头）：描边走 currentColor，颜色与悬停由 CSS 决定，
     * 不在 JS 里写死任何颜色。
     */
    const REFRESH_ICON = h(
      'svg',
      {
        viewBox: '0 0 24 24',
        width: 13,
        height: 13,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('polyline', { key: 'head', points: '23 4 23 10 17 10' }),
      h('path', { key: 'ring', d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }),
    )

    /** 定时重绘（倒计时用）。 */
    function useNow(intervalMs) {
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), intervalMs)
        return () => clearInterval(id)
      }, [intervalMs])
      return now
    }

    /**
     * 「个人访问令牌」输入框：账号数据读不出来时给用户一个自己填的地方。
     * 粘一次 PAT → POST 给 Host（Host 用凭据服务存进凭据文档）→ 重拉快照。
     * 令牌只出现在这一条请求里：不落地到界面，保存成功后立刻清空输入框。
     */
    function ConsoleTokenForm(props) {
      const t = props.t
      const provider = props.provider
      const [value, setValue] = React.useState('')
      const [editing, setEditing] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [saved, setSaved] = React.useState(false)
      const [confirmClear, setConfirmClear] = React.useState(false)
      const writable = accountWritable(provider)
      const readable = accountReadable(provider)
      const account = provider.account
      const configured = account !== null && account.configured === true
      const source = account !== null && account.source !== null ? account.source : ''
      const sourceText = source === '' ? t('settings.environment') : source

      const submit = (token) => {
        if (busy || !writable) return
        setBusy(true)
        setError(null)
        setSaved(false)
        Promise.resolve()
          .then(async () => {
            if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
            const response = await fetch(TOKEN_ENDPOINT, {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify(tokenPayload(provider, token)),
            })
            let body = null
            try {
              body = await response.json()
            } catch {
              body = null
            }
            if (response.ok === true && body !== null && body.ok === true) {
              setValue('')
              setEditing(false)
              setConfirmClear(false)
              setSaved(true)
              props.onSaved()
              return
            }
            const detail = body !== null && typeof body.detail === 'string' && body.detail !== ''
              ? body.detail
              : body !== null && typeof body.error === 'string' ? body.error : 'HTTP ' + response.status
            throw new Error(detail)
          })
          .catch((cause) => {
            setError(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
          })
          .finally(() => setBusy(false))
      }

      const messages = [
        error === null ? null : h('div', { className: 'pq-set-error', key: 'error' }, t('form.failed', { detail: error })),
        saved ? h('div', { className: 'pq-set-ok', key: 'saved' }, t('form.saved')) : null,
      ]

      if (readable && !editing) {
        const manage = confirmClear
          ? [
              h('span', { className: 'pq-set-auth-note', key: 'confirm' }, t('settings.clearConfirm')),
              h('button', {
                type: 'button',
                className: 'pq-set-btn pq-set-btn-danger',
                disabled: busy,
                key: 'clear',
                onClick: () => submit(''),
              }, busy ? t('form.saving') : t('settings.confirmClear')),
              h('button', {
                type: 'button',
                className: 'pq-set-btn pq-set-btn-quiet',
                disabled: busy,
                key: 'cancel',
                onClick: () => setConfirmClear(false),
              }, t('settings.cancel')),
            ]
          : [
              h('button', {
                type: 'button',
                className: 'pq-set-btn pq-set-btn-quiet',
                key: 'change',
                disabled: busy,
                onClick: () => {
                  setEditing(true)
                  setSaved(false)
                  setError(null)
                },
              }, t('settings.changeToken')),
              h('button', {
                type: 'button',
                className: 'pq-set-btn pq-set-btn-quiet pq-set-btn-danger',
                key: 'clear',
                disabled: busy,
                onClick: () => {
                  setConfirmClear(true)
                  setSaved(false)
                },
              }, t('settings.clearToken')),
            ]
        return h(
          'div',
          { className: 'pq-set-form' },
          h(
            'div',
            { className: 'pq-set-auth' },
            h('span', { className: 'pq-set-auth-state' }, t('settings.tokenConnected')),
            writable
              ? manage
              : h('span', { className: 'pq-set-auth-note' }, t('settings.tokenReadOnly', { source: sourceText })),
          ),
          ...messages,
        )
      }

      if (!writable) {
        return h(
          'div',
          { className: 'pq-set-form' },
          h('div', { className: 'pq-set-auth-note' }, t('settings.tokenReadOnly', { source: sourceText })),
          ...messages,
        )
      }

      return h(
        'div',
        { className: 'pq-set-form' },
        h('div', { className: 'pq-set-form-hint' }, readable ? t('settings.tokenReplace') : t('settings.tokenHelp')),
        h(
          'div',
          { className: 'pq-set-form-row' },
          h('input', {
            className: 'pq-set-input',
            type: 'password',
            value,
            placeholder: t('form.placeholder'),
            'aria-label': t('form.placeholder'),
            autoComplete: 'off',
            spellCheck: false,
            disabled: busy,
            onChange: (event) => setValue(event !== null && event !== undefined && event.target !== null && event.target !== undefined ? event.target.value : ''),
            onKeyDown: (event) => {
              if (event !== null && event !== undefined && event.key === 'Enter') submit(value)
            },
          }),
          h('button', {
            type: 'button',
            className: 'pq-set-btn pq-set-btn-primary pq-form-save',
            disabled: busy || value.trim() === '',
            onClick: () => submit(value),
          }, busy ? t('form.saving') : t('form.save')),
          readable
            ? h('button', {
                type: 'button',
                className: 'pq-set-btn pq-set-btn-quiet',
                disabled: busy,
                onClick: () => {
                  setEditing(false)
                  setValue('')
                  setError(null)
                },
              }, t('settings.cancel'))
            : null,
        ),
        ...messages,
      )
    }

    /**
     * 设置页里的千问登录：设备码授权（官方 CLI 用的同一套流程）。
     * 点一下 → Host 去拿授权链接 → 把链接交给用户（能开新窗口就顺手开一个）→ 按服务端给的
     * interval 问 Host「授权完了没」→ 成功后 Host 已经把凭据写进凭据存储，这里重拉快照。
     * 设备码与登录态全程在 Host 侧，这个组件只拿得到链接、状态与账号名。
     */
    function QianwenLoginForm(props) {
      const t = props.t
      const provider = props.provider
      const [phase, setPhase] = React.useState('idle')
      const [link, setLink] = React.useState(null)
      const [detail, setDetail] = React.useState(null)
      const [note, setNote] = React.useState(null)
      const timerRef = React.useRef(null)
      const deadlineRef = React.useRef(0)
      const errorCountRef = React.useRef(0)

      const stop = () => {
        if (timerRef.current !== null) {
          clearInterval(timerRef.current)
          timerRef.current = null
        }
      }
      React.useEffect(() => stop, [])

      const post = (url) => {
        if (typeof fetch !== 'function') return Promise.reject(new Error('fetch-unavailable'))
        return fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(qianwenLoginPayload(provider)),
        }).then((response) => Promise.resolve()
          .then(() => response.json())
          .catch(() => null)
          .then((body) => ({ response, body })))
      }

      const fail = (reason) => {
        stop()
        setPhase('failed')
        setDetail(reason)
      }

      const tick = () => {
        if (Date.now() > deadlineRef.current) {
          stop()
          setPhase('failed')
          setNote('expired')
          return
        }
        post(QIANWEN_LOGIN_POLL_ENDPOINT)
          .then(({ response, body }) => {
            const status = body !== null && typeof body === 'object' && typeof body.status === 'string' ? body.status : null
            if (response.ok === true && status === 'ok') {
              stop()
              setPhase('done')
              props.onSaved()
              return
            }
            if (status === 'expired' || status === 'expired_token' || status === 'denied' || status === 'access_denied') {
              stop()
              setPhase('failed')
              setNote(status === 'denied' || status === 'access_denied' ? 'denied' : 'expired')
              return
            }
            // 网络/宿主抖动：连错三次才放弃，免得一次抖动就把用户赶回起点。
            if (status === 'error' || response.ok !== true) {
              errorCountRef.current += 1
              if (errorCountRef.current >= 3) {
                const reason = body !== null && typeof body.detail === 'string' ? body.detail : 'HTTP ' + response.status
                fail(reason)
              }
            }
          })
          .catch((cause) => {
            errorCountRef.current += 1
            if (errorCountRef.current >= 3) fail(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
          })
      }

      const start = () => {
        if (phase === 'starting' || phase === 'waiting') return
        setPhase('starting')
        setDetail(null)
        setNote(null)
        post(QIANWEN_LOGIN_ENDPOINT)
          .then(({ response, body }) => {
            const url = body !== null && typeof body === 'object' && typeof body.verificationUrl === 'string' ? body.verificationUrl : null
            if (response.ok !== true || url === null) {
              const reason = body !== null && typeof body === 'object' && typeof body.detail === 'string'
                ? body.detail
                : body !== null && typeof body === 'object' && typeof body.error === 'string' ? body.error : 'HTTP ' + response.status
              throw new Error(reason)
            }
            const expiresIn = finite(body.expiresIn)
            const interval = finite(body.interval)
            deadlineRef.current = Date.now() + (expiresIn === null ? 300 : expiresIn) * 1000
            errorCountRef.current = 0
            setLink(url)
            setPhase('waiting')
            // 顺手开一个新窗口；被弹窗拦截也不影响——卡片里有可点的链接与完整地址。
            try {
              if (typeof window !== 'undefined' && typeof window.open === 'function') window.open(url, '_blank', 'noopener')
            } catch {
              // 打不开就算了，链接还在。
            }
            const every = Math.min(QIANWEN_POLL_MAX_MS, Math.max(QIANWEN_POLL_MIN_MS, (interval === null ? QIANWEN_POLL_FALLBACK_MS / 1000 : interval) * 1000))
            timerRef.current = setInterval(tick, every)
          })
          .catch((cause) => {
            setPhase('failed')
            setDetail(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
          })
      }

      const qianwen = provider.qianwen
      const connected = qianwen !== null && qianwen.status === 'ok'
      const writable = qianwen === null || qianwen.writable !== false
      const source = qianwen !== null && qianwen.source !== null ? qianwen.source : ''
      const sourceText = source === '' ? t('settings.environment') : source
      if (phase === 'idle' && connected) {
        return h(
          'div',
          { className: 'pq-set-form' },
          h(
            'div',
            { className: 'pq-set-auth' },
            h('span', { className: 'pq-set-auth-state' }, t('settings.qianwenConnected')),
            writable
              ? h('button', {
                  type: 'button',
                  className: 'pq-set-btn pq-set-btn-quiet pq-qw-login',
                  onClick: start,
                }, t('settings.relogin'))
              : h('span', { className: 'pq-set-auth-note' }, t('settings.qianwenReadOnly', { source: sourceText })),
          ),
        )
      }
      if (!writable) {
        return h(
          'div',
          { className: 'pq-set-form' },
          h('div', { className: 'pq-set-auth-note' }, t('settings.qianwenReadOnly', { source: sourceText })),
        )
      }

      const children = [
        h('div', { className: 'pq-set-form-hint', key: 'hint' }, t('settings.qianwenHelp')),
      ]
      if (phase === 'waiting') {
        children.push(h('div', { className: 'pq-set-wait', key: 'wait' }, t('qianwen.waiting')))
        children.push(h(
          'div',
          { className: 'pq-set-form-row', key: 'open-row' },
          h('a', {
            className: 'pq-set-btn pq-set-qw-open',
            href: link === null ? '#' : link,
            target: '_blank',
            rel: 'noreferrer noopener',
          }, t('qianwen.openLink')),
          h('button', {
            type: 'button',
            className: 'pq-set-btn pq-set-btn-quiet pq-qw-cancel',
            onClick: () => {
              stop()
              setPhase('idle')
            },
          }, t('qianwen.cancel')),
        ))
        children.push(link === null ? null : h('div', { className: 'pq-set-url', key: 'url' }, link))
        children.push(h('div', { className: 'pq-set-wait', key: 'polling' }, t('qianwen.polling')))
      } else if (phase === 'done') {
        children.push(h('div', { className: 'pq-set-ok', key: 'done' }, t('qianwen.done')))
      } else {
        children.push(h(
          'div',
          { className: 'pq-set-form-row', key: 'row' },
          h('button', {
            type: 'button',
            className: 'pq-set-btn pq-set-btn-primary pq-qw-login',
            disabled: phase === 'starting',
            onClick: start,
          }, phase === 'starting' ? t('qianwen.starting') : t('qianwen.login')),
        ))
        if (note === 'expired') children.push(h('div', { className: 'pq-set-error', key: 'expired' }, t('qianwen.linkExpired')))
        if (note === 'denied') children.push(h('div', { className: 'pq-set-error', key: 'denied' }, t('qianwen.denied')))
        if (detail !== null) children.push(h('div', { className: 'pq-set-error', key: 'failed' }, t('qianwen.failed', { detail })))
      }
      return h('div', { className: 'pq-set-form pq-qw-form' }, ...children)
    }

    /**
     * 左栏底部的额度条。根作用域 slot，只放套餐数据，不碰会话投影。
     * 渲染永远不抛：所有数据先过 sanitizeSnapshot。
     */
    function PlanQuotaDock(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      // 标准 kit 里的全局 useSessions：根作用域唯一能看到「当前会话」的入口。
      // 它按会话列表快照订阅，投影帧一到就重渲染——换模型/换会话是实时的，不用发请求也不用等事件。
      // 席位缺失（老 DSH、非标准渲染环境）换成不调 hook 的替身，hook 调用顺序保持稳定。
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : useNoSessionList
      const liveProvider = useSessions(selectLiveProvider)
      const liveModel = useSessions(selectLiveModel)
      const liveSelection = React.useMemo(
        () => (liveProvider === null || liveModel === null ? null : { provider: liveProvider, model: liveModel }),
        [liveProvider, liveModel],
      )
      // 用户偏好（显示今日 / 自动刷新间隔）：只活在浏览器本地，设置页与这条统计行共享同一个 store。
      const prefs = React.useSyncExternalStore(prefsStore.subscribe, prefsStore.getSnapshot, prefsStore.getSnapshot)
      const [snapshot, setSnapshot] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [open, setOpen] = React.useState(false)
      const [anchor, setAnchor] = React.useState(null)
      // reload.force = true 才穿透 Host 缓存重探上游（定时轮询 / 手动刷新）；
      // 事件触发的重拉只取缓存快照 + 新采的 selection，代价就是一次本地 GET。
      const [reload, setReload] = React.useState({ key: 0, force: false })
      const now = useNow(COUNTDOWN_INTERVAL_MS)
      // 「其他套餐」分组是否展开：默认折叠（每次打开额度弹层都从折叠开始，见下面的打开入口）。
      // 放在 useNow 之后：useNow 自己也是一个 useState，测试的 hook 状态队列按调用顺序取值，
      // 新状态必须排在它后面，否则会把 now 的那个槽位挤掉。
      const [groupOpen, setGroupOpen] = React.useState(false)
      const rootRef = React.useRef(null)
      // 弹层可能被 portal 到框架浮层里（不再在 root 的子树里），点外部要同时认这两块。
      const panelRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      // 今日 Token 那一列的锚点（两列各有自己的按钮，弹层挂在被点开的那一个上）。
      const todayRef = React.useRef(null)
      // `open` 记的是「哪一列开着」：null = 都收起。老写法传 true 也认（当成额度那一列）。
      // 设置里关掉今日胶囊时，即使之前正开着今日弹层也立刻收起。
      const panel = open === 'today' ? (prefs.showToday ? 'today' : null) : open ? 'quota' : null
      // 展示用的快照：实时选择盖在 Host 快照的 selection 上。换模型/换会话时这里跟着变，
      // 而 snapshot 本身（上游探测结果）不用重拉。
      const view = React.useMemo(() => withSelection(snapshot, liveSelection), [snapshot, liveSelection])

      const hostRefreshSeconds = snapshot === null ? DEFAULT_REFRESH_SECONDS : snapshot.refreshSeconds
      const refreshSeconds = prefs.refreshSeconds === null ? hostRefreshSeconds : prefs.refreshSeconds
      const revalidate = React.useCallback((force) => {
        setReload((prev) => ({ key: prev.key + 1, force }))
      }, [])

      React.useEffect(() => {
        let cancelled = false
        let controller = null
        const url = ENDPOINT + (reload.force ? '?refresh=1' : '')
        try {
          if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
          controller = typeof AbortController === 'function' ? new AbortController() : null
          fetch(url, { headers: { accept: 'application/json' }, signal: controller === null ? undefined : controller.signal })
            .then((response) => {
              if (response === null || response === undefined || response.ok !== true) {
                throw new Error('HTTP ' + (response === null || response === undefined ? '?' : response.status))
              }
              return response.json()
            })
            .then((body) => {
              if (cancelled) return
              setSnapshot(sanitizeSnapshot(body))
              setError(null)
            })
            .catch((cause) => {
              if (cancelled) return
              setError(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
            })
        } catch (cause) {
          setError(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
        }
        return () => {
          cancelled = true
          if (controller !== null) controller.abort()
        }
      }, [reload])

      React.useEffect(() => {
        const every = Math.max(MIN_REFRESH_SECONDS, refreshSeconds) * 1000
        const id = setInterval(() => revalidate(true), every)
        return () => clearInterval(id)
      }, [refreshSeconds, revalidate])

      // 换模型会写 profile 配置 → 转发过来的 settings/document-updated。
      // 收到就重拉一次快照，好让「在用的那家」立刻换到第一位，不用等 5 分钟轮询。
      // 订阅失败只当没有这条路，绝不让组件抛（抛一次 slot 条目就 abdicate 了）。
      React.useEffect(() => {
        const host = props.host
        const remote = isObject(host) ? host.remote : null
        if (!isObject(remote) || typeof remote.$on !== 'function') return undefined
        let timer = null
        let dispose = null
        try {
          dispose = remote.$on('settings/document-updated', () => {
            if (timer !== null) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = null
              revalidate(false)
            }, SELECTION_REFRESH_DEBOUNCE_MS)
          })
        } catch {
          return undefined
        }
        return () => {
          if (timer !== null) clearTimeout(timer)
          if (typeof dispose === 'function') dispose()
        }
      }, [props.host, revalidate])

      React.useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          const root = rootRef.current
          const panelNode = panelRef.current
          const insideRoot = root !== null && root !== undefined && root.contains(event.target)
          const insidePanel = panelNode !== null && panelNode !== undefined && panelNode.contains(event.target)
          if (!insideRoot && !insidePanel) setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      React.useEffect(() => {
        if (!open) return undefined
        // 照官方统计弹层（ui-chat 的 useStatDialog / useAnchoredPosition）那一套定位：
        // 贴在触发器**上方**（side top）、左边缘对齐（align start）、与触发器的间距 8px、
        // 视口四边留 12px；面板真实尺寸量到之后再夹取，量到之前 hidden，避免先闪一下错位置。
        const place = () => {
          const element = panel === 'today' ? todayRef.current : triggerRef.current
          if (element === null || element === undefined) return
          const rect = element.getBoundingClientRect()
          const box = panelRef.current
          const width = box === null || box === undefined || box.offsetWidth === 0 ? POPOVER_WIDTH : box.offsetWidth
          const height = box === null || box === undefined ? 0 : box.offsetHeight
          const viewportWidth = finite(window.innerWidth)
          const viewportHeight = finite(window.innerHeight)
          let left = rect.left
          let top = rect.top - POPOVER_GAP - height
          if (width > 0 && viewportWidth !== null) {
            left = Math.min(Math.max(left, POPOVER_MARGIN), viewportWidth - width - POPOVER_MARGIN)
          }
          if (height > 0 && viewportHeight !== null) {
            top = Math.min(Math.max(top, POPOVER_MARGIN), viewportHeight - height - POPOVER_MARGIN)
          }
          setAnchor({ left: Math.round(left), top: Math.round(top) })
        }
        place()
        window.addEventListener('resize', place)
        window.addEventListener('scroll', place, true)
        let observer = null
        if (typeof ResizeObserver !== 'undefined' && panelRef.current !== null) {
          try {
            observer = new ResizeObserver(place)
            observer.observe(panelRef.current)
          } catch {
            observer = null
          }
        }
        return () => {
          window.removeEventListener('resize', place)
          window.removeEventListener('scroll', place, true)
          if (observer !== null) {
            try {
              observer.disconnect()
            } catch {
              /* 已经断开 */
            }
          }
        }
      }, [open, panel])

      const status = statusOfSnapshot(view, error)
      const summary = stripText(view, error, t)
      const quotaValue = quotaPillValue(view, error, t)
      const tooltip = tooltipText(view, error, t, now)
      const providers = orderProviders(view)
      const selected = findSelectedProvider(providers, view === null ? null : view.selection)
      const settingsNav = settingsNavigationOf(props.host)
      const canOpenSettings = settingsNav !== null
      const openSettings = () => {
        if (settingsNav === null) return
        try {
          setOpen(false)
          settingsNav.open({ section: SETTINGS_SECTION_ID })
        } catch {
          // 宿主没有设置导航（旧版本）就不跳，不是渲染期错误。
        }
      }

      /** 状态点；key 只用于数组里的位置。 */
      const dot = (state, key) => h('span', { className: 'pq-dot', 'data-status': state, key })

      /** 刷新键：圆形图标键，标题与无障碍名都是「刷新」，不再占一行文字。 */
      const refresh = (key) =>
        h(
          'button',
          {
            type: 'button',
            key,
            className: 'pq-btn pq-icon-btn',
            title: t('panel.refresh'),
            'aria-label': t('panel.refresh'),
            onClick: () => revalidate(true),
          },
          REFRESH_ICON,
        )

      /**
       * 明细行：两列网格（左标签 / 右数字）。进度行多两格 —— 第 1 行「标签 + 重置时间」、
       * 第 2 行「进度条 + 百分比」；格子顺序固定：进度行没有重置时间也要占住那一格，
       * 否则进度条会滑进数字列（网格是按顺序填格子的）。数字行的附注（「已用 16% · 本周期到…」）
       * 挪到数字下面单独一行 —— 挤在同一行会把标签压没。
       */
      const row = (item, hero) => {
        const progress = item.percent !== undefined
        const note = item.note === null || item.note === undefined ? null : item.note
        return h(
          'div',
          { className: 'pq-row', key: item.key, 'data-hero': hero === true },
          item.label === null ? null : h('span', { className: 'pq-row-label' }, item.label),
          progress ? h('span', { className: 'pq-row-note' }, note === null ? '' : note) : null,
          // 进度条与百分比同排（横跨两列）：进度条能占满整行，百分比仍贴着右边与上面那行对齐。
          progress
            ? h(
                'span',
                { className: 'pq-bar-line' },
                h(
                  'span',
                  { className: 'pq-bar' },
                  h('span', {
                    className: 'pq-bar-fill',
                    'data-level': item.level,
                    style: { width: formatPercent(item.percent) },
                  }),
                ),
                h('span', { className: 'pq-row-value' }, item.value),
              )
            : h('span', { className: 'pq-row-value' }, item.value),
          progress || note === null ? null : h('span', { className: 'pq-row-sub' }, note),
        )
      }

      const card = (provider) => {
        const rows = detailRows(provider, t, now)
        // 「读不出来」的原因是说明不是数据：画成提示带；明细行只留真正的数。
        const reason = rows.find((item) => item.key === 'reason')
        const body = rows.filter((item) => item.key !== 'reason')
        const setup = setupStateOf(provider)
        const tone = setup === 'ok' ? 'ok' : setup === 'error' ? 'error' : 'warn'
        const tags = []
        if (selected !== null && selected === provider) tags.push(h('span', { className: 'pq-inuse', key: 'inuse' }, t('card.inUse')))
        // 「正常」不占字：绿灯就是正常，只有缺凭据 / 读失败才配一枚描边胶囊。
        // 这里的 setup 与设置页同一口径：new-api 连通性 ok 但缺 PAT 时也算 needs-token。
        if (setup !== 'ok') {
          tags.push(h('span', { className: 'pq-pill', key: 'status', 'data-tone': tone === 'error' ? 'error' : 'warn' }, setupLabel(setup, t)))
        }
        return h(
          'div',
          { className: 'pq-card', key: provider.id, 'data-status': setup === 'error' ? 'error' : provider.status === 'ok' ? 'ok' : 'unconfigured' },
          h(
            'div',
            { className: 'pq-card-head' },
            dot(tone === 'warn' ? 'warn' : tone),
            h('span', { className: 'pq-card-title' }, cardTitle(provider)),
            cardSubtitle(provider, t) !== ''
              ? h('span', { className: 'pq-card-sub' }, cardSubtitle(provider, t))
              : null,
            tags.length === 0 ? null : h('span', { className: 'pq-card-status pq-tags' }, tags),
          ),
          reason === undefined
            ? null
            : h('div', { className: 'pq-callout', key: 'reason', 'data-tone': tone === 'error' ? 'error' : 'warn' }, reason.value),
          body.length === 0
            ? null
            : h(
                'div',
                { className: 'pq-rows', key: 'rows' },
                // 第一行是钱（不是进度、也确实是个数）时当主数字放大：一张卡只有一个主角。
                // 「未订阅 Token Plan」这种说明性文字不该跟着变大字，所以数里得有数字。
                body.map((item, index) =>
                  row(item, index === 0 && item.percent === undefined && item.label !== null && /[0-9]/.test(item.value)),
                ),
              ),
          // 凭据只在设置页里管理；弹层只负责看数，缺凭据时给一条明确的去设置入口。
          setup !== 'ok' && canOpenSettings
            ? h('button', {
                type: 'button',
                className: 'pq-btn pq-btn-primary pq-card-cta',
                key: 'go-setup',
                onClick: openSettings,
              }, t('panel.goSetup'))
            : null,
        )
      }

      // 卡片列表：有「在用」的那家时，它置顶，其余收成一行「其他套餐 · N」（默认折叠，展开后按首字母 A→Z 分组）；
      // 没有「在用」的那家时不折叠——没有主角，折叠只会把唯一的卡藏起来，所以直接按 A→Z 全部列出。
      const planCards = () => {
        const plan = planGroupsOf(providers, selected)
        const cards = []
        if (plan.selected !== null) cards.push(card(plan.selected))
        const others = plan.groups.reduce((sum, group) => sum + group.providers.length, 0)
        if (others === 0) return cards
        const listGroups = () => {
          for (const group of plan.groups) {
            cards.push(h('div', { className: 'pq-group-letter', key: 'letter-' + group.letter }, group.letter))
            for (const provider of group.providers) cards.push(card(provider))
          }
          return cards
        }
        if (plan.selected === null) return listGroups()
        cards.push(
          h(
            'button',
            {
              type: 'button',
              key: 'others-toggle',
              className: 'pq-fold',
              'aria-expanded': groupOpen,
              onClick: () => setGroupOpen(!groupOpen),
            },
            h('span', { className: 'pq-fold-label' }, t('group.others', { n: others })),
            h('span', { className: 'pq-caret' }, groupOpen ? '▴' : '▾'),
          ),
        )
        if (!groupOpen) return cards
        return listGroups()
      }

      // 额度那一列的内容（与「今日 Token」列共用一个弹层外壳，只换里面的内容）。
      const quotaPanel = [
        h(
          'div',
          { className: 'pq-panel-head', key: 'head' },
          dot(status),
          h('span', { className: 'pq-title' }, t('panel.title')),
          h('span', { className: 'pq-head-note' }, summary),
          h('span', { className: 'pq-spacer' }),
          refresh(),
        ),
        providers.length === 0
          ? h('div', { className: 'pq-empty', key: 'empty' }, error === null ? t('panel.empty') : t('panel.error', { detail: error }))
          : h('div', { className: 'pq-cards', key: 'cards' }, planCards()),
        h(
          'div',
          { className: 'pq-foot', key: 'foot' },
          // 明写「现在跟的是谁」：换模型/换会话时这一行立刻跟着变，用户能自证跟对了。
          selected === null || view === null || view.selection === null
            ? null
            : h(
                'div',
                { className: 'pq-now' },
                t('panel.current') + ' ' + selected.label,
                view.selection.model === null ? null : h('span', { className: 'pq-now-model' }, ' · ' + view.selection.model),
                liveSelection === null ? null : h('span', { className: 'pq-now-model' }, ' · ' + t('panel.currentSession')),
              ),
          h(
            'div',
            { className: 'pq-src' },
            t('panel.updated', { time: formatClock(view === null ? null : view.generatedAt, t) }),
            ' · ',
            t('panel.footer'),
          ),
          h(
            'div',
            { className: 'pq-foot-row' },
            h('div', { className: 'pq-src' }, t('panel.footerHint')),
            canOpenSettings
              ? h('button', {
                  type: 'button',
                  className: 'pq-btn pq-manage',
                  onClick: openSettings,
                }, t('panel.manage'))
              : null,
          ),
        ),
      ]

      // 今日 Token 那一列：算不出来就如实给一行原因（老 Host 没有 today 字段 = 需要重启）。
      const today = view === null ? null : view.today
      const todayStatus = todayStatusOf(today)
      const unresolved = today === null ? 0 : today.unresolved
      const scope = todayScopeText(today, t)
      const todayOk = today !== null && today.status === 'ok'
      // 合计那一行由上面的大字承担，桶只留四个（顺序与颜色槽位一一对应）。
      const bucketRows = todayOk ? todayRows(today, t).filter((item) => item.key !== 'total') : []
      const sessionRows = todayOk ? todaySessionRows(today, t) : []
      // 同名会话（同一个 cwd 开了好几个）后面缀一小段 id，否则「按会话」里三行都叫 nova-web。
      const repeatedLabels = new Set(
        sessionRows.map((item) => item.label).filter((label, index, all) => all.indexOf(label) !== index),
      )
      const todayPanel = [
        h(
          'div',
          { className: 'pq-panel-head', key: 'head' },
          dot(todayStatus),
          h('span', { className: 'pq-title' }, t('today.title')),
          todayOk && scope !== '' ? h('span', { className: 'pq-head-note' }, scope) : null,
          h('span', { className: 'pq-spacer' }),
          refresh(),
        ),
        todayOk
          ? h(
              'div',
              { className: 'pq-hero', key: 'hero' },
              h('div', { className: 'pq-today-total' }, formatTokens(today.tokens)),
              h('div', { className: 'pq-hero-cap' }, t('today.total')),
            )
          : h(
              'div',
              { className: 'pq-callout', key: 'reason', 'data-tone': todayStatus === 'error' ? 'error' : 'warn' },
              todayReasonText(today, t),
            ),
        // 构成条：四个桶按占比拼一条 —— 一眼看出「今天的量花在哪」。
        bucketRows.length === 0
          ? null
          : h(
              'div',
              { className: 'pq-stack', key: 'stack' },
              bucketRows.map((item) => h('span', { className: 'pq-stack-seg', key: item.key, style: { width: formatPercent(item.percent) } })),
            ),
        bucketRows.length === 0
          ? null
          : h(
              'div',
              { className: 'pq-rows', key: 'buckets' },
              bucketRows.map((item, index) =>
                h(
                  'div',
                  { className: 'pq-row', key: item.key, 'data-kind': 'bucket' },
                  h('span', { className: 'pq-swatch', 'data-slot': String(index + 1) }),
                  h('span', { className: 'pq-row-label pq-today-label' }, item.label),
                  h('span', { className: 'pq-row-value' }, item.value),
                  h('span', { className: 'pq-pct' }, item.percent === 0 ? '<1%' : item.percent + '%'),
                ),
              ),
            ),
        sessionRows.length === 0 ? null : h('div', { className: 'pq-section', key: 'sessions-title' }, t('today.sessions')),
        sessionRows.length === 0
          ? null
          : h(
              'div',
              { className: 'pq-rows', key: 'sessions' },
              sessionRows.map((item) =>
                h(
                  'div',
                  { className: 'pq-row', key: item.key, 'data-kind': 'session' },
                  h(
                    'span',
                    { className: 'pq-row-label pq-today-label' },
                    item.label,
                    repeatedLabels.has(item.label) ? h('span', { className: 'pq-row-sid' }, ' ' + shortId(item.key, t)) : null,
                  ),
                  h('span', { className: 'pq-row-value' }, item.value),
                  item.note === null ? null : h('span', { className: 'pq-pill' }, item.note),
                ),
              ),
            ),
        unresolved > 0
          ? h('div', { className: 'pq-callout', key: 'unresolved', 'data-tone': 'warn' }, t('today.unresolved', { n: unresolved }))
          : null,
        h(
          'div',
          { className: 'pq-foot', key: 'foot' },
          h(
            'div',
            { className: 'pq-src' },
            t('today.updated', { time: formatClock(today === null ? null : today.sampledAt, t) }),
            ' · ',
            t('today.footer'),
          ),
          h('div', { className: 'pq-src' }, t('today.footerHint')),
        ),
      ]

      const popoverBody = h(
        'div',
        {
          ref: panelRef,
          className: 'pq-popover',
          role: 'dialog',
          'aria-label': panel === 'today' ? t('today.title') : t('panel.title'),
          // 没量到之前先 hidden（官方 MEASURE_STYLE 同款）；量到之后按触发器上方的视口坐标夹取。
          style: anchor === null ? { visibility: 'hidden', left: 0, top: 0 } : { left: anchor.left, top: anchor.top },
        },
        panel === 'today' ? todayPanel : quotaPanel,
      )
      // 和官方 composer 浮层（ContextMeter / 统计弹层）一样挂到 `document.body`：
      // 留在输入框卡片内时，`.composerSeat` 的 `will-change: transform` 会把 `position: fixed`
      // 的包含块从视口换成那张卡片，视口坐标的 left / top 就整体偏到卡片外（用户报的「超出边界」）。
      // 拿不到 react-dom / body（测试替身）→ 退回就地渲染。
      const layer = reactDom === null || typeof reactDom.createPortal !== 'function' ? null : portalLayer()
      let popover = popoverBody
      if (layer !== null) {
        try {
          popover = reactDom.createPortal(popoverBody, layer)
        } catch {
          popover = popoverBody
        }
      }

      // 两颗统计胶囊：左「额度」、右「今日」Token。整格只占这一行的高度（22px），
      // 各自点开自己的弹层；哪一颗开着，哪一颗留底色。
      const quotaPill = h(
        'button',
        {
          type: 'button',
          ref: triggerRef,
          className: 'pq-dock-pill pq-dock-pill-quota',
          'data-role': 'quota',
          'data-status': status,
          'aria-haspopup': 'dialog',
          'aria-expanded': panel === 'quota',
          'aria-label': t('entry.label') + ' ' + quotaValue,
          title: tooltip,
          onClick: () => {
            if (panel === 'quota') return setOpen(false)
            // 每次打开额度弹层都从「其他套餐」折叠开始（需求：自动折叠，用户自己点开）。
            setGroupOpen(false)
            // 先清掉上一次的锚点：第一帧按官方 MEASURE_STYLE 隐藏，等量到真实尺寸再出现，
            // 不会先闪一下旧位置。
            setAnchor(null)
            setOpen('quota')
          },
        },
        h('span', { className: 'pq-dock-label' }, t('pill.quota')),
        h('span', { className: 'pq-dock-value' }, quotaValue),
      )

      const todayPill = h(
        'button',
        {
          type: 'button',
          ref: todayRef,
          className: 'pq-dock-pill pq-dock-pill-today',
          'data-role': 'today',
          'data-status': todayStatus,
          'aria-haspopup': 'dialog',
          'aria-expanded': panel === 'today',
          'aria-label': t('today.label') + ' ' + todayValueText(today),
          title: todayTooltip(today, t),
          onClick: () => {
            if (panel === 'today') return setOpen(false)
            setAnchor(null)
            setOpen('today')
          },
        },
        h('span', { className: 'pq-dock-label' }, t('pill.today')),
        h('span', { className: 'pq-dock-value' }, todayValueText(today)),
      )

      return h(
        'div',
        { className: 'pq-root', ref: rootRef },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('span', { className: 'pq-dock' }, quotaPill, prefs.showToday ? todayPill : null),
        panel === null ? null : popover,
      )
    }

    /**
     * 套餐余额设置页（settings.section 的根级一节）。
     * 只做两件事：管理显示偏好，管理各平台的凭据/登录；余额本身仍在输入框下沿和弹层里看。
     * 凭据的写入仍走原来的两条 loopback 路由（console-token / qianwen-login），这里不新增权限面。
     */
    function PlanQuotaSettings(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const prefs = React.useSyncExternalStore(prefsStore.subscribe, prefsStore.getSnapshot, prefsStore.getSnapshot)
      const [snapshot, setSnapshot] = React.useState(null)
      const [error, setError] = React.useState(null)
      const [reload, setReload] = React.useState({ key: 0, force: false })
      const revalidate = React.useCallback((force) => {
        setReload((prev) => ({ key: prev.key + 1, force }))
      }, [])

      React.useEffect(() => {
        let cancelled = false
        let controller = null
        const url = ENDPOINT + (reload.force ? '?refresh=1' : '')
        try {
          if (typeof fetch !== 'function') throw new Error('fetch-unavailable')
          controller = typeof AbortController === 'function' ? new AbortController() : null
          fetch(url, { headers: { accept: 'application/json' }, signal: controller === null ? undefined : controller.signal })
            .then((response) => {
              if (response === null || response === undefined || response.ok !== true) {
                throw new Error('HTTP ' + (response === null || response === undefined ? '?' : response.status))
              }
              return response.json()
            })
            .then((body) => {
              if (cancelled) return
              setSnapshot(sanitizeSnapshot(body))
              setError(null)
            })
            .catch((cause) => {
              if (cancelled) return
              setError(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
            })
        } catch (cause) {
          setError(cause !== null && cause !== undefined && typeof cause.message === 'string' ? cause.message : String(cause))
        }
        return () => {
          cancelled = true
          if (controller !== null) controller.abort()
        }
      }, [reload])

      const hostRefreshSeconds = snapshot === null ? DEFAULT_REFRESH_SECONDS : snapshot.refreshSeconds
      const pollSeconds = prefs.refreshSeconds === null ? hostRefreshSeconds : prefs.refreshSeconds
      React.useEffect(() => {
        const every = Math.max(MIN_REFRESH_SECONDS, pollSeconds) * 1000
        const id = setInterval(() => revalidate(true), every)
        return () => clearInterval(id)
      }, [pollSeconds, revalidate])

      const navigation = settingsNavigationOf(props.host)
      const openModels = () => {
        if (navigation === null) return
        try {
          navigation.open({ section: 'models' })
        } catch {
          // 旧宿主没有 settingsNavigation：按钮本来也不显示。
        }
      }
      const providers = orderProviders(snapshot)
      const connected = providers.filter((provider) => setupStateOf(provider) === 'ok').length
      const updatedAt = snapshot !== null && snapshot.generatedAt !== null ? formatClock(snapshot.generatedAt, t) : null
      const refreshLabel = (seconds) => {
        if (seconds === null) return t('refresh.default')
        if (seconds % 60 === 0) return t('refresh.minutes', { n: seconds / 60 })
        return t('refresh.seconds', { n: seconds })
      }
      const preferenceRow = (key, label, desc, control) =>
        h(
          'div',
          { className: 'pq-set-row', key },
          h(
            'div',
            { className: 'pq-set-row-main' },
            h('div', { className: 'pq-set-row-label' }, label),
            h('div', { className: 'pq-set-row-desc' }, desc),
          ),
          h('div', { className: 'pq-set-control' }, control),
        )

      const providerCard = (provider) => {
        const setup = setupStateOf(provider)
        const tone = setup === 'ok' ? 'ok' : setup === 'error' ? 'error' : 'warn'
        const rows = detailRows(provider, t, Date.now())
        const reason = rows.find((item) => item.key === 'reason')
        const metrics = rows.filter((item) => item.label !== null).slice(0, 2)
        const title = cardTitle(provider)
        const subtitle = cardSubtitle(provider, t)
        const tokenForm = newApiSettingsVisible(provider)
        const qianwenForm = qianwenSettingsVisible(provider)
        const needsModelSetup = setup === 'unconfigured' && provider.apiKeyEnv !== null && provider.kind !== 'new-api' && provider.kind !== 'qianwen'
        const statusText = setup === 'ok' ? t('settings.connected') : setupLabel(setup, t)
        return h(
          'div',
          { className: 'pq-set-card pq-set-provider', key: provider.id, 'data-setup': setup },
          h(
            'div',
            { className: 'pq-set-provider-head' },
            h('span', { className: 'pq-dot', 'data-status': tone }),
            h(
              'div',
              { className: 'pq-set-provider-main' },
              h('div', { className: 'pq-set-provider-title' }, title),
              subtitle === '' ? null : h('div', { className: 'pq-set-provider-sub' }, subtitle),
            ),
            h('span', { className: 'pq-set-pill', 'data-tone': tone }, statusText),
          ),
          reason === undefined
            ? null
            : h('div', { className: 'pq-callout', 'data-tone': tone === 'error' ? 'error' : 'warn' }, reason.value),
          metrics.length === 0
            ? null
            : h(
                'div',
                { className: 'pq-set-metrics' },
                metrics.map((item) =>
                  h(
                    'span',
                    { className: 'pq-set-metric', key: item.key },
                    h('span', { className: 'pq-set-metric-label' }, item.label),
                    h('span', { className: 'pq-set-metric-value' }, item.value),
                  ),
                ),
              ),
          tokenForm ? h(ConsoleTokenForm, { key: 'token-form', t, provider, onSaved: () => revalidate(true) }) : null,
          qianwenForm ? h(QianwenLoginForm, { key: 'qianwen-login', t, provider, onSaved: () => revalidate(true) }) : null,
          needsModelSetup
            ? h(
                'div',
                { className: 'pq-set-auth' },
                h('span', { className: 'pq-set-auth-note' }, t('settings.modelProviderHint')),
                navigation === null
                  ? null
                  : h('button', { type: 'button', className: 'pq-set-btn pq-set-btn-quiet', onClick: openModels }, t('settings.openModelSettings')),
              )
            : null,
        )
      }

      const errorCard = h(
        'div',
        { className: 'pq-set-card' },
        h(
          'div',
          { className: 'pq-set-empty' },
          h('div', { className: 'pq-set-empty-title' }, t('settings.errorTitle')),
          h('div', { className: 'pq-set-empty-desc' }, t('panel.error', { detail: error === null ? '' : error })),
        ),
      )
      const emptyCard = h(
        'div',
        { className: 'pq-set-card' },
        h(
          'div',
          { className: 'pq-set-empty' },
          h('div', { className: 'pq-set-empty-title' }, t('settings.emptyTitle')),
          h('div', { className: 'pq-set-empty-desc' }, t('settings.emptyDesc')),
          navigation === null
            ? null
            : h('button', { type: 'button', className: 'pq-set-btn', onClick: openModels }, t('settings.openModelSettings')),
        ),
      )

      let servicesBody
      if (error !== null && snapshot === null) {
        servicesBody = errorCard
      } else if (snapshot === null) {
        servicesBody = h('div', { className: 'pq-set-card' }, h('div', { className: 'pq-set-loading' }, t('settings.loading')))
      } else if (providers.length === 0) {
        servicesBody = emptyCard
      } else {
        servicesBody = h('div', { className: 'pq-set-list' }, providers.map(providerCard))
      }

      return h(
        'div',
        { className: 'pq-set' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h(
          'div',
          { className: 'pq-set-head' },
          h('h2', { className: 'pq-set-title' }, t('settings.title')),
          h('div', { className: 'pq-set-desc' }, t('settings.desc')),
        ),
        h(
          'div',
          { className: 'pq-set-section' },
          h('div', { className: 'pq-set-section-title' }, t('settings.preferences')),
          h(
            'div',
            { className: 'pq-set-card' },
            preferenceRow(
              'show-today',
              t('settings.showToday'),
              t('settings.showTodayDesc'),
              h('button', {
                type: 'button',
                className: 'pq-set-switch',
                role: 'switch',
                'aria-checked': prefs.showToday === true,
                'aria-label': t('settings.showToday'),
                onClick: () => prefsStore.set({ showToday: !prefs.showToday }),
              }),
            ),
            preferenceRow(
              'refresh-interval',
              t('settings.refresh'),
              t('settings.refreshDesc'),
              h(
                'select',
                {
                  className: 'pq-set-select',
                  value: prefs.refreshSeconds === null ? 'default' : String(prefs.refreshSeconds),
                  'aria-label': t('settings.refresh'),
                  onChange: (event) => {
                    const next = event !== null && event !== undefined && event.target !== null && event.target !== undefined ? event.target.value : 'default'
                    prefsStore.set({ refreshSeconds: next === 'default' ? null : Number(next) })
                  },
                },
                refreshChoicesFor(hostRefreshSeconds).map((seconds) =>
                  h('option', { key: seconds === null ? 'default' : String(seconds), value: seconds === null ? 'default' : String(seconds) }, refreshLabel(seconds)),
                ),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'pq-set-section' },
          h(
            'div',
            { className: 'pq-set-section-head' },
            h('div', { className: 'pq-set-section-title' }, t('settings.services')),
            h(
              'span',
              { className: 'pq-set-count' },
              snapshot === null ? '' : t('settings.connectedCount', { connected, total: providers.length }),
            ),
            h(
              'div',
              { className: 'pq-set-section-tools' },
              updatedAt === null ? null : h('span', { className: 'pq-set-count' }, t('panel.updated', { time: updatedAt })),
              h(
                'button',
                { type: 'button', className: 'pq-set-btn', onClick: () => revalidate(true) },
                REFRESH_ICON,
                t('panel.refresh'),
              ),
            ),
          ),
          error === null || snapshot === null
            ? null
            : h('div', { className: 'pq-callout', 'data-tone': 'warn' }, t('panel.error', { detail: error })),
          servicesBody,
        ),
        h(
          'div',
          { className: 'pq-set-privacy' },
          h('div', { className: 'pq-set-privacy-title' }, t('settings.privacyTitle')),
          h('div', { className: 'pq-set-privacy-desc' }, t('settings.privacyDesc')),
        ),
      )
    }

    const zh = {
      'entry.label': '套餐额度',
      'entry.noProvider': '未发现可查询的套餐',
      'pill.quota': '额度',
      'pill.today': '今日',
      'pill.unlimited': '不限',
      'pill.loading': '读取中',
      'pill.unavailable': '不可用',
      'pill.noProvider': '未发现',
      'pill.setup': '需配置',
      'pill.needsToken': '需令牌',
      'pill.needsLogin': '需登录',
      'pill.failed': '读取失败',
      'pill.unsupported': '不支持',
      'pill.unknown': '—',
      'panel.title': '套餐额度与余额',
      'panel.refresh': '刷新',
      'panel.manage': '管理服务',
      'panel.goSetup': '去设置',
      'panel.updated': '更新于 {time}',
      'panel.stale': '数据获取失败',
      'panel.loading': '读取中…',
      'panel.empty': '没发现可查询的套餐。在 profile 里配置了模型 provider（带 baseURL/apiKeyEnv）后会自动出现在这里。',
      'panel.error': '无法连接插件宿主：{detail}',
      'panel.footer': '数据来源：各网关的余额/用量接口',
      'panel.footerHint': 'Host 带密钥查询，密钥不出本机',
      'panel.current': '当前使用',
      'panel.currentSession': '跟随当前会话',
      'settings.title': '套餐余额',
      'settings.desc': '管理余额来源、凭据与显示方式。余额和用量只在本机获取。',
      'settings.preferences': '显示与刷新',
      'settings.showToday': '今日 Token 用量',
      'settings.showTodayDesc': '在输入框下沿显示今日用量；点开可看分类与会话明细。',
      'settings.refresh': '自动刷新间隔',
      'settings.refreshDesc': '余额在后台重新获取的间隔；打开面板时仍可随时手动刷新。',
      'settings.services': '服务与凭据',
      'settings.connectedCount': '已连接 {connected} / {total}',
      'settings.connected': '已连接',
      'settings.loading': '正在读取服务状态…',
      'settings.errorTitle': '没能读取服务状态',
      'settings.emptyTitle': '还没有发现可查询的服务',
      'settings.emptyDesc': '先在「模型」里添加一个提供商，套餐余额会自动发现它。',
      'settings.openModelSettings': '打开模型设置',
      'settings.modelProviderHint': '在「模型」里补全此提供商的 API Key 后，这里会自动恢复读取。',
      'settings.tokenConnected': '令牌已保存',
      'settings.changeToken': '更换令牌',
      'settings.clearToken': '清除令牌',
      'settings.clearConfirm': '清除后账号余额将无法读取，确定吗？',
      'settings.confirmClear': '确认清除',
      'settings.cancel': '取消',
      'settings.tokenHelp': '在控制台的个人资料里生成「个人访问令牌」（PAT），粘贴到这里保存。',
      'settings.tokenReplace': '粘贴新的个人访问令牌（PAT）以替换现有凭据。',
      'settings.tokenReadOnly': '这个令牌来自 {source}，请在启动 DSH 的环境里更新。',
      'settings.environment': '启动环境',
      'settings.qianwenConnected': '千问控制台已登录',
      'settings.relogin': '重新登录',
      'settings.qianwenHelp': '千问的套餐额度与钱包余额需要控制台登录。在浏览器确认授权后，登录态会保存在本机凭据库。',
      'settings.qianwenReadOnly': '千问登录态来自 {source}，请在启动 DSH 的环境里更新。',
      'settings.privacyTitle': '凭据只保存在本机',
      'settings.privacyDesc': 'API Key 由 DSH Host 读取；令牌与登录态写入本机凭据库。浏览器只提交凭据表单，不保存密钥。',
      'refresh.default': '跟随插件配置',
      'refresh.minutes': '{n} 分钟',
      'refresh.seconds': '{n} 秒',
      'setup.needsToken': '需要令牌',
      'setup.needsLogin': '需要登录',
      'setup.unsupported': '暂不支持',
      'today.label': '今日 Token',
      'today.title': '今日 Token 总用量',
      'today.total': '合计',
      'today.since': '自 {day} 00:00 起',
      'today.count': '{n} 个会话',
      'today.updated': '统计于 {time}',
      'today.footer': '数据来源：会话日志里的模型用量',
      'today.footerHint': 'Host 侧统计，口径同 DSH 的 token 用量',
      'today.bucket.uncachedInputTokens': '未缓存输入',
      'today.bucket.outputTokens': '输出',
      'today.bucket.cacheReadTokens': '缓存读',
      'today.bucket.cacheWriteTokens': '缓存写',
      'today.subagent': '子 agent',
      'today.sessions': '按会话',
      'today.unresolved': '另有 {n} 个会话这次没读到，不计入合计',
      'today.reason.pending': '需要重启 DSH：Host 半侧新增了统计',
      'today.reason.disabled': '已在插件配置里关掉',
      'today.reason.query': '这个组装没挂会话查询服务',
      'today.reason.failed': '统计失败',
      'today.reason.raw': '{detail}',
      'card.inUse': '当前使用',
      'group.others': '其他套餐 · {n}',
      'plan.go': 'Go 订阅（$10/月）',
      'kind.newApi': 'new-api {version}',
      'kind.qianwen': '千问AI平台控制台',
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
      'row.planCredits': '套餐额度',
      'row.walletBalance': '钱包余额',
      'qianwen.creditsLeft': '剩余 {remaining} / {total}',
      'qianwen.used': '已用',
      'qianwen.cycleEnds': '本周期到 {date}',
      'qianwen.noPlan': '未订阅 Token Plan',
      'qianwen.planInactive': '套餐状态 {status}',
      'qianwen.endpoint': '控制台接口',
      'qianwen.hint': '千问的套餐额度与钱包余额只能靠控制台登录态读（API Key 读不到）。点一次登录、在浏览器里确认授权即可；登录态存进凭据存储的 {env}，不进浏览器也不进配置文件。',
      'qianwen.login': '登录千问AI平台',
      'qianwen.starting': '正在获取授权链接…',
      'qianwen.waiting': '授权链接已生成：在浏览器里登录并点【确认授权】，这里每几秒自动查一次。',
      'qianwen.openLink': '打开授权页',
      'qianwen.polling': '等待授权…',
      'qianwen.cancel': '取消',
      'qianwen.done': '已登录，正在重新读取…',
      'qianwen.denied': '授权被拒绝，可以重试。',
      'qianwen.linkExpired': '授权链接已过期，请重新登录。',
      'qianwen.failed': '登录失败：{detail}',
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
      'reason.qianwenLoginRequired': '需要登录千问AI平台（{ref}）',
      'reason.qianwenNoTokenRef': '千问控制台没有可用的凭据引用',
      'reason.qianwenTokenExpired': '千问控制台登录已过期，请重新登录',
      'reason.qianwenTokenRejected': '千问控制台不认当前登录，请重新登录',
      'reason.qianwenUnexpectedPayload': '千问控制台返回结构不认识',
      'reason.qianwenUnexpectedCredential': '凭据存储里的千问登录态格式不认识',
      'reason.qianwenGateway': '千问控制台返回错误',
      'hint.consoleToken': '账号余额需个人访问令牌（{ref}）',
      'form.hint': '在上面填入控制台生成的「个人访问令牌」就能读账号余额（控制台 → 个人资料 → Access Token）。保存进凭据存储的 {env}，不写进配置文件。',
      'form.address': '接口地址',
      'form.placeholder': '粘贴个人访问令牌（PAT）',
      'form.save': '保存',
      'form.saving': '保存中…',
      'form.clear': '清除',
      'form.saved': '已保存，正在重新读取…',
      'form.failed': '保存失败：{detail}',
      'form.readOnly': '这个令牌来自 {source}，这里改不了——请在启动它的环境里改。',
      'reason.http': '接口返回 HTTP {status}',
      'reason.raw': '{detail}',
    }

    const en = {
      'entry.label': 'Quota',
      'entry.noProvider': 'No plan found',
      'pill.quota': 'Quota',
      'pill.today': 'Today',
      'pill.unlimited': 'Unlimited',
      'pill.loading': 'Loading',
      'pill.unavailable': 'Unavailable',
      'pill.noProvider': 'Not found',
      'pill.setup': 'Setup needed',
      'pill.needsToken': 'Token needed',
      'pill.needsLogin': 'Sign-in needed',
      'pill.failed': 'Read failed',
      'pill.unsupported': 'Unsupported',
      'pill.unknown': '—',
      'panel.title': 'Plan quota and balance',
      'panel.refresh': 'Refresh',
      'panel.manage': 'Manage services',
      'panel.goSetup': 'Open settings',
      'panel.updated': 'Updated {time}',
      'panel.stale': 'Could not read quota',
      'panel.loading': 'Loading…',
      'panel.empty': 'No queryable plan yet. A model provider configured with baseURL/apiKeyEnv shows up here automatically.',
      'panel.error': 'Cannot reach the plugin host: {detail}',
      'panel.footer': 'Sources: each gateway balance/usage API',
      'panel.footerHint': 'queried host-side; keys never leave this machine',
      'panel.current': 'In use',
      'panel.currentSession': 'follows the current session',
      'settings.title': 'Plan balance',
      'settings.desc': 'Manage balance sources, credentials and display. Balances and usage stay on this machine.',
      'settings.preferences': 'Display & refresh',
      'settings.showToday': 'Today’s token usage',
      'settings.showTodayDesc': 'Show today’s usage on the composer dock; open it for buckets and sessions.',
      'settings.refresh': 'Auto-refresh interval',
      'settings.refreshDesc': 'How often balances are re-fetched in the background. You can still refresh manually at any time.',
      'settings.services': 'Services & credentials',
      'settings.connectedCount': '{connected} of {total} connected',
      'settings.connected': 'Connected',
      'settings.loading': 'Reading service status…',
      'settings.errorTitle': 'Could not read service status',
      'settings.emptyTitle': 'No queryable service found yet',
      'settings.emptyDesc': 'Add a provider under Models first; Plan balance discovers it automatically.',
      'settings.openModelSettings': 'Open model settings',
      'settings.modelProviderHint': 'Complete this provider’s API key under Models; it will reconnect here automatically.',
      'settings.tokenConnected': 'Token saved',
      'settings.changeToken': 'Replace token',
      'settings.clearToken': 'Remove token',
      'settings.clearConfirm': 'Account balance cannot be read after removal. Continue?',
      'settings.confirmClear': 'Remove token',
      'settings.cancel': 'Cancel',
      'settings.tokenHelp': 'Generate a personal access token (PAT) in the console profile, then paste it here.',
      'settings.tokenReplace': 'Paste a new personal access token (PAT) to replace the stored credential.',
      'settings.tokenReadOnly': 'This token comes from {source}. Update it in the environment that launches DSH.',
      'settings.environment': 'the launch environment',
      'settings.qianwenConnected': 'Signed in to Qianwen console',
      'settings.relogin': 'Sign in again',
      'settings.qianwenHelp': 'Qianwen plan credits and wallet balance require a console session. After you confirm in the browser, the session is stored in the local credential store.',
      'settings.qianwenReadOnly': 'The Qianwen session comes from {source}. Update it in the environment that launches DSH.',
      'settings.privacyTitle': 'Credentials stay on this machine',
      'settings.privacyDesc': 'DSH Host reads API keys; tokens and sessions are written to the local credential store. The browser only submits credential forms and never saves secrets.',
      'refresh.default': 'Plugin default',
      'refresh.minutes': '{n} min',
      'refresh.seconds': '{n} s',
      'setup.needsToken': 'Token required',
      'setup.needsLogin': 'Sign-in required',
      'setup.unsupported': 'Not supported',
      'today.label': 'Today tokens',
      'today.title': 'Tokens used today',
      'today.total': 'Total',
      'today.since': 'since {day} 00:00',
      'today.count': '{n} sessions',
      'today.updated': 'Counted at {time}',
      'today.footer': 'Source: model usage in session logs',
      'today.footerHint': 'counted host-side, same buckets as the DSH token usage',
      'today.bucket.uncachedInputTokens': 'Uncached input',
      'today.bucket.outputTokens': 'Output',
      'today.bucket.cacheReadTokens': 'Cache read',
      'today.bucket.cacheWriteTokens': 'Cache write',
      'today.subagent': 'subagent',
      'today.sessions': 'By session',
      'today.unresolved': '{n} more sessions could not be read and are not counted',
      'today.reason.pending': 'Restart DSH: the host half now counts this',
      'today.reason.disabled': 'Disabled in the plugin config',
      'today.reason.query': 'This composition mounts no session query service',
      'today.reason.failed': 'Counting failed',
      'today.reason.raw': '{detail}',
      'card.inUse': 'In use',
      'group.others': 'Other plans · {n}',
      'plan.go': 'Go subscription ($10/mo)',
      'kind.newApi': 'new-api {version}',
      'kind.qianwen': 'Qianwen AI console',
      'kind.account': 'DSH signed-in account',
      'kind.deepseek': 'Open-platform API key',
      'win.rolling': '5 hours',
      'win.weekly': 'Weekly',
      'win.monthly': 'Monthly',
      'win.fiveHour': '5 hours',
      'kind.commandCode': 'Command Code credits',
      'row.monthlyCredits': 'Monthly balance',
      'row.accountBalance': 'Account balance',
      'row.accountUsed': 'Account used',
      'row.balance': 'Balance',
      'row.bonus': 'Bonus',
      'row.granted': 'Granted',
      'row.toppedUp': 'Topped up',
      'row.planCredits': 'Plan credits',
      'row.walletBalance': 'Wallet balance',
      'qianwen.creditsLeft': '{remaining} / {total} left',
      'qianwen.used': 'used',
      'qianwen.cycleEnds': 'cycle ends {date}',
      'qianwen.noPlan': 'no Token Plan subscription',
      'qianwen.planInactive': 'plan status {status}',
      'qianwen.endpoint': 'Console endpoint',
      'qianwen.hint': 'Qianwen plan credits and wallet balance are only readable with a console session (an API key cannot read them). Sign in once and confirm in the browser; the session is stored as {env} in the credential store, never in the browser or a config file.',
      'qianwen.login': 'Sign in to Qianwen',
      'qianwen.starting': 'Requesting an authorization link…',
      'qianwen.waiting': 'Authorization link ready: sign in and confirm in the browser — this card polls every few seconds.',
      'qianwen.openLink': 'Open the authorization page',
      'qianwen.polling': 'Waiting for authorization…',
      'qianwen.cancel': 'Cancel',
      'qianwen.done': 'Signed in, reloading…',
      'qianwen.denied': 'Authorization was denied — you can try again.',
      'qianwen.linkExpired': 'The authorization link expired — please sign in again.',
      'qianwen.failed': 'Sign-in failed: {detail}',
      'value.accountUnlimited': 'Unlimited (account)',
      'value.unknown': '—',
      'status.ok': 'OK',
      'status.unconfigured': 'Not configured',
      'status.error': 'Read failed',
      'reset.in': 'resets in {duration}',
      'dur.none': 'under a minute',
      'dur.days': '{n}d',
      'dur.hours': '{n}h',
      'dur.minutes': '{n}m',
      'reason.noApiKeyRef': 'no key reference configured',
      'reason.apiKeyAbsent': 'key not configured ({ref})',
      'reason.signedOut': 'not signed in',
      'reason.accountService': 'account service unavailable',
      'reason.balanceUnavailable': 'account balance API unavailable',
      'reason.readFailed': 'read failed',
      'reason.unsupportedKind': 'gateway not supported yet',
      'reason.noBaseUrl': 'baseURL missing',
      'reason.unexpectedPayload': 'unrecognized response shape',
      'reason.usageUnavailable': 'usage read failed',
      'reason.methodNotAllowed': 'method not allowed',
      'reason.credentialReadFailed': 'credential read failed',
      'reason.consoleTokenNoRef': 'account balance has no token reference configured',
      'reason.consoleTokenHttp': 'account balance read failed (HTTP {status})',
      'reason.consoleTokenRead': 'account balance read failed ({detail})',
      'reason.qianwenLoginRequired': 'sign in to the Qianwen console ({ref})',
      'reason.qianwenNoTokenRef': 'no credential reference for the Qianwen console',
      'reason.qianwenTokenExpired': 'Qianwen console session expired — sign in again',
      'reason.qianwenTokenRejected': 'the Qianwen console rejected the current session — sign in again',
      'reason.qianwenUnexpectedPayload': 'unrecognized Qianwen console response shape',
      'reason.qianwenUnexpectedCredential': 'unrecognized Qianwen session format in the credential store',
      'reason.qianwenGateway': 'Qianwen console returned an error',
      'hint.consoleToken': 'Account balance needs a personal access token ({ref})',
      'form.hint': 'Paste the access token generated in the console (Console → Profile → Access Token) to read the account balance. Stored as {env} in the credential store, never in a config file.',
      'form.address': 'Endpoint',
      'form.placeholder': 'Paste personal access token (PAT)',
      'form.save': 'Save',
      'form.saving': 'Saving…',
      'form.clear': 'Clear',
      'form.saved': 'Saved, reloading…',
      'form.failed': 'Save failed: {detail}',
      'form.readOnly': 'This token comes from {source} and cannot be changed here — change it in the environment that launches dsh.',
      'reason.http': 'HTTP {status}',
      'reason.raw': '{detail}',
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'plan-quota: dictionaries')
      // 组件要按 `ctx.remote.$on('settings/document-updated')` 感知换模型，所以把 ctx 作为
      // `host` 属性传下去；wrapper 只加这一个属性，不碰 slot 给的标准 kit。
      const Dock = (props) => h(PlanQuotaDock, { ...props, host: ctx })
      const Settings = (props) => h(PlanQuotaSettings, { ...props, host: ctx })
      // 输入框卡片下沿那一行统计（activity=0、usage=1 之后，上下文环之前）；order 2，只加不盖。
      ctx.slots.inject('conversation.composer.dock', () =>
        ctx.slots.register(
          {
            name: 'conversation.composer.dock',
            id: 'plan-quota',
            order: 2,
            locale: NS,
          },
          Dock,
        ),
      )
      // 设置导航根级的一节：凭据与显示偏好都在这里管理，弹层只负责看数。
      ctx.slots.inject('settings.section', () =>
        ctx.slots.register(
          {
            name: 'settings.section',
            id: SETTINGS_SECTION_ID,
            order: 40,
            label: () => {
              try {
                return typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS)('settings.title') : '套餐余额'
              } catch {
                return '套餐余额'
              }
            },
            locale: NS,
          },
          Settings,
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'remote'],
      apply,
    }
  },
})
