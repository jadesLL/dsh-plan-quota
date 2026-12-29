# UI-STYLE.md — 套餐余额插件界面约定

这份文件是**契约**，不是建议：`tests/ui-style/ui-style.test.mjs` 逐条卡 `plugins/dsh-plan-quota/client.js` 里的 CSS 与渲染测试里的关键规则。基准取自本机 DSH 安装目录 `app.asar` 里的真实包，不凭记忆。

| 用途 | DSH 包（`app.asar` → `dsh/node_modules/@deepseek-ai/`） | 文件 |
|---|---|---|
| 按钮 / 标签 / 开关 / 下拉 / 状态点 / 输入框 | `dsh-client-ui-primitives` | `lib/{Button,Pill,Tag,Switch,StateDot,Input,Menu,MenuSurface}.module.css`、`lib/settings-form/{fields,SettingsForm}.module.css` |
| 颜色 / 半径 / 字号 / 阴影 / 焦点环 / 菜单材质 token | `dsh-client-ui-theme` | `lib/client.js` 内联 token 表；用 `tools/theme-tokens.mjs` 生成代码快照 |
| 设置面板外观 | `dsh-client-ui-settings-general` / `dsh-client-ui-plugin-manager` | 设置壳、原生按钮与字段 |

```powershell
$asar = "<DSH 安装目录>\resources\app.asar"
node tools/asar-extract.mjs $asar "dsh-client-ui-primitives/" ref-primitives/ "dsh/node_modules/@deepseek-ai/"
node tools/asar-extract.mjs $asar "dsh-client-ui-theme/" ref-theme3/ "dsh/node_modules/@deepseek-ai/"
node tools/theme-tokens.mjs        # → preview/dsh-tokens-*.css + tests/fixtures/dsh-theme-tokens.json
```

DSH 升级后重跑 `tools/theme-tokens.mjs` 刷新 token 快照；快照变了按下面的契约复核新增 / 失效的 token。

## 1. Token

- 颜色 / 面 / 文字 / 状态**只用 `--dsw-*` token**。CSS 里不出现 `#hex` / `rgb()` / `hsl()`。
- 引用的 token 必须是 `tests/fixtures/dsh-theme-tokens.json` 里真实存在的名字。写错名字（例如 `--dsw-alias-state-warning-primary`，真名是 `--dsw-alias-state-warn-primary`）不会报语法错，只会在计算值时整条作废。
- 状态色走 `--dsw-alias-state-{success,warn,error,business,idle}-primary`；需要淡底时用 `color-mix(in srgb, var(--dsw-alias-state-*) 10%, transparent)` 或透明度，不自造颜色。

## 2. 半径（`--dsw-radius-*`）

| 值 | 用在哪 |
|---|---|
| `--dsw-radius-sm`（8px） | 统计胶囊（`.pq-dock-pill`）、弹层里的 28px 动作键 / 图标键、折叠行、紧凑表单块 |
| `--dsw-radius-md`（12px） | 设置页 32px 按钮 / 34px 字段、下拉、输入框、卡片内容块、指标条 |
| `--dsw-radius-lg`（16px） | 弹层外壳（`.pq-popover`）、设置页的列表卡 / 服务卡、空态卡 |
| `--dsw-radius-xs`（4px） | 色块等微结构 |
| `999px` / `50%` | 胶囊、状态点、开关、进度条、圆形键 |

裸的 `6px/7px/10px` 等值一律不进 CSS；`tests/ui-style` 会卡。按钮 / 输入控件实际高度只走文档里的 32/34（设置页）与 28/32（弹层）两档。

## 3. 字号阶梯

只走 **11 / 12 / 13 / 14 / 16 / 20 / 24**（`--dsw-font-xxxs-11`、`xxs-12`、`xs-13`、`s-14`、`base-16`、`l-20`、`xl-24`），没有半像素。

| 位置 | 取值 |
|---|---|
| 设置页标题 `.pq-set-title` | 16px / 24px，weight 500 |
| 设置页说明 `.pq-set-desc` | 13px / 18px，`label-tertiary` |
| 分区标题 / 行标题 / 主标签 | 13px / 20px，weight 500（行标签可 500，说明 400） |
| 服务卡标题 | 14px / 22px，weight 500 |
| 正文 / 数字 | 12–13px；金额与计数带 `font-variant-numeric: tabular-nums` |
| 弹层标题、卡片标题、主数字 | 13px / 16px / 20px（今日合计最大 20px） |
| 附注、页脚、徽标 | 11px / 17px |

## 4. 控件几何

- **发丝线**：`border: .5px solid var(--dsw-alias-border-l{1..4})`；不用 `1px solid var(--dsw-alias-border-*)`。
- **设置页控件原生档**：
  - 按钮 `.pq-set-btn`：`height:32px; padding:0 12px; radius-md; font-size:13px; line-height:20px`；quiet 变体去掉描边，primary 用 `--dsw-alias-button-primary-fill` + `--dsw-alias-label-primary-foreground`，danger 变体用 error 色与 `interactive-bg-hover-danger`。
  - 输入框 / 下拉 `.pq-set-input` / `.pq-set-select`：`height:34px; padding:0 12px; radius-md; .5px solid border-l4; bg-layer-3; 13px`；聚焦时 `border-color: state-business-primary` + 内阴影，不加粗 2px 外环。`option` 要显式写背景与文字色，避免深色主题下被系统渲染成白底白字。
  - 开关 `.pq-set-switch`：36×20，`role="switch"` + `aria-checked`，关闭态 `border-l3`，开启态 `brand-primary`，滑块 16px 圆，`translateX(16px)`。
