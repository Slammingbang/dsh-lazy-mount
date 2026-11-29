// 验证 appendApplyTrace 能真实写出文件，且内容字段正确
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'

const profile = mkdtempSync(join(tmpdir(), 'lm-trace-'))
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

process.env.DSH_PROFILE_DIR = profile

const here = dirname(fileURLToPath(import.meta.url))
const pluginFile = join(here, '..', 'src', 'index.js')
const mod = await import(pathToFileURL(pluginFile).href)

const ctx = {
  get: () => undefined,
  inject: (deps, cb) => { cb({ effect: (fn) => fn(), webServer: { register: () => () => {} } }); return () => {} },
  effect: (fn) => fn(),
}

let threw = null
try {
  mod.apply(ctx, {})
} catch (e) {
  threw = e
}
await new Promise((r) => setTimeout(r, 400))

console.log('apply 抛错:', threw ? threw.message : '无')

const today = new Date().toISOString().slice(0, 10)
const trace = join(profile, '.dsh-lazy-mount', 'logs', `apply-${today}.log`)
if (!existsSync(trace)) {
  console.log('RESULT: FAIL — apply.log 未生成')
  process.exitCode = 1
} else {
  const lines = readFileSync(trace, 'utf8').trim().split('\n')
  console.log('apply.log 行数:', lines.length)
  const rec = JSON.parse(lines[lines.length - 1])
  console.log('字段:', Object.keys(rec).join(', '))
  const need = ['at', 'pid', 'uptimeMs', 'profileDir', 'loader']
  const missing = need.filter((k) => !(k in rec))
  console.log('pid 正确:', rec.pid === process.pid)
  console.log('profileDir 正确:', rec.profileDir === profile)
  console.log('uptimeMs 有值:', typeof rec.uptimeMs === 'number')
  console.log(missing.length === 0 && rec.pid === process.pid
    ? 'RESULT: PASS'
    : `RESULT: FAIL 缺字段 ${missing.join(',')}`)
  process.exitCode = missing.length === 0 && rec.pid === process.pid ? 0 : 1
}
