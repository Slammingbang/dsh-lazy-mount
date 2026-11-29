// 验证白名单可以手动加入任意包名（不限于已安装的插件）
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile(cfg, bundles) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-manual-'))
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

// --- 场景1：白名单里放一个根本没安装的包名，启动时不应报错也不该影响别人 ---
{
  console.log('\n场景1 白名单含未安装的包名')
  const dir = makeProfile(
    { lazyPackages: ['pkg-a'], noLazyPackages: ['ghost-package'], everLazyPackages: [] },
    ['dsh-lazy-mount', 'pkg-a'],
  )
  process.env.DSH_PROFILE_DIR = dir

  let threw = null
  try {
    mod.apply(makeCtx(), {})
  } catch (e) {
    threw = e
  }
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    noLazyPackages =', JSON.stringify(cfg.noLazyPackages))
  console.log('    lazyPackages   =', JSON.stringify(cfg.lazyPackages))
  check('apply 不因未知包名抛错', threw === null, threw?.message)
  check('未知包名仍保留在白名单里', cfg.noLazyPackages.includes('ghost-package'))
  check('其它包的懒加载不受影响', cfg.lazyPackages.includes('pkg-a'))
}

// --- 场景2：手动把懒加载中的包加入白名单，应同时从懒加载名单摘除 ---
{
  console.log('\n场景2 白名单优先：同时存在于两个名单')
  const dir = makeProfile(
    { lazyPackages: ['pkg-x'], noLazyPackages: ['pkg-x'], everLazyPackages: ['pkg-x'] },
    ['dsh-lazy-mount', 'pkg-x'],
  )
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('白名单优先，移出懒加载', !cfg.lazyPackages.includes('pkg-x'))
  check('历史名单也不会把它拉回', !cfg.lazyPackages.includes('pkg-x'))

  const patch = readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')
  check('patch 里没有它的 disabled 行', !patch.includes('pkg-x-row'))
}

// --- 场景3：scoped 包名 ---
{
  console.log('\n场景3 scoped 包名（@scope/name）')
  const dir = makeProfile(
    { lazyPackages: ['@acme/plugin-y'], noLazyPackages: [], everLazyPackages: [] },
    ['dsh-lazy-mount', '@acme/plugin-y'],
  )
  process.env.DSH_PROFILE_DIR = dir
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 250))
  const cfg = readCfg(dir)
  console.log('    lazyPackages =', JSON.stringify(cfg.lazyPackages))
  check('scoped 包可正常进入懒加载', cfg.lazyPackages.includes('@acme/plugin-y'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
