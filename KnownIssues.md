# 已知问题与待办

本文件随仓库走 Git。Mnemon 那边只保留索引，不作为正文来源。

最后更新：2026-12-17（对应 1.5.8）

---

## 待办

（暂无未决项）

> 2026-12-08 清账：T2 已修复（「已修复 · B3」）；T1 已实测证伪并删掉绕过方案（「已修复 · B4」）。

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

### 1.3.4 ~ 1.5.8 已实现（2026-12-01 ~ 12-17）

| 版本 | 内容 |
|---|---|
| 1.3.3 | 白名单区分来源：`noLazyAuto` 记录「面板按钮加的」，插件卸载后自动清理；手动输入的永久保留 |
| 1.3.4 | **运行时改开关只写 `config.json`、绝不重写 patch**（避免热重载把插件当场卸载）；手动关闭同时清 `everLazyPackages`（避免重启又被 R1 恢复） |
| 1.4.0 | 面板版本检测：`GET /version` 直连 npm（10 分钟缓存、腾讯镜像回落），绕开市场目录滞后 |
| 1.5.0 | 开启前**静态体检** `analyzeLazyEligibility()`；统一闸门 `explainIneligible()`；内置包带 `builtin`/`builtinMode` 返回；默认白名单；启动清扫历史不合规项；修复 `parseInsertRows` 把 config 内嵌 id 算成 insert 行 |
| 1.5.1 ~ 1.5.4 | 面板警告配色多轮修复，最终为「注入样式表 + `!important`，只改琥珀色文字、无背景」；标题加 `UI x.y.z` 客户端构建标记 |
| 1.5.5 | 标题行右侧加「GitHub / 问题反馈」两个药丸按钮（内联 SVG 图标 + `currentColor`），链接 `target="_blank" rel="noreferrer"` 新标签页打开；版本标记 `UI 1.5.5` |
| 1.5.6 | 警告色删掉「注入样式表 + `!important`」的绕过方案，改回内联 `color` + `WebkitTextFillColor`（实测有效）；注入样式表只保留药丸按钮的 `:hover` / `:focus-visible`，id 改为 `dsh-lazy-mount-ui-style` |
| 1.5.7 | 适配 DSH 0.3.0-rc.2 的 `auth: 'required'` 路由准入：宿主已给 `peer` 就放行、不再自查，修好升级后整个面板 503 |
| 1.5.8 | 标题的 `UI` 构建标记改用 `UI_BUILD` 常量并同步版本号，新增 `tests/verify-ui-version-sync.mjs` 防止标记与包版本再次漂移 |

**统一闸门 `explainIneligible()`** 的判定顺序（`/state`、`/toggle`、启动清扫三处共用，
文案与判定逐字一致）：

| 顺序 | 闸门 | source | 引导动作 |
|---|---|---|---|
| 1 | 内置黑名单（官方包 / 本插件 / dshmarket / dsh-mnemon） | `builtin` | 无（硬约束） |
| 2 | 手写名单 `KNOWN_INCOMPATIBLE`（运行时坑，静态看不出来） | `known-incompatible` | 无（硬约束） |
| 3 | 用户白名单 `noLazyPackages` | `whitelist` | 移出白名单 |
| 4 | 静态体检 `analyzeLazyEligibility()` | `static` | 加入白名单 |

`severity` 决定面板配色：`info`（管理器自身 / 用户白名单 / 官方包）= 灰字；
`warn`（静态体检 / 手写名单 / `dsh-mnemon`）= 琥珀色警告。

**静态体检的 5 类拒绝**（只读文件、不跑插件代码、不联网）：

| code | 判定 |
|---|---|
| `self-inspecting-js` | bundle 的 `!!js` 读自身/祖先 disabled（`loader.entries()`、`entry.evaluate()`、`options.disabled`、`Symbol.for('cordis.entry')`、`__jsExpr`） |
| `multi-row-bundle` | 一个 bundle 插入多行 → 只能禁主行，兄弟行照跑、半启动 |
| `group-row` | 主行是 `group: true` |
| `row-already-disabled` | 主行自带 `disabled` |
| `no-bundle-patch` / `patch-unreadable` / `no-insert-row` / `package-unreadable` / `not-installed` | 文件层问题 |

