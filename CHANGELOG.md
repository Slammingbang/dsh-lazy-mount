# 更新日志

本项目遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [1.5.8] — 2026-12-15

### 修复

- **面板标题的 `UI` 构建标记与版本号不同步**。1.5.7 只改了宿主端，`client.js` 里的构建标记
  仍停在 `UI 1.5.6`，于是面板会出现「版本 1.5.7 · 已是最新」旁边却顶着 `UI 1.5.6` 的矛盾。
  现在标记改用 `client.js` 顶部的 `UI_BUILD` 常量，值同步到 **`1.5.8`**。

- **新增防回归测试** `tests/verify-ui-version-sync.mjs`：从 `client.js` 抽出 `UI_BUILD`，
  与 `src/package.json` 的 `version` 比对；不一致、或残留写死的 `'UI x.y.z'` 字面量都判失败。
  以后升版本号漏改标记会直接在测试里暴露，不再靠肉眼发现。

### 说明

- 这个标记不是装饰：它用于区分「宿主版本」与「渲染进程实际加载的 `client.js` 版本」——
  宿主可能已是新版，而渲染进程仍在用旧的 client 缓存，只有标记变了才说明 UI 代码真的换新。
  所以它保持 `client.js` 里的静态常量、由测试保证与包版本一致，而不是从 `/version`
  动态读取（动态读取会在「宿主新、渲染进程旧」时误报成新版，失去这层判断价值）。

## [1.5.7] — 2026-12-15

### 修复

- **升级到 DSH 0.3.0-rc.2 后，面板整片报 `HTTP 503`，插件列表空白（显示「插件 (0)」「没有插件」），
  版本检测也报「无法检测最新版（HTTP 503）」**。懒加载功能本身没坏（启动日志里每次 `lazyCount`
  与逐包 `ok` 都正常），坏的只有面板的 HTTP 接口。

  根因是 DSH 0.2.2-rc.2 起 `webServer.register()` 新增了 `auth` 字段、**默认值 `required`**：
  宿主在路由分发前会自行完成准入，并把结论以第三个参数 `peer` 交给 handler。而本插件此前
  既没声明 `auth`，又在 handler 里**自己再查一遍** `connection.admit()` —— 那条路径拿不到宿主
  已经验证过的凭据，于是一律判定失败关闭，稳定返回 503。

  改动：

  | 位置 | 改法 |
  |---|---|
  | `mountRoutes` 注册 | 显式写出 `auth: 'required'`（与新版默认值一致），handler 改为接收 `peer` |
  | handler 准入 | 宿主已给 `peer` 就放行，**不再重复自查**；只有 `peer` 缺失（老版本宿主）才回落到 `connectionRejection()` |
  | `lookupConnection()` | 拆出独立的服务查找函数，逐层单独兜异常 |

- **`lookupConnection()` 修掉一个会把「服务存在」误判成「服务不存在」的缺陷**。原来是：

  ```js
  connection = sctx?.get?.('connection') ?? ctx?.get?.('connection') ?? ctx?.connection
  ```

  一个 `catch` 包住整条表达式。而 `ctx.connection` 在**没有声明 `inject` 的插件里会抛异常**
  （`cannot get property "connection" without inject`，用 `app.asar` 里真实的 cordis 验证过），
  这个异常会把前面 `get()` 已经拿到的成功结果一起吞掉，直接落到 `return 503`。
  现在每一层单独 try，成功即返回。

- **503 补上留痕**。面板上只显示一句 `admission unavailable`，分不清是「没有 `connection` 服务」
  还是「宿主没给 Peer」。现在这条路径会写 `connectionRejection: connection service unavailable -> 503`
  到调试日志（`LAZY_MOUNT_DEBUG=1`）。

> 客户端代码本次未改动，标题的构建标记仍为 `UI 1.5.6`；面板顶部显示的版本号来自
> `package.json`，会正常显示 1.5.7。（这一不同步已在 1.5.8 修正。）

### 测试

- `tests/verify-route-admission.mjs` 从 6 场景 11 断言扩到 **9 场景 17 断言**，新增：
  - 路由必须显式声明 `auth: 'required'`（防止将来又靠默认值）；
  - **宿主已给 Peer 时 `admit()` 调用次数必须为 0**（这是本次修复的核心，防回归）；
  - 老宿主把 `connection` 挂在 `ctx` 属性上时仍能放行。
- 全部 17 个测试脚本通过。

