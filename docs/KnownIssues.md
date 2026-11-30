# 已知问题与待办

本文件随仓库走 Git。Mnemon 那边只保留索引，不作为正文来源。

最后更新：2026-11-29

---

## 已实现

### R1 · 市场上已关闭的插件不再出现在懒加载面板（2026-11-29 实现）

**规则**：

| 插件市场 | 懒加载历史 | 结果 |
|---|---|---|
| 关闭 | 任意 | 面板不显示，从 `lazyPackages` 移除，不写 disabled 行 |
| 开启 | 曾配置过 | 自动恢复到懒加载 |
| 开启 | 从未配置过 | 不介入，正常加载 |

**实现要点**：

- 新增 `everLazyPackages`：记录用户确实配置过懒加载的包，即使后来在市场关闭也不清除。市场重新开启时靠它恢复。
- 删除原「强制把懒加载包加回 bundles」的逻辑（那会让人感觉「关不掉」）。
- `/state` 只列出 bundles 里的插件，市场关闭的不再补录显示。
- 用户在面板主动开户时仍会写回 bundles（那是明确要启用，与「市场关闭」不同）。

测试：`tests/verify-r1-market.mjs`，四个场景共 10 项断言。

---

## 已跳过

### B2 · `/api/dsh-lazy-mount/state` 返回 401（用户确认跳过）

鉴权发生在路由匹配之前（对照组 `/api/nonexistent-xyz` 同样 401），无法用 curl 自检。用户判断此问题不影响实际使用，不再排查。需要看状态时读 `.dsh-lazy-mount/` 下的文件即可。

---

## 已修复

### B1 · 插件完全不生效（2026-11-29 修复，`a4ecc6a`）

**现象**：重启后懒加载毫无反应，当日 jsonl 无新增记录，`apply.log` 也不生成。

**根因**：包名从 `@local/dsh-lazy-mount` 改为 `dsh-lazy-mount` 时改了 4 处，漏了第 5 处 —— **插件包自己的 bundle patch** `src/cordis.patch.yml`（当时路径为 `src/lazy-mount/`）：

```yaml
- insert:
    - id: lazy-mount
      name: '@local/dsh-lazy-mount'   # ← 指向已不存在的包名
```

loader 按 `name` 找不到包 → 插入行无法实例化 → 插件从未激活 → `apply()` 从未执行。

**教训**：改包名必须全仓搜索旧名，包含各个 `cordis.patch.yml`。判断「插件是否运行」第一动作看 `apply.log`，不要推断加载顺序。

#### 已否决的错误结论（勿再采用）

曾判断为「bundles 顺序问题 —— 插件排在目标包之后所以管不到」，并据此把它移到 bundles 索引 2。

**已被证伪**：12:50 那次完全成功，当时插件位于索引 16（很靠后），7 个包仍全部 `preActive=false`。Cordis loader 并行加载，顺序不是决定因素。

### 历史已修复问题（2026-11-28 及之前）

这些坑已经修好，但结论对后续改代码仍然重要。

| # | 现象 | 结论 |
|---|---|---|
| 1 | `apply()` 里拿不到 profile 目录，懒加载永不执行 | `resolveProfileDir()` 改为 4 层 fallback：`DSH_PROFILE_DIR` → loader entry 的 `config.path` → `process.cwd()` 的 package.json → `DSH_HOME/profiles/desktop` |
| 2 | 用 `loader.create()` 热挂载后，侧边栏图标消失 | `name` 必须传**真实包名**（不能是 `cordis:include`），否则 `clientModules` 服务扫不到 `dsh.client`，前端 bundle 无法提供 |
| 3 | `/plugins/<pkg>/assets/icon.svg` 全部 404 | 多数插件 `exports` 只声明 `./icon`，不导出 `./assets/*`。改为 Host 端把图标读成 `data:<mime>;base64,...` 内联返回（限 ≤256KB） |
| 4 | 禁用 mnemon 导致 `TypeError: Cannot read properties of undefined (reading 'map')` | mnemon 的 `cordis.patch.yml` 用 `!!js` 表达式读自身 disabled 状态，禁用主行会让表达式炸。已把 `dsh-mnemon` 加入 `UNMANAGEABLE_NAMES`；同时修掉「一次禁用 bundle 全部子行」的过度禁用 |
| 5 | 禁用 `dsh-ops` 后报 `Unknown agent preset: ops-ptc` | 该插件提供 `ops-ptc` preset。**注**：用户已于 2026-11-29 自行卸载 `dsh-ops`，此条仅作背景 |
| 6 | 沙箱里 `tasklist` 返回空 | 改用 `pwsh -NoProfile -Command "Get-Process \| Where-Object {...}"` |

---

## 关键设计约束（改代码前必读）

1. **懒加载行必须在 `include` 子树里**。只有 `parent.tree.ctx.fiber.entry.id === 'include'` 的行，才会被 `configEditor.entries()` 认作 profile 可配置行。用 `loader.create()` 新建的行落在 loader 根树，不算数 → 设置页变只读。

2. **管理块必须放在 `cordis.patch.yml` 文件头部**。`configEditor.edit()` 用 `findLastIndex` 找同 id 同 name 的行写 `config`；块若在末尾，用户配置会被写进块内，下次重写块时丢失。

3. **`disabled` 表达式必须走 `globalThis` 且带 `typeof` 保护**。裸标识符会抛 `ReferenceError`，Cordis 把表达式抛错当作 `disabled` —— 结果对但污染日志。

4. **bundles 与 patch disabled 分工不同**：bundles 决定「插件市场/设置页认为是否启用」，patch 决定「启动时是否加载」。懒加载包**必须留在 bundles 里**，否则设置页立刻只读。

---

## 启动耗时结论（2026-11-29 实测）

