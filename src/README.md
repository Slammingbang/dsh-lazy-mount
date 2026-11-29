# dsh-lazy-mount

DSH 插件懒加载管理器 —— 把重型插件的加载推迟到窗口可用之后，并提供一个面板来选择延迟哪些插件。

> Defer heavy plugin activation until after the window is usable, with a settings page to pick which plugins.

> 源码与完整文档：<https://github.com/Slammingbang/dsh-lazy-mount>

---

## 它解决什么

DSH 启动时会把 profile 里所有 bundle 的插件依次 `apply`。某些插件（MCP 连接器、搜索、上下文缓存等）在 `apply` 里做重活：拉子进程、读大文件、建缓存索引。这些工作会把启动拖长。

`dsh-lazy-mount` 让你指定一组插件，让它们**不在启动时加载**，而是等窗口起来之后再唤醒。

## 它不解决什么

**先说清楚，避免误解。**

DSH 桌面壳的显示顺序是：

```
host 启动 → 所有插件 apply 完成 → host 发 ready → Electron 才 window.show()
```

也就是说，**窗口一定晚于全部插件加载完成**。所以本插件能把插件工作移出「启动期中间」，但**不能保证窗口更早出现**。

实测数据（本机，21 个 bundle / 7 个懒加载包）：

| 场景 | 窗口可见 |
|---|---|
| 热启动（有缓存） | 6.5 s |
| 冷启动（整机重启后首次） | 49.45 s |
| 同配置冷启动时，7 个懒加载包耗时合计 | 5.80 s |

冷启动那 49 秒里，真正的大头是**渲染进程冷解析 10.8 MB 前端代码**（33 秒），与插件加载无关。

**所以：本插件对启动时间的收益取决于你的机器和插件组合。** 如果你期望的是「装了就快一倍」，那不是它。

## 什么时候值得用

- 你有一两个明显拖慢启动的重型插件，且它们的**功能不急着在窗口出现时就用**
- 你能接受「开机后约 5 秒内某些面板/能力还没就绪」
- 你想有个统一的地方管理这些插件的加载顺序和状态

## 安装

```bash
dsh plugin install dsh-lazy-mount
```

或从源码：

```bash
git clone https://github.com/Slammingbang/dsh-lazy-mount.git
# 在 profile 的 node_modules 里建链接，或用 dsh plugin install 指向本地路径
```

装好后在 **设置 → 懒加载** 打开面板，勾选要延迟的插件即可。

## 配置

面板里的选项会写进 profile 的 `.dsh-lazy-mount/config.json`：

```json
{
  "version": 1,
  "lazyPackages": ["dsh-mcp-connector", "dsh-free-search"],
  "excludedPackages": [],
  "delayMs": 5000,
  "timeoutMs": 30000,
  "logRetainDays": 7
}
```

| 字段 | 说明 |
|---|---|
| `lazyPackages` | 要延迟加载的包名 |
| `excludedPackages` | 面板里隐藏、不参与管理的包 |
| `delayMs` | 启动后多久开始唤醒（默认 5000） |
| `timeoutMs` | 单个包唤醒超时（默认 30000） |
| `logRetainDays` | 启动日志保留天数 |

也可以写在 `cordis.patch.yml` 里（优先级高于 config.json 的对应字段）。

## 工作原理（给想看代码的人）

关键在**不能新建 loader 行**。

DSH 的 `configEditor.entries()` 只认 `parent.tree.ctx.fiber.entry.id === 'include'` 的行。若用 `loader.create()` 新建行，它会落在 loader 根树里，不算「profile 可配置行」→ 该插件的设置页拿到空命名空间 → **整页只读**。

所以本插件的做法是：**让 profile 原本那一行从禁用态启动**。

```yaml
# 写进 cordis.patch.yml 的管理块
- id: web-search-free
  name: 'dsh-free-search'
  disabled: !!js '!(typeof globalThis !== "undefined" && globalThis.__DSH_LAZY_MOUNT__ && globalThis.__DSH_LAZY_MOUNT__["web-search-free"] === true)'
```

冷启动时标记不存在 → 表达式为 `true` → 不加载。
到点唤醒时置 `globalThis.__DSH_LAZY_MOUNT__[id] = true` → 表达式转 `false` → 调 `entry.refresh()` 走正常激活路径 → 行仍是 profile 那一行，设置页可编辑。

### 三个容易踩的坑

