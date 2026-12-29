# AGENTS.md — 本仓库的作业约定

给以后在这个仓库里干活的 Agent 看的。先读本文件、[UI-STYLE.md](UI-STYLE.md) 和 [INSTALL.md](INSTALL.md)。下面的约定来自实际踩过的坑；违反会让插件静默失效或把私有数据带进公开发布。

## 这个仓库是什么

DeepSeek Harness（DSH）Web 界面插件 **套餐余额** 的唯一公开源码仓库。npm 包名、包目录名都是 `dsh-plan-quota`。一个目录就是完整可安装、可发布的 bundle：

```
plugins/dsh-plan-quota/   可安装单元（package.json、cordis.patch.yml、index.js、client.js、locale/、docs/）
tests/dsh-plan-quota/     插件测试：Host / 纯逻辑 / 真组件渲染
tests/{ui-style,settings-sections,plugin-detail}/  跨仓库契约（设置页、设计语言、详情页、预览隐私）
tools/                    读取 DSH app.asar、生成主题 token 与真实组件预览图
```

- 运行环境：DSH `0.4.0-rc.1`（`engines.dsh: ^0.4.0-rc.1`）；界面的真实 API 以本机 DSH 包与 `cordis_inspect` 为准。
- **私有 Gitea 是备份，不是发布源。** 公开 GitHub 只能包含清理过、无真实数据的历史；推送前确认远端与分支，绝不把私有备份分支、旧插件或真实凭据推到公开仓库。

## 硬性约定（破坏会让插件静默失效或泄密）

1. **标识四处一致**：`package.json` 的 `name` 是 `dsh-plan-quota`；`cordis.patch.yml` 的 `name` 是 `dsh-plan-quota`、行 `id` 是 `plan-quota`；`client.js` 的 `window.__ModuleLoader__.load({ id: 'dsh-plan-quota', … })` 与 npm 包名一致；运行时 locale 注册命名空间为 `plan-quota`。slot 条目 id 保持 `plan-quota`；HTTP 路由固定 `/plugins/dsh-plan-quota/…`，改名会同时破坏 Host、浏览器和测试。
2. **源码自包含**：`plugins/dsh-plan-quota/` 里必须有 `package.json`、`cordis.patch.yml`、`index.js`、`client.js`、`locale/{zh,en}.json`、`icon.svg`、`README.md`、`LICENSE`、`docs/{DETAIL.zh.md,DETAIL.md,preview.png,preview-popover.png}`。`files` 要包含 `docs`、`README.md`、`LICENSE`。发布前确认 `npm pack --dry-run` 的清单。
3. **不在仓库里放任何密钥或真实数据**：不写 `.credentials.yaml`，不提交真实 API Key、个人访问令牌、控制台登录态、账号名、真实余额、真实网关域名、本机用户名 / 目录、真实项目或会话名。测试、示例配置、预览图、README 一律用虚构数据（如 `https://api.example.com`、`示例 API 管理平台`、`demo`）。预览图只能由 `tools/detail-quota.mjs` 从当前真实组件 + 虚构 fixture 渲染。
4. **只通过 DSH 的安装器管理 profile**：优先用 DSH 会话里的 `plugin_manager`，或 **插件** 页面；终端里是 `dsh plugin --profile <name> add|remove …`。不要手改 `~/.dsh/profiles/<profile>/package.json`、`cordis.patch.yml`，也不要直接在该目录跑 pnpm（它由安装器维护）。只有拿不到安装器时才走文档里的等价路线，并先留备份。
5. **作用域与生效**：源码以 `link:` 绝对路径安装时，改 `client.js` 刷新页面即可；改 `index.js`、`package.json`、`cordis.patch.yml` **必须完全退出并重启 DSH**。仓库换位置 = 重装 + 完全重启；只重装不重启时旧进程会缓存旧解析路径，插件可能完全不出现或报包元信息 ENOENT。
6. **Host 访问 `ctx.webServer` 必须 `export const inject = ['webServer']`**：Cordis 只让祖先 fiber provide 的服务免声明访问，`webServer` 是 DSH 的兄弟插件；漏写会让 `apply()` 抛错并收进 logger，所有路由静默 404。只读可选服务（`credentials`、`sessionQuery`、`deepseekAccount`、`settingsNavigation` 等）用 `ctx.get('name')`，不要写进 `inject`——缺失时不应让整个插件 INACTIVE。
7. **组件永不抛异常**：slot 条目渲染里抛一次就 abdicate（界面空白）。所有上游数据先过 `sanitizeSnapshot` / `sanitizeToday`；格式化函数防类型（`finite` / `text`）；服务缺失、结构脏、`useSessions` 不可用都降级返回 `null`/默认值。副作用（定时器、window/document 监听、`ctx.remote.$on`）必须放 `useEffect` 并清理。
8. **`settingsNavigation` 是可选服务**：通过 `ctx.get('settingsNavigation')?.open({ section })` 使用；section `plan-quota` 是本插件页，`models` 是 DSH 内置模型设置。服务缺席时不要渲染空按钮，也不要放进 `inject`。
9. **凭据只经 Host**：浏览器只向 `/plugins/dsh-plan-quota/console-token`、`/qianwen-login`、`/qianwen-login/poll` POST；Host 用 `ctx.credentials` 写入，已写出的令牌不回显、不进日志、不写进 `localStorage`。`localStorage` 只存显示偏好（键 `dsh-plan-quota/preferences/v1`：`showToday`、`refreshSeconds`）。
10. **不用 mock 预览页验证**：写完整组件后直接在真实 DSH 里装、刷新、看；本环境不具备浏览器控制权时用 `node tools/detail-quota.mjs --shot` 的真实组件渲染 + headless Edge 出图，并在交付说明里写明「未在真实窗口里逐像素验收」的局限。