> `process.platform === 'win32'` 这类平台判断的 `!!js` 是安全的，**不会**被误判成自省式。

实测结论（真实 profile）：`dsh-mnemon` → `self-inspecting-js`；`dsh-aurabot-qq`（7 行）、
`@michengai/dsh-codex-ui`（7 行）→ `multi-row-bundle`；其余 7 个常驻懒加载包全部放行。

---

## 已跳过

（暂无）

---

## 已修复

### B5 · 升级 DSH 0.3.0-rc.2 后面板整片 503（2026-12-15，`1.5.7`）

**现象**：面板标题显示「当前版本 ? · 无法检测最新版（HTTP 503）」，插件列表空白
（「插件 (0)」「没有插件」），正文一块红字 `HTTP 503`。**懒加载功能本身正常** ——
启动日志 `lazyCount=6`、逐包 `ok:true`，`apply-<日期>.log` 每次启动都有记录。

**根因**：DSH `0.2.2-rc.2` 起 `webServer.register()` 新增 `auth` 字段，**默认 `required`**
（升级指南 `v0.2.2-rc.2/connection-page-peer`）。宿主在路由分发前完成准入，把结论以
第三个参数 `peer` 交给 handler。本插件此前既没声明 `auth`，又在 handler 里自己再调一次
`connection.admit()` —— 那条路径拿不到宿主已验证的凭据，一律判失败关闭 → 稳定 503。

**为什么升级前没事**：老宿主（`0.2.2-rc.5`）的路由默认不强制认证，`admit()` 那条自查
路径还能拿到结论；新宿主改成先由宿主自己判、并把结果交给 handler，插件的自查就变成了
多余且必然失败的一步。

**修法**（三处，见 `1.5.7` CHANGELOG）：

1. 注册时显式写 `auth: 'required'`；
2. handler 收到 `peer` 就放行、**不再自查**；`peer` 缺失（老宿主）才回落 `connectionRejection()`；
3. `lookupConnection()` 拆出来，逐层单独兜异常。

**第 3 条单独说明**：原代码
`connection = sctx?.get?.('connection') ?? ctx?.get?.('connection') ?? ctx?.connection`
被一个 `catch` 包住。而 `ctx.connection` 在**没声明 `inject` 的插件里会抛**
`cannot get property "connection" without inject`（用 `app.asar` 里真实 cordis 验证），
这个异常会把前面 `get()` 的成功结果一起吞掉，直接 `return 503`。这是第二个独立的 503 成因。

**教训**：

- 第三方插件不要假设 `webServer.register()` 的 `auth` 默认值不变 —— 显式写出来。
- 宿主已经做过的事（准入）不要在 handler 里重做一遍，重做必然拿不到同样的凭据。
- `a ?? b ?? c` 混着可能抛异常的属性访问时，不要用一个 `catch` 包整条表达式。

**调试入口**：面板只显示 `admission unavailable`，分不清是「没有 connection 服务」还是
「宿主没给 Peer」。现在该路径会往 `DSH_HOME\.dsh-lazy-mount\debug.log` 写
`connectionRejection: connection service unavailable -> 503`（需 `LAZY_MOUNT_DEBUG=1`）。

**验证**：`tests/verify-route-admission.mjs` 扩到 9 场景 17 断言，其中
「宿主已给 Peer 时 `admit()` 调用次数必须为 0」是防回归的核心断言。全部 17 个测试通过。

> 顺带澄清：升级后 curl 打 `/api/dsh-lazy-mount/state` 得到 `401 unauthorized` 是**正常的** ——
> 那是宿主鉴权层在路由分发前就拦了（没有 cookie），不代表插件有问题，也不能用它证明面板已修好。
> 真正的验证只能看浏览器里的面板。

### B4 · 警告色「内联 color 不生效」——实测证伪，绕过方案已删除（2026-12-08，`1.5.6`）

**现象**（2026-12-07 记录）：面板「不支持懒加载」那行用内联 `color` / `WebkitTextFillColor` 上色，
在用户主题下始终白字；同为内联的 `opacity`、`fontSize` 却生效。

**取证**（四个面全扫，脚本写在 `tmp/` 且已删）：

