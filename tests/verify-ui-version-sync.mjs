// 验证「面板标题的 UI 构建标记」与包版本号同步。
//
// 背景：面板标题会显示 `UI x.y.z`（client.js 里的 UI_BUILD），用于区分
// 「宿主版本」与「渲染进程实际加载的 client.js 版本」。它必须与 src/package.json
// 的 version 一致，否则用户会看到「版本 1.5.8」却顶着「UI 1.5.6」的自相矛盾。
//
//   场景1 client.js 存在 UI_BUILD 常量，且是合法 x.y.z
//   场景2 UI_BUILD 与 src/package.json 的 version 完全一致
//   场景3 client.js 里没有残留其它写死的 'UI x.y.z' 字面量
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const clientPath = join(here, '..', 'src', 'client.js')
const pkgPath = join(here, '..', 'src', 'package.json')

const clientText = readFileSync(clientPath, 'utf8')
const pkgVersion = JSON.parse(readFileSync(pkgPath, 'utf8')).version

let pass = 0
let fail = 0
const check = (name, cond, extra) => {
  console.log((cond ? '  [OK]  ' : '  [FAIL]') + ' ' + name + (cond ? '' : `   → ${extra ?? ''}`))
  cond ? pass++ : fail++
}

// --- 场景1：UI_BUILD 存在且是合法版本号 ---
{
  console.log('\n场景1 client.js 定义 UI_BUILD')
  const m = /const\s+UI_BUILD\s*=\s*'([^']*)'/.exec(clientText)
  console.log('    UI_BUILD =', m === null ? '(未找到)' : m[1])
  check('找到 UI_BUILD 常量', m !== null, 'client.js 里没有 const UI_BUILD = \'...\'')
  check('UI_BUILD 是 x.y.z 形式', m !== null && /^\d+\.\d+\.\d+$/.test(m[1]), m?.[1])
}

// --- 场景2：与 package.json 版本一致 ---
{
  console.log('\n场景2 UI_BUILD 与 src/package.json 同步')
  const m = /const\s+UI_BUILD\s*=\s*'([^']*)'/.exec(clientText)
  const uiBuild = m === null ? null : m[1]
  console.log(`    UI_BUILD=${uiBuild}  package.json=${pkgVersion}`)
  check('UI_BUILD === package.json version', uiBuild === pkgVersion, `UI_BUILD=${uiBuild} vs version=${pkgVersion}`)
}

// --- 场景3：没有其它写死的 'UI x.y.z' 字面量 ---
{
  console.log('\n场景3 无残留写死的 UI 版本字面量')
  const hardcoded = [...clientText.matchAll(/'UI\s+\d+\.\d+\.\d+'/g)].map((x) => x[0])
  console.log('    写死字面量 =', hardcoded.length === 0 ? '(无)' : hardcoded.join(', '))
  check("不存在 'UI x.y.z' 写死字面量", hardcoded.length === 0, hardcoded.join(', '))
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
process.exitCode = fail === 0 ? 0 : 1
