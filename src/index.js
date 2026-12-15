/**
 * dsh-lazy-mount
 *
 * 插件懒加载管理器：可视化开关 + 启动日志
 *
 * Host 端职责：
 *   1. 读取 profile 的 package.json，列出所有插件
 *   2. 维护「懒加载名单」，持久化到 profile 的 .dsh-lazy-mount/config.json
 *   3. 开关操作：打开 → 从 bundles 移除并加入懒加载名单；关闭 → 加回 bundles
 *   4. 启动后延迟挂载懒加载名单里的插件
 *   5. 记录启动日志（保留 7 天）
 *   6. 提供 HTTP 路由给前端
 */

import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readdirSync,
  unlinkSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-lazy-mount'

/**
 * 可选调试日志：只有显式设置 `LAZY_MOUNT_DEBUG=1` 时才写盘。
 * 正常启动的诊断信息已经记录在 `<profile>/.dsh-lazy-mount/logs/<日期>.jsonl`，
 * 「apply 是否被调用」记录在 `<profile>/.dsh-lazy-mount/apply.log`，
 * 这里只用于排查挂载阶段的细节，默认完全静默。
 *
 * 注意：这是本插件自己的开关，与 DSH 官方环境变量无关，故意不带 DSH_ 前缀。
 */
const DEBUG_LOG = join(process.env.DSH_HOME || join(process.env.USERPROFILE || '.', '.dsh'), '.dsh-lazy-mount', 'debug.log')
const DEBUG_ON = process.env.LAZY_MOUNT_DEBUG === '1'
function log(msg) {
  if (!DEBUG_ON) return
  try {
    mkdirSync(dirname(DEBUG_LOG), { recursive: true, mode: 0o700 })
    writeFileSync(DEBUG_LOG, `[${new Date().toISOString()}] ${msg}\n`, { flag: 'a', encoding: 'utf8' })
  } catch {}
}

// ============================================================
// 路径与配置
// ============================================================

function resolveProfileDir(ctx) {
  const env = process.env.DSH_PROFILE_DIR
  if (typeof env === 'string' && env.length > 0 && existsSync(env)) return env

  try {
    const loader = ctx?.get?.('loader') ?? ctx?.loader
    if (loader !== undefined) {
      for (const entry of loader.entries?.() ?? []) {
        const p = entry?.options?.config?.path
        if (typeof p === 'string' && p.includes('cordis.yml')) {
          const dir = dirname(fileURLToPath(p))
          if (existsSync(join(dir, 'package.json'))) return dir
        }
      }
    }
  } catch (e) {
    log('resolve via loader failed: ' + (e?.message ?? String(e)))
  }

  try {
    const cwd = process.cwd()
    if (existsSync(join(cwd, 'package.json'))) {
      const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
      if (pkg?.name === 'dsh-profile-desktop' || pkg?.dsh?.profile) return cwd
    }
  } catch (e) {
    log('resolve via cwd failed: ' + (e?.message ?? String(e)))
  }

  const home = process.env.DSH_HOME
  if (typeof home === 'string' && home.length > 0) {
    const guess = join(home, 'profiles', 'desktop')
    if (existsSync(guess)) return guess
  }
  return undefined
}

const STATE_DIR = '.dsh-lazy-mount'
const CONFIG_FILE = 'config.json'
const LOG_DIR = 'logs'
const LOG_RETAIN_DAYS = 7

function stateDir(profileDir) {
  return join(profileDir, STATE_DIR)
}

function configPath(profileDir) {
  return join(stateDir(profileDir), CONFIG_FILE)
}

function logDir(profileDir) {
  return join(stateDir(profileDir), LOG_DIR)
}

/**
 * 懒加载配置。
 * 结构：{ version: 2, lazyPackages: string[], noLazyPackages: string[],
 *         everLazyPackages: string[], order: string[], delayMs, timeoutMs,
 *         logRetainDays, logEnabled, applyTraceEnabled }
 *
 * 只认识这里的字段：旧版本遗留的键（如已移除的 `excludedPackages`）不会被透传，
 * 下次写盘就自然从 config.json 里消失。
 */
function readConfig(profileDir) {
  const p = configPath(profileDir)
  const defaults = {
    version: 2,
    lazyPackages: [],
    order: [],
    delayMs: 5000,
    timeoutMs: 30000,
    logRetainDays: LOG_RETAIN_DAYS,
    // 日志总开关：关掉后不写任何日志文件（启动日志 jsonl 与 apply 痕迹都不写）
    logEnabled: true,
    // apply 痕迹单独开关：只在排查「插件到底有没有运行」时需要
    applyTraceEnabled: true,
    // 用户白名单：已知不能懒加载的包。与内置的 UNMANAGEABLE_NAMES 叠加生效，
    // 用它可以随时补充结论而不必改代码。
    noLazyPackages: [],
    // 白名单来源标记：这里面的名字是「面板上点『禁止懒加载』按钮」加的（auto）。
    // 不在其中的白名单项视为「手动输入包名」（manual），用于预声明尚未安装的包。
    // 语义：auto 项对应的插件一旦被卸载（node_modules 里没了）就自动清理；
    // manual 项一直保留。旧配置没有这个字段时按「已安装即视为 auto」迁移一次。
    noLazyAuto: [],
    // 用户曾经配置为懒加载的包（即使后来在插件市场被关闭也不移除）。
    // 用途：市场重新开启该插件时，若它在这份名单里就自动恢复懒加载；
    // 不在名单里则按普通插件走市场默认行为。
    everLazyPackages: [],
  }
  if (!existsSync(p)) return defaults
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8'))
    const strArr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
    const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
    const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback)
    return {
      version: 2,
      lazyPackages: strArr(raw.lazyPackages),
      order: strArr(raw.order),
      everLazyPackages: strArr(raw.everLazyPackages),
      noLazyPackages: strArr(raw.noLazyPackages),
      noLazyAuto: strArr(raw.noLazyAuto),
      delayMs: num(raw.delayMs, defaults.delayMs),
      timeoutMs: num(raw.timeoutMs, defaults.timeoutMs),
      logRetainDays: num(raw.logRetainDays, defaults.logRetainDays),
      logEnabled: bool(raw.logEnabled, defaults.logEnabled),
      applyTraceEnabled: bool(raw.applyTraceEnabled, defaults.applyTraceEnabled),
    }
  } catch {
    return defaults
  }
}

