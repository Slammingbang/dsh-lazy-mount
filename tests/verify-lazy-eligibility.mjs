// 验证「打开懒加载前的体检」：静态分析插件 bundle patch，判断外部禁用主行会不会弄坏它。
//
// 背景：懒加载的实现是往 cordis.patch.yml 写 `disabled: !!js` 表达式来外部禁用 bundle 主行。
// 这个手段对多数插件无害，但对这几类会造成真实故障：
//   1. bundle 里自带「自省式」!!js（读 loader.entries / entry.evaluate）→ 求值崩溃
//      （dsh-mnemon 是这类）
//   2. 一个 bundle 插入多行 → 只能禁主行，兄弟行照跑，形成劈开状态
//      （dsh-aurabot-qq 1 宿主行 + 6 preset 行，会丢面板）
//   3. 主行是 group → 禁用会折叠整棵子树
//   4. 主行本就 disabled → 懒加载无意义
//
// 契约：体检不通过 → /toggle 返回 400 + code + suggestBlock，**不写任何配置**，
// 开关保持关闭；面板据此提示「不支持懒加载，请加入白名单」。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

/** 各插件的 bundle patch 形态（与真机一致的最小复现）。 */
const PATCHES = {
  // 普通单行插件：可懒加载
  'pkg-safe': `- insert:
    - id: safe-row
      name: pkg-safe
`,
  // 平台判断的 !!js 出现在兄弟行（许多 bundle 用它二选一工具行）。
  // 这个用例验证的是「平台判断不会被误判成自省式表达式」：
  // 它确实应该被拦（多行 bundle），但 code 必须是 multi-row-bundle，
  // 绝不能是 self-inspecting-js —— 否则会把大量正常插件误杀。
  'pkg-platform-js': `- insert:
    - id: plat-row
      name: pkg-platform-js
    - id: tool-bash
      name: '@deepseek-ai/dsh-tool-bash'
      disabled: !!js process.platform === 'win32'
`,
  // 自省式 !!js：读 loader.entries / evaluate → 与 dsh-mnemon 同类
  'pkg-self-inspect': `- insert:
    - id: self-bundle
      name: pkg-self-inspect/bundle
      group: true
      disabled: !!js >-
        (() => {
          let bundle = ctx[Symbol.for('cordis.entry')];
          const core = [...loader.entries()].find(e => e.options.id === 'self');
          const disabled = core?.options.disabled;
          return disabled?.__jsExpr ? Boolean(core.evaluate(disabled.__jsExpr)) : Boolean(disabled);
        })()
      config:
        - id: self
          name: pkg-self-inspect
`,
  // 多行 bundle：与 dsh-aurabot-qq 同类
  'pkg-multi-row': `- insert:
    - id: multi-main
      name: pkg-multi-row
    - id: multi-preset-a
      name: '@deepseek-ai/dsh-agent-preset'
    - id: multi-preset-b
      name: '@deepseek-ai/dsh-agent-preset'
`,
  // 主行是 group
  'pkg-group-main': `- insert:
    - id: grp-main
      name: pkg-group-main
      group: true
`,
  // 主行本就 disabled
  'pkg-already-off': `- insert:
    - id: off-row
      name: pkg-already-off
      disabled: true
`,
  // 没有 bundle patch 声明
  'pkg-no-bundle': null,
}

function makeProfile() {
  return makeProfileWith(PATCHES)
}