| 扫描面 | 范围 | 结果 |
|---|---|---|
| `app.asar` 全量字节 | 209 MB | `text-fill-color` 命中 12 处，全是密码掩码组件与 CSS 属性名清单 |
| `app.asar` 内 CSS | 233 个 `*.module.css` + `dsh-web-frontend/dist/assets/*.css` | `color: !important` 仅 4 条（`#copy-message`、`._sweep_*`、markdown `pre`、xterm 光标），均不可能命中面板 div |
| profile 第三方插件 | 24 个 CSS + 4425 个 JS（含 CSS-in-JS） | 颜色 `!important` 仅 1 条（场景无关）；`*` 级颜色规则只有 `[data-dsh-glass-float] [role="tooltip"] *` |
| 皮肤中心 | `skin-center-active.json` | `active: null`，无注入 |

**实测**：1.5.6 删掉注入的 `.dlm-warn`，警告行改回纯内联
`{ color:#d97706, WebkitTextFillColor:#d97706, opacity:1 }`，用户刷新后警告行正常显示琥珀色。
→ 内联样式一直有效，2026-12-07 的「有更强规则覆盖」判断是错的，多半是当时改的节点与真正渲染的
eligibility 提示 div 不一致。

**现状**：面板仍保留一段注入样式表（id 改为 `dsh-lazy-mount-ui-style`），但只承载药丸按钮的
`:hover` / `:focus-visible` —— 伪类写不进内联样式，这一段是必要的，不是绕过。

**若以后再出现白字**，按此顺序查：① 确认改的是 eligibility 提示 div 而不是 `pkgMeta`；
② 看标题 `UI x.y.z` 标记是否已变；③ DevTools 选中该行看 Computed 的 `color` 与 matched rules。

### B3 · `MEMORY.md` 过期条目（2026-12-08 修复）

两条已直接更正：`tests/verify-*.mjs`「8 个」→ **17 个**；发布身份「npm 当前 1.3.3」→ **1.5.5**
（2026-12-07 发布）。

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
| 5 | 沙箱里 `tasklist` 返回空 | 改用 `pwsh -NoProfile -Command "Get-Process \| Where-Object {...}"` |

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
- **不要从市场更新本插件** —— 会用实体目录替换 junction，本地 `link` 开发失效
- **不要在仓库根加 `package.json`** —— 市场条目按 monorepo 子包引用 `src/`，加了会改变语义
- 面板里改开关**不会立即生效**，需重启 DSH（当前进程不重载插件，见 1.3.4 改动）

---

## 环境备忘

| 项 | 值 |
|---|---|
| 插件源码 | `D:\项目\dsh工具\dsh-lazy-mount\src` |
| profile | `D:\aitools\dsh\home\profiles\desktop` |
| 挂载方式 | junction `node_modules\dsh-lazy-mount` → 源码 `src` 目录 |
| 当前版本 | `1.5.8`（2026-12-17；npm latest 见 `https://registry.npmjs.org/dsh-lazy-mount/latest`） |
| 自动化测试 | `tests/verify-*.mjs`，共 **18 个** |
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
| `noLazyAuto` | `[]` | 白名单**来源标记**：在此表里的名字视为「面板按钮加的」，插件卸载后自动清理；不在其中的视为「手动输入」，永久保留 |

> `excludedPackages` 已在 1.3.0 移除（「排除」功能整体下线，只保留白名单）。旧配置里的该字段
> 会在下次写盘时被自动丢弃，无需手动清理。

### 白名单机制

三层来源叠加，判定顺序见上文「统一闸门」：

1. **内置黑名单**（改代码才能变）：`@deepseek-ai/*`、`dsh-lazy-mount`、`dshmarket`、`dsh-mnemon`
2. **手写名单** `KNOWN_INCOMPATIBLE`（改代码才能变）：静态分析看不出的运行时坑
3. **用户白名单** `noLazyPackages`（面板可维护）+ `noLazyAuto` 记录来源

**默认白名单**：`dsh-lazy-mount` 与 `dshmarket` 启动时自动补进 `noLazyPackages`（auto 来源），
因为关掉它们就没人管懒加载 / 没人管插件。只补确实装着的包（`@local/dsh-lazy-mount` 是旧包名，不写）。

**目前已知不能懒加载的插件**：

