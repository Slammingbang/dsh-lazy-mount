// 验证 HTTP 路由的准入校验：
//   1. 宿主没有 connection 服务 → 503 失败关闭（不暴露写接口）
//   2. admit() 返回 { peer } → 放行
//   3. admit() 返回 { rejection: 401 } → 401
//   4. 只有 requestRejection 的老版本 DSH：返回 403 → 403
//   5. 校验抛错 → 503 失败关闭
//   6. 放行时把 req.headers 原样交给校验方
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

function makeProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'lm-adm-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles: ['dsh-lazy-mount'] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, lazyPackages: [], excludedPackages: [], order: [],
    delayMs: 20, timeoutMs: 200, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
    everLazyPackages: [], noLazyPackages: [],
  }))
  return dir
}

async function mountWith(connectionProvider) {
  const dir = makeProfile()
  process.env.DSH_PROFILE_DIR = dir
  let captured = null
  const ctx = {
    get(name) { return name === 'connection' ? connectionProvider() : undefined },
    inject(deps, cb) {
      cb({
        effect: (fn) => fn(),
        get(name) { return name === 'connection' ? connectionProvider() : undefined },
        webServer: { register(route) { captured = route.handler; return () => {} } },
      })
      return () => {}
    },
    effect: (fn) => fn(),
  }
  mod.apply(ctx, {})
  await new Promise((r) => setTimeout(r, 200))
  if (captured === null) throw new Error('handler 未注册')
  return captured
}

function fakeRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k] = v },
    end(b) { this.body = b },
  }
}

const req = (method, path, headers = {}) => ({ method, url: path, headers })

// --- 场景 1：没有 connection 服务 → 503 ---
{
  console.log('\n场景1 无 connection 服务（失败关闭）')
  const h = await mountWith(() => undefined)
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  console.log('    statusCode =', res.statusCode, ' body =', res.body)
  check('返回 503', res.statusCode === 503)
  check('不泄露任何配置', res.body === 'admission unavailable')
}

// --- 场景 2：admit 返回 peer → 放行，且 headers 被传入 ---
{
  console.log('\n场景2 admit 通过')
  let seen = null
  const h = await mountWith(() => ({
    admit({ headers }) { seen = headers; return { peer: { id: 'p1' } } },
  }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state', { cookie: 'a=b' }), res)
  check('放行返回 200', res.statusCode === 200)
  check('headers 被交给校验方', seen !== null && seen.cookie === 'a=b')
  check('返回了业务 JSON', typeof res.body === 'string' && res.body.includes('"ok":true'))
}

// --- 场景 3：admit 返回 rejection 401 ---
{
  console.log('\n场景3 admit 判定 401')
  const h = await mountWith(() => ({ admit: () => ({ rejection: 401 }) }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  check('返回 401', res.statusCode === 401)
  check('无业务数据', res.body === 'unauthorized')
}

// --- 场景 4：老版本只有 requestRejection，返回 403 ---
{
  console.log('\n场景4 老版本 requestRejection 判定 403')
  const h = await mountWith(() => ({ requestRejection: () => 403 }))
  const res = fakeRes()
  await h(req('POST', '/api/dsh-lazy-mount/noLazy'), res)
  check('写接口同样被拦，返回 403', res.statusCode === 403)
  check('无业务数据', res.body === 'forbidden')
}

// --- 场景 5：校验抛错 → 503 ---
{
  console.log('\n场景5 校验抛错（失败关闭）')
  const h = await mountWith(() => ({ admit() { throw new Error('boom') } }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  check('返回 503', res.statusCode === 503)
}

// --- 场景 6：admit 返回空对象（异常形态）→ 503 ---
{
  console.log('\n场景6 admit 返回异常形态')
  const h = await mountWith(() => ({ admit: () => ({}) }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  check('按 503 拒绝', res.statusCode === 503)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
