# dsh-lazy-mount

为 [DeepSeek Harness](https://github.com/deepseek-ai)（dsh）准备的**插件懒加载管理器**：把重型插件的加载推迟到窗口可用之后，并在设置面板里选择延迟哪些插件。面板另外提供**白名单**、**能否懒加载的自动体检**，以及**直连 npm 的版本检测**（不受市场目录滞后影响）。

> Defer heavy plugin activation until after the window is usable, with a settings page to pick which plugins.

---

## 先说清楚它能做什么、不能做什么

**能做到**：让指定的几个插件不在启动时加载，改为启动约 5 秒后唤醒。它们的功能不会丢，只是晚几秒就绪。

**不能做到**：让窗口更早出现。

原因是 dsh 桌面壳的显示顺序固定：

```
host 启动 → 全部插件 apply 完成 → host 发 ready → Electron 才 window.show()
```

窗口一定晚于所有插件加载完毕。所以本插件能把插件工作挪出启动期中间段，但**无法改变窗口出现的时刻**。

实测数据（21 个 bundle、7 个懒加载包）：

| 场景 | 窗口可见 |
|---|---|
| 热启动（系统有缓存） | 6.5 ~ 10 s |
| 冷启动（整机重启后首次） | 49 ~ 54 s |
| 冷启动中，7 个懒加载包合计耗时 | 5.8 s |

冷启动那 49 秒里，大头是**渲染进程冷解析约 10.8 MB 前端代码**（33 秒），与本插件无关。

**结论**：收益取决于你的机器和插件组合。如果期望“装了快一倍”，那不是它。

## 适合什么场景

- 有一两个明显拖慢启动的重型插件，且它们**不需要在窗口出来的瞬间就可用**
- 能接受开机后约 5 秒内部分面板/能力尚未就绪
- 想有个统一的地方管理这些插件的加载

## 面板能做什么

打开 **设置 → 懒加载**，两个页签：

| 页签 | 内容 |
|---|---|
| **插件** | 逐个开关「是否懒加载」。不支持懒加载的行开关直接置灰并给出原因 |
| **白名单** | 被标记为「不能懒加载」的包。可解除，也可手动输入包名加入（支持 `@scope/name`，已卸载的包也能记） |

面板顶部的几项：

- **仓库与反馈入口**：标题行右侧两个药丸按钮，「GitHub」打开仓库、「问题反馈」打开 issues，
  都在浏览器新标签页打开，不打断当前设置页。
- **开启前体检**：点开关时先静态分析该插件的 bundle patch，判断「外部禁用主行」会不会
  把它弄坏；不通过就**拒绝打开、不写任何配置**，并提示加入白名单。
- **状态条**：直接查 npm registry 报「当前 / 最新」版本（10 分钟缓存），点「检测更新」强制重查。
  市场目录是每日构建的快照，会滞后一天左右，用这个看才是实情。
- **启动日志**：按天记录每包真实唤醒耗时与成功与否。

### 什么时候生效

**在当前这次启动内改开关，只写配置、不重载插件；下次启动 DSH 才真正生效。**

这样做是为了避免「改了开关，插件当场被卸载、侧栏入口消失，只能重启救回来」。
所以改完看到提示「将在下次启动 DSH 时生效」是正常行为。

## 安装

```bash
dsh plugin install dsh-lazy-mount
```

市场页给出的等价写法（`--profile` 换成你自己的 profile 名，桌面版通常是 `desktop`）：

```bash
dsh plugin --profile desktop add dsh-lazy-mount
```

或从源码：

```bash
git clone https://github.com/Slammingbang/dsh-lazy-mount.git
```

装好后打开 **设置 → 懒加载**，勾选要延迟的插件。

## 仓库结构

```
dsh-lazy-mount/
├── src/          插件本体（Host 端 index.js、前端 client.js、locale、图标）
├── KnownIssues.md 已知问题与待办（设计约束、踩坑结论、发布要点）
├── docs/         本地文档（交接记录等，**不入库**）
├── tests/        17 个验证脚本（node tests/verify-*.mjs）
└── backups/      本地备份（不入库）
```

## DSH 版本兼容

同一个包同时适配新旧宿主，不需要卡版本区间：

| 宿主 | 路由准入 | 本插件的行为 |
|---|---|---|
| `0.2.2-rc.2` 及以后 | 宿主按 `auth` 在分发前完成准入，把 `peer` 交给 handler | 显式声明 `auth: 'required'`；收到 `peer` 即放行，**不再自查** |
| `0.2.2-rc.2` 之前 | 宿主不强制，路由默认公开 | `peer` 为空，回落到 `connection.admit()` / `requestRejection()` 自查 |

两者都拿不到时按 **503 失败关闭**——校验不可用时宁可让面板报错，也不把写接口暴露出去。

> 1.5.7 修复的正是这张表的第三行：升级到 `0.3.0-rc.2` 后面板整片 503，
> 因为插件在宿主已经准入之后又自查了一遍，而那条路径拿不到宿主已验证的凭据。

## 工作原理（给想看代码的人）

关键在于**不能新建 loader 行**。

dsh 的 `configEditor.entries()` 只认 `parent.tree.ctx.fiber.entry.id === 'include'` 的行。用 `loader.create()` 新建的行会落在 loader 根树，不算“profile 可配置行” → 该插件设置页拿到空命名空间 → **整页只读**。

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

1. **管理块必须放在 `cordis.patch.yml` 最前面。** `configEditor.edit()` 用 `findLastIndex` 找同 id 同 name 的行写 `config`；块在末尾的话，用户配置会被写进块内，下次重写块就丢了。

2. **`disabled` 表达式必须走 `globalThis` 且带 `typeof` 保护。** 裸标识符会抛 `ReferenceError`，而 Cordis 把表达式抛错当作 `disabled` —— 结果对但污染日志。

3. **bundles 与 patch disabled 分工不同。** bundles 决定“插件市场/设置页认为是否启用”，patch 决定“启动时是否加载”。懒加载包**必须留在 bundles 里**，否则设置页立刻只读。

## 启动日志

按天写到 `<profile>/.dsh-lazy-mount/logs/<日期>.jsonl`，保留 7 天自动清理。每条记录含真实加载耗时与状态：

| 字段 | 含义 |
|---|---|
| `hostUptimeMsAtApply` | 插件 apply 时 host 已运行多久 |
| `hostUptimeMsAtWakeDone` | 全部唤醒完成时 host 已运行多久 |
| `hostPid` | 本次 host 进程号（区分冷启动与热重载） |
| `loaderAtApply` / `loaderAtWakeDone` | `{total, active, pending}` 加载行快照 |
| 每包 `preActive` | 唤醒前是否已有实例。`false` = 确实延迟了；`true` = 热重载/重复唤醒 |

## 哪些插件不能懒加载

面板会先拦，不靠你背名单。判定顺序（前面的优先级高）：

| 顺序 | 闸门 | 说明 |
|---|---|---|
| 1 | 内置黑名单 | `@deepseek-ai/*` 官方核心包、本插件、`dshmarket`、`dsh-mnemon` |
| 2 | 手写名单 | 已知的运行时坑，静态分析看不出来（如 `dsh-whale-widget`） |
| 3 | 用户白名单 | 你自己标记过「不能懒加载」的包 |
| 4 | 静态体检 | 读插件 bundle patch 自动判断，见下表 |

静态体检会拒绝这几类：

| 现象 | 原因 |
|---|---|
| `self-inspecting-js` | bundle 用 `!!js` 读自身/祖先的 `disabled` 状态（`loader.entries()`、`entry.evaluate()`、`options.disabled`…），外部禁用会让表达式求值崩溃。`dsh-mnemon` 属此类 |
| `multi-row-bundle` | 一个 bundle 插入多行，本插件只能禁用主行，兄弟行照跑 → 半启动状态（侧栏/设置面板可能不出现）。`dsh-aurabot-qq`、`@michengai/dsh-codex-ui` 属此类 |
| `group-row` | 主行是 `group`，禁用会连带折叠整棵子树 |
| `row-already-disabled` | 主行本身已 `disabled`，懒加载没有意义 |
| `no-bundle-patch` | 没声明 `dsh.bundle.patch`，定位不到行 |

`process.platform === 'win32'` 这类平台判断的 `!!js` 是安全的，不会被误判。

`dsh-lazy-mount` 与 `dshmarket` 默认就在白名单里（启动时自动补），因为关掉它们
就没人管懒加载 / 没人管插件。

## 已知限制

- 唤醒是**串行**的，一个包超时会阻塞后面的包
- 唤醒时机是固定延迟，不是“等其他行全部就绪”
- 只做延迟，不做“永久禁用”；永久禁用请走插件市场开关（但那样设置页会变只读）
- 静态体检只读文件、不跑插件代码，因此看不出「apply 时注册前端注入行」这类**运行时**问题；
  这类靠手写名单兜底（目前含 `dsh-whale-widget`）
- 改开关要**下次启动**才生效（当前进程不重载插件，见上文）

## 更多文档

- [CHANGELOG.md](CHANGELOG.md) —— 版本更新记录
- [KnownIssues.md](KnownIssues.md) —— 已知问题与待办、设计约束、踩坑结论、发布与上架要点

> 会话交接记录维护在本地 `docs/` 目录，**不随仓库发布**。

## License

MIT
