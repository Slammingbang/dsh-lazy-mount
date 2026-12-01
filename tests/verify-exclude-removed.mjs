// 验证「排除」功能已彻底移除：配置字段、HTTP 路由、/state 返回的 excluded 标记都不再存在
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'lm-noex-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles: ['pkg-a', 'pkg-b'] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  // 故意写入旧版本的 excludedPackages，模拟升级前的 config.json
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2,
    lazyPackages: [],
    excludedPackages: ['pkg-b'],
    order: [],
    delayMs: 20,
    timeoutMs: 200,
    logRetainDays: 7,
    logEnabled: false,
    applyTraceEnabled: false,
  }))
  for (const p of ['pkg-a', 'pkg-b']) {
    const d = join(dir, 'node_modules', p)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'package.json'), JSON.stringify({
      name: p, version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(d, 'cordis.patch.yml'), `- insert:\n    - id: ${p}-row\n      name: '${p}'\n`)
  }
  return dir
}

// 捕获 Host 注册的 webServer 处理器，用来直接发请求。
// connection 服务要提供一个「放行」的 admit，否则路由会被准入校验按 503 挡住
// —— 本测试只关心排除功能是否删干净，与鉴权无关。
function makeCtx(capture) {
  const connection = { admit: () => ({ peer: { id: 'test-peer' } }) }
  return {
    get: (name) => (name === 'connection' ? connection : undefined),
    inject: (deps, cb) => {
      cb({
        effect: (f) => f(),
        get: (name) => (name === 'connection' ? connection : undefined),
        webServer: {
          register: ({ handler }) => {
            capture.handler = handler
            return () => {}
          },
        },
      })
      return () => {}
    },
    effect: (f) => f(),
  }
}

async function request(handler, method, path, body) {
  const req = {
    method,
    url: path,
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
    setHeader() {},
    end(t) { text = t },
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

// --- 场景1：旧配置里的 excludedPackages 在写盘后被丢弃 ---
{
  console.log('\n场景1 旧 config.json 带 excludedPackages')
  const dir = makeProfile()
  process.env.DSH_PROFILE_DIR = dir
  const capture = {}
  mod.apply(makeCtx(capture), {})
  await new Promise((r) => setTimeout(r, 250))

  // 触发一次写盘（/state 会在 order 变化时重写 config）
  const state = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  check('/state 返回 200', state.statusCode === 200, state.statusCode)
  check('/state 的 config 里没有 excludedPackages', !('excludedPackages' in (state.json?.config ?? {})), JSON.stringify(state.json?.config))

  const cfg = readCfg(dir)
  console.log('    config.json keys =', Object.keys(cfg).join(', '))
  check('写盘后的 config.json 不再含 excludedPackages', !('excludedPackages' in cfg))

  const pkgs = (state.json?.installed ?? []).map((p) => p.name)
  console.log('    installed =', JSON.stringify(pkgs))
  check('插件列表包含全部已装插件', pkgs.includes('pkg-a') && pkgs.includes('pkg-b'), JSON.stringify(pkgs))
  check('行数据里没有 excluded 标记', (state.json?.installed ?? []).every((p) => !('excluded' in p)))
}

// --- 场景2：/exclude 路由已下线 ---
{
  console.log('\n场景2 POST /exclude 应返回 404')
  const dir = makeProfile()
  process.env.DSH_PROFILE_DIR = dir
  const capture = {}
  mod.apply(makeCtx(capture), {})
  await new Promise((r) => setTimeout(r, 250))

  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/exclude', { package: 'pkg-a', excluded: true })
  check('/exclude 返回 404', r.statusCode === 404, r.statusCode)
  check('/exclude 返回 not found', r.json?.error === 'not found', JSON.stringify(r.json))

  // 路由已下线，所以「排除」动作不可能生效：插件仍在列表里，且 /state 不再有 excluded 字段
  const state = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  check('/state 的 config 里没有 excludedPackages', !('excludedPackages' in (state.json?.config ?? {})))
  check('pkg-a 仍在插件列表里', (state.json?.installed ?? []).some((p) => p.name === 'pkg-a'))
}

// --- 场景3：/noLazy 白名单路由仍然可用 ---
{
  console.log('\n场景3 POST /noLazy 仍然可用')
  const dir = makeProfile()
  process.env.DSH_PROFILE_DIR = dir
  const capture = {}
  mod.apply(makeCtx(capture), {})
  await new Promise((r) => setTimeout(r, 250))

  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'pkg-b', blocked: true })
  check('/noLazy 返回 200', r.statusCode === 200, r.statusCode)
  const cfg = readCfg(dir)
  console.log('    noLazyPackages =', JSON.stringify(cfg.noLazyPackages))
  check('pkg-b 进入白名单', (cfg.noLazyPackages ?? []).includes('pkg-b'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
