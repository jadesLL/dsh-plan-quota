# 本地开发、安装与重装

## 已验证环境

- DSH `0.4.0-rc.1`（桌面 profile `desktop`），`engines.dsh: ^0.4.0-rc.1`。
- 插件当前通过 GitHub 源码公开：`git clone` 后以 `link:` 方式安装；npm 发布包已准备但尚未上传 registry。源码方式改 `client.js` 后刷新页面即可，改 `index.js`、`package.json` 或 `cordis.patch.yml` 后必须**完全重启 DSH**。
- 同一份状态在 DSH 0.4 上由 `dsh-plugin-manager` 管理：优先用 **插件** 页面或 `dsh plugin` 命令，不要手改 profile 的 `package.json` / `cordis.patch.yml`。只读检查时 `plugin_manager` 工具的 `list_plugins` / `list_bundles` 也可用（取决于当前会话预设是否暴露该工具）。

## 源码方式安装

```powershell
git clone https://github.com/jadesLL/dsh-plan-quota.git dsh-plan-quota
cd dsh-plan-quota
dsh plugin --profile desktop add link:<本仓库绝对路径>\plugins\dsh-plan-quota
```

也可以打开 DSH → **插件 → 添加插件**，填 `plugins/dsh-plan-quota` 目录的绝对路径（npm 发布后包名 `dsh-plan-quota` 才可用）。

> 直接使用带 `&path:/plugins/dsh-plan-quota` 的 GitHub spec 时，pnpm 11 本身能正确安装子目录；但在 Windows PowerShell 下通过 `dsh.cmd plugin add` 转发时参数被批处理拆掉（实测报 pnpm 无效依赖名）。目前稳定做法是上面的 `git clone` + `link:`。

如果同一包名已经装过，再装另一个路径 / 版本会报冲突或重复安装：

```powershell
dsh plugin --profile desktop remove dsh-plan-quota
dsh plugin --profile desktop add link:<本仓库绝对路径>\plugins\dsh-plan-quota
```

装完如果界面没有变化，先刷新页面；仍没有就完全退出 DSH 再启动。插件以绝对路径链接登记在 profile 里，**仓库换位置后必须重装并完全重启**；只重装不重启时，旧进程可能仍缓存旧的包解析路径。

## 验证

```powershell
cd <本仓库绝对路径>
node tests/run.mjs
```

当前 7 个测试文件：Host / 逻辑 / 渲染三组插件测试，以及设计规范、设置节、详情页、预览隐私契约。测试全部使用虚构数据与假上下文，不访问真实网关或真实会话。

装好后在界面里检查：

1. 输入框下沿统计行出现「额度」「今日」两颗胶囊，位置在 DSH 自带 activity / usage 之后、上下文环之前。
2. 打开 **设置**，左侧导航出现「套餐余额」：有显示偏好、刷新间隔、已发现服务及凭据管理。
3. 「额度」弹层中当前会话所选的模型服务排第一，其他套餐折叠；缺凭据的服务给「去设置 / 管理服务」入口。
4. 若使用 DSH Desktop 并想确认 Host 路由有没有注册：在浏览器开发者工具里看 `/plugins/dsh-plan-quota/snapshot` 是否返回 200 JSON；或运行 `node tools/repro-plugin-inject.mjs plugins/dsh-plan-quota`（真 Cordis，只验证 `webServer` 注入与路由注册）。

## 当前依赖的 DSH 接口（升级后先查这里）