## [1.5.6] — 2026-12-08

### 修复

- **警告色删掉「注入样式表 + `!important`」的绕过方案，改回内联样式**。1.5.4 起用
  `.dlm-warn { color:#d97706 !important }` 给「不支持懒加载」那行上色，前提是「有更强规则
  在内联样式之上覆盖颜色」。这次把四个面全扫了一遍 —— `app.asar` 全量字节（209 MB）、
  app 内 233 个 CSS、profile 里 24 个第三方 CSS 与 4425 个 JS、皮肤中心配置 ——
  **没有任何规则能压过内联 `color`**。

  改回内联 `{ color:#d97706, WebkitTextFillColor:#d97706, opacity:1 }` 后实测显示正常琥珀色，
  证实当年的判断是错的（多半是改的节点与真正渲染的 eligibility 提示 div 不一致）。

- 注入样式表仍然保留，但只承载药丸按钮的 `:hover` / `:focus-visible`（伪类写不进内联样式），
  id 改为 `dsh-lazy-mount-ui-style`。

- 标题的客户端构建标记更新为 **`UI 1.5.6`**。

## [1.5.5] — 2026-12-07

### 新增

- **面板标题行右侧加两个入口**：「GitHub」指向
  `https://github.com/Slammingbang/dsh-lazy-mount`，「问题反馈」指向该仓库的 issues 页。
  链接用 `target="_blank" rel="noreferrer"` 在浏览器新标签页打开，不打断当前设置页。
- 外观参考 `dsh-archive-manager` 的头部入口：**图标 + 文案的药丸按钮**（1px 边框、
  淡底、8px 圆角、图标 14px、字号 12px、字重 500）。图标是内联 SVG，`fill`/`stroke`
  用 `currentColor`，跟随主题文字色；hover 与键盘焦点样式走注入样式表的 `.dlm-pill` 规则
  （内联样式写不了 `:hover` / `:focus-visible`）。
- 标题的客户端构建标记更新为 **`UI 1.5.5`**。

## [1.5.4] — 2026-12-03

### 调整

- **警告改回纯琥珀色文字，去掉背景块**。1.5.3 的实心橙底 + 深色字观感过重，改回只改文字颜色：

  ```css
  .dlm-warn { color:#d97706 !important; -webkit-text-fill-color:#d97706 !important; background:transparent !important; }
  ```

  只保留「注入样式表 + `!important`」这个**能让颜色真正生效**的机制（内联 `color` 在本机
  主题下不生效），排版保持与普通说明文字一致：不加背景、不加边框、不加粗、不加留白。

- 标题的客户端构建标记更新为 **`UI 1.5.4`**。

### 文档

- 更新根 `README.md` 与 `src/README.md`：补充「面板能做什么」（页签 / 开启前体检 /
  版本检测 / 改动生效时机），把「不能懒加载的插件」改写为四层闸门 + 静态体检的 5 类
  拒绝原因，并补上安装的两种等价写法、测试数量（17 个）、两条已知限制。

## [1.5.3] — 2026-12-03

### 修复

- **内联样式改不动警告文字颜色，改用注入样式表 + `!important`**。前几版依次尝试过
  调整 `opacity`、`color`、`WebkitTextFillColor`、浅橙背景、实心橙底，用户环境里
  文字**始终是白色**；但 `opacity`、`fontSize` 这类属性明显生效，说明样式对象本身
  是被应用的 —— 只可能是 `color` 一类属性被更高优先级的规则覆盖。

  改法：**运行时向 `document.head` 注入一条样式表**，用 `!important` 定义 `.dlm-warn`：

  ```css
  .dlm-warn {
    background:#d97706 !important;
    color:#1c1917 !important;
    -webkit-text-fill-color:#1c1917 !important;
    font-weight:600 !important;
    border-left:3px solid #b45309 !important;
  }
  ```

  `!important` 的样式表规则优先于「不带 `!important` 的内联样式」，也不受主题变量
  影响，能绕开任何主题级覆盖。警告行改用 `className: 'dlm-warn'`，内联样式仅作兜底。
  样式表按固定 id 去重，组件重复挂载不会重复注入。

- **判定改为「默认警告」**：`isWarn = severity !== 'info'`。即使 `/state` 里没有
  `severity` 字段（宿主旧代码），也不再静默退回灰字/白字，而是按警告呈现。

- 标题的客户端构建标记更新为 **`UI 1.5.3`**，用于确认渲染进程加载到了这一版。