| 插件 | 原因 | 来源 |
|---|---|---|
| `dsh-whale-widget` | 靠 apply 时注册前端注入行；延后即无法进入宿主注入表，Host 端明明 ACTIVE 但挂件不显示 | 手写名单 |
| `dsh-mnemon` | bundle 的 `!!js` 读主行 disabled 状态，外部禁用会让表达式求值崩溃 | 内置 + 体检 |
| `dsh-aurabot-qq` | 一个 bundle 插入 7 行（1 宿主 + 6 preset），只能禁主行 → 侧栏面板不出现 | 体检 |
| `@michengai/dsh-codex-ui` | 同上，7 行；且主行会读 `cordis.patch.yml` 判断子插件是否禁用，只禁主行会让它误判 | 体检 |

**内置包在面板上的形态**：`@deepseek-ai/*` 不展示；`dsh-lazy-mount` / `dshmarket` 展示但无开关；
`dsh-mnemon` 展示、开关为锁死的「关」（`locked-off`）。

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

---

## 发布与市场上架要点

### npm 发布

```powershell
cd D:\项目\dsh工具\dsh-lazy-mount
# 1) 改 src/package.json 版本 → 2) 更新 CHANGELOG / README
git add -A; git commit -m "类型：描述"      # 提交信息一律中文
git tag -a vX.Y.Z -m "..."
git push; git push origin vX.Y.Z           # tag 要单独 push
cd src; npm publish                        # 凭据在 %USERPROFILE%\.npmrc
```

- 账号开了 2FA：必须用 **Granular token** 并勾选 `Bypass two-factor authentication (2FA)`，权限 `Read and write (publish and stage)`
- `npm publish` 成功后 registry 可能先只有 `0.0.0-stage` 或仍是旧版本，约 **40～120 秒**才切到新版本；
  `npm view` 有缓存，验证请直接查 `https://registry.npmjs.org/dsh-lazy-mount/latest`
- **不要因为「看起来没生效」重复发布**

### 市场条目（awesome-dsh-plugin）

- 仓库根**刻意没有** `package.json`，npm 包本体在 `src/`。市场条目必须按 **monorepo 子包**形式：
  `url` 指到 `/tree/main/src`、`name` 用 `owner/repo#src`、文件名 `owner__repo--src.yml`
- PR 的 base 必须是**上游仓库**（不是自己的 fork）；最稳用
  `https://github.com/OWNER/UPSTREAM/compare/main...ME:UPSTREAM:BRANCH`
- 市场 gate 是**快照**，不会自动刷新；若只剩「时间类」检查卡住，推一个**空提交**触发重跑
- **市场目录是每日构建的快照**（上游 `build-site.yml` 的 cron，约北京时间 10:30 起跑，全程数小时），
  因此市场页显示的版本号会滞后约一天。这属于上游节奏，本地无法解决 —— 面板的「版本检测」
  就是为绕开它而加的（直连 npm）

### 版本号跳号说明（2026-12-07）

npm 上此前的 latest 是 **1.4.0**；1.5.0～1.5.3 当时只 commit、未发布，因此直接发了 **1.5.4**。
2026-12-07 发了 **1.5.5**（面板标题行的 GitHub / 问题反馈入口）。
仓库里 `v1.4.0` 与 `v1.5.4` 之间没有 tag，`v1.5.5` 也未打。

2026-12-08 发了 **1.5.6**（警告色改回内联样式）。
2026-12-15 发了 **1.5.7**（修复 DSH 0.3.0-rc.2 升级后面板整片 503）。

### 为什么不加 `engines.dsh` 门槛

市场维护者曾建议「或用 `engines.dsh >= 0.2.3` 限制加载」。**不采用**：

- 当前 DSH 最新可用的就是 `0.2.2-rc.5`，并不存在 0.2.3；加了会把当前最新版（含本机）挡在门外
- 准入校验已用「版本无关」方式实现：优先 `connection.admit()`，老版本回退
  `connection.requestRejection()`，两者都没有就 **503 失败关闭**。功能上不需要版本门槛

> 2026-12-15 补充：DSH 已发布 `0.3.0-rc.2`，上面「最新可用就是 0.2.2-rc.5」的说法已过期。
> 但「不加 `engines.dsh` 门槛」的结论**仍然成立** —— 1.5.7 已按新版 `auth`/`peer` 契约适配，
> 同时保留老宿主的回落路径，一个包同时覆盖新旧宿主，比卡版本区间更实用。
