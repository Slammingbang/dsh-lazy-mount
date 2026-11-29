// 验证日志开关、apply 痕迹按天分文件、过期清理与遗留文件清理
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const pluginFile = 'D:\\项目\\dsh工具\\dsh-lazy-mount\\src\\index.js'
const mod = await import(pathToFileURL(pluginFile).href)

function makeProfile(cfg) {
  const dir = mkdtempSync(join(tmpdir(), 'lm-log-'))
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  mkdirSync(join(dir, '.dsh-lazy-mount'), { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    dsh: { profile: { bundles: ['dsh-lazy-mount'] } },
  }))
  writeFileSync(join(dir, 'cordis.patch.yml'), '')
  writeFileSync(join(dir, '.dsh-lazy-mount', 'config.json'), JSON.stringify(cfg))
  return dir
}

// 与插件 todayKey() 一致：用本地日期，不能用 toISOString()（那是 UTC，
// 在东八区凌晨会差一天，导致测试误判）
const localDay = (ms = Date.now()) => {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const baseCfg = {
  version: 2, lazyPackages: [], excludedPackages: [], order: [],
  delayMs: 20, timeoutMs: 200, logRetainDays: 7,
}

function makeCtx() {
  return {
    get: () => undefined,
    inject: (d, cb) => { cb({ effect: (f) => f(), webServer: { register: () => () => {} } }); return () => {} },
    effect: (f) => f(),
  }
}

let pass = 0
let fail = 0
const check = (name, cond) => {
  console.log((cond ? '  [OK] ' : '  [FAIL] ') + name)
  cond ? pass++ : fail++
}

// --- 场景 1：默认（日志开）→ 按天分文件出现 ---
{
  const p = makeProfile({ ...baseCfg })
  process.env.DSH_PROFILE_DIR = p
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 300))
  const logsDir = join(p, '.dsh-lazy-mount', 'logs')
  const files = existsSync(logsDir) ? readdirSync(logsDir) : []
  const today = localDay()
  console.log('\n场景1 日志开启：', files.join(', ') || '(空)')
  check('apply 痕迹按天分文件 apply-<日期>.log', files.includes(`apply-${today}.log`))
  check('启动日志按天分文件 <日期>.jsonl', files.includes(`${today}.jsonl`))
}

// --- 场景 2：logEnabled=false → 一个文件都不写 ---
{
  const p = makeProfile({ ...baseCfg, logEnabled: false })
  process.env.DSH_PROFILE_DIR = p
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 300))
  const logsDir = join(p, '.dsh-lazy-mount', 'logs')
  const files = existsSync(logsDir) ? readdirSync(logsDir) : []
  console.log('\n场景2 日志关闭：', files.join(', ') || '(空)')
  check('logEnabled=false 不写任何日志', files.length === 0)
}

// --- 场景 3：applyTraceEnabled=false → 只写启动日志 ---
{
  const p = makeProfile({ ...baseCfg, applyTraceEnabled: false })
  process.env.DSH_PROFILE_DIR = p
  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 300))
  const logsDir = join(p, '.dsh-lazy-mount', 'logs')
  const files = existsSync(logsDir) ? readdirSync(logsDir) : []
  console.log('\n场景3 仅关 apply 痕迹：', files.join(', ') || '(空)')
  check('applyTraceEnabled=false 不写 apply 痕迹', !files.some((f) => f.startsWith('apply-')))
}

// --- 场景 4：过期清理 + 遗留文件清理 ---
{
  const p = makeProfile({ ...baseCfg, logRetainDays: 7 })
  process.env.DSH_PROFILE_DIR = p
  const logsDir = join(p, '.dsh-lazy-mount', 'logs')
  mkdirSync(logsDir, { recursive: true })
  // 造 30 天前的日志两个
  const old = localDay(Date.now() - 30 * 86400000)
  writeFileSync(join(logsDir, `${old}.jsonl`), '{}\n')
  writeFileSync(join(logsDir, `apply-${old}.log`), '{}\n')
  // 造遗留 yml
  writeFileSync(join(p, '.dsh-lazy-mount', 'lazy-foo.yml'), 'x')
  writeFileSync(join(p, '.dsh-lazy-mount', 'lazy-bar.yml'), 'x')
  // 造一个不该被删的非日志文件
  writeFileSync(join(p, '.dsh-lazy-mount', 'keep-me.txt'), 'x')

  mod.apply(makeCtx(), {})
  await new Promise((r) => setTimeout(r, 300))
  const files = readdirSync(logsDir)
  const stateFiles = readdirSync(join(p, '.dsh-lazy-mount'))
  console.log('\n场景4 清理：logs =', files.join(', '))
  console.log('         state =', stateFiles.join(', '))
  check('30 天前的 jsonl 已清理', !files.includes(`${old}.jsonl`))
  check('30 天前的 apply 日志已清理', !files.includes(`apply-${old}.log`))
  check('遗留 lazy-*.yml 已清理', !stateFiles.includes('lazy-foo.yml') && !stateFiles.includes('lazy-bar.yml'))
  check('非日志文件 keep-me.txt 未被误删', stateFiles.includes('keep-me.txt'))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