### 修复

- **警告行改成实心橙底警示条，不再依赖文字颜色**。1.5.1 只调 `color` /
  `WebkitTextFillColor`，但在用户环境里文字始终是白色。查证 app.asar 后确认
  **不存在全局 `-webkit-text-fill-color` 覆盖规则**，说明「文字颜色被主题压住」
  这个判断也不成立 —— 真因是**渲染进程仍在使用旧的 client 缓存**（宿主已是新版，
  版本条显示 1.5.1，但那串数字来自宿主 package.json，不代表 client.js 已更新）。

  改动：

  - 警告行改为 **实心橙底 `#d97706` + 深色字**，只要样式对象生效就一定是一块橙色条，
    与「文字颜色能否生效」无关；
  - 标题右侧加 **客户端构建标记 `UI 1.5.2`** —— 这个标记只存在于 client.js 里，
    看到它就说明渲染进程确实加载了新 UI；没看到则是 client 缓存问题。

## [1.5.2] — 2026-12-03

### 修复

- **警告行改成实心橙底警示条，不再依赖文字颜色**。1.5.1 只调 `color` /
  `WebkitTextFillColor`，但在用户环境里文字始终是白色。查证 app.asar 后确认
  **不存在全局 `-webkit-text-fill-color` 覆盖规则**，说明「文字颜色被主题压住」
  这个判断也不成立 —— 真因是**渲染进程仍在使用旧的 client 缓存**（宿主已是新版，
  版本条显示 1.5.1，但那串数字来自宿主 package.json，不代表 client.js 已更新）。

  改动：

  - 警告行改为 **实心橙底 `#d97706` + 深色字**，只要样式对象生效就一定是一块橙色条，
    与「文字颜色能否生效」无关；
  - 标题右侧加 **客户端构建标记 `UI 1.5.2`** —— 这个标记只存在于 client.js 里，
    看到它就说明渲染进程确实加载了新 UI；没看到则是 client 缓存问题。

## [1.5.1] — 2026-12-03

### 修复

- **警告文字仍然显示为白色**。`severity: warn` 的行已经把 `color` 设成 `#d97706`，但部分
  Chromium 主题用 `-webkit-text-fill-color` 决定文字实际颜色，它会**压过** `color`，
  于是橙色不生效、文字仍是主题的白色。

  现在警告行改成四重保险，任一生效就足够醒目：

  | 手段 | 作用 |
  |---|---|
  | `color` + `WebkitTextFillColor` | 后者能压过主题的 `-webkit-text-fill-color` |
  | 浅橙背景 `rgba(217,119,6,.12)` | 即使文字色仍被覆盖，也能看出是警告 |
  | 左侧 3px 橙色竖条 | 同上，纯视觉标记 |
  | `fontWeight: 600` + `opacity: 1` | 加粗；并把 `S.pkgMeta` 的 0.42 透明度顶回 1 |

  版本号升到 1.5.1：面板顶部版本条会显示 `版本 1.5.1`，可据此确认加载的是新版 UI。

## [1.5.0] — 2026-12-03

### 新增

- **打开开关前先体检，不支持就拒绝并提示加白名单**。此前只能靠手写的
  `KNOWN_INCOMPATIBLE` 名单拦已知插件，新插件踩坑后才发现。现在每次开启都会
  静态分析该插件的 bundle patch，判断「外部禁用主行」会不会把它弄坏：

  | 拒绝原因（code） | 含义 |
  |---|---|
  | `self-inspecting-js` | bundle 用 `!!js` 读自身/祖先 disabled 状态（读 `loader.entries()`、`entry.evaluate()`、`options.disabled`、`__jsExpr`），外部禁用主行会让表达式求值崩溃 |
  | `multi-row-bundle` | 一个 bundle 插入多行，我们只能禁主行，兄弟行照跑，形成「主行缺席、兄弟行照跑」的劈开状态 |
  | `group-row` | 主行是 `group`，禁用会连带折叠整棵子树 |
  | `row-already-disabled` | 主行本身已声明 `disabled`，懒加载没有意义 |
  | `no-bundle-patch` | 没声明 `dsh.bundle.patch`，定位不到行 |
  | `patch-unreadable` / `no-insert-row` / `package-unreadable` / `not-installed` | 文件层问题 |

  每条提示都按该插件自己的情况生成：带它自己的包名与主行 id；多行 bundle 会列出
  **它自己的**兄弟行（如 `preset-aurabot-private`、`codex-ui-session-title`，最多 3 个
  + 「等 N 行」）；自省式 `!!js` 会点明**它自己**做了哪件事（回溯 entry / 遍历
  `loader.entries()` / 调 `entry.evaluate()` / 读 `options.disabled` / 读 `__jsExpr`）。

  拒绝时 `/toggle` 返回 **400**，带 `code`、`reason`、`source`、`package`，且
  **不写任何配置**（开关保持关闭）。

  注意：`process.platform === 'win32'` 这类平台判断的 `!!js` 是安全的，不会被误判成
  自省式表达式（大量 bundle 用它二选一来挂工具行）。

