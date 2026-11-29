# 交接文档 — DSH 插件懒加载 + free-search 设置页只读修复

## 元信息

| 项 | 值 |
|---|---|
| 生成时间 | 2026-11-28 23:13 (+08:00) |
| 最后更新 | 2026-11-29 13:0x（迁移工作区 + 冷启动终验 + 耗时归因） |
| 工作区 | `D:\项目\dsh工具\懒加载插件`（2026-11-29 12:5x 迁入） |
| 目标 profile | `D:\aitools\dsh\home\profiles\desktop` |
| DSH_HOME | `D:\aitools\dsh\home` |
| 会话主题 | 插件懒加载管理器开发 + 修复 free-search 设置页只读 + 状态文案纠错 + 启动耗时归因 |
| 当前状态 | **核心已完成** —— 冷启动路径已终验通过；启动耗时已定位到「前端代码解析」而非插件加载 |

### 目录结构（迁移后）

```
懒加载插件\
├── src\lazy-mount\    插件源码（index.js / client.js / package.json / cordis.patch.yml / locale / icon）
├── tests\             插件测试记录.md、启动计时.bat、measure-startup.ps1、test-lazy.js
├── docs\              本文档
└── backups\           cordis.patch.yml.bak-free-search-20261129
```

profile 通过 **junction** 挂载：`...\node_modules\@local\dsh-lazy-mount` → `D:\项目\dsh工具\懒加载插件\src\lazy-mount`

---

## 背景与目标

三个目标串成一条线：

1. **启动慢**。用户反馈 DSH 每次启动要 1 分钟。二分定位到两个插件是主因：
   - `dsh-free-search` 拖慢启动约 +15 秒
   - `dsh-mcp-connector` 拖慢窗口创建约 +8.5 秒
2. **做懒加载插件**。写 `@local/dsh-lazy-mount`，让这些插件不在启动时加载，DSH 起来后再唤醒，窗口能先出现。
3. **修复连带问题**。懒加载生效后，`dsh-free-search` 的设置页变成完全只读，用户无法编辑。

---

## 已完成

### 1. 定位并修复「设置页只读」根因（本会话核心）

**现象**：`dsh-free-search` 设置页所有控件灰掉，无法编辑。

**取证**：直接请求插件的 bridge 路由，拿到：

```json
{"ok":true,"value":{"namespaces":[],"writable":true,"effectiveProvider":"bing"}}
```

`namespaces` 是空数组 —— 配置命名空间根本没暴露。

**根因**：`loader.create()` 把懒加载行建在 **loader 根树**里，而 profile 声明的行在 **`include` 子树**里。DSH 的 `configEditor.entries()` 过滤条件是：

```js
entry.parent.tree.ctx.fiber.entry?.id === 'include'
```

根树里新建的行不满足这个条件 → 不算「profile 可配置行」→ `settings.describe()` 永远不含 `web-search-free` → 前端 `state.status = 'unavailable'` → 所有控件带 `disabled: !ready`。

**修复**：不再新建行，改成让 profile 原本那一行从禁用态启动。

```js
const flags = (globalThis[LAZY_FLAG] ??= {})
flags[main.id] = true     // 置运行时标记
await entry.refresh()     // 走正常激活路径 → 行变成 configEditor 认的可配置行
```

`cordis.patch.yml` 里的禁用改成 `!!js` 表达式：

```yaml
- id: web-search-free
  name: 'dsh-free-search'
  disabled: !!js '!(typeof globalThis !== ''undefined'' && globalThis.__DSH_LAZY_MOUNT__ && globalThis.__DSH_LAZY_MOUNT__["web-search-free"] === true)'
```

冷启动时标记不存在 → 表达式为 true → 禁用；懒加载时置位 → 表达式为 false → `refresh()` 启动。

**实测证据**：

```
修复前: namespaces= []                  writable=true
修复后: namespaces= ["web-search-free"] writable=true
mutate 实测: zh-CN → en-US → zh-CN 往返成功，ok=true
读回确认: bingMarket= zh-CN
```

### 2. 修掉配置被覆盖的隐患

**发现**：管理块原本写在 `cordis.patch.yml` **文件末尾**。而 `configEditor.edit()` 用 `findLastIndex` 挑「同 id + 同 name」的行写 `config` —— 它会选中管理块里那一行。而 `writeLazyPatch()` 每次重写块时整块剥掉 → **用户配置丢失**。

实测确认过：`bingMarket: en-US` 曾被写进块内那一行。

**修复**：管理块移到**文件最前面**，`configEditor` 的 `findLastIndex` 就会匹配到块外（后面）它自己维护的那行。

