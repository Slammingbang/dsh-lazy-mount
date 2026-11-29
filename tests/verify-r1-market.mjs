// 验证 R1：市场开关与懒加载名单的三种组合
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const pluginFile = 'D:\\项目\\dsh工具\\dsh-lazy-mount\\src\\index.js'
const mod = await import(pathToFileURL(pluginFile).href)

// 造一个带 n 个懒加载候选包的假 profile
function makeProfile({ bundles, lazyPackages, everLazyPackages }) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-r1-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2,
    lazyPackages,
    excludedPackages: [],
    order: [],
    delayMs: 20,
    timeoutMs: 200,
    logRetainDays: 7,
    logEnabled: true,
    applyTraceEnabled: true,
    everLazyPackages,
  }))
  // 每个包目录都要有 package.json + cordis.patch.yml，否则 mountPackage 会因
  // 'not installed' 提前返回，测不到 apply 的名单整理逻辑（但那逻辑在 mount 之前）
  for (const p of new Set([...bundles, ...lazyPackages, ...everLazyPackages])) {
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

function makeCtx() {
  return {
    get: () => undefined,
    inject: (d, cb) => { cb({ effect: (f) => f(), webServer: { register: () => () => {} } }); return () => {} },
    effect: (f) => f(),
  }
}

function readCfg(dir) {
  return JSON.parse(readFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), 'utf8'))
}
function readBundles(dir) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dsh.profile.bundles
}
function readPatch(dir) {
  return readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')
}

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

// --- 场景1：市场关闭的包应被移出懒加载名单，但保留在历史名单 ---
{
  console.log('\n场景1 市场关闭（不在 bundles），懒加载名单里有')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-open'],
    lazyPackages: ['pkg-open', 'pkg-closed'],
    everLazyPackages: [],
  })
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  const bundles = readBundles(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  console.log('    everLazy     =', JSON.stringify(cfg.everLazyPackages))
  console.log('    bundles      =', JSON.stringify(bundles))
  check('pkg-closed 已移出 lazyPackages', !cfg.lazyPackages.includes('pkg-closed'))
  check('pkg-closed 记入了 everLazyPackages', cfg.everLazyPackages.includes('pkg-closed'))
  check('pkg-closed 没有被强行加回 bundles', !bundles.includes('pkg-closed'), JSON.stringify(bundles))
  check('pkg-open 仍在 lazyPackages', cfg.lazyPackages.includes('pkg-open'))
}

// --- 场景2：市场重新开启 + 历史配置过 → 自动恢复 ---
{
  console.log('\n场景2 市场已开启，历史名单里有，当前不在懒加载')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-back'],
    lazyPackages: [],
    everLazyPackages: ['pkg-back'],
  })
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('pkg-back 自动恢复到懒加载', cfg.lazyPackages.includes('pkg-back'))
  check('patch 里写入了 pkg-back-row 的 disabled 行', readPatch(dir).includes('pkg-back-row'))
}

// --- 场景3：市场开启 + 从未配置过 → 不介入 ---
{
  console.log('\n场景3 市场已开启，但从未配置过懒加载')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount', 'pkg-normal'],
    lazyPackages: [],
    everLazyPackages: [],
  })
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  const patch = readPatch(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('pkg-normal 未进入懒加载名单', !cfg.lazyPackages.includes('pkg-normal'))
  check('patch 里没有 pkg-normal 的 disabled 行', !patch.includes('pkg-normal'))
}

// --- 场景4：历史上被关掉的包，即使 everLazy 有也不会被拉回 ---
{
  console.log('\n场景4 历史名单有但市场仍关闭（不应恢复）')
  const dir = makeProfile({
    bundles: ['dsh-lazy-mount'],
    lazyPackages: [],
    everLazyPackages: ['pkg-still-closed'],
  })
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  const bundles = readBundles(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('市场关闭时不会被历史名单拉回懒加载', !cfg.lazyPackages.includes('pkg-still-closed'))
  check('也没有被强行塞进 bundles', !bundles.includes('pkg-still-closed'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