function writeConfig(profileDir, cfg) {
  const dir = stateDir(profileDir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(configPath(profileDir), JSON.stringify(cfg, null, 2), 'utf8')
}

// ============================================================
// profile package.json 读写
// ============================================================

function profilePkgPath(profileDir) {
  return join(profileDir, 'package.json')
}

function readProfilePkg(profileDir) {
  const p = profilePkgPath(profileDir)
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

function writeProfilePkg(profileDir, pkg) {
  writeFileSync(profilePkgPath(profileDir), JSON.stringify(pkg, null, 2), 'utf8')
}

// ============================================================
// cordis.patch.yml 操作：给懒加载插件加/去 disabled 行
// ============================================================

const PATCH_FILE = 'cordis.patch.yml'
const LAZY_BLOCK_START = '# >>> dsh-lazy-mount managed block (do not edit by hand) >>>'
const LAZY_BLOCK_END = '# <<< dsh-lazy-mount managed block <<<'

function patchPath(profileDir) {
  return join(profileDir, PATCH_FILE)
}

function readPatchText(profileDir) {
  const p = patchPath(profileDir)
  if (!existsSync(p)) return ''
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

/**
 * 读出插件 bundle patch 里每个 insert 行的 id 与 name。
 * 用于生成 disabled 行时定位正确的行 id。
 */
function readBundleRowIds(profileDir, packageName) {
  const dir = join(profileDir, 'node_modules', packageName)
  const pj = join(dir, 'package.json')
  if (!existsSync(pj)) return []
  let pkg
  try {
    pkg = JSON.parse(readFileSync(pj, 'utf8'))
  } catch {
    return []
  }
  const decl = pkg?.dsh?.bundle?.patch
  const files = []
  if (typeof decl === 'string') files.push(join(dir, decl))
  else if (Array.isArray(decl)) for (const d of decl) if (typeof d === 'string') files.push(join(dir, d))
  else files.push(join(dir, 'cordis.patch.yml'))

  const rows = []
  for (const f of files) {
    if (!existsSync(f)) continue
    let text
    try {
      text = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    const lines = text.split('\n')
    let inInsert = false
    let insertIndent = -1
    let cur = null
    for (const raw of lines) {
      const line = raw.replace(/\t/g, '  ')
      const t = line.trim()
      if (t === '' || t.startsWith('#')) continue
      const indent = line.length - line.trimStart().length
      if (/^-?\s*insert:\s*$/.test(t)) {
        if (cur && cur.id && cur.name) rows.push(cur)
        cur = null
        inInsert = true
        insertIndent = indent
        continue
      }
      if (inInsert && indent <= insertIndent) {
        if (cur && cur.id && cur.name) rows.push(cur)
        cur = null
        inInsert = false
        if (!t.startsWith('-')) continue
      }
      if (!inInsert) continue
      const idM = /^-\s+id:\s*['"]?([^'"#\s]+)['"]?/.exec(t)
      if (idM) {
        if (cur && cur.id && cur.name) rows.push(cur)
        cur = { id: idM[1], name: undefined }
        continue
      }
      if (!cur) continue
      const nameM = /^name:\s*['"]?([^'"#\s]+)['"]?/.exec(t)
      if (nameM) cur.name = nameM[1]
    }
    if (cur && cur.id && cur.name) rows.push(cur)
  }
  return rows
}

/**
 * 从 patch 文本里剥掉本插件管理的块。
 */
function stripManagedBlock(text) {
  const lines = text.split('\n')
  const out = []
  let skipping = false
  for (const line of lines) {
    if (line.trim() === LAZY_BLOCK_START) {
      skipping = true
      continue
    }
    if (line.trim() === LAZY_BLOCK_END) {
      skipping = false
      continue
    }
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

/**
 * 懒加载开关的运行时标记名。
 *
 * 关键：这里不能用字面量 `disabled: true`。
 * 字面量禁用只是「启动时不跑」，但 `loader.create()` 新建出来的行会落在
 * loader 自己的根树里，而不是 profile 的 include 子树里。`configEditor.entries()`
 * 只认 `parent.tree.ctx.fiber.entry.id === 'include'` 的行，所以新建出来的行
 * 不算「profile 可配置行」→ `settings.describe()` 永远不会包含该命名空间 →
 * 插件设置页拿到 `namespaces: []` → 整页只读。
 *
 * 改成 `!!js` 表达式后：行始终是 profile 声明的那一行（不新建），
 * 启动时表达式为 true（禁用），懒加载时把标记置位再 `entry.refresh()`，
 * 行走正常的激活路径，配置命名空间自然可见、可编辑。
 */
const LAZY_FLAG = '__DSH_LAZY_MOUNT__'

function lazyDisabledExpr(rowId) {
  const key = JSON.stringify(rowId)
  // 必须走 globalThis 并加 typeof 保护：裸标识符在求值时会抛 ReferenceError，
  // 而 Cordis 把「表达式抛错」当作 disabled，虽然结果相同但会污染日志。
  return `!(typeof globalThis !== 'undefined' && globalThis.${LAZY_FLAG} && globalThis.${LAZY_FLAG}[${key}] === true)`
}

/**
 * 把懒加载名单写进 cordis.patch.yml 的管理块。
 * 每个插件生成一条带 `!!js` 表达式的 disabled 行。
 *
 * 管理块必须放在文件**最前面**。
 * 原因：configEditor.edit() 用 `findLastIndex` 挑「与 entry 同 id、同 name」的那一行来写 config。
 * 如果管理块在末尾，它就会把 `config:` 塞进块里那一行，而本函数下次重写块时会整块剥掉
 * → 用户配置丢失。把块放最前，块外（后面）由 configEditor 自己维护的 config 行才是它
 * 最后匹配到的目标，配置就永远不会被本函数碰到。
 */
function writeLazyPatch(profileDir, lazyPackages) {
  const base = stripManagedBlock(readPatchText(profileDir)).replace(/^\s+/, '').replace(/\s+$/, '')
  const rows = []
  for (const pkgName of lazyPackages) {
    const all = readBundleRowIds(profileDir, pkgName)
    if (all.length === 0) continue
    // 只禁用「主行」：优先 name 与包名完全相同的行；
    // 否则取第一行（bundle 的入口行）。
    // 禁用所有子行会拆散 bundle，导致加载失败。
    const main =
      all.find((r) => r.name === pkgName) ??
      all.find((r) => r.name.startsWith(pkgName + '/')) ??
      all[0]
    const expr = lazyDisabledExpr(main.id).replace(/'/g, "''")
    rows.push(`- id: ${main.id}`)
    rows.push(`  name: '${main.name.replace(/'/g, "''")}'`)
    rows.push(`  disabled: !!js '${expr}'`)
  }
  let next = base + '\n'
  if (rows.length > 0) {
    next = LAZY_BLOCK_START + '\n' + rows.join('\n') + '\n' + LAZY_BLOCK_END + '\n\n' + base + '\n'
  }
  writeFileSync(patchPath(profileDir), next, 'utf8')
  return rows.length > 0
}

/**
 * 读出懒加载插件的真实运行状态。
 *
 * 新方案下「在 bundles 里」和「已暂停」可以同时成立：bundles 只负责让插件市场和
 * 设置页认为它已启用（否则设置页会变只读），真正是否加载由 cordis.patch.yml 里
 * 那条 `disabled: !!js ...` 表达式决定。所以状态必须从 Loader 的活行上读，不能靠
 * 「是否在 bundles」推测。
 *
 * @param ctx Host 上下文
 * @param profileDir profile 目录
 * @param packageNames 要查询的包名
 * @returns { [packageName]: { row: string, paused: boolean, running: boolean } }
 */
function readRuntimeState(ctx, profileDir, packageNames) {
  const loader = ctx.get?.('loader') ?? ctx.loader
  const result = {}
  if (loader === undefined || typeof loader.entries !== 'function') return result

  const entries = [...loader.entries()]

  for (const pkgName of packageNames) {
    const rows = readBundleRowIds(profileDir, pkgName)
    if (rows.length === 0) {
      result[pkgName] = { row: '', paused: false, running: false, missing: true }
      continue
    }
    // 与 writeLazyPatch 的选择规则保持一致：只关心 bundle 的主行
    const main =
      rows.find((r) => r.name === pkgName) ??
      rows.find((r) => r.name.startsWith(pkgName + '/')) ??
      rows[0]

    const found = entries.filter((e) => e.options?.id === main.id)
    const profileRow = found.find((e) => e?.parent?.tree?.ctx?.fiber?.entry?.options?.id === 'include')
    const entry = profileRow ?? found[0]
    if (entry === undefined) {
      result[pkgName] = { row: main.id, paused: true, running: false, absent: true }
      continue
    }
    // entry.disabled 是 getter：会重新求值 !!js 表达式，反映这一刻的真实状态
    const disabled = Boolean(entry.disabled)
    const running = !disabled && entry.fiber !== undefined && entry.fiber.uid !== undefined
    result[pkgName] = { row: main.id, paused: disabled || !running, running }
  }
  return result
}

function getBundles(profileDir) {
  const pkg = readProfilePkg(profileDir)
  const b = pkg?.dsh?.profile?.bundles
  return Array.isArray(b) ? b.filter((x) => typeof x === 'string') : []
}

function setBundles(profileDir, bundles) {
  const pkg = readProfilePkg(profileDir)
  if (pkg === null) return false
  if (pkg.dsh === undefined) pkg.dsh = {}
  if (pkg.dsh.profile === undefined) pkg.dsh.profile = {}
  pkg.dsh.profile.bundles = bundles
  writeProfilePkg(profileDir, pkg)
  return true
}

/**
 * 列出 profile 已安装的插件（node_modules 下带 dsh.bundle 或 dsh.client 的包）。
 */
/**
 * 不可参与懒加载的包（内置白名单，代码无法改的硬约束）：
 *   1. DSH 官方核心包（@deepseek-ai/*）—— 启动必需
 *   2. 本插件自己 —— 否则无法管理
 *   3. 插件管理器（dshmarket）—— 关掉就没法管理插件
 *
 * 除了这份内置名单，config.json 里的 `noLazyPackages` 还能追加用户白名单，
 * 用于「知道某插件不能懒加载」时随时补充，不必改代码。
 */
const UNMANAGEABLE_PREFIXES = ['@deepseek-ai/']
const UNMANAGEABLE_NAMES = new Set([
  'dsh-lazy-mount',
  '@local/dsh-lazy-mount',
  'dshmarket',
  // mnemon 的 bundle 用 JS 表达式读主行的 disabled 状态，
  // 外部禁用主行会让表达式求值崩溃（Cannot read properties of undefined）。
  'dsh-mnemon',
])

/**
 * 已知不能懒加载的插件及原因 —— 出现在面板上供用户查看，也可一键加入白名单。
 *
 * 懒加载会把插件的 apply() 推迟约 5 秒，而 DSH 桌面端的前端注入表是
 * **宿主启动时一次性收集**的。任何靠「apply 时注册注入行」把前端塞进页面的插件，
 * 一旦被延迟，注入就永远进不了表 —— Host 端明明 state=ACTIVE，界面却什么都没有。
 *
 * 这份名单补的是「静态分析看不出来的运行时问题」，与 analyzeLazyEligibility 并列。
 */
const KNOWN_INCOMPATIBLE = [
  { name: 'dsh-whale-widget', reason: '靠 apply 时注册前端注入行，延后即无法进入宿主注入表，挂件不显示' },
  { name: 'dsh-mnemon', reason: 'bundle 用 !!js 表达式读主行 disabled 状态，禁用主行会让表达式求值崩溃' },
  { name: 'dshmarket', reason: '插件管理器本身，关掉就无法管理其他插件' },
]

/**
 * 统一回答「这个包为什么不能懒加载」—— 面板行内标注与点击开关时的提示
 * **必须共用这一个函数**，否则会出现「面板上说一套、点下去说另一套」的割裂。
 *
 * 判定顺序（与 /toggle 的实际拦截顺序一致，保证解释的就是真正拦住它的那条）：
 *   1. 内置黑名单（官方核心包 / 本插件自己 / dshmarket / dsh-mnemon）
 *   2. KNOWN_INCOMPATIBLE（运行时问题，静态分析看不出来）
 *   3. 用户白名单 noLazyPackages
 *   4. analyzeLazyEligibility（静态体检：自省式 !!js / 多行 bundle / group 等）
 *
 * @returns {{ supported: boolean, reason: string|null, code: string|null, source?: string }}
 *   source 标明是哪一类闸门拦下的，面板/日志可据此区分。
 */
export function explainIneligible(profileDir, packageName, cfg) {
  const blocklist = cfg?.noLazyPackages

  // 1) 内置黑名单：每个包的理由不一样，逐个说清楚，别用一句笼统的套话。
  //
  // severity 决定面板用哪种视觉：'info' = 正常状态（灰字），'warn' = 真有问题（橙色）。
  // 「管理器自身」属于正常状态 —— 它本来就该常驻，不是缺陷；
  // 而 dsh-mnemon 是**技术缺陷**（表达式会崩），必须按警告处理，不能因为它在
  // 内置名单里就被一起降级成灰字。
  if (UNMANAGEABLE_NAMES.has(packageName)) {
    const REASONS = {
      'dsh-lazy-mount': ['本插件自己。禁用自己等于把懒加载管理器关掉，之后没有任何代码能再唤醒其它插件', 'info'],
      '@local/dsh-lazy-mount': ['本插件自己。禁用自己等于把懒加载管理器关掉，之后没有任何代码能再唤醒其它插件', 'info'],
      dshmarket: ['插件管理器。禁用后设置页里的插件列表会失效，没法再开关或卸载任何插件', 'info'],
      'dsh-mnemon': ['它的 bundle 用 !!js 表达式读主行的 disabled 状态，外部禁用主行会让表达式求值崩溃', 'warn'],
    }
    const [why, severity] = REASONS[packageName] ?? ['属于管理必需的内置包', 'info']
    return {
      supported: false,
      source: 'builtin',
      code: 'builtin-blocked',
      severity,
      reason: `${packageName} 不能懒加载：${why}。`,
    }
  }
  // 官方包前缀
  for (const prefix of UNMANAGEABLE_PREFIXES) {
    if (packageName.startsWith(prefix)) {
      return {
        supported: false,
        source: 'builtin',
        code: 'builtin-prefix',
        // 官方核心包不展示，这条实际到不了面板；按 info 处理即可
        severity: 'info',
        reason: `${packageName} 是 DSH 官方核心包（${prefix}*），宿主启动必需，延后加载会让整个界面起不来。`,
      }
    }
  }

  // 2) 手写名单：运行时坑，静态分析看不到
  const known = KNOWN_INCOMPATIBLE.find((x) => x.name === packageName)
  if (known !== undefined) {
    return {
      supported: false,
      source: 'known-incompatible',
      code: 'known-incompatible',
      severity: 'warn',
      reason: `${packageName} 不能懒加载：${known.reason}`,
    }
  }

  // 3) 用户白名单
  if (Array.isArray(blocklist) && blocklist.includes(packageName)) {
    return {
      supported: false,
      source: 'whitelist',
      code: 'user-whitelist',
      // 用户自己标记的，属于正常状态
      severity: 'info',
      reason: `${packageName} 在你的白名单里，已标记为「不能懒加载」。要开启请先把它移出白名单。`,
    }
  }

  // 4) 静态体检
  const e = analyzeLazyEligibility(profileDir, packageName)
  if (!e.supported) {
    return { supported: false, source: 'static', code: e.code, severity: 'warn', reason: e.reason }
  }

  return { supported: true, reason: null, code: null, severity: null }
}

/**
 * 判断某包能否参与懒加载。
 *
 * @param packageName 包名
 * @param userBlocklist 可选的用户白名单（`config.noLazyPackages`），用于在不改代码的前提下
 *   追加「这个插件不能懒加载」的结论。内置名单优先，这里的只是追加限制。
 */
function isManageable(packageName, userBlocklist) {
  if (typeof packageName !== 'string' || packageName === '') return false
  if (UNMANAGEABLE_NAMES.has(packageName)) return false
  for (const prefix of UNMANAGEABLE_PREFIXES) {
    if (packageName.startsWith(prefix)) return false
  }
  if (Array.isArray(userBlocklist) && userBlocklist.includes(packageName)) return false
  return true
}

function readPluginMeta(dir, name, pkg) {
  // 名称/描述：优先 zh，其次 en
  let title = name
  let description = typeof pkg?.description === 'string' ? pkg.description : ''
  for (const loc of ['zh', 'en']) {
    const f = join(dir, 'locale', `${loc}.json`)
    if (!existsSync(f)) continue
    try {
      const j = JSON.parse(readFileSync(f, 'utf8'))
      const m = j?.meta
      if (m !== undefined) {
        if (typeof m.title === 'string' && m.title.trim() !== '') title = m.title.trim()
        if (typeof m.description === 'string' && m.description.trim() !== '') description = m.description.trim()
        if (loc === 'zh') break
      }
    } catch {}
  }
  // 图标：读成 data URL 直接内联（DSH 的 /plugins asset 路由要求包导出 ./assets/*，
  // 大多数插件只有 ./icon，所以这里自己读文件转 base64）
  let iconRel
  if (typeof pkg?.icon === 'string') iconRel = pkg.icon
  else if (typeof pkg?.exports?.['./icon'] === 'string') iconRel = pkg.exports['./icon']
  else if (pkg?.exports?.['./icon']?.default && typeof pkg.exports['./icon'].default === 'string') {
    iconRel = pkg.exports['./icon'].default
  }

  let iconUrl
  if (typeof iconRel === 'string') {
    const rel = iconRel.replace(/^\.\//, '').replace(/\\/g, '/')
    const full = join(dir, rel)
    if (existsSync(full)) {
      try {
        const ext = (rel.split('.').pop() || '').toLowerCase()
        const mime =
          ext === 'svg' ? 'image/svg+xml'
          : ext === 'png' ? 'image/png'
          : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
          : ext === 'webp' ? 'image/webp'
          : ext === 'gif' ? 'image/gif'
          : undefined
        if (mime !== undefined) {
          const buf = readFileSync(full)
          // 限制 256KB，避免响应过大
          if (buf.length <= 256 * 1024) {
            iconUrl = `data:${mime};base64,${buf.toString('base64')}`
          }
        }
      } catch {}
    }
  }
  return { title, description, iconUrl }
}

/**
 * 列出 profile 已安装的插件。
 *
 * @param userBlocklist 白名单包名。命中者**不再从列表里剔除**，而是带上
 *   `blocked: true` 返回 —— 白名单页签要用它显示版本号/图标/描述，
 *   否则白名单里的插件在看板上只能显示成 `v?` 的空壳。
 *   「不要显示在插件页签」由调用方按 blocked 过滤，职责分清楚。
 *
 * 内置不可管理的包（`@deepseek-ai/*`、本插件、dshmarket、dsh-mnemon）也会带上
 * `builtin: true` 返回 —— 面板要能看到它们并显示「为什么不能懒加载」，
 * 而不是整行凭空消失让人以为漏装了。开关由 `lazyEligibility` 置灰。
 */
function listInstalledPlugins(profileDir, userBlocklist) {
  const bundles = getBundles(profileDir)
  const nm = join(profileDir, 'node_modules')
  const out = []

  const blockedSet = new Set(Array.isArray(userBlocklist) ? userBlocklist : [])

  /**
   * 内置包在面板上的呈现方式：
   *   null          普通插件，开关可正常切换
   *   'no-switch'   列出来给人看，但不给开关（本插件自己 / 插件管理器 ——
   *                 开关它们没有任何意义，一个关了就没人管、一个关了就没插件列表）
   *   'locked-off'  开关显示成「关」且点不动（dsh-mnemon：正常加载、不可延迟）
   * 返回 undefined 表示整行不展示（@deepseek-ai/* 官方核心包）。
   */
  const builtinModeOf = (name) => {
    if (UNMANAGEABLE_PREFIXES.some((p) => name.startsWith(p))) return undefined
    if (name === 'dsh-lazy-mount' || name === '@local/dsh-lazy-mount' || name === 'dshmarket') {
      return 'no-switch'
    }
    if (name === 'dsh-mnemon') return 'locked-off'
    return null
  }

  for (const name of bundles) {
    // 官方核心包（@deepseek-ai/*）按用户要求不展示：它们永远不能动，
    // 摆一堆 v? 的行只会把真正的插件挤下去。
    const builtinMode = builtinModeOf(name)
    if (builtinMode === undefined) continue

    const blocked = blockedSet.has(name)
    const builtin = builtinMode !== null
    const dir = join(nm, name)
    const pj = join(dir, 'package.json')
    if (!existsSync(pj)) {
      out.push({
        name,
        version: '?',
        displayName: name,
        description: '',
        iconUrl: undefined,
        hasBundle: false,
        hasClient: false,
        missing: true,
        blocked,
        builtin,
        builtinMode,
      })
      continue
    }
    let pkg
    try {
      pkg = JSON.parse(readFileSync(pj, 'utf8'))
    } catch {
      out.push({
        name, version: '?', displayName: name, description: '',
        iconUrl: undefined, hasBundle: false, hasClient: false, blocked, builtin, builtinMode,
      })
      continue
    }
    const meta = readPluginMeta(dir, name, pkg)
    out.push({
      name,
      version: pkg.version ?? '?',
      displayName: meta.title,
      description: meta.description,
      iconUrl: meta.iconUrl,
      hasBundle: pkg?.dsh?.bundle !== undefined,
      hasClient: pkg?.dsh?.client !== undefined,
      blocked,
      builtin,
      builtinMode,
    })
  }
  return out
}

/**
 * 默认就该在白名单里的包：插件管理器 + 懒加载管理器自己。
 *
 * 这两个包永远不能被懒加载（关掉就没人管插件 / 没人管懒加载），
 * 与其每次靠闸门拒绝，不如启动时就把结论写进白名单 ——
 * 白名单页签里能直接看到「它们已被标记为不能懒加载」，语义更明确。
 *
 * 用 auto 来源标记：若哪天卸载了，会被 pruneAutoNoLazy 自动清掉。
 * 用户手动把它们移出白名单也不会被强行加回（只在「不存在」时补一次）。
 *
 * 只补**确实装着**的包：「@local/dsh-lazy-mount」是改名前的旧包名，
 * 现在装的是「dsh-lazy-mount」；无条件写入会留下一个永远不存在的白名单项。
 *
 * @returns {boolean} 是否改动了配置
 */
const DEFAULT_NO_LAZY = ['dsh-lazy-mount', '@local/dsh-lazy-mount', 'dshmarket']

function ensureDefaultNoLazy(profileDir, cfg) {
  const nm = join(profileDir, 'node_modules')
  // node_modules 都读不到就无从判断，一律不动（测试/异常环境）
  if (!existsSync(nm)) return false

  const blocked = Array.isArray(cfg.noLazyPackages) ? [...cfg.noLazyPackages] : []
  const set = new Set(blocked)
  const auto = new Set(Array.isArray(cfg.noLazyAuto) ? cfg.noLazyAuto : [])
  let changed = false
  for (const name of DEFAULT_NO_LAZY) {
    // 不存在就别写，免得留个永远不存在的白名单项
    if (!existsSync(join(nm, name))) continue
    if (set.has(name)) continue
    set.add(name)
    auto.add(name)
    changed = true
  }
  if (!changed) return false
  cfg.noLazyPackages = [...set]
  cfg.noLazyAuto = [...auto]
  return true
}

/**
 * 维护白名单的来源与自动清理（对应「已卸载的插件仍留在白名单」的问题）。
 *
 * 规则（区分来源）：
 *   1. 迁移：旧配置里没有来源标记的白名单项，若当前仍装着 → 视为「按钮加的」(auto)。
 *      （这类项几乎都是用户在插件页点「禁止懒加载」加的，卸载后应当消失。）
 *   2. 清理：auto 项对应的插件已卸载（profile 的 node_modules 里目录没了）→ 从
 *      白名单与来源表里一并移除。
 *   3. 保留：不在 auto 表里的项（手动输入包名）永远保留，用于预声明尚未安装的包。
 *
 * @returns {boolean} 是否改动了配置（调用方负责写盘）
 */
function pruneAutoNoLazy(profileDir, cfg) {
  const nm = join(profileDir, 'node_modules')
  if (!existsSync(nm)) return false // 连 node_modules 都没有：无从判断，一律不动
  const isInstalled = (name) => existsSync(join(nm, name))
  const auto = new Set(Array.isArray(cfg.noLazyAuto) ? cfg.noLazyAuto : [])
  const blocked = Array.isArray(cfg.noLazyPackages) ? cfg.noLazyPackages : []
  let changed = false

  // 1) 迁移：已安装的旧白名单项标记为 auto
  for (const name of blocked) {
    if (!auto.has(name) && isInstalled(name)) {
      auto.add(name)
      changed = true
    }
  }

  // 2) 清理：auto 项对应的插件已卸载
  const pruned = []
  for (const name of [...auto]) {
    if (!isInstalled(name)) {
      auto.delete(name)
      pruned.push(name)
      changed = true
    }
  }

  if (!changed) return false
  cfg.noLazyAuto = [...auto]
  if (pruned.length > 0) {
    const drop = new Set(pruned)
    cfg.noLazyPackages = blocked.filter((name) => !drop.has(name))
    log('pruned uninstalled auto-whitelist: ' + JSON.stringify(pruned))
  } else {
    cfg.noLazyPackages = blocked
  }
  return true
}

// ============================================================
// 启动日志（按天分文件，保留 N 天）
// ============================================================

function todayKey() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * Host 进程已运行时长（毫秒）。
 * 用于把启动日志和「窗口可见」的测量口径对齐：窗口计时从 exe 启动算起，
 * process.uptime() 从 host 进程启动算起，两者相差约 0.2s 可忽略。
 * 有了这个字段，任何一次记录都能直接读出「host 起来第几秒才唤醒」。
 */
function hostUptimeMs() {
  try {
    return Math.round(process.uptime() * 1000)
  } catch {
    return null
  }
}

/**
 * 当前 Loader 树里「已启动 / 未启动」的行数快照（只读）。
 * 用来判断 host 启动被谁拖住：apply 时如果 total 远大于 active，
 * 说明大量插件还没启动完，窗口必然还没出来（窗口在 host 全部就绪后才 show）。
 */
function loaderStats(ctx) {
  try {
    const loader = ctx.get?.('loader') ?? ctx.loader
    if (loader === undefined || typeof loader.entries !== 'function') return null
    const entries = [...loader.entries()]
    let active = 0
    for (const entry of entries) if (entry.fiber !== undefined) active++
    return { total: entries.length, active, pending: entries.length - active }
  } catch {
    return null
  }
}

function appendStartupLog(profileDir, record, cfg) {
  // 日志总开关：关掉后不写任何启动日志
  if (cfg !== undefined && cfg !== null && cfg.logEnabled === false) return
  try {
    const dir = logDir(profileDir)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, `${todayKey()}.jsonl`)
    writeFileSync(file, JSON.stringify(record) + '\n', { flag: 'a', encoding: 'utf8' })
  } catch (e) {
    log('appendStartupLog failed: ' + (e?.message ?? String(e)))
  }
}

/**
 * 永久启用的「apply 已被调用」标记 —— 与 log() 不同，它不受 LAZY_MOUNT_DEBUG 控制。
 *
 * 为什么需要它：排查懒加载为何不生效，第一步是判断本插件的 apply() 到底有没有跑。
 * 日志默认静默时，"启动后无新增记录"无法区分：
 *   a) apply() 根本没被调用（bundles 顺序不对、junction 失效、插件被禁用）
 *   b) apply() 跑了但提前 return（profileDir 解析失败等）
 * 这里每次 apply 追加一行到 `apply.log`，带 pid 和 uptime，可直接对应到某个 host 进程。
 * 每行约 150 字节、每次启动写一次，开销可忽略。
 */
function appendApplyTrace(profileDir, ctx, cfg) {
  // 开关：任一层关掉就不写
  if (cfg !== undefined && cfg !== null) {
    if (cfg.logEnabled === false) return null
    if (cfg.applyTraceEnabled === false) return null
  }

  const line =
    JSON.stringify({
      at: Date.now(),
      pid: process.pid,
      uptimeMs: hostUptimeMs(),
      profileDir: typeof profileDir === 'string' ? profileDir : null,
      loader: loaderStats(ctx),
    }) + '\n'

  // 按天分文件：apply-<YYYY-MM-DD>.log，放进 logs/ 与启动日志同目录，便于统一清理
  const fileName = `apply-${todayKey()}.log`

  const candidates = []
  if (typeof profileDir === 'string' && profileDir.length > 0) {
    candidates.push(join(logDir(profileDir), fileName))
  }
  const home = process.env.DSH_HOME
  if (typeof home === 'string' && home.length > 0) {
    candidates.push(join(home, STATE_DIR, LOG_DIR, fileName))
  }

  for (const file of candidates) {
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      writeFileSync(file, line, { flag: 'a', encoding: 'utf8' })
      return file
    } catch {}
  }
  return null
}

function pruneOldLogs(profileDir, retainDays) {
  try {
    const dir = logDir(profileDir)
    if (!existsSync(dir)) return
    const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const dateStr = f.replace('.jsonl', '')
      const t = Date.parse(dateStr + 'T00:00:00')
      if (Number.isFinite(t) && t < cutoff) {
        try { unlinkSync(join(dir, f)) } catch {}
      }
    }
  } catch {}

  // apply 痕迹也在 logs/ 下，按天分文件，用同一套保留期清理
  try {
    const dir = logDir(profileDir)
    if (!existsSync(dir)) return
    const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000
    for (const f of readdirSync(dir)) {
      const m = /^apply-(\d{4}-\d{2}-\d{2})\.log$/.exec(f)
      if (m === null) continue
      const t = Date.parse(m[1] + 'T00:00:00')
      if (Number.isFinite(t) && t < cutoff) {
        try { unlinkSync(join(dir, f)) } catch {}
      }
    }
  } catch {}
}

/**
 * 清理早期版本遗留在状态目录根下的废弃文件。
 *
 * `lazy-<包名>.yml` 是 2026-11-28 前后试过的「每个插件一份 patch」方案的产物，
 * 后来改成统一写进 cordis.patch.yml 的管理块，这些文件已无任何代码读取，
 * 每装一个懒加载插件就多一个。这里在启动时顺手删掉。
 */
function pruneLegacyStateFiles(profileDir) {
  try {
    const dir = stateDir(profileDir)
    if (!existsSync(dir)) return
    for (const f of readdirSync(dir)) {
      if (!/^lazy-.+\.yml$/.test(f)) continue
      try { unlinkSync(join(dir, f)) } catch {}
    }
  } catch {}
}

function readLogs(profileDir, retainDays) {
  const dir = logDir(profileDir)
  if (!existsSync(dir)) return []
  const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000
  const rows = []
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue
    const dateStr = f.replace('.jsonl', '')
    const t = Date.parse(dateStr + 'T00:00:00')
    if (Number.isFinite(t) && t < cutoff) continue
    try {
      const text = readFileSync(join(dir, f), 'utf8')
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        try {
          rows.push(JSON.parse(line))
        } catch {}
      }
    } catch {}
  }
  rows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  return rows
}

// ============================================================
// 懒加载挂载
// ============================================================

function extractPatchText(packageRoot) {
  const pkgPath = join(packageRoot, 'package.json')
  if (!existsSync(pkgPath)) return null
  let pkg
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  } catch {
    return null
  }
  const decl = pkg?.dsh?.bundle?.patch
  const files = []
  if (typeof decl === 'string') files.push(join(packageRoot, decl))
  else if (Array.isArray(decl)) for (const d of decl) if (typeof d === 'string') files.push(join(packageRoot, d))
  else files.push(join(packageRoot, 'cordis.patch.yml'))

  const texts = []
  for (const f of files) {
    try {
      texts.push(readFileSync(f, 'utf8'))
    } catch {
      return null
    }
  }
  return texts.join('\n')
}

function parseInsertRows(patchText) {
  const rows = []
  const lines = patchText.split('\n')
  let cur = null
  let inInsert = false
  let insertIndent = -1
  // insert 之下「直接子行」的缩进。只有这个缩进上的 `- id:` 才是一条新行；
  // 更深缩进的 `- id:` 是某行的 config 块内嵌（agent preset 的 persona/tool-* 之类），
  // 不是 insert 行。不区分的话 dsh-aurabot-qq 的 7 行会被数成 64 行。
  let rowIndent = -1

  for (const raw of lines) {
    const line = raw.replace(/\t/g, '  ')
    const t = line.trim()
    if (t === '' || t.startsWith('#')) continue
    const indent = line.length - line.trimStart().length

    if (/^-?\s*insert:\s*$/.test(t)) {
      if (cur && cur.id && cur.name) rows.push(cur)
      cur = null
      inInsert = true
      insertIndent = indent
      rowIndent = -1
      continue
    }
    if (inInsert && indent <= insertIndent) {
      if (cur && cur.id && cur.name) rows.push(cur)
      cur = null
      inInsert = false
      rowIndent = -1
      if (!t.startsWith('-')) continue
    }
    if (!inInsert) continue

    const idM = /^-\s+id:\s*['"]?([^'"#\s]+)['"]?/.exec(t)
    if (idM) {
      // 第一条 `- id:` 确立行缩进；之后只有同缩进的才算新行
      if (rowIndent === -1) rowIndent = indent
      if (indent !== rowIndent) continue // 内嵌块里的 id，跳过
      if (cur && cur.id && cur.name) rows.push(cur)
      cur = { id: idM[1], name: undefined }
      continue
    }
    if (!cur) continue
    // name 只取当前行自己的（还没取到过），内嵌块的 name 不覆盖
    if (cur.name !== undefined) continue
    const nameM = /^name:\s*['"]?([^'"#\s]+)['"]?/.exec(t)
    if (nameM) cur.name = nameM[1]
  }
  if (cur && cur.id && cur.name) rows.push(cur)
  return rows
}

/**
 * 判断某个插件**能不能**被懒加载 —— 在打开开关之前先体检，别等开了才发现崩。
 *
 * 为什么需要运行前检测：
 *   懒加载的实现方式是往 `cordis.patch.yml` 写一条 `disabled: !!js` 表达式来外部禁用
 *   该 bundle 的主行。这个手段对多数插件无害，但对下面几类插件会造成真实故障：
 *
 *   1. **bundle patch 里自带「自省式」!!js 表达式** —— 表达式会去读 `loader.entries()`
 *      或 `entry.evaluate()` 来推断自己或祖先的 disabled 状态。外部把主行禁掉后，
 *      这些读取拿到 undefined / 空数组，表达式求值崩溃，整个 bundle 起不来。
 *      `dsh-mnemon` 就是这一类（它的 `mnemon-bundle` 组行会去回溯主行并 evaluate）。
 *
 *   2. **一个 bundle 插入多行（多行 bundle）** —— 我们只能禁用/唤醒主行，其余行启动
 *      就会加载；于是出现「主行缺席、兄弟行照跑」的劈开状态，依赖主行服务的兄弟行
 *      要么报错，要么面板不出现。`dsh-aurabot-qq`（1 宿主行 + 6 个 preset 行）就是。
 *
 *   3. **主行本身是 group** —— 禁用它会连带折叠整棵子树，副作用不可控。
 *
 * 注意这份检测是**静态**的（只读文件，不跑插件代码），因此覆盖不到「apply 时注册
 * 前端注入行」这类运行时行为 —— 那类仍然靠下面的 KNOWN_INCOMPATIBLE 手写名单兜。
 *
 * @returns {{ supported: boolean, reason: string|null, code: string|null, details: object }}
 */
export function analyzeLazyEligibility(profileDir, packageName) {
  const details = {}
  const fail = (code, reason) => ({ supported: false, reason, code, details })

  const packageRoot = join(profileDir, 'node_modules', packageName)
  const pkgPath = join(packageRoot, 'package.json')
  if (!existsSync(pkgPath)) {
    return fail('not-installed', `${packageName} 没有安装（在 node_modules 里找不到），无法加入懒加载`)
  }

  let pkg
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  } catch (e) {
    return fail('package-unreadable', `${packageName} 的 package.json 读不出来：` + String(e?.message ?? e))
  }

  // 没有 bundle patch 就没有可定位的行，懒加载无从下手
  const decl = pkg?.dsh?.bundle?.patch
  if (decl === undefined || decl === null) {
    return fail(
      'no-bundle-patch',
      `${packageName} 没有声明 dsh.bundle.patch，它的加载方式不在 bundle 层，`
        + '找不到可禁用的行，不能懒加载。',
    )
  }

  const patchText = extractPatchText(packageRoot)
  if (patchText === null) {
    return fail('patch-unreadable', `${packageName} 的 cordis.patch.yml 读取失败，无法判断能否懒加载`)
  }

  const rows = parseInsertRows(patchText)
  details.rowCount = rows.length
  if (rows.length === 0) {
    return fail(
      'no-insert-row',
      `${packageName} 的 bundle patch 里没有 insert 行，定位不到它的插件行，不能懒加载`,
    )
  }

  // 选主行：与 writeLazyPatch 完全一致的规则，保证「检测的」和「要禁用的」是同一行
  const main =
    rows.find((r) => r.name === packageName) ??
    rows.find((r) => r.name.startsWith(packageName + '/')) ??
    rows[0]
  details.mainRow = { id: main.id, name: main.name }

  // —— 规则 1：自省式 !!js 表达式 ——
  // 只判「读自身/祖先状态」的表达式；`process.platform === 'win32'` 这类平台判断是安全的，
  // 大量 bundle 用它来二选一工具行，不能一并拦下。
  const SELF_INSPECT_PATTERNS = [
    { re: /Symbol\.for\(\s*['"]cordis\.entry['"]\s*\)/, what: '沿 ctx 向上回溯自己的 entry' },
    { re: /loader\.entries\s*\(/, what: '遍历 loader.entries() 找其它行' },
    { re: /\.evaluate\s*\(/, what: '调用 entry.evaluate() 重新求值 disabled' },
    { re: /options\.disabled/, what: '读取行的 options.disabled' },
    { re: /__jsExpr/, what: '读取 disabled 的 __jsExpr 表达式' },
  ]
  const jsExprs = patchText.match(/disabled:\s*!!js[\s\S]*?(?=\n\s{0,6}\S|\n\s*-|\Z)/g)
  if (jsExprs !== null) {
    for (const expr of jsExprs) {
      const hit = SELF_INSPECT_PATTERNS.find((x) => x.re.test(expr))
      if (hit !== undefined) {
        details.selfInspectPattern = String(hit.re)
        details.selfInspectWhat = hit.what
        // 提示必须描述「这个插件自己」做了什么 —— 不能借用别的插件名当例子，
        // 否则任何插件触发这条规则都会显示同一个别人的名字。
        return fail(
          'self-inspecting-js',
          `${packageName} 的 bundle 里带了一段 !!js 表达式，它会${hit.what}。`
            + '懒加载的做法是从外部把主行的 disabled 置为真，这段表达式自己的求值依赖就断了，'
            + '整个插件会起不来。',
        )
      }
    }
  }

  // —— 规则 2：多行 bundle ——
  // 我们只禁用主行，兄弟行仍会正常加载，形成劈开状态。
  if (rows.length > 1) {
    const siblings = rows.filter((r) => r !== main)
    details.siblingRows = siblings.map((r) => r.id).slice(0, 10)
    details.siblingCount = siblings.length
    // 列出它自己的兄弟行（最多 3 个），让用户一眼看出「哪几行会不管不顾地照跑」。
    const shown = siblings.slice(0, 3).map((r) => r.id).join('、')
    const more = siblings.length > 3 ? ` 等 ${String(siblings.length)} 行` : ''
    return fail(
      'multi-row-bundle',
      `${packageName} 这一个 bundle 里插入了 ${String(rows.length)} 行：主行 `
        + `「${main.id}」，另外还有 ${shown}${more}。`
        + `懒加载只能禁用主行「${main.id}」，这 ${String(siblings.length)} 行仍会在启动时照常加载，`
        + '于是主行缺席、兄弟行照跑，插件会处于半启动状态（典型表现是它的侧栏入口或设置面板不出现）。',
    )
  }

  // —— 规则 3：主行是 group ——
  const mainBlock = extractRowBlock(patchText, main.id)
  if (mainBlock !== null && /^\s*group:\s*true\s*$/m.test(mainBlock)) {
    return fail(
      'group-row',
      `${packageName} 的主行「${main.id}」是个分组行（group: true），它下面是整棵子树。`
        + '禁用分组行会连带折叠子树里的所有行，副作用不可控，所以不能懒加载。',
    )
  }

  // —— 规则 4：主行自带静态 disabled ——
  // 主行本来就 disabled: true（或 !!js 平台判断为真）说明它默认不加载，懒加载没意义。
  if (mainBlock !== null && /^\s*disabled:\s*(true|!!js)/m.test(mainBlock)) {
    details.mainRowDisabled = true
    return fail(
      'row-already-disabled',
      `${packageName} 的主行「${main.id}」自己已经声明了 disabled，默认就不加载，`
        + '再套一层懒加载没有意义（它本来就不占启动时间）。',
    )
  }

  return { supported: true, reason: null, code: null, details }
}

/**
 * 从 patch 文本里切出某个 row id 的整块（到同缩进的下一个 `- id:` 或文件尾）。
 * 用来判断主行是不是 group、有没有自带 disabled。
 */
function extractRowBlock(patchText, rowId) {
  const lines = patchText.split('\n')
  const startIdx = lines.findIndex((l) => new RegExp(`^\\s*-\\s+id:\\s*['"]?${escapeRegExp(rowId)}['"]?\\s*$`).test(l))
  if (startIdx === -1) return null
  const startIndent = lines[startIdx].length - lines[startIdx].trimStart().length
  const out = [lines[startIdx]]
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i]
    const indent = line.length - line.trimStart().length
    const t = line.trim()
    if (t !== '' && indent <= startIndent && t.startsWith('-')) break
    out.push(line)
  }
  return out.join('\n')
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 让一条已存在的 disabled 行启动起来。
 *
 * 不能用 `loader.create()`：新建的行会落在 loader 的根树里，不是 profile 的
 * include 子树，`configEditor.entries()` 不认它 → 设置页只读。
 * 这里改成：置运行时标记 → 该行的 `!!js` disabled 表达式求值为 false →
 * `entry.refresh()` 走正常激活路径。行仍是 profile 声明的那一行，配置可编辑。
 */
async function mountPackage(ctx, profileDir, packageName, timeoutMs) {
  const packageRoot = join(profileDir, 'node_modules', packageName)
  if (!existsSync(packageRoot)) {
    return { ok: false, reason: 'not installed' }
  }
  const loader = ctx.get?.('loader') ?? ctx.loader
  if (loader === undefined || typeof loader.entries !== 'function') {
    return { ok: false, reason: 'loader unavailable' }
  }

  const patchText = extractPatchText(packageRoot)
  if (patchText === null) return { ok: false, reason: 'patch unreadable' }

  const rows = parseInsertRows(patchText)
  if (rows.length === 0) return { ok: false, reason: 'no insert rows' }

  // 只激活 bundle 的主行（与 writeLazyPatch 的选择规则保持一致）
  const main =
    rows.find((r) => r.name === packageName) ??
    rows.find((r) => r.name.startsWith(packageName + '/')) ??
    rows[0]

  const flags = (globalThis[LAZY_FLAG] ??= {})
  flags[main.id] = true

  // 在 loader 的整棵树里找这一行（options.id 是树内局部 id，就是 patch 里的 row id）。
  // 必须优先选 profile include 子树里的那行：只有它的 parent.tree.ctx.fiber.entry.id
  // 是 'include'，才被 configEditor.entries() 认作「profile 可配置行」，
  // 设置页才能拿到命名空间并允许编辑。
  const isProfileRow = (e) => e?.parent?.tree?.ctx?.fiber?.entry?.options?.id === 'include'
  const sameId = [...loader.entries()].filter((e) => e.options?.id === main.id)
  const profileRows = sameId.filter(isProfileRow)
  const found = profileRows.length > 0 ? profileRows : sameId
  // preActive = 唤醒前这一行是否已经有 fiber。
  // 写进启动日志，用来证明「启动时确实没加载」：
  //   冷启动 → false（这次是我们把它拉起来的）
  //   热重载/重复唤醒 → true
  const preActive = found.some((e) => e.fiber !== undefined)
  if (found.length === 0) {
    return { ok: false, reason: `row "${main.id}" not found in loader tree`, preActive: false, rows: 0 }
  }
  // 已启动的行（fiber 还在）无需再 refresh，避免重复初始化。
  const pending = found.filter((e) => e.fiber === undefined)
  if (pending.length === 0) {
    return {
      ok: true,
      created: found.map((e) => ({ id: e.id, name: e.options?.name })),
      already: true,
      preActive: true,
      rows: found.length,
    }
  }

  const started = []
  const diagnostics = []
  try {
    for (const entry of pending) {
      const diag = { id: entry.options?.id ?? entry.id }

      // refresh() 只是「触发一次重载」，它不保证插件初始化成功。
      // 之前这里不抛错就算成功，于是插件内部失败时日志仍写 ok=true，
      // 而 loader 里那一行实际停留在 absent。下面把每一步的真实观测记下来。
      if (typeof entry.refresh === 'function') {
        try {
          await entry.refresh()
          diag.refresh = 'ok'
        } catch (e) {
          diag.refresh = 'threw: ' + (e?.message ?? String(e))
          throw e
        }
      } else {
        diag.refresh = 'missing'
      }

      diag.hasFiberAfterRefresh = entry.fiber !== undefined

      if (entry.fiber !== undefined && typeof entry.fiber.await === 'function') {
        try {
          await Promise.race([
            entry.fiber.await(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
          ])
          diag.await = 'ok'
        } catch (e) {
          diag.await = 'threw: ' + (e?.message ?? String(e))
          throw e
        }
      } else {
        diag.await = 'no-fiber'
      }

      // 最终判定：以 loader 上这一行此刻的真实状态为准，而不是「没抛错」
      diag.hasFiberFinal = entry.fiber !== undefined
      diag.disabled = Boolean(entry.disabled)
      diag.uid = entry.fiber?.uid ?? null
      // fiber.state 是 Cordis 的 FiberState，ACTIVE 才算真正跑起来
      diag.fiberState = entry.fiber?.state ?? null

      diagnostics.push(diag)

      if (entry.fiber !== undefined) {
        started.push({ id: entry.id, name: entry.options?.name })
      } else {
        // refresh 没报错但 fiber 仍不存在 —— 这就是「ok 但 absent」的真相
        diag.verdict = 'fiber-missing-after-refresh'
      }
    }
  } catch (error) {
    for (const entry of pending) {
      try { entry.fiber?.dispose?.() } catch {}
    }
    delete flags[main.id]
    return {
      ok: false,
      reason: 'refresh: ' + (error?.message ?? String(error)),
      preActive,
      rows: found.length,
      pending: pending.length,
      diagnostics,
    }
  }

  // 只要有一个 refresh 后拿不到 fiber，就不算成功
  const failed = diagnostics.filter((d) => d.hasFiberFinal !== true)
  if (failed.length > 0) {
    return {
      ok: false,
      reason: 'fiber missing after refresh: ' + failed.map((d) => d.id).join(', '),
      preActive,
      rows: found.length,
      pending: pending.length,
      diagnostics,
    }
  }

  return { ok: true, created: started, preActive, rows: found.length, pending: pending.length, diagnostics }
}

/**
 * 运行时（当前这次启动内）修改开关时，**只写 config.json，绝不重写 cordis.patch.yml**。
 *
 * 为什么不能写 patch：
 *   - 重写 patch 会让 loader 发现该行定义变了 → 热重载那一行；
 *   - 重载后 disabled 表达式为真 → 插件**当场被卸载**，它的 slots 注册一并释放，
 *     侧栏入口、设置面板会立刻消失；
 *   - 而「启动后 N 秒唤醒」的定时器只在 apply() 时安排过一次，早已跑完，
 *     没有任何后续代码会再把它拉回来 —— 只能重启才恢复。
 *
 * 所以这里的语义定为：**改动只落盘，等下次启动 DSH 时由 apply() 统一写 patch 生效。**
 * 好处是当前进程的 loader 树完全不受影响，界面不会出现「插件凭空消失」。
 * 返回给前端的 message 必须明确告知需要重启。
 */
function runtimeChangeHint(wantLazy, pkg) {
  return wantLazy
    ? `已记录：${pkg} 将在下次启动 DSH 时开始懒加载（当前这次启动不受影响）`
    : `已记录：${pkg} 将在下次启动 DSH 时恢复正常加载（当前这次启动不受影响）`
}

// ============================================================
// 版本检测（只读，不碰配置与 patch）
// ============================================================

const PKG_NAME = 'dsh-lazy-mount'

/**
 * 检测源：官方 registry 优先，失败回落国内镜像。
 * 用 `/latest` 端点而不是完整 packument —— 后者几百 KB，只为读一个版本号不值。
 *
 * `LAZY_MOUNT_VERSION_SOURCES` 只用逗号分隔的 URL 覆盖，供测试指向本地假 registry；
 * 与 `LAZY_MOUNT_DEBUG` 一样是本插件自己的开关，故意不带 DSH_ 前缀。
 * 正常运行时不设置，走下面两个默认源。
 */
function versionSources() {
  const override = process.env.LAZY_MOUNT_VERSION_SOURCES
  if (typeof override === 'string' && override.trim() !== '') {
    const urls = override.split(',').map((s) => s.trim()).filter((s) => s !== '')
    if (urls.length > 0) return urls
  }
  return [
    `https://registry.npmjs.org/${PKG_NAME}/latest`,
    `https://mirrors.cloud.tencent.com/npm/${PKG_NAME}/latest`,
  ]
}

/** 结果缓存 10 分钟：开面板不该每次都打网络。 */
const VERSION_CACHE_MS = 10 * 60 * 1000
/** 单次请求超时：慢就回落镜像，不拖着面板。 */
const VERSION_TIMEOUT_MS = 8000

let versionCache = null // { at, payload }

/** 本插件自己的版本：从本文件所在目录的 package.json 读（link 安装时即 src/）。 */
function currentVersion() {
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
    return typeof pkg?.version === 'string' ? pkg.version : null
  } catch {
    return null
  }
}

/**
 * 比较两个语义化版本，只看 x.y.z 三段，忽略 `-rc.1` 这类预发布后缀
 * （本插件只用正式版本号，简单比较就够）。
 * @returns {number} a>b 返回 1，a<b 返回 -1，相等返回 0；无法解析返回 0
 */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? '').trim())
    return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])]
  }
  const pa = parse(a)
  const pb = parse(b)
  if (pa === null || pb === null) return 0
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1
    if (pa[i] < pb[i]) return -1
  }
  return 0
}

