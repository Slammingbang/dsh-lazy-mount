// 在独立 node 环境测试 lazy-mount 的核心逻辑
// 模拟：config 读取、profileDir、patch 解析、include 导入
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const PROFILE = 'D:/aitools/dsh/home/profiles/desktop'
process.env.DSH_PROFILE_DIR = PROFILE

console.log('=== 1. 环境检查 ===')
console.log('DSH_PROFILE_DIR:', process.env.DSH_PROFILE_DIR)
console.log('profile 存在:', existsSync(PROFILE))

console.log('\n=== 2. 目标包是否安装 ===')
for (const pkg of ['dsh-mcp-connector', 'dsh-free-search']) {
  const dir = join(PROFILE, 'node_modules', pkg)
  console.log(`  ${pkg}: ${existsSync(dir) ? '已安装' : '缺失'}`)
  if (existsSync(dir)) {
    const pj = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const decl = pj?.dsh?.bundle?.patch
    console.log(`    dsh.bundle.patch: ${JSON.stringify(decl)}`)
    const patchFile = join(dir, typeof decl === 'string' ? decl : 'cordis.patch.yml')
    console.log(`    patch 文件存在: ${existsSync(patchFile)}`)
    if (existsSync(patchFile)) {
      const txt = readFileSync(patchFile, 'utf8')
      console.log(`    patch 前 200 字符:\n${txt.slice(0, 200).split('\n').map(l => '      ' + l).join('\n')}`)
    }
  }
}

console.log('\n=== 3. include 插件能否解析 ===')
try {
  const req = createRequire(join(PROFILE, 'package.json'))
  const entry = req.resolve('@deepseek-ai/cordis-plugin-include')
  console.log('  解析成功:', entry)
} catch (e) {
  console.log('  解析失败:', e.code || e.message)
  console.log('  → 这是关键问题！插件在 host 里可能也解析不到')
}

console.log('\n=== 4. 尝试 import ===')
try {
  const mod = await import('@deepseek-ai/cordis-plugin-include')
  console.log('  import 成功')
  console.log('  导出键:', Object.keys(mod).slice(0, 10))
  console.log('  Include 类型:', typeof mod.Include)
} catch (e) {
  console.log('  import 失败:', e.code || e.message)
}