### 懒加载确实生效

多次冷启动验证，7 个懒加载包 `preActive` **全部为 `false`**，`loaderAtApply` 显示 174～175 个行尚未激活 —— 这是「启动那一刻它们真的没被加载」的硬证据。

### 但省不掉窗口时间

DSH 桌面壳的显示顺序是：host 全部插件 apply 完 → host 发 `ready` → Electron 才 `window.show()`。**所以懒加载只是把插件工作后移，不可能让窗口更早出现。**

一次 49.45s 冷启动的拆解：

| 段 | 耗时 | 内容 |
|---|---|---|
| 段1 | 4.39s | exe → host 起来 |
| 段2 | 6.01s | host 加载其余约 174 个行 |
| 段3 | 5.80s | 7 个懒加载包唤醒 |
| 段4 | **33.26s** | 空白时段（见下） |

### 33 秒空白时段的原因

- 渲染进程直到窗口前 1 秒才创建 → 与插件加载无关
- 33 秒内全盘无写操作 → 不是磁盘 IO
- 各插件前端 `client.js` 合计 **10.8 MB**，其中 6 个（约 6.6 MB）**未压缩**：dsh-better-sidebar 1.86MB、dshmarket 1.35MB、dsh-workspace-explorer 1.07MB、dsh-connect-workbuddy 972KB、dsh-pet 765KB、dsh-connect-trae 586KB

**结论：冷启动慢的主因是渲染进程冷解析 10.8 MB 前端代码，与懒加载无关。** 热启动（有 V8 code cache）6.5～10 秒，冷启动 49～54 秒，差异全部来自缓存。

### 可做的优化（按性价比）

1. 卸载用不到的重型插件（dsh-pet / dsh-workspace-explorer / dsh-connect-trae）
2. 给 `D:\aitools\dsh`、`D:\tool\dpseek` 加 Windows Defender 排除项
3. 向 dsh-better-sidebar / dshmarket 作者反馈未压缩问题

---

## 破坏性操作提示

- 手动编辑 `cordis.patch.yml` 时**不要动管理块**（`# >>> dsh-lazy-mount managed block` 之间），会被插件重写
- **不要**把懒加载包从 `package.json` 的 `bundles` 移除 —— 会立刻让它的设置页变只读
- **不要**把 `dsh-mnemon` 设为懒加载 —— 会 TypeError

---

## 环境备忘

| 项 | 值 |
|---|---|
| 插件源码 | `D:\项目\dsh工具\dsh-lazy-mount\src` |
| profile | `D:\aitools\dsh\home\profiles\desktop` |
| 挂载方式 | junction `node_modules\dsh-lazy-mount` → 源码 `src` 目录 |
| 状态文件 | `.dsh-lazy-mount/config.json` |
| 启动结果日志 | `.dsh-lazy-mount/logs/<日期>.jsonl` |
| apply 痕迹 | `.dsh-lazy-mount/logs/apply-<日期>.log` |
| 调试日志 | 设 `LAZY_MOUNT_DEBUG=1`，输出到 `DSH_HOME\.dsh-lazy-mount\debug.log` |

> 注意：调试开关是 `LAZY_MOUNT_DEBUG`，不是 `DSH_LAZY_MOUNT_DEBUG`（已改名且不兼容旧名）。

### 日志配置项

`.dsh-lazy-mount/config.json` 里可配：

| 字段 | 默认 | 说明 |
|---|---|---|
| `logEnabled` | `true` | 总开关。关掉后**不写任何日志**（启动日志与 apply 痕迹都不写），也不再执行清理 |
| `applyTraceEnabled` | `true` | 单独控制 `apply-<日期>.log`（排查「插件到底有没有运行」时才需要） |
| `logRetainDays` | `7` | 保留天数。`<日期>.jsonl` 与 `apply-<日期>.log` 都按此清理 |
| `everLazyPackages` | `[]` | 用户曾配置为懒加载的包（市场关闭时不清除）。市场重新开启时靠它自动恢复，勿手动清空 |
| `noLazyPackages` | `[]` | **用户白名单**：已知不能懒加载的包，与内置名单叠加生效。可在面板点「禁止懒加载」维护 |

> `excludedPackages` 已在 1.3.0 移除（「排除」功能整体下线，只保留白名单）。旧配置里的该字段
> 会在下次写盘时被自动丢弃，无需手动清理。

### 白名单机制

内置名单（改代码才能变）：`@deepseek-ai/*`、`dsh-lazy-mount`、`dshmarket`、`dsh-mnemon`。

用户白名单 `noLazyPackages`（面板可维护）用于记录「试过、不行」的结论，无需改代码。

**目前已知**：

| 插件 | 原因 |
|---|---|
| `dsh-whale-widget` | 靠 apply 时注册前端注入行；延后即无法进入宿主注入表，Host 端明明 ACTIVE 但挂件不显示 |

#### 为什么这类插件不能懒加载

DSH 桌面端的前端注入表是**宿主启动时一次性收集**的，之后没有任何刷新路径。
懒加载把 `apply()` 推迟约 5 秒，等插件去注册注入行时宿主早已收集完毕 —— 这次注入被彻底忽略。
插件自己在源码里也记了这个坑（issue #152/#153/#154），最终解法就是「apply 立刻执行、第一件事注册注入行」，
而懒加载恰好违背这个前提。

日志均为**按天分文件**，放在 `.dsh-lazy-mount/logs/` 下：

```
logs\
├── 2026-11-29.jsonl          启动结果（每次唤醒写一条）
└── apply-2026-11-29.log      每次 apply 一行（证明插件被调用过）
```

启动时还会自动清理早期版本遗留的 `lazy-<包名>.yml`（2026-11-28 试过的「每插件一份 patch」方案的产物，已无代码读取）。
