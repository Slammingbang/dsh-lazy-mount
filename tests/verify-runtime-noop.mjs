// 验证「运行时切换开关只落盘、不碰 cordis.patch.yml」。
//
// 背景（真实故障，两次复现）：面板里打开懒加载会立刻重写 cordis.patch.yml，
// loader 热重载该行 → disabled 表达式为真 → 插件**当场卸载**，它的 slots 注册一并释放，
// 侧栏入口与设置面板立刻消失；而「启动后 N 秒唤醒」的定时器只在 apply() 安排过一次、
// 早已跑完，于是只能重启才恢复。
//
// 现在的契约：当前这次启动内，开关改动只写 config.json，**绝不重写 patch**，
// 因而不触发热重载、插件保持在线；真正的 patch 同步推迟到下次启动的 apply()。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile({ bundles, lazyPackages = [], everLazyPackages = [], noLazyPackages = [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-rtnoop-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '# 用户自己的 patch 内容（不该被运行时开关改动）\n')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2,
    order: [], delayMs: 30, timeoutMs: 2000, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false, noLazyAuto: [],
    ...{ lazyPackages, everLazyPackages, noLazyPackages },
  }))
  for (const p of new Set([...bundles, ...lazyPackages, ...everLazyPackages])) {
    const d = join(dir, 'node_modules', p)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'package.json'), JSON.stringify({
      name: p, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(d, 'cordis.patch.yml'), `- insert:\n    - id: ${p}-row\n      name: '${p}'\n`)
  }
  return dir
}

function makeCtx(loader, capture) {
  const connection = { admit: () => ({ peer: { id: 'test-peer' } }) }
  const get = (n) => {
    if (n === 'connection') return connection
    if (n === 'loader') return loader
    return undefined
  }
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

/** 假 loader：记录 refresh 次数，用来断言「没有被热重载」。 */
function makeLoader(rowId) {
  const counters = { refresh: 0 }
  const entry = {
    id: rowId,
    options: { id: rowId, name: 'pkg-a' },
    parent: { tree: { ctx: { fiber: { entry: { options: { id: 'include' } } } } } },
    fiber: { uid: 1, state: 2, await: async () => {} },
    disabled: false,
    async refresh() { counters.refresh++ },
  }
  return { loader: { entries: () => [entry], resolve: () => undefined }, entry, counters }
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

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const readCfg = (dir) => JSON.parse(readFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), 'utf8'))
const readPatch = (dir) => readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

// --- 场景1：运行时开启 → 只写 config，不写 patch，不 refresh ---
{
  console.log('\n场景1 运行时开启懒加载：只落盘，不动 patch')
  const dir = makeProfile({ bundles: ['dsh-lazy-mount', 'pkg-a'] })
  const { loader, entry, counters } = makeLoader('pkg-a-row')
  const capture = {}
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(loader, capture), {})
  await wait(120)

  const patchBefore = readPatch(dir)
  const mtimeBefore = statSync(join(dir, 'cordis.patch.yml')).mtimeMs
  const refreshBefore = counters.refresh

  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-a', lazy: true })
  check('toggle 返回 200', r.statusCode === 200, r.statusCode)
  check('返回标记需要重启', r.json?.restartRequired === true && r.json?.pendingRestart === true, JSON.stringify(r.json))
  check('提示文案说明下次启动才生效', /下次启动/.test(r.json?.message ?? ''), r.json?.message)

  const cfg = readCfg(dir)
  check('config.lazyPackages 已记录 pkg-a', cfg.lazyPackages.includes('pkg-a'), JSON.stringify(cfg.lazyPackages))
  check('cordis.patch.yml 内容未变', readPatch(dir) === patchBefore)
  check('cordis.patch.yml mtime 未变（没被重写）', statSync(join(dir, 'cordis.patch.yml')).mtimeMs === mtimeBefore)
  await wait(150)
  check('没有触发 refresh（插件没被热重载卸载）', counters.refresh === refreshBefore, `refresh ${refreshBefore} → ${counters.refresh}`)
  check('该行仍处于启用状态', entry.disabled === false)
}

// --- 场景2：下次启动 apply() 才真正写 patch ---
{
  console.log('\n场景2 下次启动 apply() 才写 patch')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-a'],
    lazyPackages: ['pkg-a'],
    everLazyPackages: ['pkg-a'],
  })
  const { loader } = makeLoader('pkg-a-row')
  const capture = {}
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(loader, capture), {})
  await wait(120)

  const patch = readPatch(dir)
  console.log('    patch 是否含 managed block =', patch.includes('dsh-lazy-mount managed block'))
  check('启动时写入了 managed block', patch.includes('dsh-lazy-mount managed block'))
  check('写入了 pkg-a 的 disabled 行', patch.includes('pkg-a-row') && patch.includes('disabled:'))
}

// --- 场景3：运行时关闭 → 同样只落盘，不写 patch ---
{
  console.log('\n场景3 运行时关闭：只落盘，不动 patch')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-a'],
    lazyPackages: ['pkg-a'],
    everLazyPackages: ['pkg-a'],
  })
  const { loader, counters } = makeLoader('pkg-a-row')
  const capture = {}
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(loader, capture), {})
  await wait(200)

  const patchBefore = readPatch(dir)
  const refreshBefore = counters.refresh

  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-a', lazy: false })
  check('toggle 返回 200', r.statusCode === 200, r.statusCode)
  const cfg = readCfg(dir)
  check('config.lazyPackages 已移除 pkg-a', !cfg.lazyPackages.includes('pkg-a'), JSON.stringify(cfg.lazyPackages))
  check('历史名单也同步摘除（R1 不会再拉回）', !cfg.everLazyPackages.includes('pkg-a'), JSON.stringify(cfg.everLazyPackages))
  check('patch 内容未变（等下次启动重写）', readPatch(dir) === patchBefore)
  check('没有触发 refresh', counters.refresh === refreshBefore, `refresh ${refreshBefore} → ${counters.refresh}`)
}

// --- 场景4：白名单操作也不写 patch ---
{
  console.log('\n场景4 加白名单：不写 patch')
  const dir = makeProfile({ bundles: ['dsh-lazy-mount', 'pkg-b'] })
  const { loader } = makeLoader('pkg-a-row')
  const capture = {}
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(loader, capture), {})
  await wait(120)

  const patchBefore = readPatch(dir)
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'pkg-b', blocked: true, manual: false })
  check('/noLazy 返回 200', r.statusCode === 200, r.statusCode)
  check('白名单已记录', readCfg(dir).noLazyPackages.includes('pkg-b'))
  check('patch 未被改动', readPatch(dir) === patchBefore)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