/** 用任意 patch 集合建 profile（场景 5b 需要额外的嵌套用例）。 */
function makeProfileWith(patches) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-elig-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  const bundles = ['dsh-lazy-mount', ...Object.keys(patches)]
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, lazyPackages: [], everLazyPackages: [], noLazyPackages: [], noLazyAuto: [],
    order: [], delayMs: 20, timeoutMs: 2000, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
  }))

  for (const [name, patch] of Object.entries(patches)) {
    const d = join(dir, 'node_modules', name)
    mkdirSync(d, { recursive: true })
    const pkg = { name, version: '1.0.0' }
    if (patch !== null) {
      pkg.dsh = { bundle: { patch: './cordis.patch.yml' } }
      writeFileSync(join(d, 'cordis.patch.yml'), patch)
    }
    writeFileSync(join(d, 'package.json'), JSON.stringify(pkg))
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

const dir = makeProfile()
process.env.DSH_PROFILE_DIR = dir
const capture = {}
mod.apply(makeCtx(capture), {})
await new Promise((r) => setTimeout(r, 300))

const state = await request(capture.handler, 'GET', '/api/dsh-lazy-mount/state')
const byName = Object.fromEntries((state.json.installed ?? []).map((p) => [p.name, p]))

// --- 场景1：普通插件应可懒加载，且真的能打开 ---
{
  console.log('\n场景1 普通单行插件 → 允许')
  check('/state 里带 lazyEligibility', byName['pkg-safe']?.lazyEligibility !== undefined, JSON.stringify(byName['pkg-safe']))
  check('pkg-safe 判定为可懒加载', byName['pkg-safe']?.lazyEligibility?.supported === true, JSON.stringify(byName['pkg-safe']?.lazyEligibility))
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-safe', lazy: true })
  check('toggle 返回 200', r.statusCode === 200, r.statusCode)
  check('已写入 lazyPackages', readCfg(dir).lazyPackages.includes('pkg-safe'), JSON.stringify(readCfg(dir).lazyPackages))
}

// --- 场景2：平台判断的 !!js 不能被误判成自省式 ---
{
  console.log('\n场景2 平台判断 !!js（process.platform）→ 不能误判为自省式')
  const e = byName['pkg-platform-js']?.lazyEligibility
  console.log('    →', JSON.stringify(e))
  check('code 不是 self-inspecting-js（不误杀）', e?.code !== 'self-inspecting-js', e?.code)
  // 它有两行，所以会被多行规则拦下 —— 这是正确行为
  check('code = multi-row-bundle（因两行被拦）', e?.code === 'multi-row-bundle', e?.code)
}

// --- 场景3：自省式 !!js（同 dsh-mnemon）→ 拒绝 ---
{
  console.log('\n场景3 自省式 !!js（dsh-mnemon 同类）→ 拒绝并保持关闭')
  const e = byName['pkg-self-inspect']?.lazyEligibility
  console.log('    →', JSON.stringify(e))
  check('判定为不支持', e?.supported === false, JSON.stringify(e))
  check('code = self-inspecting-js', e?.code === 'self-inspecting-js', e?.code)
  check('原因提到求值崩溃', /崩溃|起不来/.test(e?.reason ?? ''), e?.reason)
  // 提示必须描述「它自己」，不能借用别的插件名当例子（否则所有插件显示同一条别人的提示）
  check('提示里带自己的包名', /pkg-self-inspect/.test(e?.reason ?? ''), e?.reason)
  check('提示里不含其它插件名', !/dsh-mnemon|dsh-aurabot-qq|codex-ui/.test(e?.reason ?? ''), e?.reason)
  check('提示点明它自己做了什么', /回溯|loader\.entries|evaluate|options\.disabled|__jsExpr/.test(e?.reason ?? ''), e?.reason)

  const before = readCfg(dir).lazyPackages.length
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-self-inspect', lazy: true })
  console.log('    toggle →', r.statusCode, JSON.stringify(r.json?.code))
  check('toggle 返回 400', r.statusCode === 400, r.statusCode)
  check('返回 suggestBlock=true', r.json?.suggestBlock === true, JSON.stringify(r.json))
  check('返回 code', r.json?.code === 'self-inspecting-js', r.json?.code)
  check('未被写入 lazyPackages', !readCfg(dir).lazyPackages.includes('pkg-self-inspect'), JSON.stringify(readCfg(dir).lazyPackages))
  check('配置长度未变（什么都没写）', readCfg(dir).lazyPackages.length === before, `${before} → ${readCfg(dir).lazyPackages.length}`)
}

// --- 场景4：多行 bundle（同 dsh-aurabot-qq）→ 拒绝 ---
{
  console.log('\n场景4 多行 bundle（dsh-aurabot-qq 同类）→ 拒绝')
  const e = byName['pkg-multi-row']?.lazyEligibility
  console.log('    →', JSON.stringify(e))
  check('判定为不支持', e?.supported === false, JSON.stringify(e))
  check('code = multi-row-bundle', e?.code === 'multi-row-bundle', e?.code)
  check('原因说明行数', /3 行/.test(e?.reason ?? ''), e?.reason)
  check('提示里带自己的包名', /pkg-multi-row/.test(e?.reason ?? ''), e?.reason)
  check('提示列出它自己的兄弟行', /multi-preset-a/.test(e?.reason ?? ''), e?.reason)
  check('提示不含其它插件名', !/dsh-aurabot-qq|dsh-mnemon/.test(e?.reason ?? ''), e?.reason)

  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-multi-row', lazy: true })
  check('toggle 返回 400', r.statusCode === 400, r.statusCode)
  check('未被写入 lazyPackages', !readCfg(dir).lazyPackages.includes('pkg-multi-row'))
}

// --- 场景5：group 主行 → 拒绝 ---
{
  console.log('\n场景5 主行是 group → 拒绝')
  const e = byName['pkg-group-main']?.lazyEligibility
  check('判定为不支持', e?.supported === false, JSON.stringify(e))
  check('code = group-row', e?.code === 'group-row', e?.code)
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-group-main', lazy: true })
  check('toggle 返回 400', r.statusCode === 400, r.statusCode)
}

// --- 场景5b：config 块内嵌的 - id: 不能被算成 insert 行 ---
// 真实回归：dsh-aurabot-qq 顶层只有 7 行，但它的 agent-preset 行里嵌着一堆
// persona / tool-* 子行，早先的解析器把它们全算进去，报出「64 行」——
// 结论虽然同样是拒绝，但数字必须是真的，否则用户看不懂也不敢信。
{
  console.log('\n场景5b 内嵌 config 的 - id: 不计入行数')
  const dir2 = makeProfileWith({
    'pkg-nested': `- insert:
    - id: nested-main
      name: pkg-nested
    - id: nested-preset
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: nested-preset-id
        name: Nested Preset
        config:
          - id: persona
            name: '@deepseek-ai/dsh-persona'
          - id: tool-bash
            name: '@deepseek-ai/dsh-tool-bash'
            disabled: !!js process.platform === 'win32'
          - id: tool-fs
            name: '@deepseek-ai/dsh-tool-fs'
          - id: compaction
            name: cordis:group
            group: true
            config:
              - id: compaction-basic
                name: '@deepseek-ai/dsh-compaction-basic'
              - id: command-compact
                name: '@deepseek-ai/dsh-command-compact'
`,
  })
  process.env.DSH_PROFILE_DIR = dir2
  const cap2 = {}
  mod.apply(makeCtx(cap2), {})
  await new Promise((r) => setTimeout(r, 250))
  const st2 = await request(cap2.handler, 'GET', '/api/dsh-lazy-mount/state')
  const p2 = (st2.json.installed ?? []).find((x) => x.name === 'pkg-nested')
  const rowCount = p2?.lazyEligibility?.reason?.match(/(\d+) 行/)
  console.log('    reason =', String(p2?.lazyEligibility?.reason).slice(0, 60))
  check('判定为不支持（多行）', p2?.lazyEligibility?.supported === false, JSON.stringify(p2?.lazyEligibility))
  check('行数是 2（内嵌 id 未被计入）', rowCount?.[1] === '2', `解析到 ${rowCount?.[1]} 行`)
  process.env.DSH_PROFILE_DIR = dir
}

// --- 场景6：主行本就 disabled → 拒绝 ---
{
  console.log('\n场景6 主行已 disabled → 拒绝')
  const e = byName['pkg-already-off']?.lazyEligibility
  check('判定为不支持', e?.supported === false, JSON.stringify(e))
  check('code = row-already-disabled', e?.code === 'row-already-disabled', e?.code)
}

// --- 场景7：没有 bundle patch → 拒绝 ---
{
  console.log('\n场景7 未声明 dsh.bundle.patch → 拒绝')
  const e = byName['pkg-no-bundle']?.lazyEligibility
  check('判定为不支持', e?.supported === false, JSON.stringify(e))
  check('code = no-bundle-patch', e?.code === 'no-bundle-patch', e?.code)
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-no-bundle', lazy: true })
  check('toggle 返回 400', r.statusCode === 400, r.statusCode)
}

// --- 场景8：已在懒加载中的插件不受体检拦截（允许关掉） ---
{
  console.log('\n场景8 已在懒加载中 → 仍允许关闭（不能锁死）')
  // pkg-safe 在场景1 已加入
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-safe', lazy: false })
  check('toggle 关闭返回 200', r.statusCode === 200, r.statusCode)
  check('已移出 lazyPackages', !readCfg(dir).lazyPackages.includes('pkg-safe'), JSON.stringify(readCfg(dir).lazyPackages))
}

// --- 场景9：体检拒绝后加入白名单，后续不再尝试 ---
{
  console.log('\n场景9 拒绝后加入白名单')
  const r = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/noLazy', { package: 'pkg-self-inspect', blocked: true, manual: false })
  check('/noLazy 返回 200', r.statusCode === 200, r.statusCode)
  check('已进白名单', readCfg(dir).noLazyPackages.includes('pkg-self-inspect'), JSON.stringify(readCfg(dir).noLazyPackages))

  // 白名单里的包再尝试开启，应在 isManageable 这一层就被挡住（更早的拦截）
  const r2 = await request(capture.handler, 'POST', '/api/dsh-lazy-mount/toggle', { package: 'pkg-self-inspect', lazy: true })
  check('再次开启仍被拒', r2.statusCode === 400, r2.statusCode)
  check('未写入 lazyPackages', !readCfg(dir).lazyPackages.includes('pkg-self-inspect'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
