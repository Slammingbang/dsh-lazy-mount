// 验证「手动关闭懒加载后，重启不会被 R1 自动恢复拉回去」
// 背景：everLazyPackages 只应服务于「市场关闭 → 重新开启」的恢复。
// 用户在面板上手动关掉开关 = 明确不想懒加载，必须同时从历史名单摘掉，
// 否则下次 apply() 的 R1 恢复逻辑会把它又加回 lazyPackages。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile({ bundles, lazyPackages, everLazyPackages, noLazyPackages }) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-r1off-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, noLazyAuto: [],
    order: [], delayMs: 20, timeoutMs: 200, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
    bundles: undefined,
    ...{ lazyPackages, everLazyPackages, noLazyPackages: noLazyPackages ?? [] },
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

// --- 场景1：开着懒加载 → 手动关闭 → 重启后不应自动恢复 ---
{
  console.log('\n场景1 手动关闭后重启，不应被 R1 自动恢复')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-off'],
    lazyPackages: ['pkg-off'],
    everLazyPackages: ['pkg-off'],
  })
  let capture = await boot(dir)
  let cfg = readCfg(dir)
  check('初始在懒加载名单', cfg.lazyPackages.includes('pkg-off'))
  check('初始在历史名单', cfg.everLazyPackages.includes('pkg-off'))

  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-off', lazy: false })
  check('toggle 返回 200', r.statusCode === 200, r.statusCode)
  cfg = readCfg(dir)
  console.log('    toggle 后 lazyPackages =', JSON.stringify(cfg.lazyPackages))
  console.log('    toggle 后 everLazy     =', JSON.stringify(cfg.everLazyPackages))
  check('已移出懒加载名单', !cfg.lazyPackages.includes('pkg-off'))
  check('已从历史名单摘除', !cfg.everLazyPackages.includes('pkg-off'), JSON.stringify(cfg.everLazyPackages))

  // 模拟重启
  capture = await boot(dir)
  cfg = readCfg(dir)
  console.log('    重启后 lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('重启后仍不在懒加载名单（关键）', !cfg.lazyPackages.includes('pkg-off'), JSON.stringify(cfg.lazyPackages))
  check('重启后历史名单仍为空', !cfg.everLazyPackages.includes('pkg-off'))
}

// --- 场景2：市场关闭 → 重新开启，仍应自动恢复（R1 原语义不能丢） ---
{
  console.log('\n场景2 市场关闭再开启，仍应自动恢复')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount'],        // 市场里先关掉
    lazyPackages: ['pkg-back'],
    everLazyPackages: ['pkg-back'],
  })
  await boot(dir)
  let cfg = readCfg(dir)
  check('市场关闭时移出懒加载', !cfg.lazyPackages.includes('pkg-back'))
  check('但保留在历史名单', cfg.everLazyPackages.includes('pkg-back'))

  // 市场重新开启
  const pkgJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  pkgJson.dsh.profile.bundles = ['dsh-lazy-mount', 'pkg-back']
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkgJson))

  await boot(dir)
  cfg = readCfg(dir)
  console.log('    重新开启后 lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('市场重新开启后自动恢复懒加载（R1 语义保留）', cfg.lazyPackages.includes('pkg-back'))
}

// --- 场景3：加白名单也算手动关闭，重启后不恢复 ---
{
  console.log('\n场景3 加入白名单后重启，不应恢复')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-block'],
    lazyPackages: ['pkg-block'],
    everLazyPackages: ['pkg-block'],
  })
  const capture = await boot(dir)
  await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'pkg-block', blocked: true, manual: false })
  await boot(dir)
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  console.log('    noLazyPackages =', JSON.stringify(cfg.noLazyPackages))
  check('白名单项未被拉回懒加载', !cfg.lazyPackages.includes('pkg-block'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