## 写代码前先查真实 API

按权威顺序：`cordis_inspect`（Service / Event / Slots / Theme / Config）→ DSH 包的 README 与解包源码（`tools/asar.mjs` / `asar-extract.mjs` / `asar-grep.mjs` / `ctx.mjs`）→ 本仓库 `INSTALL.md` 的「当前依赖的 DSH 接口」→ 代码里的注释（可能过时）。不要凭记忆写 Cordis / DSH 的服务签名。

DSH 自带插件开发指南在本机 `app.asar` 内：`dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/cordis-plugin-development/` 与 `skills/dsh-doc/references/`。构建 / 安装前可加载 `dsh-doc` skill。

## 插件骨架（照现有代码改，不要另发明一套）

- `index.js`：`export const inject = ['webServer']`；`apply(ctx, config)` 用 `ctx.effect(() => ctx.webServer.register(...), 'label')` 注册 `/snapshot`、`/console-token`、`/qianwen-login`、`/qianwen-login/poll` 四条精确路由。写接口仅接受本机 loopback、POST、JSON、上限 4 KB。Host 的纯函数与解析器放在 `#region pure-logic` / `#endregion pure-logic` 里，测试抽样发布源码。
- `client.js`：`window.__ModuleLoader__.load({ id: 'dsh-plan-quota', factory(require) { const React = require('react'); return { inject: ['slots', 'locale', 'remote'], apply(ctx) { … } } } })`。只 require `react` 与（弹层 portal 用的）`react-dom`，不要 import DSH Client 包。
- `apply(ctx)` 里：`ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'plan-quota: dictionaries')`；注册 `conversation.composer.dock`（id `plan-quota`, order `2`, locale NS）和 `settings.section`（id `plan-quota`, order `40`, locale NS, label thunk 用 `ctx.locale.bind(NS)('settings.title')`）。两个组件都把 `host: ctx` 经 wrapper 传入，标准 kit 不被覆盖。
- 客户端 `inject` 声明 `['slots','locale','remote']`，`package.json` 的 `dsh.client.inject` 保留 `@deepseek-ai/dsh-client-locale` 与 `@deepseek-ai/dsh-api-remotes`。`remote` 用于 `settings/document-updated` 防抖 300ms 重拉缓存快照；真正的模型切换由 `useSessions` 的会话 `modelSelection` 投影实时驱动。
- 弹层用 `react-dom.createPortal(..., document.body)`，并仿官方的夹取定位（顶部对齐触发器上方 8px、视口边距 12px）；挂在 `.composerSeat` 内会被运行中的 `will-change: transform` 改掉 fixed 包含块。
- 文本字典 `zh` / `en` 键集合必须完全一致；新增界面文案两份都加。运行时字典在 `client.js`，`locale/*.json` 是详情页元数据。

## 界面约定（详见 UI-STYLE.md）