**实测证据**：

```
block at byte 0 | file starts with block: true
block contains config: false
managed rows: 4 → 之后变 3（用户调了 archive-manager）
```

### 3. 修掉状态文案错误

**现象**：懒加载页显示 `dsh-mcp-connector · v0.2.122 · 有界面 · 状态异常（同时存在）`。

**根因**：文案是**旧方案**遗留。旧方案「懒加载 = 从 bundles 移除」，所以「懒加载 + 还在 bundles」算冲突。但方案已改成「保留在 bundles + patch 里 disabled」，这个组合是**正常**的。

**修复**：Host 端新增 `readRuntimeState()`，从 Loader 活行上读真实状态：

```js
const disabled = Boolean(entry.disabled)   // getter，重新求值 !!js 表达式
const running = !disabled && entry.fiber !== undefined && entry.fiber.uid !== undefined
```

`/state` 返回每项加 `runtime` 字段；前端文案改成：

| 条件 | 显示 |
|---|---|
| 懒加载 + running | `懒加载 · 已唤醒` |
| 懒加载 + 未唤醒 | `懒加载 · 已暂停（5s 后唤醒）` |
| 非懒加载 + running | `正常启动` |
| 非懒加载 + 未加载 | `正常启动 · 未加载` / `未启用` |

**实测输出**：

```
dsh-mcp-connector   row=mcp-connector    paused=false running=true
dsh-free-search     row=web-search-free  paused=false running=true
dsh-context         row=dsh-context      paused=false running=true
```

### 4. 清理调试残留

- `log()` 改为仅在 `LAZY_MOUNT_DEBUG=1` 时写盘，默认静默（原变量名 `DSH_LAZY_MOUNT_DEBUG`，2026-11-29 已改名，去掉了会与 DSH 官方混淆的 `DSH_` 前缀，不做旧名兼容）
- 日志路径改到 `D:\aitools\dsh\home\.dsh-lazy-mount\debug.log`
- 删除 `tmp/lazy-mount-diag.log` 及本会话所有临时脚本（cookie 生成、asar 提取、YAML 校验等）

---

## 未完成

### 1. 冷启动终验（最高优先）

**当前所有验证都是 HMR 热重载路径**（通过 `plugin_manager set_bundle` 反复开关强制重载）。冷启动路径从未跑过一次：

```
0s    globalThis.__DSH_LAZY_MOUNT__ 不存在 → 3 行 disabled=true → 不加载
5s    mountPackage 逐个置标记 + refresh
~8s   全部就绪
```

**为什么没做**：重启会杀掉当前会话所在的 host 进程。必须由用户手动重启。

**卡点**：需要用户重启 DSH 后确认：
- 启动是否明显变快
- 3 个插件是否都在 ~8s 内恢复正常
- `dsh-free-search` 设置页是否仍可编辑
- `dsh-mcp-connector` 是否还报 `domain 'mcp_connector' is already open`

### 2. 内存里还有旧的根树残留行

Config inspector 当前能看到两条：

```
include:mcp-connector   status: schema     ← 真正的 profile 行
mcp-connector           status: inactive   ← 旧 loader.create 残留，只在内存
```

这是修复前遗留的，**重启后自动消失**，不需要额外处理。

### 3. `@michengai/dsh-archive-manager` 已被用户移出懒加载

会话中用户自己在面板上把它从懒加载移除了（`config.json` 里 `lazyPackages` 现在是 3 个）。如果这是误操作需要恢复，在懒加载面板重新打开开关即可。

---

## 遇到的问题

### 问题 1：`DSH_PROFILE_DIR` 在 host 进程里是 undefined

**现象**：插件 `apply()` 里拿不到 profile 目录，懒加载永不执行。
**已尝试**：直接读环境变量。
**结论**：已修。`resolveProfileDir()` 改成 4 层 fallback：`DSH_PROFILE_DIR` 环境变量 → loader entry 的 `config.path` → `process.cwd()` 检查 package.json → `DSH_HOME/profiles/desktop`。

### 问题 2：`loader.create()` 建的行拿不到客户端资源

**现象**：热挂载后侧边栏图标消失。
**结论**：已修。`loader.create({ id, name })` 的 `name` 必须传**真实包名**（不能是 `cordis:include`），否则 `clientModules` 服务扫不到 `dsh.client`，无法提供前端 bundle。

### 问题 3：图标 URL 404

