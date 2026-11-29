// 校验改名后 isManageable 判定是否符合预期
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, '..', 'src', 'index.js')
const t = readFileSync(src, 'utf8')

const pm = t.match(/const UNMANAGEABLE_PREFIXES = (\[[^\]]*\])/)
const nm = t.match(/const UNMANAGEABLE_NAMES = new Set\(\[([\s\S]*?)\]\)/)
if (!pm || !nm) { console.log('FAIL: 无法提取定义'); process.exit(1) }

const PREFIXES = JSON.parse(pm[1].replace(/'/g, '"'))
const NAMES = new Set(
  nm[1]
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith("'"))
    .map((s) => s.replace(/^'|',?$/g, '')),
)

console.log('PREFIXES:', PREFIXES.join(', '))
console.log('NAMES   :', [...NAMES].join(' | '))
console.log('')

const manageable = (p) => {
  if (typeof p !== 'string' || p === '') return false
  if (NAMES.has(p)) return false
  for (const x of PREFIXES) if (p.startsWith(x)) return false
  return true
}

const cases = [
  'dsh-lazy-mount',
  '@local/dsh-lazy-mount',
  'dshmarket',
  'dsh-mnemon',
  '@deepseek-ai/dsh-base',
  'dsh-free-search',
  'dsh-cost-meter',
]
let bad = 0
for (const pkg of cases) {
  const ok = manageable(pkg)
  console.log(' ', pkg.padEnd(30), ok ? '可懒加载' : '不可懒加载')
}
const expect = {
  'dsh-lazy-mount': false,
  '@local/dsh-lazy-mount': false,
  dshmarket: false,
  'dsh-mnemon': false,
  '@deepseek-ai/dsh-base': false,
  'dsh-free-search': true,
  'dsh-cost-meter': true,
}
for (const [k, v] of Object.entries(expect)) {
  if (manageable(k) !== v) { console.log('  MISMATCH:', k); bad++ }
}
console.log('')
console.log(bad === 0 ? 'RESULT: 全部符合预期' : `RESULT: ${bad} 处不符`)
process.exitCode = bad === 0 ? 0 : 1