- **面板提前标示不支持**。`/state` 为每个插件附带 `lazyEligibility`
  （`{ supported, reason, code, source }`），不支持的行开关直接置灰、行内显示原因，
  不用点一下才知道。已处于懒加载中的行不拦，仍允许关闭。

- **启动时清扫历史遗留的不合规项**。老版本放进去的多行/自省式插件（如
  `dsh-aurabot-qq`）会在 `apply()` 被移出 `lazyPackages` 并自动记入白名单，
  避免重启后仍然给它写 `disabled` 行而再次出故障。

### 修复

- **面板行内标注与点击时的提示统一成一套**。此前两处走的代码路径不同：
  面板行内把「静态体检结果」和「手写名单 `KNOWN_INCOMPATIBLE`」当两个来源各显示一条，
  点击时则只有静态体检走卡片，手写名单命中只弹一行红字、**不带包名、没有操作按钮**。

  现在宿主只有一个出口 `explainIneligible()`，按固定顺序判定并给出统一解释：

  | 顺序 | 闸门 | `source` | 引导动作 |
  |---|---|---|---|
  | 1 | 内置黑名单（`@deepseek-ai/*`、本插件、dshmarket、dsh-mnemon） | `builtin` | 无（硬约束） |
  | 2 | 手写名单 `KNOWN_INCOMPATIBLE`（运行时坑，静态分析看不出来） | `known-incompatible` | 无（硬约束） |
  | 3 | 用户白名单 `noLazyPackages` | `whitelist` | **移出白名单** |
  | 4 | 静态体检 `analyzeLazyEligibility` | `static` | **加入白名单** |

  `/state`（面板行内）与 `/toggle`（点击）都调它，因此 `reason` / `code` / `source`
  逐字相同；拒绝响应一律带 `package` 说清是哪个包，并按 `source` 给 `suggestBlock`
  或 `removeFromWhitelist`。面板去掉重复渲染，只显示一条原因；卡片按钮随 `source` 变化
  （「加入白名单」/「移出白名单并重试」/ 仅「知道了」）。

- **手写名单此前其实没拦住开关**。`isManageable()` 只查内置黑名单与用户白名单，
  **不查 `KNOWN_INCOMPATIBLE`** —— 所以 `dsh-whale-widget` 只是面板上显示一条警告，
  真点开关是能打开的。现在闸门统一走 `explainIneligible()`，这类插件会被真正拒绝。

- **内置包在面板里完全消失**。`listInstalledPlugins()` 用 `isManageable` 过滤，
  于是 `dsh-lazy-mount`（本插件自己）、`dshmarket`、`dsh-mnemon` 以及
  `@deepseek-ai/*` 官方包连列表都进不去 —— 用户看不见它们，也看不到「为什么不能动」。

  现在按 `builtinMode` 分三种呈现：

  | 包 | 呈现 | 理由 |
  |---|---|---|
  | `@deepseek-ai/*` | **不展示** | 永远不能动，摆一堆 `v?` 只会把真正的插件挤下去 |
  | `dsh-lazy-mount`、`dshmarket` | 展示，**无开关** | 一个是懒加载管理器自身，一个是插件管理器；开关它们没有任何意义 |
  | `dsh-mnemon` | 展示，开关显示成**「关」且点不动** | 它不参与懒加载，所以「开」应该是关的；这个关是锁死的（插件硬性不支持） |

  这三行同样有「禁止懒加载」按钮 —— 虽然它们本来就到不了懒加载那一步，
  但把结论写进白名单仍然有价值，能统一在「白名单」页签里管理。
  加入白名单后它们**不会**从「插件」页签消失（普通插件会移过去），
  也不会在「白名单」页签重复出现，避免两边各一份让人看糊涂。