async function fetchLatestVersion() {
  let lastError = ''
  for (const url of versionSources()) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), VERSION_TIMEOUT_MS)
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      })
      if (!res.ok) throw new Error(`HTTP ${String(res.status)}`)
      const body = await res.json()
      if (typeof body?.version !== 'string' || body.version === '') {
        throw new Error('no version in response')
      }
      return { latest: body.version, source: url }
    } catch (e) {
      lastError = e?.name === 'AbortError' ? 'timeout' : String(e?.message ?? e)
      log(`version check failed for ${url}: ${lastError}`)
    } finally {
      clearTimeout(timer)
    }
  }
  return { latest: null, error: lastError === '' ? 'all sources failed' : lastError }
}

/**
 * 组装版本检测结果。网络失败不是错误状态，只是 `latest` 为 null + error 说明，
 * 面板据此显示「无法检测」，不影响其它功能。
 * @param force true 时绕过缓存
 */
async function checkVersion(force) {
  const current = currentVersion()
  if (!force && versionCache !== null && Date.now() - versionCache.at < VERSION_CACHE_MS) {
    return { ...versionCache.payload, cached: true, checkedAt: versionCache.at }
  }

  const r = await fetchLatestVersion()
  const latest = r.latest ?? null
  const payload = {
    ok: latest !== null,
    current,
    latest,
    hasUpdate: latest !== null && current !== null ? compareVersions(latest, current) > 0 : false,
    // 顺带给出「当前比线上还新」的情况：本地开发态常见（改了代码还没发版）
    ahead: latest !== null && current !== null ? compareVersions(current, latest) > 0 : false,
    source: r.source ?? null,
    error: r.error ?? null,
  }
  versionCache = { at: Date.now(), payload }
  return { ...payload, cached: false, checkedAt: versionCache.at }
}

