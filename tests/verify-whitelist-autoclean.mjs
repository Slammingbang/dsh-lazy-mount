// 验证「白名单区分来源」：
//   - 面板按钮加的（auto）→ 插件卸载后自动从白名单移除
//   - 手动输入包名加的（manual）→ 一直保留（用于预声明尚未安装的包）
//   - 旧配置没有来源标记的项 → 已安装的迁移为 auto
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile(cfg, bundles, installed) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-autoclean-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, lazyPackages: [], order: [], everLazyPackages: [],
    delayMs: 20, timeoutMs: 200, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
    ...cfg,
  }))
  for (const p of installed) {
    const d = join(dir, 'node_modules', p)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'package.json'), JSON.stringify({
      name: p, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(d, 'cordis.patch.yml'), `- insert:\n    - id: ${p}-row\n      name: '${p}'\n`)
  }
  return dir
}

function makeCtx(capture) {
  const connection = { admit: () => ({ peer: { id: 'test-peer' } }) }
  return {
    get: (n) => (n === 'connection' ? connection : undefined),
    inject: (deps, cb) => {
      cb({
        effect: (f) => f(),
        get: (n) => (n === 'connection' ? connection : undefined),
        webServer: { register: ({ handler }) => { capture.handler = handler; return () => {} } },
      })
      return () => {}
    },
    effect: (f) => f(),
  }
}

async function request(handler, method, path, body) {
  const req = {
    method, url: path,
    on(event, cb) {
      if (event === 'data' && body !== undefined) cb(JSON.stringify(body))
      if (event === 'end') cb()
      return this
    },
    destroy() {},
  }
  let statusCode = 0
  let text = ''
  const res = {
    set statusCode(v) { statusCode = v },
    get statusCode() { return statusCode },
    setHeader() {}, end(t) { text = t },
  }
  await handler(req, res)
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { statusCode, json }
}

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

const readCfg = (dir) => JSON.parse(readFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), 'utf8'))

async function boot(dir) {
  process.env.DSH_PROFILE_DIR = dir
  const capture = {}
  mod.apply(makeCtx(capture), {})
  await new Promise((r) => setTimeout(r, 250))
  return capture
}

// --- 场景1：按钮加的 auto 项，插件卸载后自动清理 ---
{
  console.log('\n场景1 按钮加的项 → 卸载后自动清理')
  const dir = makeProfile({}, ['dsh-lazy-mount', 'pkg-a'], ['pkg-a'])
  const capture = await boot(dir)

  const add = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'pkg-a', blocked: true, manual: false })
  check('/noLazy 返回 200', add.statusCode === 200, add.statusCode)
  let cfg = readCfg(dir)
  console.log('    加入后 noLazyPackages =', JSON.stringify(cfg.noLazyPackages), ' noLazyAuto =', JSON.stringify(cfg.noLazyAuto))
  check('pkg-a 进入白名单', cfg.noLazyPackages.includes('pkg-a'))
  check('pkg-a 记为 auto', (cfg.noLazyAuto ?? []).includes('pkg-a'))

  // 插件仍装着时，/state 不应清掉它
  let st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  check('仍在装时保留', (st.json?.config?.noLazyPackages ?? []).includes('pkg-a'))

  // 模拟从插件市场卸载：删掉 node_modules 里的目录
  rmSync(join(dir, 'node_modules', 'pkg-a'), { recursive: true, force: true })
  st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  cfg = readCfg(dir)
  check('/state 后 pkg-a 已从白名单移除', !cfg.noLazyPackages.includes('pkg-a'), JSON.stringify(cfg.noLazyPackages))
  check('pkg-a 也从 auto 表移除', !(cfg.noLazyAuto ?? []).includes('pkg-a'), JSON.stringify(cfg.noLazyAuto))
}

// --- 场景2：手动输入的项，卸载后一直保留 ---
{
  console.log('\n场景2 手动输入的项 → 一直保留')
  const dir = makeProfile({ noLazyPackages: [] }, ['dsh-lazy-mount'], [])
  const capture = await boot(dir)

  const add = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'ghost-pkg', blocked: true, manual: true })
  check('/noLazy 返回 200', add.statusCode === 200, add.statusCode)
  let cfg = readCfg(dir)
  check('ghost-pkg 进入白名单', cfg.noLazyPackages.includes('ghost-pkg'))
  check('ghost-pkg 不记为 auto', !(cfg.noLazyAuto ?? []).includes('ghost-pkg'))

  const st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  cfg = readCfg(dir)
  check('未安装也保留在白名单', cfg.noLazyPackages.includes('ghost-pkg'), JSON.stringify(cfg.noLazyPackages))
  check('/state 返回里也包含它', (st.json?.config?.noLazyPackages ?? []).includes('ghost-pkg'))
}

// --- 场景3：旧配置无来源标记，已安装项迁移为 auto ---
{
  console.log('\n场景3 旧配置（无 noLazyAuto）→ 已安装项迁移为 auto')
  const dir = makeProfile({ noLazyPackages: ['pkg-b'] }, ['dsh-lazy-mount', 'pkg-b'], ['pkg-b'])
  const capture = await boot(dir)
  const st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  const cfg = readCfg(dir)
  console.log('    noLazyPackages =', JSON.stringify(cfg.noLazyPackages), ' noLazyAuto =', JSON.stringify(cfg.noLazyAuto))
  check('pkg-b 仍在白名单', cfg.noLazyPackages.includes('pkg-b'))
  check('pkg-b 被迁移为 auto', (cfg.noLazyAuto ?? []).includes('pkg-b'))
}

// --- 场景4：手动项即便同名于已装插件也不进 auto（显式 manual） ---
{
  console.log('\n场景4 显式 manual 覆盖已装插件')
  const dir = makeProfile({}, ['dsh-lazy-mount', 'pkg-c'], ['pkg-c'])
  const capture = await boot(dir)
  await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'pkg-c', blocked: true, manual: true })
  const cfg = readCfg(dir)
  check('pkg-c 在白名单', cfg.noLazyPackages.includes('pkg-c'))
  check('pkg-c 不记为 auto', !(cfg.noLazyAuto ?? []).includes('pkg-c'), JSON.stringify(cfg.noLazyAuto))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