1. **管理块必须放在 `cordis.patch.yml` 最前面。** `configEditor.edit()` 用 `findLastIndex` 找同 id 同 name 的行写 `config`；块若在末尾，用户配置会被写进块内，下次重写块就丢了。

2. **`disabled` 表达式必须走 `globalThis` 且带 `typeof` 保护。** 裸标识符会抛 `ReferenceError`，而 Cordis 把表达式抛错当作 `disabled` —— 结果对但污染日志。

3. **bundles 与 patch disabled 分工不同。** bundles 决定「插件市场/设置页认为是否启用」，patch 决定「启动时是否加载」。懒加载包**必须留在 bundles 里**，否则设置页立刻只读。

## 日志与排查

插件会往 profile 下写两份日志，用途不同。

### 1. `apply.log` —— 永远记录，无需任何开关

路径：`<profile>/.dsh-lazy-mount/apply.log`

每次 `apply()` 被调用就追加一行，**不受任何调试开关控制**。排查「插件到底跑了没」时先看它：

```json
{"at":1770000000000,"pid":12345,"uptimeMs":1530,"profileDir":"D:\\aitools\\dsh\\home\\profiles\\desktop","loader":{"total":230,"active":55,"pending":175}}
```

| 现象 | 说明 |
|---|---|
| 文件没有新增行 | `apply()` 根本没被调用 —— 检查 `package.json` 的 bundles 是否包含本插件、junction 是否有效、插件是否被禁用 |
| 有行，但 `profileDir` 为 `null` | `apply()` 跑了，但 profile 目录解析失败，提前退出 |
| `profileDir` 正常 | 插件正常启动，问题在后续的唤醒环节 |

`loader` 字段是当时的加载行快照：`pending` 越大，说明还有越多插件没加载完。

### 2. `logs/<日期>.jsonl` —— 启动结果

路径：`<profile>/.dsh-lazy-mount/logs/<日期>.jsonl`

每次延迟挂载完成后追加一条，含真实加载耗时与状态：

| 字段 | 含义 |
|---|---|
| `hostUptimeMsAtApply` | 插件 apply 时 host 已运行多久 |
| `hostUptimeMsAtWakeDone` | 全部唤醒完成时 host 已运行多久 |
| `hostPid` | 本次 host 进程号（区分冷启动与热重载） |
| `loaderAtApply` / `loaderAtWakeDone` | `{total, active, pending}` 加载行快照 |
| 每包 `preActive` | 唤醒前是否已有实例。`false` = 确实延迟了；`true` = 热重载/重复唤醒 |
| 每包 `ms` | 该包唤醒耗时。个位数 ms 通常意味着走的是「已加载」快路径 |

### 3. `debug.log` —— 可选，需要手动开启

路径：`DSH_HOME/.dsh-lazy-mount/debug.log`

记录挂载阶段的细节过程，**默认完全静默**。需要时把环境变量 `LAZY_MOUNT_DEBUG` 设为 `1` 再启动 DSH：

```powershell
# Windows PowerShell
$env:LAZY_MOUNT_DEBUG = "1"
```

```bash
# macOS / Linux
export LAZY_MOUNT_DEBUG=1
```

| 项 | 说明 |
|---|---|
| 变量名 | `LAZY_MOUNT_DEBUG`（**不是** `DSH_LAZY_MOUNT_DEBUG`） |
| 取值 | `1` 开启，其他或不设 = 关闭 |
| 归属 | 本插件自己的开关，与 DSH 官方环境变量无关 |
| 生效时机 | 需要在启动 DSH 之前设置 |

> 一般排查不需要开它。先看 `apply.log` 和当日 jsonl，多数问题已经能定位。


## 不能懒加载的插件

| 包 | 原因 |
|---|---|
| `@deepseek-ai/*` | DSH 官方核心包，启动必需 |
| `dsh-lazy-mount`（本插件） | 否则无法管理自己 |
| `dshmarket` | 插件管理器，关掉就没法管理插件 |
| `dsh-mnemon` | 它的 bundle 用 JS 表达式读主行 disabled 状态，外部禁用会崩溃 |

如果你发现别的插件也不兼容，欢迎开 issue 告诉我们。

## 已知限制

- 唤醒是**串行**的，一个包 30 秒超时会阻塞后面的包
- 唤醒时机是固定延迟（`delayMs`），不是「等其他行全部就绪」
- 本插件只做延迟，不做「永久禁用」—— 永久禁用请走插件市场开关（但那样设置页会变只读）

## License

MIT