// ============================================================
// HTTP 路由
// ============================================================

const ROUTE_PREFIX = '/api/dsh-lazy-mount'

function jsonResponse(res, status, body) {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

async function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 1e6) req.destroy()
    })
    req.on('end', () => resolve(data))
    req.on('error', () => resolve(''))
  })
}

/**
 * 判断这次 HTTP 请求是否应被准入校验拒绝。
 *
 * 本插件的路由挂在 webServer 上，比 DSH `/api` 前缀的准入检查更靠前，
 * 默认不受宿主鉴权保护——浏览器里任意网页都能直接调用（读配置、改懒加载名单、
 * 改白名单）。这里向 connection 服务要同一个决定。
 *
 * 新版本 DSH 暴露 `admit()`，老版本只有 `requestRejection()`，两者都试。
 *
 * 返回值：
 *   undefined —— 允许通过
 *   401 / 403 —— 该状态即为拒绝依据
 *   503       —— 宿主没有 connection 服务（无从校验），失败关闭
 *
 * 「失败关闭」是有意的：校验不可用时宁可让面板报错，也不把写接口暴露出去。
 */
function lookupConnection(ctx, sctx) {
  // 逐层尝试，每一层单独兜异常：`ctx.connection` 在没声明 inject 的插件里会抛
  // 「cannot get property "connection" without inject」，一个 catch 包住整条表达式
  // 会把前面 get() 的成功结果一起吞掉，反而误判成「没有 connection 服务」。
  for (const source of [sctx, ctx]) {
    if (source === undefined || source === null) continue
    try {
      const found = typeof source.get === 'function' ? source.get('connection') : undefined
      if (found !== undefined && found !== null) return found
    } catch (e) {
      log('connection lookup via get() threw: ' + (e?.message ?? String(e)))
    }
  }
  // 老版本 DSH 直接把服务挂在 ctx 属性上，这条兜底同样要单独兜异常。
  try {
    return ctx?.connection ?? undefined
  } catch {
    return undefined
  }
}

