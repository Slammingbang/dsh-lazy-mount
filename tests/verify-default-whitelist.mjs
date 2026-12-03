// 验证「默认白名单」：插件管理器与懒加载管理器自己，开箱就在白名单里。
//
// 需求：dshmarket（市场）与 dsh-lazy-mount（本插件）默认就该被标记为「不能懒加载」。
// 它们关掉就没人管插件 / 没人管懒加载，与其每次靠闸门拒绝，不如把结论直接落进
// config.noLazyPackages，在白名单页签里能直接看到。
//
// 关键边界：
//   1. 只补**确实装着**的包（@local/dsh-lazy-mount 是改名前的旧包名，不能写进去）
//   2. 用 auto 来源标记，卸载后能被 pruneAutoNoLazy 自动清掉
//   3. 用户手动移出后，重启**不会**被强行加回（这一条待定，见场景4）
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile({ installed = ['dsh-lazy-mount', 'dshmarket', 'pkg-a'], bundles, cfg } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-defwl-'))
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles: bundles ?? installed } },
  }))
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, lazyPackages: [], everLazyPackages: [], noLazyPackages: [], noLazyAuto: [],
    order: [], delayMs: 20, timeoutMs: 2000, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
    ...cfg,
  }))
  for (const name of new Set([...installed, ...(cfg?.noLazyPackages ?? [])])) {
    const d = join(dir, 'node_modules', name)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'package.json'), JSON.stringify({
      name, version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(d, 'cordis.patch.yml'), `- insert:\n    - id: ${name}-row\n      name: '${name}'\n`)
  }
  return dir
}

function makeCtx(capture) {
  const connection = { admit: () => ({ peer: { id: 'test-peer' } }) }
  const get = (n) => (n === 'connection' ? connection : undefined)
  return {
    get,
    inject: (deps, cb) => {
      cb({
        effect: (f) => f(),
        get,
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

const readCfg = (dir) => JSON.parse(readFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), 'utf8'))

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

async function boot(dir) {
  process.env.DSH_PROFILE_DIR = dir
  const capture = {}
  mod.apply(makeCtx(capture), {})
  await new Promise((r) => setTimeout(r, 250))
  return capture
}

// --- 场景1：空配置启动 → 两个管理器包自动进白名单 ---
{
  console.log('\n场景1 空配置启动，两个管理器包自动进白名单')
  const dir = makeProfile()
  await boot(dir)
  const cfg = readCfg(dir)
  console.log('    noLazyPackages =', JSON.stringify(cfg.noLazyPackages))
  console.log('    noLazyAuto     =', JSON.stringify(cfg.noLazyAuto))
  check('dsh-lazy-mount 进白名单', cfg.noLazyPackages.includes('dsh-lazy-mount'), JSON.stringify(cfg.noLazyPackages))
  check('dshmarket 进白名单', cfg.noLazyPackages.includes('dshmarket'), JSON.stringify(cfg.noLazyPackages))
  check('来源标记为 auto', cfg.noLazyAuto.includes('dsh-lazy-mount') && cfg.noLazyAuto.includes('dshmarket'), JSON.stringify(cfg.noLazyAuto))
  check('普通插件不受影响', !cfg.noLazyPackages.includes('pkg-a'), JSON.stringify(cfg.noLazyPackages))
}

// --- 场景2：未安装的旧包名不该被写进去 ---
{
  console.log('\n场景2 未安装的 @local 旧包名不写入')
  // @local/dsh-lazy-mount 未安装（installed 里没有）
  const dir = makeProfile({ installed: ['dsh-lazy-mount', 'dshmarket', 'pkg-a'] })
  await boot(dir)
  const cfg = readCfg(dir)
  console.log('    noLazyPackages =', JSON.stringify(cfg.noLazyPackages))
  check('不含 @local/dsh-lazy-mount', !cfg.noLazyPackages.includes('@local/dsh-lazy-mount'), JSON.stringify(cfg.noLazyPackages))
}

// --- 场景3：/state 也能补齐（不重启也能看到）---
{
  console.log('\n场景3 面板加载时同样补齐')
  const dir = makeProfile()
  process.env.DSH_PROFILE_DIR = dir
  const capture = {}
  mod.apply(makeCtx(capture), {})
  await new Promise((r) => setTimeout(r, 250))

  // 手动抹掉白名单，模拟"用户移除了但还没重启"
  const cfg = readCfg(dir)
  cfg.noLazyPackages = []
  cfg.noLazyAuto = []
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify(cfg))

  const st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  const after = readCfg(dir)
  check('/state 后重新补上 dsh-lazy-mount', after.noLazyPackages.includes('dsh-lazy-mount'), JSON.stringify(after.noLazyPackages))
  check('/state 后重新补上 dshmarket', after.noLazyPackages.includes('dshmarket'), JSON.stringify(after.noLazyPackages))
  check('返回的 config 里也有', (st.json.config.noLazyPackages ?? []).includes('dshmarket'), JSON.stringify(st.json.config?.noLazyPackages))
}

// --- 场景4：已在白名单里不重复写（幂等）---
{
  console.log('\n场景4 重复启动不产生重复项')
  const dir = makeProfile()
  await boot(dir)
  const first = readCfg(dir)
  await boot(dir)
  const second = readCfg(dir)
  console.log('    第一次 =', JSON.stringify(first.noLazyPackages))
  console.log('    第二次 =', JSON.stringify(second.noLazyPackages))
  check('两次结果一致', JSON.stringify(first.noLazyPackages) === JSON.stringify(second.noLazyPackages))
  check('没有重复项', new Set(second.noLazyPackages).size === second.noLazyPackages.length, JSON.stringify(second.noLazyPackages))
}

// --- 场景5：卸载后自动清理（auto 来源的既有行为不被破坏）---
{
  console.log('\n场景5 管理器包被卸载后自动清理')
  const dir = makeProfile()
  await boot(dir)
  let cfg = readCfg(dir)
  check('前置：dshmarket 在白名单', cfg.noLazyPackages.includes('dshmarket'))

  // 模拟卸载 dshmarket
  const { rmSync } = await import('node:fs')
  rmSync(join(dir, 'node_modules', 'dshmarket'), { recursive: true, force: true })
  await boot(dir)
  cfg = readCfg(dir)
  console.log('    卸载后 noLazyPackages =', JSON.stringify(cfg.noLazyPackages))
  check('已卸载的 dshmarket 被清出白名单', !cfg.noLazyPackages.includes('dshmarket'), JSON.stringify(cfg.noLazyPackages))
  check('没被重新补回去（因为已不存在）', !cfg.noLazyPackages.includes('dshmarket'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
