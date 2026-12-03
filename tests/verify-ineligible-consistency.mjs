// 验证「面板行内标注」与「点击开关时的拒绝提示」用的是同一套判定与文案。
//
// 背景（真实缺陷）：此前两处走的是不同代码路径 ——
//   - 面板行内：/state 的 lazyEligibility（静态体检）+ knownIncompatible（手写名单）两套来源
//   - 点击时：静态体检走橙色卡片；手写名单只弹一行红字，且不带包名、没有操作按钮
// 于是同一个插件会「面板上说一套、点下去说另一套」。
//
// 现在的契约：宿主只有一个 explainIneligible() 出口，按固定顺序判定
//   内置黑名单 → 手写名单 KNOWN_INCOMPATIBLE → 用户白名单 → 静态体检
// /state 与 /toggle 都调它，因此两者的 reason / code / source 必须逐字相同；
// 并且拒绝响应必须带 package（说清是哪个包），按 source 给正确的引导动作：
//   static              → suggestBlock（提示加入白名单）
//   whitelist           → removeFromWhitelist（提示移出白名单）
//   builtin / known     → 两者都不给（硬约束，无可操作项）
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

// 每个包对应一种「被拦下的原因」，以及它的 patch 形态
const CASES = {
  // 手写名单里的（运行时坑，静态分析看不出来）
  'dsh-whale-widget': `- insert:
    - id: whale
      name: dsh-whale-widget
`,
  // 多行 bundle → 静态体检拒绝
  'pkg-multi': `- insert:
    - id: multi-main
      name: pkg-multi
    - id: multi-a
      name: '@deepseek-ai/dsh-agent-preset'
`,
  // 正常单行 → 可开启
  'pkg-fine': `- insert:
    - id: fine-row
      name: pkg-fine
`,
  // 用来测「用户白名单」闸门
  'pkg-whitelisted': `- insert:
    - id: wl-row
      name: pkg-whitelisted
`,
}

function makeProfile() {
  const dir = mkdtempSync(join(tmpdir(), 'lm-unify-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles: ['dsh-lazy-mount', ...Object.keys(CASES)] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2,
    lazyPackages: [],
    everLazyPackages: [],
    // pkg-whitelisted 由用户手动加进白名单，用来验证 whitelist 闸门
    noLazyPackages: ['pkg-whitelisted'],
    noLazyAuto: [],
    order: [], delayMs: 20, timeoutMs: 2000, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
  }))
  for (const [name, patch] of Object.entries(CASES)) {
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

const stateResp = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
const panels = Object.fromEntries((stateResp.json.installed ?? []).map((p) => [p.name, p.lazyEligibility]))

/** 点一次开关，返回拒绝响应 */
const tryEnable = (name) => request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: name, lazy: true })

// --- 场景1：手写名单（dsh-whale-widget 同类）---
{
  console.log('\n场景1 手写名单（KNOWN_INCOMPATIBLE）')
  const panel = panels['dsh-whale-widget']
  const click = await tryEnable('dsh-whale-widget')
  console.log('    面板:', JSON.stringify(panel))
  console.log('    点击:', click.status, JSON.stringify({ code: click.json?.code, source: click.json?.source }))

  check('面板判定为不支持', panel?.supported === false, JSON.stringify(panel))
  check('面板 source = known-incompatible', panel?.source === 'known-incompatible', panel?.source)
  check('点击返回 400', click.statusCode === 400, click.statusCode)
  check('点击 source = known-incompatible', click.json?.source === 'known-incompatible', click.json?.source)
  // 核心：两处文案逐字相同
  check('面板与点击的 reason 完全一致', panel?.reason === click.json?.error, `面板=${panel?.reason} / 点击=${click.json?.error}`)
  check('提示里带包名', /dsh-whale-widget/.test(click.json?.error ?? ''), click.json?.error)
  // 硬约束：不该引导加入白名单
  check('不给 suggestBlock（硬约束）', click.json?.suggestBlock !== true, String(click.json?.suggestBlock))
  check('不给 removeFromWhitelist', click.json?.removeFromWhitelist !== true)
  check('响应带 package 说清是哪个包', click.json?.package === 'dsh-whale-widget', click.json?.package)
}

// --- 场景2：静态体检（多行 bundle）---
{
  console.log('\n场景2 静态体检（多行 bundle）')
  const panel = panels['pkg-multi']
  const click = await tryEnable('pkg-multi')
  console.log('    面板:', JSON.stringify(panel))
  check('面板判定为不支持', panel?.supported === false)
  check('面板 source = static', panel?.source === 'static', panel?.source)
  check('点击 source = static', click.json?.source === 'static', click.json?.source)
  check('面板与点击的 reason 完全一致', panel?.reason === click.json?.error, `面板=${panel?.reason} / 点击=${click.json?.error}`)
  check('提示带自己的包名', /pkg-multi/.test(click.json?.error ?? ''))
  check('给 suggestBlock（可加入白名单）', click.json?.suggestBlock === true, String(click.json?.suggestBlock))
  check('不给 removeFromWhitelist', click.json?.removeFromWhitelist !== true)
}