function connectionRejection(req, ctx, sctx) {
  const connection = lookupConnection(ctx, sctx)
  if (connection === undefined || connection === null) {
    // 503 有两条完全不同的成因（「没有 connection 服务」vs「宿主没给 Peer」），
    // 面板上只看到一句 admission unavailable 分不出来，这里留痕便于排查。
    log('connectionRejection: connection service unavailable -> 503')
    return 503
  }

  const request = { headers: req.headers }

  const admit = connection.admit
  if (typeof admit === 'function') {
    try {
      const admission = admit.call(connection, request)
      if (admission !== null && typeof admission === 'object') {
        if ('rejection' in admission) return admission.rejection
        if ('peer' in admission) return undefined
      }
      return 503
    } catch (e) {
      log('connection.admit threw: ' + (e?.message ?? String(e)))
      return 503
    }
  }

  const reject = connection.requestRejection
  if (typeof reject !== 'function') return 503
  try {
    return reject.call(connection, request) ?? undefined
  } catch (e) {
    log('connection.requestRejection threw: ' + (e?.message ?? String(e)))
    return 503
  }
}

function mountRoutes(ctx, profileDir, getRuntime) {
  return ctx.inject(['webServer'], (sctx) => {
    const handler = async (req, res, peer) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname

      // DSH 0.2.2-rc.2 起 webServer 路由默认 auth: 'required'：宿主在分发前就会
      // 自行完成准入，并把结论以 peer 交给 handler。此时不需要、也不应该再问一次
      // connection.admit()——那条路径拿不到宿主已经验证过的凭据，只会稳定地判 503。
      // 这里按「宿主给了 peer 就放行，没给才回落到自查」处理，兼容老版本宿主。
      if (peer === undefined) {
        // 准入校验放在 try 之前：校验本身若抛错要按失败关闭处理，
        // 不能被下面的 catch 吞成 500 而漏掉拒绝。
        const rejection = connectionRejection(req, ctx, sctx)
        if (rejection !== undefined) {
          res.statusCode = rejection
          res.setHeader('content-type', 'text/plain; charset=utf-8')
          res.end(
            rejection === 401 ? 'unauthorized'
              : rejection === 403 ? 'forbidden'
                : 'admission unavailable',
          )
          return
        }
      }

      try {
        // GET /api/dsh-lazy-mount/state
        if (path === ROUTE_PREFIX + '/state' && req.method === 'GET') {
          const cfg = readConfig(profileDir)
          // 先补齐「默认就该在白名单」的两个管理器包，再按来源清理
          // 「已卸载但残留在白名单」的 auto 项，最后列插件。
          // 两次都可能改动配置，用一个标志合并成一次写盘。
          let cfgChanged = ensureDefaultNoLazy(profileDir, cfg)
          if (pruneAutoNoLazy(profileDir, cfg)) cfgChanged = true
          if (cfgChanged) writeConfig(profileDir, cfg)
          const bundles = getBundles(profileDir)
          // 只列出 bundles 里的插件：市场上的开启状态是唯一入口。
          // 市场已关闭的插件不显示、也不接管（见 apply() 里的 R1 逻辑）。
          const installed = listInstalledPlugins(profileDir, cfg.noLazyPackages)
          // 稳定排序：用 config.order 记住首次出现顺序，新插件追加到末尾。
          // 内置包（官方 / 本插件 / dshmarket / dsh-mnemon）不写进 order ——
          // 它们的顺序无所谓，也没必要把配置文件撑大；排序时统一排到最后。
          const sortable = installed.filter((x) => x.builtin !== true)
          const order = Array.isArray(cfg.order) ? cfg.order : []
          const known = new Set(order)
          const newOnes = sortable.map((x) => x.name).filter((n) => !known.has(n))
          const nextOrder = [...order.filter((n) => sortable.some((x) => x.name === n)), ...newOnes]
          if (nextOrder.length !== order.length || nextOrder.some((n, i) => n !== order[i])) {
            cfg.order = nextOrder
            writeConfig(profileDir, cfg)
          }
          const rank = new Map(nextOrder.map((n, i) => [n, i]))
          installed.sort((a, b) => {
            // 内置包沉底，其余按 order
            const ai = a.builtin === true ? 1e9 : (rank.get(a.name) ?? 1e9)
            const bi = b.builtin === true ? 1e9 : (rank.get(b.name) ?? 1e9)
            return ai - bi
          })

          // 真实运行状态（懒加载仅存在于 patch 的 disabled 表达式里，不能从 bundles 推）
          const runtime = readRuntimeState(ctx, profileDir, installed.map((p) => p.name))
          for (const p of installed) {
            p.runtime = runtime[p.name] ?? null
            // 与 /toggle 共用 explainIneligible：面板行内标注 = 点击时的拒绝理由。
            // 已在懒加载名单里的包跳过检测（它反正已经在用了，别去否定现状）。
            // 白名单里的包**照常检测**：白名单页签也要显示「为什么它不能懒加载」，
            // 这样用户才知道自己当初为什么把它加进来、要不要解除。
            if (cfg.lazyPackages.includes(p.name)) {
              p.lazyEligibility = { supported: true, reason: null, code: null, source: null, severity: null }
            } else {
              const why = explainIneligible(profileDir, p.name, cfg)
              p.lazyEligibility = {
                supported: why.supported,
                reason: why.reason,
                code: why.code,
                source: why.source ?? null,
                // severity 由宿主判定（info=正常状态灰字 / warn=真问题橙警告），
                // 面板不再按 source 猜颜色，避免「内置包一律灰字」把 mnemon 的技术缺陷也冲淡。
                severity: why.severity ?? null,
              }
            }
          }

          return jsonResponse(res, 200, {
            ok: true,
            config: cfg,
            bundles,
            installed,
            // 已知不能懒加载的插件及原因，面板据此提示并阻止误开
            knownIncompatible: KNOWN_INCOMPATIBLE,
            // 内置不可管理的包（含前缀规则命中的），面板用来解释「为什么这个不能开」
            builtinBlocklist: [...UNMANAGEABLE_NAMES],
            builtinBlockPrefixes: UNMANAGEABLE_PREFIXES,
          })
        }

        // POST /api/dsh-lazy-mount/toggle  { package, lazy: boolean }
        if (path === ROUTE_PREFIX + '/toggle' && req.method === 'POST') {
          const body = await readBody(req)
          let payload
          try {
            payload = JSON.parse(body || '{}')
          } catch {
            return jsonResponse(res, 400, { ok: false, error: 'invalid json' })
          }
          const pkg = typeof payload.package === 'string' ? payload.package : ''
          const wantLazy = payload.lazy === true
          if (pkg === '') return jsonResponse(res, 400, { ok: false, error: 'package required' })

          const cfg = readConfig(profileDir)
          // 统一闸门：内置黑名单 → 手写名单 → 用户白名单 → 静态体检。
          // 统一走 explainIneligible，与面板行内标注共用同一套判定与文案，
          // 避免「面板说一套、点下去说另一套」。
          if (wantLazy) {
            const why = explainIneligible(profileDir, pkg, cfg)
            if (!why.supported) {
              return jsonResponse(res, 400, {
                ok: false,
                error: why.reason,
                code: why.code,
                source: why.source,
                package: pkg,
                // 只有静态体检拒绝时才建议「加入白名单」：那说明是插件本身的问题。
                // 白名单命中时该做的是移出白名单；内置/名单命中时加白名单没有意义。
                suggestBlock: why.source === 'static',
                removeFromWhitelist: why.source === 'whitelist',
              })
            }
          }

          let bundles = getBundles(profileDir)
          const inLazy = cfg.lazyPackages.includes(pkg)
          const inBundles = bundles.includes(pkg)

          // 新方案：不改 bundles（保持插件市场认为「已启用」，设置页可编辑），
          // 而是在 cordis.patch.yml 里给对应行写 disabled: true
          if (wantLazy) {
            // 闸门已在上面统一过（含静态体检），这里不再重复检测。
            if (!inLazy) cfg.lazyPackages.push(pkg)
            // 记入历史名单：将来在市场关闭再开启时，靠它自动恢复懒加载
            if (!Array.isArray(cfg.everLazyPackages)) cfg.everLazyPackages = []
            if (!cfg.everLazyPackages.includes(pkg)) cfg.everLazyPackages.push(pkg)
            // 确保在 bundles 里（否则市场判定未启用）
            if (!inBundles) {
              bundles = [...bundles, pkg]
              if (!setBundles(profileDir, bundles)) {
                return jsonResponse(res, 500, { ok: false, error: 'cannot write package.json' })
              }
            }
            writeConfig(profileDir, cfg)
            // 刻意不写 patch：写了会触发热重载，当前进程里插件会被当场卸载。
            // 只在 config.json 落盘，下次启动由 apply() 统一同步 patch。
            return jsonResponse(res, 200, {
              ok: true,
              restartRequired: true,
              pendingRestart: true,
              message: runtimeChangeHint(true, pkg),
              config: cfg,
              bundles,
            })
          } else {
            cfg.lazyPackages = cfg.lazyPackages.filter((x) => x !== pkg)
            // 手动关闭 = 用户明确不想让它懒加载，必须同时从历史名单摘掉。
            // 否则 apply() 的 R1 恢复逻辑（「市场开启 + 历史配置过 → 自动恢复」）
            // 会在下次启动时把它又拉回懒加载名单，表现为「关了又自己开起来」。
            // everLazyPackages 只负责「市场关闭→重新开启」这一种场景的恢复，
            // 不该覆盖用户的手动关闭。
            if (Array.isArray(cfg.everLazyPackages)) {
              cfg.everLazyPackages = cfg.everLazyPackages.filter((x) => x !== pkg)
            }
            writeConfig(profileDir, cfg)
            // 同上：不写 patch，等下次启动统一同步，当前进程保持插件在线。
            return jsonResponse(res, 200, {
              ok: true,
              restartRequired: true,
              pendingRestart: true,
              message: runtimeChangeHint(false, pkg),
              config: cfg,
              bundles,
            })
          }
        }

        // POST /api/dsh-lazy-mount/noLazy  { package, blocked: boolean }
        // 维护用户白名单：把「这个插件不能懒加载」的结论存进 config.noLazyPackages，
        // 同时会把它从当前的懒加载名单里摘掉。
        if (path === ROUTE_PREFIX + '/noLazy' && req.method === 'POST') {
          const body = await readBody(req)
          let payload
          try {
            payload = JSON.parse(body || '{}')
          } catch {
            return jsonResponse(res, 400, { ok: false, error: 'invalid json' })
          }
          const pkg = typeof payload.package === 'string' ? payload.package : ''
          const wantBlocked = payload.blocked === true
          // manual=true 表示「手动输入包名」（预声明尚未安装的包）→ 永久保留；
          // 缺省/false 表示面板上点「禁止懒加载」按钮加的 → 记入 auto，卸载后自动清理。
          const manual = payload.manual === true
          if (pkg === '') return jsonResponse(res, 400, { ok: false, error: 'package required' })

          const cfg = readConfig(profileDir)
          const set = new Set(cfg.noLazyPackages ?? [])
          const auto = new Set(Array.isArray(cfg.noLazyAuto) ? cfg.noLazyAuto : [])
          if (wantBlocked) {
            set.add(pkg)
            // 来源标记：按钮加的进 auto；手动输入的不进 auto（视为 manual）
            if (manual) auto.delete(pkg)
            else auto.add(pkg)
            // 拉黑时同时从懒加载名单摘掉，避免下次启动才发现冲突
            cfg.lazyPackages = cfg.lazyPackages.filter((p) => p !== pkg)
          } else {
            set.delete(pkg)
            auto.delete(pkg)
          }
          cfg.noLazyPackages = [...set]
          cfg.noLazyAuto = [...auto]
          writeConfig(profileDir, cfg)
          // 白名单只影响「能不能被设为懒加载」的判断，不改 patch 里的行，
          // 因此不需要重写 patch（也就不触发热重载）。

          return jsonResponse(res, 200, {
            ok: true,
            blocked: wantBlocked,
            message: wantBlocked ? '已加入白名单，不再参与懒加载' : '已移出白名单',
            config: cfg,
          })
        }

        // GET /api/dsh-lazy-mount/logs
        if (path === ROUTE_PREFIX + '/logs' && req.method === 'GET') {
          const cfg = readConfig(profileDir)
          const rows = readLogs(profileDir, cfg.logRetainDays ?? LOG_RETAIN_DAYS)
          return jsonResponse(res, 200, { ok: true, logs: rows })
        }

        // GET /api/dsh-lazy-mount/version[?force=1]
        // 对应市场目录滞后：面板自己直连 npm 查最新版，不依赖市场缓存。
        // 只读，不改任何配置或 patch；失败也只返回 error 字段。
        if (path === ROUTE_PREFIX + '/version' && req.method === 'GET') {
          const force = url.searchParams.get('force') === '1'
          const result = await checkVersion(force)
          return jsonResponse(res, 200, result)
        }

        // POST /api/dsh-lazy-mount/remount  { package }
        if (path === ROUTE_PREFIX + '/remount' && req.method === 'POST') {
          const body = await readBody(req)
          let payload
          try {
            payload = JSON.parse(body || '{}')
          } catch {
            return jsonResponse(res, 400, { ok: false, error: 'invalid json' })
          }
          const pkg = typeof payload.package === 'string' ? payload.package : ''
          if (pkg === '') return jsonResponse(res, 400, { ok: false, error: 'package required' })
          const cfg = readConfig(profileDir)
          const r = await mountPackage(ctx, profileDir, pkg, cfg.timeoutMs ?? 30000)
          return jsonResponse(res, r.ok ? 200 : 500, r)
        }

        return jsonResponse(res, 404, { ok: false, error: 'not found' })
      } catch (error) {
        return jsonResponse(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    }

    sctx.effect(
      () =>
        sctx.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          // 显式声明要求认证（与 DSH 0.2.2-rc.2 起的默认值一致）。
          // 写出来而不是靠默认值：旧版宿主没有这个字段，新宿主默认 required，
          // 声明清楚才不会因为「宿主默认值变化」而悄悄改变本路由的暴露面。
          auth: 'required',
          handler: (req, res, peer) => handler(req, res, peer),
        }),
      'lazy-mount: routes',
    )
  })
}