- **`dshmarket` 与 `dsh-lazy-mount` 默认就在白名单里**。它们关掉就没人管插件 /
  没人管懒加载，与其每次靠闸门拒绝，不如在 `apply()` 与 `/state` 时把结论直接
  落进 `config.noLazyPackages`（来源记为 auto），白名单页签里能直接看到。
  只补**确实装着**的包（`@local/dsh-lazy-mount` 是改名前的旧包名，不会被写进去），
  且幂等：重复启动不产生重复项，卸载后由既有的 auto 清理逻辑自动移除。

- **白名单项归到「白名单」页签，「插件」页签只留可操作的**。此前内置包为了
  「不让人以为插件没了」而强行留在插件页签，于是 `dsh-lazy-mount` / `dshmarket`
  明明默认就在白名单里，却和普通插件混在一起，还顶着一行橙色警告。

  现在按归属分页签：白名单里的一律进「白名单」页签（含内置包），
  「插件」页签只剩真正能开关的插件。

- **警告配色被透明度和来源判断双重削弱**。两个问题叠在一起，导致橙色警告根本看不出来：

  1. `S.pkgMeta` 自带 `opacity: 0.42`，橙色叠上去被冲淡成**灰褐色**，看着不像警告；
  2. 配色按 `source` 判断，于是「内置包一律灰字」把 `dsh-mnemon` 的**技术缺陷**
     （`!!js` 表达式求值崩溃）也降级成了灰字。

  现在改为宿主下发 `severity`，面板只按它上色，不再猜：

  | severity | 触发来源 | 表现 |
  |---|---|---|
  | `info` | 管理器自身、用户白名单、官方包 | 普通灰字（正常状态） |
  | `warn` | 静态体检、手写名单、`dsh-mnemon` | 橙色 `⚠`，且 `opacity` 顶回 1 |

  注意 `dsh-mnemon` 虽然也属于内置名单，但它是**技术缺陷**而非「管理必需」，
  所以单独标为 `warn`，不跟着 `dsh-lazy-mount` / `dshmarket` 一起降成灰字。

  行内标注「内置」，并按包给出各自的原因（不再是一句笼统的套话）。
  内置包不写入 `config.order`（顺序无意义，也没必要撑大配置文件）。

- **多行 bundle 的行数统计错误**。`parseInsertRows` 原来把 `config:` 块内嵌的
  `- id:`（agent preset 的 `persona` / `tool-*` / `compaction-*` 子行）也算成 insert 行，
  于是 `dsh-aurabot-qq` 顶层实际只有 **7 行**，却报成「插入了 64 行」。结论（拒绝）没错，
  但数字是假的，用户看了不敢信。现在只有 insert 直接子缩进上的 `- id:` 才计入，
  `name` 也只取该行自己的。

- **白名单页签显示成 `v?` 空壳，且没有任何原因说明**。`listInstalledPlugins()`
  按白名单过滤后，白名单里的包在 `/state` 的 `installed` 里彻底消失，面板只能在
  白名单页签用名字占位 → 版本永远是 `v?`、没有图标和描述、也看不到「为什么它被拉黑」。

  现在 `listInstalledPlugins()` 不再剔除白名单命中的包，而是带上 `blocked: true`
  返回真实元信息（版本 / 图标 / 描述 / 显示名）；面板按 `blocked` 把它们从「插件」
  页签过滤掉、只在「白名单」页签显示，并按 `explainIneligible()` 的结论在行内给出原因
  —— 白名单命中会显示「在你的白名单里…要开启请先把它移出白名单」，而手写名单命中
  会显示它真正的技术原因（如 `dsh-whale-widget` 的「靠 apply 时注册前端注入行」）。
  「插件 (N)」的计数也同步排除白名单项。

### 测试

- 新增 `tests/verify-default-whitelist.mjs`（5 场景 13 断言）：空配置启动自动补齐、
  未安装的旧包名不写入、`/state` 同样补齐、重复启动幂等、卸载后自动清理。

- 新增 `tests/verify-builtin-display.mjs`（8 场景 45 断言）：官方包不下发、
  本插件/dshmarket 为 `no-switch`、dsh-mnemon 为 `locked-off`、普通插件不受影响、
  内置包强行调 `/toggle` 仍被拒、内置包不写入 `order`、内置包可加入/解除白名单
  且 `builtin` 标记不变。

