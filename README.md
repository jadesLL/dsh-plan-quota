# dsh-plan-quota

DeepSeek Harness（DSH）Web 界面插件 **套餐余额** 的公开仓库：在输入框下沿查看当前套餐额度、各平台余额和今日 Token 用量，在独立的 DSH 设置页管理凭据与显示偏好。

公开仓库：<https://github.com/jadesLL/dsh-plan-quota> · npm 包名：`dsh-plan-quota`（发布准备完成，截至 2026-12-30 尚未上传 registry） · 已验证 DSH `0.4.0-rc.1`。

![套餐余额设置页（虚构示例数据）](plugins/dsh-plan-quota/docs/preview.png)

## 安装

### 从 GitHub 源码安装（当前可用）

```powershell
git clone https://github.com/jadesLL/dsh-plan-quota.git dsh-plan-quota
dsh plugin --profile desktop add link:C:/path/to/dsh-plan-quota/plugins/dsh-plan-quota
```

把 `C:/path/to/dsh-plan-quota` 换成你克隆下来的仓库绝对路径。也可以在 DSH 的 **插件 → 添加插件** 里填插件目录 `plugins/dsh-plan-quota` 的绝对路径。如果界面尚未出现，请完全退出并重启 DSH。

### 从 npm 安装（发布后可用）

`dsh-plan-quota` 的 npm 包尚未上传到公共 registry；发布后可直接在 DSH 里装：

```powershell
dsh plugin --profile desktop add dsh-plan-quota
```

也可以在 **插件 → 添加插件** 里输入包名 `dsh-plan-quota`。

详细说明、凭据配置、支持的服务、已知限制与高级配置见 [插件文档](plugins/dsh-plan-quota/README.md)。

## 仓库结构

| 路径 | 作用 |
|---|---|
| [`plugins/dsh-plan-quota/`](plugins/dsh-plan-quota/) | 可安装、可发布的插件包（含 npm 发布用的 README、LICENSE、docs） |
| [`tests/`](tests/) | 自动发现的测试：Host 路由 / 客户端纯逻辑 / 真组件渲染 / 界面规范 / 详情页与预览隐私 |
| [`tools/`](tools/) | 开发工具：读取 DSH 安装包里的实现、重新生成真实组件预览图 |
| `AGENTS.md` / `UI-STYLE.md` | 仓库作业约定与界面规范（给后续维护者） |
| `INSTALL.md` | 本地开发安装与常见故障 |
| [`RELEASING.md`](RELEASING.md) | npm 发布、干净 GitHub 历史与发布后验证手册 |

## 开发

```powershell
node tests/run.mjs
```

测试不访问真实网关、不读取真实会话；所有示例余额、地址和账号都是虚构数据。重新生成预览图：

```powershell
node tools/asar-extract.mjs "<DSH 安装目录>/resources/app.asar" "dsh-client-ui-theme/" ref-theme2/ "dsh/node_modules/@deepseek-ai/"
node tools/theme-tokens.mjs
node tools/detail-quota.mjs --shot
```

## 许可证

[MIT](plugins/dsh-plan-quota/LICENSE)
