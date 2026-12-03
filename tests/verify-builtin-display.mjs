// 验证内置包在面板上的三种呈现形态。
//
// 需求（用户明确要求）：
//   - @deepseek-ai/* 官方核心包      → 完全不展示（它们永远不能动，占位置）
//   - dsh-lazy-mount（本插件自己）    → 展示，但不给开关
//   - dshmarket（插件管理器）         → 展示，但不给开关
//   - dsh-mnemon                     → 展示，开关显示成「关」但点不动（locked-off）
//
// 开关的语义是「是否参与懒加载」。dsh-mnemon 不参与懒加载，所以它必须是「关」的，
// 只是这个关被锁死（插件硬性不支持），点不动。
//
// 宿主用 builtinMode 表达：'no-switch' | 'locked-off' | null；
// 官方包直接不下发（installed 里查不到）。
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

// 普通插件一个 + 三个内置包 + 两个官方包
const NORMAL = {
  'pkg-normal': `- insert:
    - id: normal-row
      name: pkg-normal
`,
  'dsh-mnemon': `- insert:
    - id: mnemon-bundle
      name: dsh-mnemon/bundle
      group: true
`,
  'dshmarket': `- insert:
    - id: dshmarket-row
      name: dshmarket
`,
  'dsh-lazy-mount': `- insert:
    - id: lm-row
      name: dsh-lazy-mount
`,
  '@deepseek-ai/dsh-base': `- insert:
    - id: base-row
      name: '@deepseek-ai/dsh-base'
`,
  '@deepseek-ai/dsh-web-app': `- insert:
    - id: webapp-row
      name: '@deepseek-ai/dsh-web-app'
`,
}

function makeProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'lm-builtin-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles: Object.keys(NORMAL) } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, lazyPackages: [], everLazyPackages: [], noLazyPackages: [], noLazyAuto: [],
    order: [], delayMs: 20, timeoutMs: 2000, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
  }))
  for (const [name, patch] of Object.entries(NORMAL)) {
    const d = join(dir, 'node_modules', name)
    mkdirSync(d, { recursive: true })
    writeFileSync(join(d, 'package.json'), JSON.stringify({
      name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    writeFileSync(join(d, 'cordis.patch.yml'), patch)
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

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

const dir = makeProfile()
process.env.DSH_PROFILE_DIR = dir
const capture = {}
mod.apply(makeCtx(capture), {})
await new Promise((r) => setTimeout(r, 300))

const st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
const byName = Object.fromEntries((st.json.installed ?? []).map((p) => [p.name, p]))

// --- 场景1：@deepseek-ai/* 完全不展示 ---
{
  console.log('\n场景1 官方核心包不展示')
  const ds = (st.json.installed ?? []).filter((p) => p.name.startsWith('@deepseek-ai/'))
  console.log('    实际行数:', ds.length, ds.map((p) => p.name).join(', '))
  check('@deepseek-ai/* 不在 installed 里', ds.length === 0, ds.map((p) => p.name).join(','))
  check('dsh-base 查不到', byName['@deepseek-ai/dsh-base'] === undefined)
  check('dsh-web-app 查不到', byName['@deepseek-ai/dsh-web-app'] === undefined)
}

// --- 场景2：本插件自己与 dshmarket → no-switch ---
{
  console.log('\n场景2 本插件 / 插件管理器：展示但不给开关')
  for (const name of ['dsh-lazy-mount', 'dshmarket']) {
    const p = byName[name]
    console.log(`    ${name}: builtinMode=${p?.builtinMode} builtin=${p?.builtin} v${p?.version}`)
    check(`${name} 出现在列表里`, p !== undefined)
    check(`${name} builtin=true`, p?.builtin === true, String(p?.builtin))
    check(`${name} builtinMode = no-switch`, p?.builtinMode === 'no-switch', p?.builtinMode)
    check(`${name} 有真实版本号（非 v?）`, typeof p?.version === 'string' && p.version !== '?', p?.version)
  }
}

// --- 场景3：dsh-mnemon → locked-off ---
{
  console.log('\n场景3 dsh-mnemon：开关显示为「关」但点不动')
  const p = byName['dsh-mnemon']
  console.log(`    builtinMode=${p?.builtinMode}  version=${p?.version}`)
  check('出现在列表里', p !== undefined)
  check('builtin=true', p?.builtin === true)
  check('builtinMode = locked-off', p?.builtinMode === 'locked-off', p?.builtinMode)
  check('带拒绝原因（供 title 显示）', typeof p?.lazyEligibility?.reason === 'string' && p.lazyEligibility.reason !== '', JSON.stringify(p?.lazyEligibility))
  // 语义正确性：它没被懒加载，所以不在 lazyPackages 里 —— 开关就该是「关」
  const lazy = (st.json.config.lazyPackages ?? [])
  check('不在 lazyPackages 里（所以开关是关的）', !lazy.includes('dsh-mnemon'), JSON.stringify(lazy))
}

// --- 场景4：普通插件 builtinMode 为 null，可正常切换 ---
{
  console.log('\n场景4 普通插件不受影响')
  const p = byName['pkg-normal']
  check('builtinMode = null', p?.builtinMode === null, JSON.stringify(p?.builtinMode))
  check('builtin = false', p?.builtin === false, String(p?.builtin))
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-normal', lazy: true })
  check('可以正常开启', r.statusCode === 200, r.statusCode)
}

// --- 场景5：内置包即使强行调 /toggle 也会被拒 ---
{
  console.log('\n场景5 内置包强行调 /toggle 仍被拒')
  for (const [name, wantSource] of [['dsh-lazy-mount', 'builtin'], ['dshmarket', 'builtin']]) {
    const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: name, lazy: true })
    console.log(`    ${name}: HTTP ${r.statusCode} source=${r.json?.source}`)
    check(`${name} 返回 400`, r.statusCode === 400, r.statusCode)
    check(`${name} source = builtin`, r.json?.source === wantSource, r.json?.source)
    check(`${name} 提示带包名`, String(r.json?.error ?? '').includes(name), r.json?.error)
  }
}

// --- 场景6：内置包不写入 config.order（不撑大配置）---
{
  console.log('\n场景6 内置包不写入 order')
  const orderResp = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  const order = orderResp.json.config.order ?? []
  console.log('    order =', JSON.stringify(order))
  check('order 不含 dsh-lazy-mount', !order.includes('dsh-lazy-mount'), JSON.stringify(order))
  check('order 不含 dshmarket', !order.includes('dshmarket'), JSON.stringify(order))
  check('order 不含 dsh-mnemon', !order.includes('dsh-mnemon'), JSON.stringify(order))
  check('order 含普通插件', order.includes('pkg-normal'), JSON.stringify(order))
}

// --- 场景7：内置包也能点「禁止懒加载」写进白名单 ---
// 内置包本就走不到懒加载那一步（闸门会拒），但面板仍给出「禁止懒加载」按钮，
// 让结论能落到白名单里统一管理。这里验证这条路径走得通，且带 builtin 标记。
{
  console.log('\n场景7 内置包可加入白名单')
  for (const name of ['dsh-mnemon', 'dshmarket']) {
    const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy',
      { package: name, blocked: true, manual: false })
    check(`${name} 加入白名单返回 200`, r.statusCode === 200, r.statusCode)

    const st2 = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
    const cfg = st2.json.config
    check(`${name} 进了 noLazyPackages`, (cfg.noLazyPackages ?? []).includes(name), JSON.stringify(cfg.noLazyPackages))
    check(`${name} 进了 noLazyAuto`, (cfg.noLazyAuto ?? []).includes(name), JSON.stringify(cfg.noLazyAuto))

    // 关键：加进白名单后仍必须带 builtin 标记 —— 面板据此把它继续留在「插件」页签，
    // 否则它会从插件页签消失（被当成普通白名单项），让人以为插件没了。
    const row = (st2.json.installed ?? []).find((p) => p.name === name)
    check(`${name} 仍在 installed 里`, row !== undefined)
    check(`${name} 仍带 builtin: true`, row?.builtin === true, String(row?.builtin))
    check(`${name} builtinMode 未被白名单改变`, row?.builtinMode === (name === 'dsh-mnemon' ? 'locked-off' : 'no-switch'), row?.builtinMode)
  }
}

// --- 场景8：内置包解除白名单后一切照旧 ---
{
  console.log('\n场景8 内置包可解除白名单')
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy',
    { package: 'dsh-mnemon', blocked: false })
  check('解除返回 200', r.statusCode === 200, r.statusCode)
  const st3 = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  const cfg = st3.json.config
  check('已移出 noLazyPackages', !(cfg.noLazyPackages ?? []).includes('dsh-mnemon'), JSON.stringify(cfg.noLazyPackages))
  check('已移出 noLazyAuto', !(cfg.noLazyAuto ?? []).includes('dsh-mnemon'), JSON.stringify(cfg.noLazyAuto))
  const row = (st3.json.installed ?? []).find((p) => p.name === 'dsh-mnemon')
  check('builtinMode 仍是 locked-off', row?.builtinMode === 'locked-off', row?.builtinMode)
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