- 新增 `tests/verify-ineligible-consistency.mjs`（7 场景 51 断言）：逐一验证四类闸门的
  `source` 正确、**面板与点击的 reason 逐字相同**、响应带 `package`、
  引导动作与 `source` 匹配；并验证白名单里的包带 `blocked: true` 且保留真实版本号，
  以及「只在白名单、未安装」的包名仍能显示占位行。

- `tests/verify-lazy-eligibility.mjs` 扩到 10 场景 **41 断言**，新增：提示带自己的包名、
  列出自己的兄弟行、**提示里不含任何其它插件名**（防回归到硬编码），以及
  「内嵌 config 不计入行数」。

## [1.4.0] — 2026-12-03

### 新增

- **面板版本检测**。市场目录是每日构建的快照，经常落后于 npm（例如市场还显示 1.3.3 时
  npm 已经 1.3.4）。现在设置 → 懒加载 顶部有版本状态条，面板**直连 npm registry** 判断
  有没有新版，不再依赖市场目录：

  | 状态 | 显示 |
  |---|---|
  | 已是最新 | `版本 1.4.0 · 已是最新`（绿色） |
  | 有新版 | `版本 1.4.0 → 1.4.1 有新版本`（橙色，附「市场目录每日构建，可能滞后」说明） |
  | 本地领先 | `版本 1.4.0 · 线上 1.3.4 · 本地开发态领先` |
  | 检测失败 | `当前版本 1.4.0 · 无法检测最新版（原因）` |

  打开面板自动查一次，标题右侧「检测更新」按钮可强制重查。宿主端缓存 10 分钟，
  避免每次开面板都打网络。

- 新增 `GET /api/dsh-lazy-mount/version[?force=1]`：返回
  `{ ok, current, latest, hasUpdate, ahead, source, error, cached, checkedAt }`。
  只读接口，不碰配置与 patch；网络失败也返回 200 + `error`，不影响面板其它功能。

- 检测源官方 registry 优先，超时 8 秒自动回落腾讯镜像。
  `LAZY_MOUNT_VERSION_SOURCES`（逗号分隔 URL）可覆盖检测源，仅供测试指向本地假 registry。

### 测试

- 新增 `tests/verify-version-check.mjs`（6 场景 23 断言）：同版本 / 有新版 / 本地领先 /
  不可达 / 缓存与 force / 主源失败回落备用源，全部用本地假 registry 离线跑。

## [1.3.4] — 2026-12-02

### 修复

- **运行时打开/关闭懒加载，插件当场从侧栏消失**。在面板里改开关会立刻重写
  `cordis.patch.yml`，loader 发现行定义变了就热重载该行 → `disabled` 表达式为真 →
  插件**就地卸载**，它的 `slots` 注册一并释放，侧栏入口和设置面板立刻消失；而按
  `delayMs` 唤醒的定时器只在启动 `apply()` 时安排过一次、早已执行完，没有任何代码
  再把它拉回来。市场里却仍显示「已启用」（`bundles` 没动，这是懒加载的设计）。

  **新契约：当前这次启动内，开关改动只写 `config.json`，绝不重写 `cordis.patch.yml`。**
  loader 树完全不受影响，插件保持在线；真正的 patch 同步推迟到下次启动，由 `apply()`
  统一写入。接口返回 `restartRequired: true` / `pendingRestart: true`，文案明确写
  「将在下次启动 DSH 时生效」。白名单（`/noLazy`）同样不再重写 patch。

  也就是说：**当前启动中开启/关闭懒加载 = 什么都不做，只记下决定；重启后才按新配置执行。**

- **手动关闭懒加载后重启，开关又自己打开**。关闭时只从 `lazyPackages` 移除，没有从
  `everLazyPackages` 摘除，于是下次启动 `apply()` 的 R1 恢复逻辑（「市场开启 + 历史配置过
  → 自动恢复」）把它又加回懒加载名单。现在手动关闭会同时清理历史名单；「市场关闭 →
  重新开启」的自动恢复语义保持不变。

### 测试

- 新增 `tests/verify-runtime-noop.mjs`（4 场景 18 断言）：断言运行时开关不改 patch
  内容、不改 mtime、不触发 `refresh`，且下次启动 `apply()` 才写入 managed block。
- 新增 `tests/verify-manual-off-sticky.mjs`（3 场景 11 断言）。

## [1.3.3] — 2026-12-01

### 修复