// --- 场景3：用户白名单 ---
{
  console.log('\n场景3 用户白名单')
  // 白名单里的包仍然会出现在 /state 的 installed 里（白名单页签要用它的真实
  // 版本/图标/描述），但会带上 blocked: true —— 面板据此把它从「插件」页签过滤掉，
  // 只在「白名单」页签显示。判定与文案同样走 explainIneligible，因此与点击时一致。
  const row = (stateResp.json.installed ?? []).find((p) => p.name === 'pkg-whitelisted')
  const panel = panels['pkg-whitelisted']
  console.log('    row.blocked =', row?.blocked, ' lazyEligibility =', JSON.stringify(panel))
  check('installed 里仍带着它（供白名单页签显示元信息）', row !== undefined)
  check('带 blocked: true 标记', row?.blocked === true, String(row?.blocked))
  check('版本号是真实的而非 v?', row?.version === '1.0.0', row?.version)
  check('面板判定为不支持', panel?.supported === false, JSON.stringify(panel))
  check('面板 source = whitelist', panel?.source === 'whitelist', panel?.source)

  const click = await tryEnable('pkg-whitelisted')
  console.log('    点击:', JSON.stringify({ code: click.json?.code, source: click.json?.source }))
  check('点击返回 400', click.statusCode === 400, click.statusCode)
  check('点击 source = whitelist', click.json?.source === 'whitelist', click.json?.source)
  // 两处文案逐字一致
  check('面板与点击的 reason 完全一致', panel?.reason === click.json?.error, `面板=${panel?.reason} / 点击=${click.json?.error}`)
  check('提示带包名', /pkg-whitelisted/.test(click.json?.error ?? ''), click.json?.error)
  check('提示说明是白名单挡住的', /白名单/.test(click.json?.error ?? ''), click.json?.error)
  // 白名单命中时应引导「移出白名单」，而不是「加入白名单」
  check('给 removeFromWhitelist', click.json?.removeFromWhitelist === true, String(click.json?.removeFromWhitelist))
  check('不给 suggestBlock', click.json?.suggestBlock !== true, String(click.json?.suggestBlock))
}

// --- 场景3b：已卸载的白名单包仍要显示（占位行）---
{
  console.log('\n场景3b 只存在于白名单、未安装的包')
  await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy',
    { package: 'ghost-not-installed', blocked: true, manual: true })
  const st = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
  const row = (st.json.installed ?? []).find((p) => p.name === 'ghost-not-installed')
  check('未安装的包不出现在 installed', row === undefined)
  check('但仍留在白名单里', (st.json.config.noLazyPackages ?? []).includes('ghost-not-installed'))
}

// --- 场景4：正常插件两处都放行 ---
{
  console.log('\n场景4 正常插件：面板与点击都放行')
  const panel = panels['pkg-fine']
  check('面板 supported = true', panel?.supported === true, JSON.stringify(panel))
  check('面板没有 reason', !panel?.reason, String(panel?.reason))
  const click = await tryEnable('pkg-fine')
  check('点击返回 200', click.statusCode === 200, click.statusCode)
}

// --- 场景5：内置包前缀（@deepseek-ai/*）说明里带包名 ---
{
  console.log('\n场景5 内置官方包前缀')
  // 官方包不会出现在 installed 列表（isManageable 过滤），直接打 /toggle 看宿主解释
  const click = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle',
    { package: '@deepseek-ai/dsh-client-ui-chat', lazy: true })
  console.log('    →', click.statusCode, JSON.stringify({ source: click.json?.source, code: click.json?.code }))
  check('返回 400', click.statusCode === 400, click.statusCode)
  check('source = builtin', click.json?.source === 'builtin', click.json?.source)
  check('提示带包名', /@deepseek-ai\/dsh-client-ui-chat/.test(click.json?.error ?? ''), click.json?.error)
  check('不给 suggestBlock', click.json?.suggestBlock !== true)
}

// --- 场景6：severity 决定配色，不能把技术缺陷降级成灰字 ---
// 真实回归：面板曾经按 source 判断配色，于是「内置包一律灰字」把 dsh-mnemon 的
// 技术缺陷（表达式求值崩溃）也冲淡成灰字。现在 severity 由宿主给：
//   info = 正常状态（管理器自身 / 用户白名单 / 官方包）→ 灰字
//   warn = 真问题（静态体检 / 手写名单 / mnemon）    → 橙色警告
{
  console.log('\n场景6 severity 分档正确')
  const noLazyCfg = { noLazyPackages: ['pkg-whitelisted', 'dsh-lazy-mount', 'dshmarket'] }
  const cases = [
    // [包名, 期望 source, 期望 severity]
    ['pkg-multi', 'static', 'warn'],
    ['dsh-whale-widget', 'known-incompatible', 'warn'],
    ['pkg-whitelisted', 'whitelist', 'info'],
    ['dsh-lazy-mount', 'builtin', 'info'],
    ['dshmarket', 'builtin', 'info'],
    // 关键：同样是 builtin，dsh-mnemon 是技术缺陷，必须是 warn
    ['dsh-mnemon', 'builtin', 'warn'],
  ]
  for (const [name, wantSource, wantSeverity] of cases) {
    const why = mod.explainIneligible(dir, name, noLazyCfg)
    console.log(`    ${name.padEnd(22)} source=${String(why.source).padEnd(18)} severity=${why.severity}`)
    check(`${name} source=${wantSource}`, why.source === wantSource, why.source)
    check(`${name} severity=${wantSeverity}`, why.severity === wantSeverity, why.severity)
  }
}

// --- 场景7：可懒加载的包 severity 为 null（不该有配色）---
{
  console.log('\n场景7 可懒加载的包无 severity')
  const why = mod.explainIneligible(dir, 'pkg-fine', { noLazyPackages: [] })
  check('supported = true', why.supported === true, String(why.supported))
  check('severity = null', why.severity === null, String(why.severity))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