// ============================================================
// 插件入口
// ============================================================

export function apply(ctx, config) {
  log('APPLY')

  const profileDir = resolveProfileDir(ctx)
  log('profileDir=' + String(profileDir))

  if (profileDir === undefined) {
    log('FATAL: cannot resolve profile dir')
    // 解析失败时也留痕：这是「apply 到底有没有被调用」的唯一可靠信号。
    // 此时没有配置可读，按默认（开启）处理，落到 DSH_HOME 下的备用位置。
    appendApplyTrace(profileDir, ctx, undefined)
    return
  }

  const cfg = readConfig(profileDir)
  log('config=' + JSON.stringify(cfg))

  // 无论后续是否继续，只要 apply 被调用就留一行痕迹（受 logEnabled / applyTraceEnabled 控制）
  appendApplyTrace(profileDir, ctx, cfg)

  // 配置来自 profile patch 时以 patch 为准（首次运行写盘）
  if (config !== undefined && typeof config === 'object') {
    let changed = false
    if (typeof config.delayMs === 'number' && config.delayMs !== cfg.delayMs) {
      cfg.delayMs = config.delayMs
      changed = true
    }
    if (typeof config.timeoutMs === 'number' && config.timeoutMs !== cfg.timeoutMs) {
      cfg.timeoutMs = config.timeoutMs
      changed = true
    }
    if (typeof config.logRetainDays === 'number' && config.logRetainDays !== cfg.logRetainDays) {
      cfg.logRetainDays = config.logRetainDays
      changed = true
    }
    if (typeof config.logEnabled === 'boolean' && config.logEnabled !== cfg.logEnabled) {
      cfg.logEnabled = config.logEnabled
      changed = true
    }
    if (typeof config.applyTraceEnabled === 'boolean' && config.applyTraceEnabled !== cfg.applyTraceEnabled) {
      cfg.applyTraceEnabled = config.applyTraceEnabled
      changed = true
    }
    if (Array.isArray(config.packages) && config.packages.length > 0) {
      for (const p of config.packages) {
        if (typeof p === 'string' && !cfg.lazyPackages.includes(p)) {
          cfg.lazyPackages.push(p)
          changed = true
        }
      }
    }
    if (changed) writeConfig(profileDir, cfg)
  }

  // 默认白名单：插件管理器与懒加载管理器自己永远不能被懒加载，
  // 启动时就把结论落进 config，白名单页签能直接看到。
  // 再接「插件卸载后自动移除按钮加的项」（手动输入项保留）。
  let noLazyChanged = ensureDefaultNoLazy(profileDir, cfg)
  if (pruneAutoNoLazy(profileDir, cfg)) noLazyChanged = true
  if (noLazyChanged) writeConfig(profileDir, cfg)

  // 清理过期日志（受 logEnabled 控制：关掉日志就不再产生，也无需清理）
  const retainDays = cfg.logRetainDays ?? LOG_RETAIN_DAYS
  if (cfg.logEnabled !== false) {
    pruneOldLogs(profileDir, retainDays)
  }
  // 顺手清掉早期版本遗留的 lazy-<包名>.yml（已无代码读取，与日志开关无关）
  pruneLegacyStateFiles(profileDir)

  // 清理名单里已不可管理的包（例如 dsh-mnemon）
  const filteredLazy = cfg.lazyPackages.filter((p) => isManageable(p, cfg.noLazyPackages))
  if (filteredLazy.length !== cfg.lazyPackages.length) {
    log('dropped unmanageable from lazy list: ' + JSON.stringify(cfg.lazyPackages.filter((p) => !isManageable(p, cfg.noLazyPackages))))
    cfg.lazyPackages = filteredLazy
    writeConfig(profileDir, cfg)
  }

  // 清理名单里「静态体检不通过」的包。
  //
  // 打开开关时（/toggle）已经拦了新增，但历史配置里可能还留着老版本放进去的
  // 不合规包（典型：dsh-aurabot-qq 多行 bundle、dsh-mnemon 自省式 !!js）。
  // 若不在启动时兜一遍，apply() 后面照样会给它们写 disabled 行 → 重启即故障。
  // 这里把它们移出懒加载并记入白名单，保证「不会因为历史配置再把它弄坏」。
  try {
    const incompatible = []
    for (const p of cfg.lazyPackages) {
      // 与 /toggle、/state 共用 explainIneligible，三处判定永远一致。
      // 注意只看「静态体检」这一类：内置黑名单/用户白名单命中的包本就不该出现在
      // lazyPackages 里（前面已清理），而 KNOWN_INCOMPATIBLE 命中说明是运行时坑，
      // 历史配置里可能还留着，也要一并清掉。
      const why = explainIneligible(profileDir, p, cfg)
      if (!why.supported && why.source !== 'whitelist') {
        incompatible.push({ name: p, code: why.code, reason: why.reason, source: why.source })
      }
    }
    if (incompatible.length > 0) {
      const drop = new Set(incompatible.map((x) => x.name))
      cfg.lazyPackages = cfg.lazyPackages.filter((p) => !drop.has(p))
      // 只有「插件本身不行」的才记进白名单（auto）；
      // 内置黑名单/管理必需类不该占用户白名单的位置。
      const blockSet = new Set(cfg.noLazyPackages ?? [])
      const auto = new Set(Array.isArray(cfg.noLazyAuto) ? cfg.noLazyAuto : [])
      for (const x of incompatible) {
        if (x.source === 'static' || x.source === 'known-incompatible') {
          blockSet.add(x.name)
          auto.add(x.name)
        }
      }
      cfg.noLazyPackages = [...blockSet]
      cfg.noLazyAuto = [...auto]
      writeConfig(profileDir, cfg)
      log('dropped lazy-incompatible at startup: ' + JSON.stringify(incompatible))
    }
  } catch (e) {
    log('startup eligibility sweep failed: ' + (e?.message ?? String(e)))
  }

  // 同步 cordis.patch.yml 的 disabled 块。
  //
  // 这里不再把懒加载包强行加回 bundles。规则（对应需求 R1）：
  //   - 插件在市场被关闭（不在 bundles）→ 从 lazyPackages 移除，本插件不再接管，
  //     但记进 everLazyPackages，将来市场重新开启时才能自动恢复懒加载
  //   - 插件在市场开启且曾在懒加载名单里 → 保留懒加载，写 disabled 表达式
  //   - 插件在市场开启但从未配置过懒加载 → 不介入，正常加载
  try {
    const bundles = getBundles(profileDir)
    const inBundles = new Set(bundles)

    // 记下用户确实配置过的包（用于市场重新开启时恢复）
    const ever = new Set(cfg.everLazyPackages ?? [])
    let everChanged = false
    for (const p of cfg.lazyPackages) {
      if (!ever.has(p)) {
        ever.add(p)
        everChanged = true
      }
    }

    // 市场已关闭的包：移出懒加载名单，不再写 disabled 行
    const marketClosed = cfg.lazyPackages.filter((p) => !inBundles.has(p))
    let lazyChanged = false
    if (marketClosed.length > 0) {
      log('market-closed, release from lazy list: ' + JSON.stringify(marketClosed))
      cfg.lazyPackages = cfg.lazyPackages.filter((p) => inBundles.has(p))
      lazyChanged = true
    }

    // 市场重新开启、且历史上配置过懒加载的包：自动恢复
    const restored = []
    for (const p of ever) {
      if (!inBundles.has(p)) continue
      if (cfg.lazyPackages.includes(p)) continue
      if (!isManageable(p, cfg.noLazyPackages)) continue
      cfg.lazyPackages.push(p)
      restored.push(p)
      lazyChanged = true
    }
    if (restored.length > 0) {
      log('market-reopened, restore to lazy list: ' + JSON.stringify(restored))
    }

    if (everChanged) cfg.everLazyPackages = [...ever]
    if (everChanged || lazyChanged) writeConfig(profileDir, cfg)

    writeLazyPatch(profileDir, cfg.lazyPackages)
    log('patch synced for ' + cfg.lazyPackages.length + ' package(s)')
  } catch (e) {
    log('patch sync failed: ' + (e?.message ?? String(e)))
  }

  // 注册 HTTP 路由。
  // `connection` 只用于老宿主上的自查兜底（新宿主会直接把 Peer 交给 handler），
  // 因此不把它列为硬依赖：缺了它路由照挂，自查那一步会按 503 失败关闭。
  mountRoutes(ctx, profileDir, () => cfg)

  // 启动后延迟挂载
  const packages = cfg.lazyPackages
  // apply 这一刻 host 已经起来多久 —— 和「窗口可见」同一口径，便于对齐时间线
  const hostUptimeAtApply = hostUptimeMs()
  const loaderAtApply = loaderStats(ctx)
  if (packages.length === 0) {
    log('no lazy packages')
    appendStartupLog(profileDir, {
      at: Date.now(),
      event: 'startup',
      lazyCount: 0,
      results: [],
      note: 'no lazy packages',
      hostUptimeMsAtApply: hostUptimeAtApply,
      hostPid: process.pid,
      loaderAtApply,
    }, cfg)
    return
  }

  const delayMs = cfg.delayMs ?? 5000
  const timeoutMs = cfg.timeoutMs ?? 30000
  const startedAt = Date.now()
  const mounted = []

  ctx.effect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      log('TIMER FIRED')
      if (cancelled) return
      void (async () => {
        const results = []
        for (const pkg of packages) {
          if (cancelled) break
          const t0 = Date.now()
          const uptimeBefore = hostUptimeMs()
          let r
          try {
            r = await mountPackage(ctx, profileDir, pkg, timeoutMs)
          } catch (error) {
            r = { ok: false, reason: String(error?.message ?? error) }
          }
          const ms = Date.now() - t0
          results.push({
            package: pkg,
            ok: r.ok,
            ms,
            reason: r.reason ?? '',
            // preActive=false 即「唤醒前该行没有 fiber」，是冷启动确实被延迟的证据；
            // true 说明启动时已经加载过（或重复唤醒），这时 ms 通常只有个位数。
            preActive: r.preActive ?? null,
            already: r.already ?? null,
            rows: r.rows ?? null,
            pending: r.pending ?? null,
            hostUptimeMsBefore: uptimeBefore,
            hostUptimeMsAfter: hostUptimeMs(),
            // 每行 refresh 前后的真实观测：refresh 是否抛错、fiber 是否真的起来了、
            // fiberState 是多少。排查「ok=true 但插件没生效」时看这里。
            diagnostics: r.diagnostics ?? null,
          })
          log(`${pkg}: ${r.ok ? 'OK' : 'FAIL'} ${ms}ms ${r.reason ?? ''}`)
          if (r.ok) mounted.push(...(r.created ?? []))
        }
        appendStartupLog(profileDir, {
          at: Date.now(),
          event: 'lazy-mount',
          delayMs,
          startedAt,
          lazyCount: packages.length,
          results,
          hostUptimeMsAtApply: hostUptimeAtApply,
          hostUptimeMsAtWakeDone: hostUptimeMs(),
          hostPid: process.pid,
          // apply 时 / 唤醒完成时的 Loader 负载：pending 越大说明唤醒得越早，
          // 窗口还在等这些行加载，延迟就没起到「等窗口先出来」的作用。
          loaderAtApply,
          loaderAtWakeDone: loaderStats(ctx),
        }, cfg)
      })()
    }, delayMs)

    return () => {
      cancelled = true
      clearTimeout(timer)
      const loader = ctx.get?.('loader') ?? ctx.loader
      for (const m of mounted) {
        try { loader?.resolve?.(m.id)?.dispose?.() } catch {}
      }
    }
  }, 'lazy-mount: deferred activation')
}