- **插件卸载后仍残留在白名单**：`config.noLazyPackages` 此前没有任何清理路径，插件从
  `node_modules` 消失后名字还留着，面板里显示成 `包名 · v?` 的僵尸行。

  现在白名单区分来源：

  - 面板上点「禁止懒加载」按钮加入的（记入 `config.noLazyAuto`）→ 一旦该插件卸载
    （`node_modules` 里目录消失）自动从白名单移除；
  - 手动输入包名加入的（不在 `noLazyAuto` 里）→ 永久保留，仍可用于预声明尚未安装的包；
  - 旧配置没有 `noLazyAuto` 字段时，已安装的白名单项会一次性迁移为 auto。

  清理在启动（`apply`）与面板加载（`/state`）时各做一次，无需手动点解除；白名单页会对
  每行标注来源（自动 / 手动）。

- 新增 `tests/verify-whitelist-autoclean.mjs`（4 场景 15 条断言）。

## [1.3.2] — 2026-12-01

### 安全加固（承接 1.3.1）

1.3.1 已经接入了准入校验，但存在两个弱点，本版修正：

- **没有 `connection` 服务时改为失败关闭（503）**。1.3.1 在这种情况下直接跳过校验，
  等于把写接口原样暴露。现在与 `dsh-free-search` 的 `bridgeAuthRejection` 采用同一策略：
  校验不可用时宁可让面板报错，也不放行。
- **同时支持新版 `admit()` 与旧版 `requestRejection()`**。`admit()` 是新版 DSH 的接口，
  老版本只有 `requestRejection()`；两者都试，覆盖更全。

另外把「校验抛错」的返回值从 403 统一成 503（服务不可用，语义更准确）。

测试同步扩展到 6 个场景 11 项断言，新增「admit 返回 peer 放行」「admit 返回异常形态」
「无 connection 时 503」等用例。

## [1.3.1] — 2026-12-01

### 安全修复

- **HTTP 路由补上 DSH 准入校验**。此前四个接口（`/state`、`/toggle`、`/noLazy`、`/logs`）
  挂在 webServer 上但没有接入宿主鉴权，浏览器里任意网页都能直接调用——可读取懒加载配置、
  修改懒加载名单、把插件加入白名单。

  现在每个请求先过 `connection.requestRejection({ headers })`：返回 401/403 就直接拒绝，
  返回 undefined 才进入业务逻辑。

  已知不足（由 1.3.2 修掉）：没有 `connection` 服务时跳过校验；校验抛错按 403。

- 该问题由 `awesome-dsh-plugin` 维护者在合并市场条目时指出，条目描述里因此被加了一句
  「其 HTTP 路由未做 DSH 权限校验」的提示。

### 测试

- 新增 `tests/verify-route-admission.mjs`。

## [1.3.0] — 2026-11-30

### 变更（破坏性）

- **移除「排除」功能，只保留白名单**：两者本质都是「不参与懒加载」的名单，留着容易混淆。
  - 设置面板由三个页签（插件 / 已排除 / 白名单）改为两个（插件 / 白名单），每行不再有「排除」按钮
  - 删除 `POST /api/dsh-lazy-mount/exclude` 路由
  - 删除 `config.excludedPackages` 字段；旧 `config.json` 里的该字段会在下次写盘时自动消失
  - 插件页签现在始终显示全部已装插件

## [1.2.0] — 2026-11-30

这一版围绕「让懒加载真正可靠」展开：修掉一个让日志说谎的判定错误，补上市场联动规则，
并新增白名单与日志可视化。

### 新增

- **用户白名单** `config.noLazyPackages`：记录「试过、不能懒加载」的插件，与内置名单叠加生效。
  - 设置页独立「白名单」页签，每行可直接解除
  - 支持**手动输入包名**（含 `@scope/name`），已卸载的插件也能记录
  - 加入白名单时自动从懒加载名单摘除，避免下次启动才发现冲突
- **已知不兼容清单** `KNOWN_INCOMPATIBLE`：面板直接显示插件及其不能懒加载的原因，避免反复试错
- **启动日志可视化**：每次启动展开为一张卡片，逐包显示成功/失败、耗时、按最慢包归一化的条形图，
  以及 `preActive` 状态（「已延迟」/「已存在」）。超过 1000ms 标黄
- **日志开关** `logEnabled` / `applyTraceEnabled`：可整体关闭日志，或只关 apply 痕迹
- **apply 痕迹** `logs/apply-<日期>.log`：每次插件被调用写一行，用于确认「插件到底有没有运行」

### 变更