- 输入框下沿只有「额度」「今日」两颗统计胶囊，22px 高、`radius-sm`、12px 字号，与 DSH 自带统计行同几何；不要新增第二排。
- 设置页整页壳 `.pq-set`：640px 内容宽、4px 上 28px 下留白、16/24 标题、13/18 三级色说明。控件走设置页原生档：按钮 32px / `radius-md` / 13px，输入框和下拉 34px，开关 36×20；弹层内动作键仍是 28px 紧凑档 `.pq-btn`。
- 颜色只用 `--dsw-*` token，token 名必须在 `tests/fixtures/dsh-theme-tokens.json` 里；不写死 hex/rgb。悬停只用交互态填充 token（`interactive-bg-hover` / `button-*-hover`），不要用 `bg-layer-*` 当悬停底。半径和字号走设计阶梯；浮层用 `--dsw-menu-surface-fill` + `backdrop-filter` + `--dsw-elevation-prominent` + `radius-lg`，不再自己描边。
- **分层**：弹层只负责「看数 / 刷新 / 去设置」，不内嵌凭据表单；设置页负责显示偏好（今日开关、自动刷新）、服务状态与凭据（PAT 输入/保存/更换/清除二次确认，千问登录/重登），并说明只读环境来源。缺凭据时胶囊给短原因（需令牌 / 需登录 / 需配置 / 读取失败），不用「—」冒充无数据。
- 图标键、文字键都要有可见的 `:focus-visible`；禁用用 `opacity:.4`；动效有 `prefers-reduced-motion` 降级。组件不读别的插件 DOM，不用别人的 slot id。

## 测试（改完必跑）

```powershell
node tests/run.mjs
```

- 自动发现 `tests/*/*.test.mjs`，7 个文件当前全绿：`dsh-plan-quota/{host,logic,render}`、`ui-style`、`settings-sections`、`plugin-detail/{detail-docs,preview-privacy}`。
- 纯逻辑测试：从 `client.js` / `index.js` 的 `#region pure-logic` 抽源码在 Node 里求值；不要复制一份逻辑到测试里。新增纯函数记得加入 `logic.test.mjs` 的导出列表（以及需要的文案键）。
- 渲染测试：用最小 React/ctx 替身真渲染元素树，`render.test.mjs` 的 `state()` 队列顺序对应 hook 顺序；`PlanQuotaDock` 的 state 顺序是 snapshot / error / open / anchor / reload / now / groupOpen，`useSyncExternalStore` 不占该队列；`PlanQuotaSettings` 是 snapshot / error / reload，子组件表单在 `expand()` 时继续消耗队列。用 `mount()` 的 options 注入 `settingsNavigation`，用全局 `localStorage` 替身注入显示偏好。新增交互与降级路径补渲染测试；Host 测试发假请求、不读真实日志 / 凭据。
- 跨仓库契约：`tests/ui-style` 逐条卡 token / 半径 / 字号 / 控件几何 / 悬停 / 焦点 / 浮层材质与设置页壳；`tests/settings-sections/nav.test.mjs` 卡根级设置注册、id/order/label/字典；`tests/plugin-detail` 卡 `meta.detail`、两图、长度与预览隐私。
- 详情页：`locale/*.json` 的 `meta.detail` 指向 `docs/DETAIL(.zh).md`；文档 ≤30 行 / ≤1800 字符、首行是预览图、图注 ≥6 字、最多两张图；图片在 `docs/` 里，PNG ≤500KB。界面或文案改了必须用 `node tools/detail-quota.mjs --shot` 重截，不能留过期图。
- 页面观感在真实 DSH 窗口里自证；本环境无浏览器控制权时，交付说明必须写明未在真实窗口里逐一验收的局限。测试绿不等于像素好看。

## 发布与提交

- 完整步骤与发布后验证见 [RELEASING.md](RELEASING.md)。
- 版本号在 `plugins/dsh-plan-quota/package.json`（当前 `1.2.0`）；发布前更新 README / docs / 预览图，跑 `node tests/run.mjs`，清理只属于临时生成物的文件，确保 `git status` 为干净。
- npm 发布在插件目录执行（需要有 npm 发布权限的账号，凭据不写入仓库）：`pnpm publish` 或 `npm publish`；先 `npm pack --dry-run` / `pnpm pack` 核对 tarball 只包含插件包文件（不含测试与本机路径）。
- 公开 GitHub：先检查历史与当前树均无真实标识，最好只推送清理后的单一初始提交（孤立分支 / 新仓库），不要推送私有备份分支、旧插件或含真实余额 / 域名的历史。私有备份可以另有分支 / 远端，但不能混进公开历史。
- 一次改动一个 commit，消息用 `feat:` / `fix:` / `docs:` / `test:` + 中文说明；提交前跑全套测试。禁止把 `.credentials.yaml`、`ref*/`、`preview/`、`node_modules/`、`tmp-*` 加入提交。