- **弹层紧凑档**：动作键 `.pq-btn` 28px / `radius-sm` / 12px；图标键 28px 方形；触发器胶囊 22px 高、`radius-sm`、12px，与 DSH 统计行同几何。弹层内不放长表单。
- **胶囊 / 标签**：`999px`；说明型标签 11/17px，至少带语义色描边或模块面，不能只靠颜色区分状态。状态点照原生 StateDot：10px 槽位，`::after { inset:20%; background: currentColor }`。
- **设置页行**：`.pq-set-row` 两列（标签 + 控件），行间 `.5px` 分隔线；窄于 520px 时收成单列。服务卡用 `.pq-set-provider`，状态胶囊 `.pq-set-pill`，读数条 `.pq-set-metrics`。

## 5. 交互态

- 悬停只换交互态填充：`--dsw-alias-interactive-bg-hover`（按下 `-active`，危险 `-hover-danger`，实心主按钮 `button-primary-hover`）。**不要用 `--dsw-alias-bg-layer-*` 做 hover 背景**：浅色主题下它是纯白，拖到白底上等于没反应。
- 禁用：`opacity:.4` + `cursor:not-allowed`（按钮 / 输入）或 `default`（开关）；不要只改文字颜色。
- 焦点：可点、可输入控件都要 `:focus-visible`；普通按钮用 `outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`，输入框用边框 + 内阴影。新增 `.pq-set-btn` / `.pq-set-switch` / `.pq-set-select` / `.pq-set-input` 会被 style 测试检查。
- 动效：过渡用已有 `--ds-transition-duration-fast` 与 `--ds-ease-in-out`；有 `@keyframes` / `animation` 必须写 `@media (prefers-reduced-motion:reduce)` 关闭或减轻。

## 6. 浮层（弹层 / 菜单 / 浮卡）

菜单面 + 背景模糊 + prominent 阴影，是 DSH 里浮层的统一材质：

```css
.pq-popover{
  border:0;
  border-radius:var(--dsw-radius-lg);
  background:var(--dsw-menu-surface-fill);
  backdrop-filter:var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color:var(--dsw-alias-border-l1);
  box-shadow:var(--dsw-elevation-prominent);
  --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);
}
```

描边由阴影 token 自带，不再另写 `border`（`border:0` 是为了清掉 UA / 继承值）。浮层通过 `react-dom.createPortal` 挂到 `document.body`，定位贴触发器上方、视口边距 12px；不能用带硬编码颜色的兜底，浅色主题会发黑。

## 7. 当前落点（只有这一个插件）

| 位置 | 组件 | 作用 |
|---|---|---|
| `conversation.composer.dock`（id `plan-quota`, order 2） | `PlanQuotaDock` | 两颗统计胶囊 `额度` / `今日`；点开各自弹层。额度胶囊跟随当前会话的模型选择；缺凭据时短状态「需令牌 / 需登录 / 需配置 / 读取失败」，不显示无意义的「—」。设置关闭「今日」时只渲染额度胶囊。 |
| `settings.section`（id `plan-quota`, order 40） | `PlanQuotaSettings` | 设置页整页壳 `.pq-set`：显示与刷新偏好（`.pq-set-switch` / `.pq-set-select`）+ 服务与凭据列表（`.pq-set-provider`）。凭据表单只在这里出现：令牌输入 `.pq-set-input`、保存 / 更换 / 清除（二次确认）、千问登录 / 重登、只读来源说明。设置导航入口用可选 `settingsNavigation.open({ section })`。 |

弹层只负责查看与刷新：当前服务卡 + 折叠的其他套餐 + 缺凭据时的 `去设置` CTA + 页脚 `管理服务`。今日弹层的四桶构成条、按会话明细、未读到提示与来源时间保持原有结构。

## 8. 怎么验

```powershell
node tests/run.mjs                              # 全部 7 个测试文件
node tools/detail-quota.mjs --shot              # 真实组件 + 虚构数据 → docs/preview.png / docs/preview-popover.png
```

- 真实像素：`tools/detail-quota.mjs --shot` 用 `preview/dsh-tokens-dark.css` 与 `dsh-design-platform.css` 渲染当前发布组件。**它不能替代真实 DSH 窗口里对悬停、键盘焦点转移、动画与窄屏的验收**；交付时没在真实窗口看到的部分要写明。
- 两个易踩的 CSS 坑：
  1. CSS 是模板字面量。注释里写裸反引号会提前截断字符串（甚至让整块 JS 语法错误）；要引用选择器就用中文引号或反引号外的写法。
  2. 测试先 strip 注释再检查声明；写在注释里的「不要这样写」不参与规则，但实际规则必须按契约写。
