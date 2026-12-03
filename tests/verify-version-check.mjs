// 验证「版本检测」接口：市场目录每日构建、可能滞后于 npm，
// 所以面板要能自己直连 registry 判断有没有新版。
//
// 用 LAZY_MOUNT_VERSION_SOURCES 指向本地假 registry，完全离线跑：
//   场景1 线上与本地同版本 → hasUpdate=false
//   场景2 线上更新 → hasUpdate=true，面板应提示可更新
//   场景3 本地开发态领先（线上更旧）→ ahead=true
//   场景4 所有源都失败 → ok=false 且带 error，接口仍返回 200（不炸面板）
//   场景5 缓存生效：默认不重复打网络，force=1 才重查
//   场景6 主源失败 → 自动回落备用源
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

// 插件自身版本，作为「本地当前版本」的基准
const localVersion = JSON.parse(readFileSync(join(here, '..', 'src', 'package.json'), 'utf8')).version

/** 假 registry：按当前 state 返回，并累计请求次数，用于验证缓存。 */
const state = { version: localVersion, hits: 0, status: 200 }
const server = createServer((req, res) => {
  state.hits++
  res.statusCode = state.status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ name: 'dsh-lazy-mount', version: state.version }))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const fakeUrl = `http://127.0.0.1:${port}/latest`

function makeProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'lm-ver-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop', dsh: { profile: { bundles: ['dsh-lazy-mount'] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, lazyPackages: [], everLazyPackages: [], noLazyPackages: [], noLazyAuto: [],
    order: [], delayMs: 20, timeoutMs: 200, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
  }))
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

async function request(handler, method, path) {
  const req = {
    method, url: path,
    on(event, cb) { if (event === 'end') cb(); return this },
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

process.env.DSH_PROFILE_DIR = makeProfile()
process.env.LAZY_MOUNT_VERSION_SOURCES = fakeUrl
const capture = {}
mod.apply(makeCtx(capture), {})
await new Promise((r) => setTimeout(r, 250))

// --- 场景1：线上与本地一致 ---
{
  console.log('\n场景1 线上与本地同版本')
  state.version = localVersion
  state.status = 200
  const r = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  console.log('    →', JSON.stringify(r.json))
  check('接口返回 200', r.statusCode === 200, r.statusCode)
  check('ok=true', r.json?.ok === true, JSON.stringify(r.json))
  check('current 等于本地版本', r.json?.current === localVersion, r.json?.current)
  check('latest 等于线上版本', r.json?.latest === localVersion, r.json?.latest)
  check('hasUpdate=false', r.json?.hasUpdate === false, String(r.json?.hasUpdate))
  check('ahead=false', r.json?.ahead === false, String(r.json?.ahead))
}

// --- 场景2：线上有新版 ---
{
  console.log('\n场景2 线上有新版')
  state.version = '9.9.9'
  state.status = 200
  const r = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  console.log('    →', JSON.stringify(r.json))
  check('hasUpdate=true', r.json?.hasUpdate === true, String(r.json?.hasUpdate))
  check('latest 为 9.9.9', r.json?.latest === '9.9.9', r.json?.latest)
  check('ahead=false', r.json?.ahead === false, String(r.json?.ahead))
}

// --- 场景3：本地开发态领先 ---
{
  console.log('\n场景3 本地版本比线上新（开发态）')
  state.version = '0.0.1'
  state.status = 200
  const r = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  console.log('    →', JSON.stringify(r.json))
  check('hasUpdate=false', r.json?.hasUpdate === false, String(r.json?.hasUpdate))
  check('ahead=true', r.json?.ahead === true, String(r.json?.ahead))
}

// --- 场景4：所有源失败 → 200 + error，不炸面板 ---
{
  console.log('\n场景4 registry 不可达')
  state.status = 500
  const r = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  console.log('    →', JSON.stringify(r.json))
  check('接口仍返回 200（不炸面板）', r.statusCode === 200, r.statusCode)
  check('ok=false', r.json?.ok === false, String(r.json?.ok))
  check('latest=null', r.json?.latest === null, String(r.json?.latest))
  check('带 error 说明', typeof r.json?.error === 'string' && r.json.error !== '', JSON.stringify(r.json?.error))
  check('current 仍能给出本地版本', r.json?.current === localVersion, r.json?.current)
  state.status = 200
}

// --- 场景5：缓存生效，force 才重查 ---
{
  console.log('\n场景5 缓存：默认不重复打网络')
  state.version = '1.0.0'
  await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  const hitsAfterForce = state.hits

  const cached = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version')
  console.log('    cached =', cached.json?.cached, ' hits =', state.hits, '(force 后为', hitsAfterForce, ')')
  check('第二次不带 force 命中缓存', cached.json?.cached === true, String(cached.json?.cached))
  check('没有额外请求 registry', state.hits === hitsAfterForce, `hits ${hitsAfterForce} → ${state.hits}`)

  // force=1 必须重查，且能拿到新值
  state.version = '2.0.0'
  const forced = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  console.log('    forced →', JSON.stringify(forced.json))
  check('force=1 绕过缓存', forced.json?.cached === false, String(forced.json?.cached))
  check('force=1 拿到最新值 2.0.0', forced.json?.latest === '2.0.0', forced.json?.latest)
  check('确实多打了一次网络', state.hits > hitsAfterForce, `hits=${state.hits}`)
}

// --- 场景6：主源失败回落备用源 ---
{
  console.log('\n场景6 主源 500，回落备用源')
  const bad = createServer((req, res) => { res.statusCode = 500; res.end('boom') })
  await new Promise((r) => bad.listen(0, '127.0.0.1', r))
  const badPort = bad.address().port

  state.version = '3.3.3'
  process.env.LAZY_MOUNT_VERSION_SOURCES = `http://127.0.0.1:${badPort}/latest,${fakeUrl}`

  const r = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/version?force=1')
  console.log('    →', JSON.stringify(r.json))
  check('主源失败后仍拿到版本', r.json?.latest === '3.3.3', r.json?.latest)
  check('记录了实际使用的源（备用）', String(r.json?.source ?? '').includes(String(port)), r.json?.source)
  bad.close()
}

server.close()
console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
