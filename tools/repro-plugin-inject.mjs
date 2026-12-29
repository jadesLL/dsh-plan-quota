/**
 * 用**真的 Cordis**（从本机 DSH 安装目录的 app.asar 里现取）验证 Host 半侧能不能起来。
 *
 * Cordis 的 ctx 代理只让「祖先 fiber provide 的服务」免声明访问；webServer 在 DSH 里是另一个
 * 兄弟插件 provide 的。Host 半侧漏了 `export const inject = ['webServer']` 时，apply() 会在
 * 第一次 `ctx.webServer.register(...)` 抛 `cannot get property "webServer" without inject`，
 * 异常被 Cordis 收进 fiber（只进 logger）→ 所有路由静默缺失。这个脚本把抛错和实际注册上的路由
 * 都打印出来，用退出码当结论。
 *
 * 用法（从仓库根跑）：
 *   node tools/repro-plugin-inject.mjs plugins/dsh-plan-quota
 *   DSH_ASAR=<app.asar 路径> node tools/repro-plugin-inject.mjs plugins/dsh-plan-quota
 */
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readAsar, readEntry, walk } from './asar.mjs'

const target = resolve(process.argv[2] ?? 'plugins/dsh-plan-quota')
const asarPath = process.env.DSH_ASAR ?? join(
  process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Local'),
  'Programs', 'DeepSeek Harness', 'resources', 'app.asar',
)
if (!existsSync(asarPath)) throw new Error('找不到 DSH 安装包：' + asarPath + '（可用 DSH_ASAR 指定）')

/** 从 app.asar 里把 cordis / cosmokit 铺成一份可 import 的 node_modules 布局。 */
function stageCordis() {
  const asar = readAsar(asarPath)
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cordis-repro-'))
  for (const pkg of ['cordis', 'cosmokit']) {
    const prefix = `dsh/node_modules/@deepseek-ai/${pkg}/`
    const dest = join(dir, 'node_modules/@deepseek-ai', pkg)
    for (const entry of walk(asar.header)) {
      if (entry.unpacked || !entry.path.startsWith(prefix)) continue
      const out = join(dest, entry.path.slice(prefix.length))
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, readEntry(asar, entry))
    }
    if (!existsSync(join(dest, 'package.json'))) throw new Error(`asar 里没有 ${pkg}：${asarPath}`)
  }
  return join(dir, 'node_modules/@deepseek-ai/cordis/lib/index.js')
}

// 别读写真配置 / 真凭据：loadStoredConfig() 认 $DSH_HOME；本脚本只关心路由注册。
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-inject-repro-'))

const { Context } = await import(pathToFileURL(stageCordis()).href)

const routes = []
const app = new Context()
app.plugin((ctx) => {
  // webServer：DSH 里由 dsh-host-webserver provide（兄弟 fiber）。只给路由注册桩，不发真实请求。
  ctx.provide('webServer', {
    register(route) {
      routes.push(route.path)
      return () => {
        const at = routes.indexOf(route.path)
        if (at >= 0) routes.splice(at, 1)
      }
    },
  })
})

const module = await import(pathToFileURL(join(target, 'index.js')).href)
let threw = null
try {
  app.plugin(module)
} catch (error) {
  threw = error
}
await new Promise((r) => setTimeout(r, 50))

/** Cordis 把 apply() 里的异常收进 fiber（只上报到 logger），这里直接把它捞出来。 */
const failed = []
try {
  for (const runtime of app.registry.values()) {
    for (const fiber of runtime.fibers) {
      const error = fiber._error
      if (error) failed.push(String(error && error.message ? error.message : error).split('\n')[0])
    }
  }
} catch {
  /* registry 形状变了也不影响本脚本的主结论（路由条数） */
}

console.log('插件目录      :', target)
console.log('模块 inject   :', JSON.stringify(module.inject ?? null))
console.log('apply 抛错    :', threw === null ? '没有' : String(threw.message).split('\n')[0])
if (failed.length > 0) console.log('fiber 里的错  :', failed.join(' ｜ '))
console.log('注册上的路由  :', routes.length === 0 ? '（一条都没有）' : routes.join(', '))
console.log('结论          :', routes.length > 0 ? 'OK —— Host 半侧起来了' : 'FAIL —— Host 半侧没起来（界面上那颗键点了必然不工作）')
process.exit(routes.length > 0 ? 0 : 1)