**现象**：`/plugins/<pkg>/assets/icon.svg` 全部 404。
**结论**：已修。多数插件 `exports` 只声明 `./icon`，不导出 `./assets/*`。改为 Host 端把图标读成 `data:<mime>;base64,...` 内联返回（限制 ≤256KB）。

### 问题 4：禁用 mnemon 导致 TypeError

**现象**：`mnemon-bundle (dsh-mnemon/bundle): TypeError: Cannot read properties of undefined (reading 'map')`。
**结论**：已修。mnemon 的 `cordis.patch.yml` 用 `!!js` 表达式读自身 disabled 状态，禁用主行会让表达式炸。已把 `dsh-mnemon` 加入 `UNMANAGEABLE_NAMES`，不允许懒加载。同时修掉「一次禁用 bundle 全部 10 个子行」的过度禁用。

### 问题 5：`dsh-ops` 不能参与二分

**现象**：禁用 `dsh-ops` 后报 `Unknown agent preset: ops-ptc`。
**结论**：`dsh-ops` 提供该 preset，必须保持启用。已在二分流程中排除。

### 问题 6：`tasklist` 在沙箱里返回空

**现象**：`tasklist //FI ...` 无输出、`tasklist //FO CSV | wc -l` 为 0。
**结论**：改用 `pwsh -NoProfile -Command "Get-Process | Where-Object {...}"` 正常。

---

## 待决策项

### 决策 A：懒加载的语义 —— 「延迟」还是「真禁用」

这是本次最需要用户拍板的点。

| 方案 | 效果 | 代价 |
|---|---|---|
| **当前：延迟 5 秒唤醒** | 窗口先出来，启动体感快；5 秒后全部功能可用 | 插件市场显示「已启用」；设置页可编辑 |
| 真禁用（插件市场开关） | 永不加载 | 从 bundles 移除 → 设置页**立刻只读** |

**为什么不能兼得**：`settings.describe()` 有硬条件 `entry.fiber.state === FiberState.ACTIVE`。不启动 = 没 schema = 设置页只读。

**建议**：保持延迟方案。它的目标就是「让窗口先出现」，不是永久关掉功能。

### 决策 B：`delayMs` 是否要缩短

当前 5000ms。如果用户觉得唤醒太晚，可改 `lazy-mount` 的 config `delayMs`（面板或 `cordis.patch.yml` 里 `- id: lazy-mount` 的 `config.delayMs`）。

---

## 下一步建议

按优先级：

1. **重启 DSH 做冷启动终验**（阻塞项，必须用户操作）
   ```
   重启后确认：窗口出现时间、3 个插件唤醒时间、free-search 设置页可编辑
   ```
2. 若唤醒出问题，开调试日志定位：
   ```
   set LAZY_MOUNT_DEBUG=1
   ```
   日志在 `D:\aitools\dsh\home\.dsh-lazy-mount\debug.log`
3. 清理 profile 里的历史备份文件（见「风险」一节）
4. 若 `dsh-mcp-connector` 冷启动后仍报 `domain already open`，检查是否 `packages` 列表在它已启动时重复挂载 —— `mountPackage` 已有 `pending` 过滤，理论上不会，但要实测确认

---

## 关键文件与改动

### 已改

| 路径 | 作用 | 改动 |
|---|---|---|
| `src/lazy-mount/index.js` | 插件 Host 端（约 1150 行） | `writeLazyPatch` 改用 `!!js` 表达式 + 块移到文件头部；`mountPackage` 从 `loader.create` 改成 `refresh` 路径；新增 `readRuntimeState`；`log()` 改为默认静默；新增启动日志字段 `hostUptimeMsAtApply` / `hostUptimeMsAtWakeDone` / `hostPid` / `loaderAtApply` / `loaderAtWakeDone` / 每包 `preActive` |
| `src/lazy-mount/client.js` | 插件前端（515 行） | 状态文案从「状态异常（同时存在）」改成读 `p.runtime` 的真实状态 |
| `D:\aitools\dsh\home\profiles\desktop\cordis.patch.yml` | profile patch 层 | 管理块从文件末尾迁到最前面；`disabled: true` 改成 `!!js` 表达式 |
| `D:\aitools\dsh\home\profiles\desktop\package.json` | profile bundles + 依赖 | 插件链接声明改为 `link:D:/项目/dsh工具/懒加载插件/src/lazy-mount` |

### 未改但相关

