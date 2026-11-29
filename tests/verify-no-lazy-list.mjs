// 验证用户白名单 noLazyPackages 与内置不可管理名单的叠加行为
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile(cfg, bundles) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-nolazy-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'cordis.yml'), '[]')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
    version: 2, excludedPackages: [], order: [],
    delayMs: 20, timeoutMs: 200, logRetainDays: 7,
    logEnabled: false, applyTraceEnabled: false,
    ...cfg,
  }))
  for (const p of new Set([...bundles, ...(cfg.lazyPackages ?? [])])) {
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

const readCfg = (dir) => JSON.parse(readFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), 'utf8'))

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

// --- 场景1：白名单里的包被移出懒加载名单 ---
{
  console.log('\n场景1 白名单生效：配置里标记为不能懒加载')
  const dir = makeProfile(
    { lazyPackages: ['pkg-a', 'pkg-blocked'], noLazyPackages: ['pkg-blocked'], everLazyPackages: [] },
    ['dsh-lazy-mount', 'pkg-a', 'pkg-blocked'],
  )
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('白名单包被移出 lazyPackages', !cfg.lazyPackages.includes('pkg-blocked'))
  check('名单内正常包保留', cfg.lazyPackages.includes('pkg-a'))
}

// --- 场景2：白名单包不会被市场恢复逻辑拉回 ---
{
  console.log('\n场景2 白名单优先于历史恢复')
  const dir = makeProfile(
    { lazyPackages: [], noLazyPackages: ['pkg-back'], everLazyPackages: ['pkg-back'] },
    ['dsh-lazy-mount', 'pkg-back'],
  )
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('历史名单里但已在白名单 → 不恢复', !cfg.lazyPackages.includes('pkg-back'))
}

// --- 场景3：内置名单依然优先（dsh-mnemon 不可被解除） ---
{
  console.log('\n场景3 内置名单不受用户白名单影响')
  const dir = makeProfile(
    { lazyPackages: ['dsh-mnemon'], noLazyPackages: [], everLazyPackages: [] },
    ['dsh-lazy-mount', 'dsh-mnemon'],
  )
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('dsh-mnemon 被内置规则挡下', !cfg.lazyPackages.includes('dsh-mnemon'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
