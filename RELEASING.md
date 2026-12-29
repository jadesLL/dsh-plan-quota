# 发布手册

这份手册给以后负责把 **dsh-plan-quota** 发到 npm / GitHub 的维护者看。账号登录和 token 永远只留在本机，**不要写进仓库、聊天记录或发布产物**。

> **当前发布方式（2026-12-30）：只通过公开 GitHub 仓库发布，不发布 npm。** 下面的 npm 步骤仅作为以后可选方案保留，不是继续使用本插件的前提。

## 0. 发布前检查

1. 版本号在 [`plugins/dsh-plan-quota/package.json`](plugins/dsh-plan-quota/package.json)，遵循语义化版本；当前是 `1.2.0`。`engines.dsh` 必须覆盖要支持并实测过的运行版本（当前 `^0.4.0-rc.1`）。
2. 更新 [`README.md`](README.md)、插件 README、`docs/DETAIL*.md` 与 `locale/*.json` 的 `meta.description/title`；有界面改动时重截两张预览图：

   ```powershell
   node tools/detail-quota.mjs --shot
   ```

3. 跑全套测试，确保 `git status` 干净：

   ```powershell
   node tests/run.mjs
   git status --short --branch
   ```

4. 扫描准备公开的内容，确认没有真实网关 / 账号 / 余额 / 本机路径：不要只看当前树，也要确认公开历史里没有它们（见第 2 步的 `public` 分支）。
5. 确认 npm 包名可用或已有版本可更新；当前包名 `dsh-plan-quota` 在 2026-12-30 查询为 404（未占用）。

## 1. 可选：以后发布到 npm（当前不发布）

在插件目录发布，账号需要有 `dsh-plan-quota` 的发布权限。若机器没有独立 `npm`，可用 DSH 自带的 pnpm 11（在 PowerShell 里把路径换成实际安装目录）：

```powershell
$node = "$HOME\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
$pnpm = "$HOME\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs"
& $node $pnpm login --registry https://registry.npmjs.org/
```

登录会打开浏览器或给出确认链接；全程由账号本人在本机完成。随后：

```powershell
Push-Location plugins\dsh-plan-quota
& $node $pnpm pack --pack-destination ..\..\preview       # 先看 tarball 内容
& $node $pnpm publish --dry-run --access public --registry https://registry.npmjs.org/
& $node $pnpm publish --access public --registry https://registry.npmjs.org/
Pop-Location
tar -tzf preview\dsh-plan-quota-<version>.tgz
```

- 发布前核对 tarball 只含 `package.json`、`client.js`、`index.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs/*`、`README.md`、`LICENSE`；测试、工具、本机配置、`ref/`、`preview/` 不能进包。
- `publishConfig.access=public` 已写在 `package.json`；`--access public` 是显式双保险。
- 不要把 npm token 写进 shell 历史或仓库；如果 CI 发布，使用仓库 Secrets / npm Trusted Publishing，并在发布前人工核对版本与产物。
- 发布后用 npm registry 检查版本：

  ```powershell
  node -e "fetch('https://registry.npmjs.org/dsh-plan-quota/latest').then(r=>r.json()).then(x=>console.log(x.name, x.version, x.dist.tarball))"
  ```

## 2. 准备并推送公开 GitHub 仓库

公开 GitHub 仓库已上线：<https://github.com/jadesLL/dsh-plan-quota>，`v1.2.0` 标签指向首次公开提交 `eb8545c`。本地 `main` 可能带着早期其他插件与真实数据，**不要直接 `git push origin main` 或把 `main` 推送到 `github`**。

### 已发布仓库的日常更新

本地 `public` 分支跟踪 `github/main`，它只包含清理后的历史。后续改动应落到这个分支并正常追加提交，然后推送：

```powershell
git switch public
# 修改、node tests/run.mjs、提交
git push github public:main
git tag -a v<version> -m "dsh-plan-quota <version>"
git push github refs/tags/v<version>
```

如果当前工作基于带私有历史的本地 `main`（该分支不能公开推送），可以只把已核对、已测试的**文件树**拿过来形成一个以 `public` 为父提交的新提交，然后再推 `public:main`；不要把 `main` 合并进 `public`。

### 首次发布 / 必须重建干净公开历史时

只有在新仓库首发或公开历史被污染、需要整体替换时，才从 `main` 的当前树创建**无父提交的单根提交**（会改写公开历史，需谨慎并在确认远端允许后强制推送）：

```powershell
$tree = (git rev-parse 'main^{tree}').Trim()
$commit = ('feat: 首次公开发布 dsh-plan-quota <version>' | git -c user.name='dsh-plan-quota contributors' -c user.email='noreply@example.com' commit-tree $tree).Trim()
git branch -f public $commit
git tag -f v<version> public
git bundle create "preview\dsh-plan-quota-<version>-public.bundle" public
git archive --format=zip --prefix="dsh-plan-quota-<version>/" public -o "preview\dsh-plan-quota-<version>-source.zip"
```

- 本仓库的 `github` remote 已指向公开仓库；在新机器上首次发布时先在 GitHub 建空仓库（不要初始化 README / license）并让本机 Git 登录该账号。
- 核对远端 URL 后只推 `public`；已公开仓库的日常更新用普通追加快进推送，不要重建单根提交或强推：

  ```powershell
  git push github public:main
  ```

- 推送前/后核对：

  ```powershell
  git log --oneline public          # 只应包含公开的清洗后提交，没有旧插件/私有提交
  git ls-tree -r --name-only public # 只应有当前插件、测试、工具与文档
  ```

- 发布前还要检查公开分支里没有任何真实网关 / 账号 / 余额 / 本机路径。私有标识的检查清单只保存在本机私有备份中，不要把它、真实值或正则写进公开仓库、公开 CI 或这份手册。
- 私有 Gitea 备份与公开 GitHub 分开：**不要**把 `backup/*`、旧私有历史或带真实数据的提交推到公开仓库。GitHub 上可以发布 Releases，附上 `npm pack` 的 tarball 与校验和文件。

## 3. 发布后验证（安装者视角）

1. 在一个干净的 DSH profile 里从公共 registry 安装（不要用本地 `link:`）：

   ```powershell
   dsh plugin --profile test-public add dsh-plan-quota@<version>
   ```

2. 启动该 profile 后检查：
   - 输入框下沿出现「额度 / 今日」两颗胶囊，缺凭据时显示短状态；
   - 设置导航出现「套餐余额」，显示偏好与凭据管理可操作；
   - 插件页概述显示详情图与简介，没有「包元信息错误」。
3. 也可在测试会话里检查 Slots：`conversation.composer.dock` 中有 `plan-quota`（order 2、active），`settings.section` 中有 `plan-quota`（order 40、active）。
4. 没有真实窗口控制权时要如实写明未逐像素验收；预览图只能证明真实组件渲染结果，不能证明悬停、动画、窄屏和实际点击手感。
5. 清理测试 profile：`dsh plugin --profile test-public remove dsh-plan-quota`（如凭据被写入测试 profile，同时清理测试凭据）。

## 4. 发布失败 / 回滚

- 如果 `pnpm publish` 报未登录：重新在第 1 步登录；不要绕过 registry 或使用别人的 token。
- 如果包名冲突或版本已存在：不要覆盖重发，提升一个补丁版本并重新跑测试、打包、发布。
- 如果公开后发现真实数据：立刻停止继续推送，移除公开仓库（或联系管理员）、更换暴露的凭据，再按干净历史重建；npm 包不能删除再发同版本，只能发新版本修正内容。
- npm 发布不可真正“热修”；始终以新版本号向前修复。