| 路径 | 说明 |
|---|---|
| `D:\aitools\dsh\home\profiles\desktop\package.json` | 21 个 bundles（`dsh-ops` 已于 11-29 由用户卸载）。懒加载包**必须留在** bundles 里（否则设置页只读） |
| `D:\aitools\dsh\home\profiles\desktop\.dsh-lazy-mount\config.json` | 懒加载状态。当前 7 个：`dsh-mcp-connector` / `dsh-free-search` / `dsh-context` / `@michengai/dsh-skills-manager` / `@michengai/dsh-archive-manager` / `dsh-whale-widget` / `dsh-cost-meter` |
| `D:\aitools\dsh\home\profiles\desktop\.dsh-lazy-mount\logs\<日期>.jsonl` | 启动日志，保留 7 天 |
| `src/lazy-mount/package.json` | v1.1.0，`@local/dsh-lazy-mount`，通过 junction 挂进 profile |
| `tests/插件测试记录.md` | 早前二分测试记录 |

### 关键设计约束（改代码前必读）

1. **懒加载行必须在 `include` 子树里**。只有它的 `parent.tree.ctx.fiber.entry.id === 'include'` 才会被 `configEditor.entries()` 认作 profile 可配置行。
2. **管理块必须在文件头部**。不然 `configEditor` 会把 `config` 写进块内，下次重写块时丢失。
3. **`disabled` 表达式必须走 `globalThis` + `typeof` 保护**。裸标识符会抛 `ReferenceError`，Cordis 把表达式抛错当 `disabled`，结果对但污染日志。
4. **bundles 与 patch disabled 分工不同**：bundles 决定「插件市场/设置页认为是否启用」，patch 决定「启动时是否加载」。

---

## 环境与运行

- DSH Electron `0.2.2-rc.5`，`D:\tool\dpseek\resources\app.asar`
- 工作区 `D:\项目\dsh工具\懒加载插件` **没有 git**，改动无版本追踪，回滚只能靠 `.bak` 文件
- profile 目录写入需要 `danger-full-access`
- 插件通过 junction 挂载：
  `D:\aitools\dsh\home\profiles\desktop\node_modules\@local\dsh-lazy-mount` → `D:\项目\dsh工具\懒加载插件\src\lazy-mount`
- 换工作区后若 junction 失效，重建命令：
  ```
  New-Item -ItemType Junction `
    -Path "D:\aitools\dsh\home\profiles\desktop\node_modules\@local\dsh-lazy-mount" `
    -Target "D:\项目\dsh工具\懒加载插件\src\lazy-mount"
  ```
- 强制重载插件（开发用）：
  ```
  plugin_manager set_bundle  @local/dsh-lazy-mount  enabled=false
  plugin_manager set_bundle  @local/dsh-lazy-mount  enabled=true
  ```
- 验证 free-search 设置页是否可编辑（需要浏览器会话 cookie）：
  ```
  POST http://<当前端口>/api/dsh-free-search-settings/describe
  → 期望 namespaces 含 "web-search-free"
  ```
- 查看懒加载实时状态（无需鉴权）：
  ```
  GET http://<当前端口>/api/dsh-lazy-mount/state
  ```

### 启动日志字段说明（11-29 新增）

| 字段 | 含义 |
|---|---|
| `hostUptimeMsAtApply` | lazy-mount `apply()` 时 host 已运行多久 |
| `hostUptimeMsAtWakeDone` | 全部懒加载包唤醒完成时 host 已运行多久 |
| `hostPid` | 本次 host 进程号，用于区分冷启动与热重载 |
| `loaderAtApply` / `loaderAtWakeDone` | `{total, active, pending}` 加载行快照 |
| 每包 `preActive` | 唤醒前该行是否已有 fiber。**`false` = 冷启动确实被延迟了；`true` = 热重载或重复唤醒（耗时通常个位数 ms）** |

---

## 风险与注意事项

### 未提交改动

工作区无 git，`index.js` / `client.js` / `cordis.patch.yml` 的改动**没有版本记录**，只靠下列备份。

### 备份文件（可清理，但建议保留最近两个）

```
profile\cordis.patch.yml.bak-lazyflag-20261128-190126   43834 B  ← !!js 改造前
profile\cordis.patch.yml.bak-migrate-20261128-225720    44469 B  ← 块迁移前
profile\cordis.patch.yml.bak-bisect
profile\cordis.patch.yml.bak-lazyblock
profile\cordis.patch.yml.bak-residue-20261126-165010
profile\package.json.bak-bisect
profile\pnpm-workspace.yaml.bak-residue-20261126-165010
```

### 破坏性操作提示

- 手动编辑 `cordis.patch.yml` 时**不要动管理块**（`# >>> dsh-lazy-mount managed block` 之间），会被插件重写
- **不要**把懒加载包从 `package.json` 的 `bundles` 移除 —— 会立刻让它的设置页变只读
- **不要**把 `dsh-ops` / `dsh-mnemon` 设为懒加载 —— 前者会丢 `ops-ptc` preset，后者会 TypeError