- **市场联动规则**（R1）：市场关闭的插件不再被强行加回 bundles，而是从懒加载名单移除、面板不再显示；
  市场重新开启且历史上配置过懒加载的，自动恢复
- `apply 痕迹` 从单个 `apply.log` 改为**按天分文件**，与启动日志同目录，按同一保留期清理
- `src/README.md` 精简为简介加仓库链接，完整文档只在根 README 维护
- 调试开关由 `DSH_LAZY_MOUNT_DEBUG` 改名为 `LAZY_MOUNT_DEBUG`（不兼容旧名）

### 修复

- **日志说谎**：原先只要 `refresh()` 不抛错就记 `ok=true`，而 `refresh()` 只触发重载、
  不保证插件初始化成功。插件内部失败时日志仍写成功，loader 里那一行却停在 `absent`。
  现在以「refresh 后 `entry.fiber` 是否存在」为准，并在日志里记录每一步的真实观测
- **插件完全不生效**：包名从 `@local/dsh-lazy-mount` 改为 `dsh-lazy-mount` 时漏改了
  `src/cordis.patch.yml` 里的 `name`，导致 loader 找不到包、`apply()` 从未执行
- **测试时区误判**：两个测试用 UTC 日期算「今天」，东八区凌晨会差一天而误报失败

### 测试

新增自动化测试，覆盖七个方面共 49 项断言：

| 文件 | 覆盖内容 |
|---|---|
| `verify-apply-trace.mjs` | apply 痕迹写入与字段 |
| `verify-debug-flag.mjs` | 调试开关新名生效、旧名不兼容 |
| `verify-log-policy.mjs` | 日志开关、按天分文件、过期清理、遗留文件清理 |
| `verify-manageable.mjs` | 内置不可管理名单判定 |
| `verify-manual-whitelist.mjs` | 手动加入白名单、未安装包名、白名单优先、scoped 包名 |
| `verify-no-lazy-list.mjs` | 用户白名单与内置名单叠加 |
| `verify-r1-market.mjs` | 市场开关与懒加载名单的四种组合 |
| `verify-exclude-removed.mjs` | 「排除」已彻底移除：旧配置字段被丢弃、`/exclude` 返回 404、白名单路由仍可用 |

### 已知限制

- 唤醒是**串行**的，一个包超时会阻塞后面的包
- 唤醒时机是固定延迟（`delayMs`，默认 5000ms），不是「等其他行全部就绪」
- **无法让窗口更早出现**：DSH 桌面壳固定为「全部插件加载完 → 发 ready → 才 show 窗口」，
  懒加载只能把插件工作移出启动期中间段
- **依赖前端注入的插件不能懒加载**：DSH 桌面端的前端注入表是宿主启动时一次性收集且无刷新路径，
  `apply()` 被延后即无法注入。已知案例见 `dsh-whale-widget`

---

## [1.1.0] — 2026-11-29

首个公开版本。

### 新增

- **插件懒加载**：把指定插件的 `apply()` 推迟到启动约 5 秒后执行
- **设置面板**：两个页签（插件 / 已排除），可切换懒加载、加入排除列表，显示真实运行状态
  （「已排除」页签已在 1.3.0 移除）
- **启动日志** `.dsh-lazy-mount/logs/<日期>.jsonl`：记录每次唤醒的逐包耗时、
  host 运行时长、loader 负载快照、每包 `preActive` 状态
- 中英双语界面

### 设计要点

懒加载**不使用 `loader.create()` 新建行**。DSH 的 `configEditor.entries()` 只认
`parent.tree.ctx.fiber.entry.id === 'include'` 的行，新建行落在 loader 根树里不算
「profile 可配置行」，该插件的设置页会立刻变成只读。

正确做法是让 profile 原本那一行从**禁用态**启动：在 `cordis.patch.yml` 管理块里写
`disabled: !!js` 表达式，冷启动时表达式为真不加载；到点唤醒时置
`globalThis.__DSH_LAZY_MOUNT__[id] = true`，表达式转假，再调 `entry.refresh()`
走正常激活路径 —— 行仍是 profile 那一行，设置页可编辑。

### 其它

- 管理块固定写在 `cordis.patch.yml` **文件头部**，避免 `configEditor.edit()` 把用户配置
  写进块内，下次重写块时丢失
- 图标在 Host 端读成 `data:` URL 内联返回（多数插件只导出 `./icon`，不导出 `./assets/*`）
