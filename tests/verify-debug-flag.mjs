// 验证 LAZY_MOUNT_DEBUG 开关：新名生效、旧名不兼容
// 由外部脚本以不同环境变量各跑一次，通过 argv[2] 告知期望
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const expectDebug = process.argv[2] === 'on'
const label = process.argv[3] || ''

const profile = mkdtempSync(join(tmpdir(), 'lm-flag-'))
mkdirSync(join(profile, 'node_modules'), { recursive: true })
writeFileSync(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-profile-desktop',
  dsh: { profile: { bundles: ['dsh-lazy-mount'] } },
}))
writeFileSync(join(profile, 'cordis.patch.yml'), '')
mkdirSync(join(profile, '.dsh-lazy-mount'), { recursive: true })
writeFileSync(join(profile, '.dsh-lazy-mount', 'config.json'), JSON.stringify({
  version: 1, lazyPackages: [], excludedPackages: [], order: [],
  delayMs: 5000, timeoutMs: 30000, logRetainDays: 7,
}))

// 把 debug.log 也指向临时目录，避免污染真实的 DSH_HOME
process.env.DSH_HOME = profile
process.env.DSH_PROFILE_DIR = profile

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

const ctx = {
  get: () => undefined,
  inject: (deps, cb) => { cb({ effect: (fn) => fn(), webServer: { register: () => () => {} } }); return () => {} },
  effect: (fn) => fn(),
}
mod.apply(ctx, {})
await new Promise((r) => setTimeout(r, 300))

const debugLog = join(profile, '.dsh-lazy-mount', 'debug.log')
const written = existsSync(debugLog)

const pass = written === expectDebug
console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}: 期望 debug.log=${expectDebug ? '生成' : '不生成'}, 实际=${written ? '生成' : '不生成'}`)

try { rmSync(profile, { recursive: true, force: true }) } catch {}
process.exitCode = pass ? 0 : 1