### 待清理项

- `D:\项目\dsh工具\nul` —— 一个 Windows 字符设备残留（`crw-rw-rw-`），非普通文件，常规删除可能失败，无实际影响
- `D:\项目\dsh工具\.asar-extract\` —— 150 个文件，早前提取 asar 的产物
- `D:\项目\dsh工具\tmp\` —— 已在本次迁移中清空测试记录与脚本，`edge-probe-profile\` 等浏览器探测残留可一并删除

### 已知无益现象

- ~~重启前 Config inspector 会看到重复的 `mcp-connector` entry~~ —— 冷启动后已消失，确认无需处理

---

## 冷启动终验结论（2026-11-29）

### 懒加载确实生效

11-29 10:08 / 10:50 / 12:30 三次冷启动，7 个懒加载包 `preActive` **全部为 `false`**，`loaderAtApply` 显示 174～175 个行尚未激活。这是「启动那一刻它们真的没被加载」的硬证据。

### 但省不掉窗口时间

DSH 桌面壳的窗口显示顺序是：host 全部插件 apply 完 → host 发 `ready` → Electron 才 `window.show()`。所以懒加载只是把插件工作后移，**不可能让窗口更早出现**。

12:30 那次 49.45s 拆解：

| 段 | 耗时 | 内容 |
|---|---|---|
| 段1 | 4.39s | exe → host 起来 |
| 段2 | 6.01s | host 加载其余 ~174 个行 |
| 段3 | 5.80s | 7 个懒加载包唤醒 |
| 段4 | **33.26s** | 空白时段（见下） |

### 33 秒空白时段的真实原因

- 渲染进程直到窗口前 1 秒才创建 → 与插件加载无关
- 33 秒内全盘无写操作 → 不是磁盘 IO 抖动
- 各插件前端 `client.js` 合计 **10.8 MB**，其中 6 个（约 6.6 MB）**未压缩**：

  | 插件 | 体积 | 状态 |
  |---|---|---|
  | dsh-better-sidebar | 1.86 MB | 未压缩 |
  | dshmarket | 1.35 MB | 未压缩 |
  | dsh-workspace-explorer | 1.07 MB | 未压缩 |
  | dsh-connect-workbuddy | 972 KB | 未压缩 |
  | dsh-pet | 765 KB | 未压缩 |
  | dsh-connect-trae | 586 KB | 未压缩 |

**结论：冷启动慢的主因是渲染进程冷解析 10.8 MB 前端代码，与懒加载无关。** 热启动（有 V8 code cache / HTTP cache）只要 6.5～10 秒，冷启动（整机重启后首次）49～54 秒，同一配置下的差异全部来自缓存。

### 可做的优化（按性价比）

1. 卸载用不到的重型插件（dsh-pet / dsh-workspace-explorer / dsh-connect-trae）
2. 给 `D:\aitools\dsh`、`D:\tool\dpseek` 加 Windows Defender 排除项
3. 向 dsh-better-sidebar / dshmarket 作者反馈未压缩问题

---

## 迁移记录（2026-11-29）

源码与测试文件从 `D:\项目\dsh工具\` 迁入 `D:\项目\dsh工具\懒加载插件\`。

- 迁移方式：先断 junction → 复制 → **逐文件 SHA256 校验一致** → 删旧副本 → 建新 junction → 改 profile `package.json`
- 迁移后 `node --check` 通过，JSON 合法性通过，bundles 仍 21 个
- **迁移后尚未重启验证运行时**，首次重启需确认懒加载仍正常唤醒
- 新工作区初始无写权限（缺「改所有者」），已用诊断脚本修复；回滚脚本在 `D:\项目\dsh工具\.acl-reports\`

---

## 参考资料

- 关键结论出处：`src/lazy-mount/index.js` 中 `readRuntimeState()` 与 `writeLazyPatch()` 的注释块
- DSH 配置编辑链路：`@deepseek-ai/dsh-config-editor` 的 `entries()` / `edit()`
- 设置描述硬条件：`@deepseek-ai/dsh-settings` 的 `describe()`
- 懒加载行归属判定：`Entry.parent.tree.ctx.fiber.entry.id === 'include'`

---

*本会话期间未在文档中记录任何凭据；如需复现 bridge 请求，请自行从 `D:\aitools\dsh\home\.credentials.yaml` 的 `client-connection/browser-session` 派生 cookie（值已脱敏，不在本文档内）。*