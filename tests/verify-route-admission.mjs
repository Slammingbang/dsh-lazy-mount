// 验证 HTTP 路由的准入校验：
//   1. 宿主没有 connection 服务（旧版 DSH）→ 放行，保持旧行为
//   2. requestRejection 返回 undefined → 放行
//   3. 返回 401 → 直接 401，不进入业务逻辑
//   4. 返回 403 → 直接 403
//   5. requestRejection 抛错 → 按 403 拒绝
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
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

// 跑一次 apply，从 fake webServer 里拿到注册的 handler
async function mountWith(connectionProvider) {
  const dir = makeProfile()
  process.env.DSH_PROFILE_DIR = dir
  let captured = null
  const ctx = {
    get(name) {
      if (name === 'connection') return connectionProvider()
      return undefined
    },
    inject(deps, cb) {
      cb({
        effect: (fn) => fn(),
        get(name) { if (name === 'connection') return connectionProvider(); return undefined },
        webServer: {
          register(route) { captured = route.handler; return () => {} },
        },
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
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(k, v) { this.headers[k] = v },
    end(b) { this.body = b },
  }
  return res
}

const req = (method, path, headers = {}) => ({ method, url: path, headers })

// --- 场景 1：没有 connection 服务 → 放行 ---
{
  console.log('\n场景1 旧版 DSH，无 connection 服务')
  const h = await mountWith(() => undefined)
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  console.log('    statusCode =', res.statusCode)
  check('放行并返回 200', res.statusCode === 200)
  check('返回了 JSON', typeof res.body === 'string' && res.body.includes('"ok":true'))
}

// --- 场景 2：requestRejection 返回 undefined → 放行 ---
{
  console.log('\n场景2 准入检查通过')
  let seenHeaders = null
  const h = await mountWith(() => ({
    requestRejection({ headers }) { seenHeaders = headers; return undefined },
  }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state', { cookie: 'a=b' }), res)
  check('放行并返回 200', res.statusCode === 200)
  check('把请求头交给了校验方', seenHeaders !== null && seenHeaders.cookie === 'a=b')
}

// --- 场景 3：返回 401 → 拒绝，不进入业务 ---
{
  console.log('\n场景3 未认证（401）')
  const h = await mountWith(() => ({ requestRejection: () => 401 }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  console.log('    statusCode =', res.statusCode, ' body =', res.body)
  check('返回 401', res.statusCode === 401)
  check('没有泄露配置内容', res.body === 'unauthorized')
}

// --- 场景 4：写接口同样被拦（POST /noLazy）---
{
  console.log('\n场景4 写接口被拦（POST /noLazy）')
  const h = await mountWith(() => ({ requestRejection: () => 403 }))
  const res = fakeRes()
  await h(req('POST', '/api/dsh-lazy-mount/noLazy', {}), res)
  check('返回 403', res.statusCode === 403)
  check('响应体不含业务数据', res.body === 'forbidden')
}

// --- 场景 5：校验本身抛错 → 按 403 ---
{
  console.log('\n场景5 校验抛错时失败关闭')
  const h = await mountWith(() => ({
    requestRejection() { throw new Error('boom') },
  }))
  const res = fakeRes()
  await h(req('GET', '/api/dsh-lazy-mount/state'), res)
  check('按 403 拒绝', res.statusCode === 403)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