- **slot `conversation.composer.dock`**（list / session）：输入框卡片下沿统计行。注册项 `id: plan-quota`、`order: 2`；两颗胶囊由同一组件渲染。
- **slot `settings.section`**（list / root）：设置导航根级一节。注册项 `id: plan-quota`、`order: 40`、`locale` 命名空间为 `plan-quota`。
- **`settingsNavigation` 服务**（可选，通过 `ctx.get('settingsNavigation')` 读取）：`open({ section })` 打开设置页。`section: 'models'` 是内置模型设置；`section: 'plan-quota'` 是本插件设置页。该服务缺失时，弹层和空态不显示对应按钮，不影响渲染。
- **`ctx.remote.$on('settings/document-updated', …)`**：换模型后 300ms 防抖重拉一次本地快照；客户端 `inject` 需要 `remote`，`package.json` 的 `dsh.client.inject` 包含 `@deepseek-ai/dsh-api-remotes`。
- **`useSessions` 标准 kit**：读取主视图会话（`retainedBy.mainView > 0`）的 `modelSelection` 投影（`projectionsBySession[id].values.modelSelection`，wire view 为 `{ lastUsed, next }`），实时决定「当前使用」的服务；取不到时退回 Host 快照里的 `selection`。
- **Host `ctx.webServer.register({ kind: 'exact', path, handler })`**：注册快照与凭据相关路由。Host 入口必须 `export const inject = ['webServer']`，否则 Cordis 的兄弟服务访问会抛错且所有路由静默缺失。
- **Host `ctx.credentials`**（通过 `ctx.get('credentials')`）：`resolve` / `set` / `unset` / `describe`。用于读模型服务的 API Key、保存 new-api 个人访问令牌、保存千问控制台登录态。浏览器永远拿不到已写入的密钥。
- **`ctx.configEditor.configuration()`**：读取模型提供商配置（`entry.options.config.providers`）做自动发现；`@deepseek-ai/dsh-llm-*` 行的 `providers` 表提供 `baseURL` 与 `apiKeyEnv`。
- **`ctx.deepseekAccount.getState()/getBalance(client)`**：DeepSeek 登录账号余额。
- **`ctx.agentDefaultModel.currentSelection()`**：进程级默认模型路由，作为会话实时选择的兜底。
- **`ctx.get('sessionQuery')`**：`listSessions()`、`readSession(id)`；配合 `sessionProjections` / `sessionProjectionCache` 的 `tokenUsage` 在 Host 侧统计今日四桶。事件与投影口径见插件 README 与源码注释。

## 常见故障

### 挪动仓库 / 更新后插件完全不出现

完全退出并重新启动 DSH。只刷新页面不够（`client-modules` 的包元数据与启动图是在进程启动时建立的）；装完仍看不到时检查 `dsh plugin --profile desktop why dsh-plan-quota` 与插件页面的错误提示。

### 「今日」显示读取中 / 需要重启

`index.js` 改动或升级包含 Host 半侧变更的版本后必须先完全重启 DSH；仅刷新页面只更新浏览器端。旧 Host 返回的快照没有 `today` 字段时，界面会如实提示，不会用 `0` 冒充。

### 余额显示「需令牌 / 需登录 / 需配置 / 读取失败」

打开 **设置 → 套餐余额** 查看每个服务的原因：缺 PAT 的 new-api 网关直接粘贴个人访问令牌；千问需要完成一次控制台登录；缺 API Key 的服务在「模型」设置里补全；其余读取失败会给出 HTTP / 网关原文。不要把个人令牌贴到 issue 或聊天里。

### 设置页偏好不生效 / 换浏览器后丢失

「今日 Token 用量」开关和刷新间隔存在当前浏览器的 `localStorage`（`dsh-plan-quota/preferences/v1`），不随账号同步。余额与凭据来自 Host，换浏览器后重新刷新即可读取；凭据仍在本机 DSH 中。

## 生成界面预览图（维护者）

需要本机安装 DSH Desktop 与 Microsoft Edge（或设置环境变量 `EDGE_PATH` 指向浏览器可执行文件）。如果在受限沙箱里运行，headless Edge 可能因命名管道权限失败，需要在正常用户环境运行。

```powershell
$asar = "<DSH 安装目录>\resources\app.asar"
node tools/asar-extract.mjs $asar "dsh-client-ui-theme/" ref-theme2/ "dsh/node_modules/@deepseek-ai/"
node tools/theme-tokens.mjs
node tools/detail-quota.mjs --shot
```

产物为 `plugins/dsh-plan-quota/docs/preview.png`（设置页）与 `preview-popover.png`（输入框下沿弹层）。图全部来自当前发布组件的真实渲染，fixture 在 `tools/detail-quota.mjs` 里，必须保持为虚构数据。
