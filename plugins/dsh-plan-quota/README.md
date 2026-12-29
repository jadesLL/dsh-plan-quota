# dsh-plan-quota · 套餐余额

一个 [DeepSeek Harness（DSH）](https://deepseek-harness.github.io/deepseek-harness/zh/guide/quickstart) Web 界面插件：在输入框下沿的统计行里显示**当前套餐额度 / 账户余额**与**今日 Token 用量**，并在 DSH 设置里提供独立的一页「套餐余额」，集中管理凭据、登录态、显示开关与自动刷新间隔。

已验证环境：DSH `0.4.0-rc.1`（`engines.dsh: ^0.4.0-rc.1`）。

![套餐余额设置页：显示与刷新偏好，以及服务与凭据列表（示例数据）](docs/preview.png)

## 功能

- **输入框下沿两枚统计胶囊**：「额度」跟随当前会话所选的模型服务，换模型或换会话即时切换；缺凭据时显示「需令牌 / 需登录 / 需配置 / 读取失败」等短原因，不再一律显示 `—`。「今日」显示当天零点到此刻的 Token 总量。
- **额度明细弹层**：当前在用的服务排在最上面，其余套餐默认折叠，可按首字母展开；每张卡展示真正的余额 / 用量 / 重置时间，并可手动刷新。
- **独立的设置页**：DSH 设置导航根级新增「套餐余额」一节，管理显示偏好和各平台凭据；凭据表单不再挤在弹层里。
- **今日 Token 明细**：点开「今日」看四个用量桶（未缓存输入 / 输出 / 缓存读 / 缓存写）与按会话明细。
- **凭据只留在本机**：API Key、个人访问令牌和千问控制台登录态只在 DSH Host 侧使用，浏览器页面不保存密钥。

![输入框下沿的「额度 / 今日」胶囊与展开的额度弹层（示例数据）](docs/preview-popover.png)

## 安装

### 从 GitHub 源码安装（当前可用）

```powershell
git clone https://github.com/jadesLL/dsh-plan-quota.git dsh-plan-quota
dsh plugin --profile desktop add link:C:/path/to/dsh-plan-quota/plugins/dsh-plan-quota
```

把 `C:/path/to/dsh-plan-quota` 换成你克隆下来的仓库绝对路径；也可以在 DSH 的 **插件（Plugins）→ 添加插件（Add plugin）** 里填目录 `plugins/dsh-plan-quota` 的绝对路径。`desktop` 是 DSH 桌面端的默认 profile 名；其他 profile 换成对应名字即可。

> 在 Windows PowerShell 中不要把带 `&path:` 的 GitHub spec 直接交给 `dsh plugin add`：DSH CLI 的批处理包装可能拆掉参数，导致安装失败（实际踩到）。请先用上面的 `clone` + `link:` 方式。

### 从 npm 安装（待发布）

`dsh-plan-quota` 的 npm 发布包已准备好，但尚未上传公共 registry。发布后可以直接：

```powershell
dsh plugin --profile desktop add dsh-plan-quota
```

也可以在 **添加插件** 里输入包名 `dsh-plan-quota`。

安装或更新后，如果界面没有立刻出现，请**完全退出并重启 DSH**（复制清单、Host 路由和浏览器端模块都在启动时装载）。卸载：

```powershell
dsh plugin --profile desktop remove dsh-plan-quota
```

> 卸载不会自动删除凭据库里的个人访问令牌 / 千问登录态；如果不再使用，请在卸载前于设置页清除令牌，或到 `$DSH_HOME/.credentials.yaml` 的 `refs` 中手动删除对应条目。不要直接删除整个凭据文件。

## 使用

### 1. 自动发现服务

插件会从 DSH「模型」设置里读取已配置的模型提供商（`baseURL` 与 `apiKeyEnv`），按地址识别类型；不需要在这里重复填 API Key。在 DSH 模型设置里添加了新的提供商后，这里会自动出现对应的余额卡。

| 服务 | 识别依据 | 展示内容 |
|---|---|---|
| OpenCode Go | `baseURL` 含 `/zen/go` | 5 小时 / 每周 / 月度用量百分比与重置时间 |
| DeepSeek 开放平台 | `api.deepseek.com` | API 账户余额、赠送 / 充值明细 |
| DeepSeek 账号 | DSH 当前登录账号 | 账号余额（随 DSH 登录态） |
| Command Code | `api.commandcode.ai` | 5 小时 / 每周额度与月度余额（使用同一把 Provider API Key；用量接口来自社区适配，平台改动时可能失效） |
| 千问AI平台 | `*.qianwenai.com` / `*.qianwenaiapi.com` | Token Plan 套餐额度与钱包余额（需要一次控制台登录） |
| new-api 系网关 | 其余 OpenAI 兼容地址 | 账号余额 / 账号已用（需要个人访问令牌；relay key 只能探测 token 级额度，不作为账号余额展示） |

### 2. 管理凭据（设置 → 套餐余额）

- **new-api 网关 · 个人访问令牌（PAT）**
  - 在网关控制台的「个人资料 → 访问令牌 / Access Token」生成并复制。
  - 打开 DSH **设置 → 套餐余额**，找到对应服务，粘贴令牌后点「保存」。
  - Host 会立即重新验证连接。保存成功后，卡片上显示「令牌已保存」，可「更换令牌」或「清除令牌」（清除前会二次确认）。
- **千问AI平台 · 控制台登录**
  - 在设置页找到千问卡片，点「登录千问AI平台」。
  - 按提示在浏览器打开授权页并确认授权；完成后页面会自动刷新余额。
  - 登录态过期或被拒绝后，卡片会显示原因与重新登录入口。
- **只读凭据来源**：如果令牌由启动环境提供（如 `MY_GATEWAY_CONSOLE_TOKEN=...` 环境变量），设置页会说明来源并禁用修改；请到启动 DSH 的环境里更新。
- **API Key 缺失**：设置页会给出「打开模型设置」入口，把提供商的 API Key 补全后自动恢复。

令牌通过本机 Host 路由写入 DSH 凭据库（`ctx.credentials`，文件位于 `$DSH_HOME/.credentials.yaml` 的 `refs`）；浏览器只提交表单，不回显、不保存已写入的密钥。凭据名称通常由 API Key 引用名推导：`<PROVIDER>_API_KEY` → `<PROVIDER>_CONSOLE_TOKEN`；自动发现的行可在模型提供商配置里用 `consoleTokenEnv` 显式指定。

### 3. 显示与刷新偏好

设置页里的偏好保存在当前浏览器的 `localStorage`（键 `dsh-plan-quota/preferences/v1`），不包含任何密钥：

- **今日 Token 用量**：关闭后输入框下沿只保留「额度」胶囊，不占位置。
- **自动刷新间隔**：可选「跟随插件配置」或 1 / 5 / 15 / 30 分钟。插件配置里的 `refreshSeconds` 是默认值；弹层与设置页里的「刷新」始终可手动触发一次重查。

## 数据口径与已知限制

- 余额和套餐数据由 Host 按 `cacheSeconds` / `refreshSeconds` 缓存查询，**不是实时余额**；充值后想立刻看到，请点面板里的「刷新」。
- OpenCode Go 接口只返回百分比，不返回金额；Command Code 官方 Provider API 文档未列用量端点，如平台调整接口，卡片会显示读取失败而不是猜测数字。
- 千问控制台接口字段按官方 CLI 的用法解析；若平台返回结构变化，会显示「接口返回结构不认识」等活动原因。
- 今日统计只算 Host 本地时区「今天零点」之后的模型用量，四桶口径与 DSH 的 `tokenUsage` 投影一致（同 `(turn, step)` 重试取最终样本、fork 继承前缀不重复计算）。今天没被提示过且已不在内存里的跨天旧会话，零点之后的那一小段可能未计入；这是避免每天扫描全部历史日志的已知取舍。
- 「今日」是采样值：正在运行的一轮会在下一次刷新（或手动刷新）时计入。
- 千问「没有订阅 Token Plan」时会照常显示钱包余额；两个数都读不到才报错。

## 高级配置

设置页负责显示偏好和凭据；其余高级选项在插件行的 `config` 中覆盖（都有默认值）。配置位于 DSH profile 的插件配置中，不需要改插件源码。

| 键 | 默认 | 说明 |
|---|---|---|
| `providers` | `[]` | 显式提供商：`{ id, label, kind?, baseUrl, apiKeyEnv, consoleTokenEnv? }`；优先级高于自动发现 |
| `discover` | `true` | 是否从 DSH 模型提供商自动发现 |
| `includeAccount` | `true` | 是否显示 DeepSeek 账号卡 |
| `timeoutMs` | `10000` | 单次上游请求超时（2000–30000） |
| `cacheSeconds` | `20` | Host 探测快照缓存秒数（0–600）；`?refresh=1` 穿透 |
| `refreshSeconds` | `300` | 默认前端刷新间隔（60–7200）；用户在设置页另选的间隔优先 |
| `today` | `true` | 是否在 Host 侧统计今日 Token 用量 |
| `todaySessions` | `5` | 今日弹层最多列几个会话（0–20） |

## 隐私与网络

- 余额 / 用量请求由 DSH Host 发起，浏览器只从本机 `/plugins/dsh-plan-quota/snapshot` 读取脱敏 JSON。
- API 密钥永远不会下发到浏览器；令牌保存接口只接受本机 loopback 来源、仅 POST、请求体上限 4 KB。
- 所有请求只发往你配置的模型提供商或对应控制台（OpenCode、DeepSeek、千问等）；插件没有遥测、统计或外部上报。
- 仓库里的预览图和示例数据全部为虚构演示数据，不包含真实账号、余额或本机路径。

## 开发与测试

```powershell
node tests/run.mjs                              # 全部测试（7 个文件）
node tests/dsh-plan-quota/host.test.mjs         # Host：解析 / 发现 / 快照路由 / 凭据路由 / 今日统计
node tests/dsh-plan-quota/logic.test.mjs        # 客户端纯逻辑：格式化 / 消毒 / 状态 / 浏览器偏好
node tests/dsh-plan-quota/render.test.mjs       # 真组件渲染：胶囊 / 弹层 / 设置页 / CSS token
```

测试直接抽取发布代码里的 `#region pure-logic` 区段在 Node 里求值，并在最小 React/ctx 替身上真实渲染组件；Host 测试用假网关与假会话日志，不发真实网络请求。

重新生成两张预览图（需要本机安装 DSH 桌面端与 Microsoft Edge，或设置 `EDGE_PATH`）：

```powershell
# 先从 DSH 的 app.asar 解出主题包并生成深色 token
node tools/asar-extract.mjs "<DSH 安装目录>/resources/app.asar" "dsh-client-ui-theme/" ref-theme2/ "dsh/node_modules/@deepseek-ai/"
node tools/theme-tokens.mjs
node tools/detail-quota.mjs --shot
```

## 许可证

[MIT](LICENSE)
