/**
 * dsh-lazy-mount — Client 端
 *
 * Settings 里的「懒加载」页：
 *   Tab 1「插件」   — 可开关懒加载
 *   Tab 2「白名单」 — 不能懒加载的插件，可解除，也可手动输入包名加入
 *
 * 开关后列表位置不变（Host 端用 config.order 保序）。
 */

window.__ModuleLoader__.load({
  id: 'dsh-lazy-mount',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/api/dsh-lazy-mount'
    const REPO_URL = 'https://github.com/Slammingbang/dsh-lazy-mount'
    const ISSUES_URL = 'https://github.com/Slammingbang/dsh-lazy-mount/issues'

    // —— 警告样式表 ——
    // 内联 style 在本机主题下改不动文字颜色（设了 color / WebkitTextFillColor 仍是白色），
    // 说明有更强的规则在起作用。这里注入一段样式表，用 !important 只把**文字颜色**改成
    // 琥珀色 —— 不加背景、不加边框、不加粗，保持和普通说明文字一样的排版。
    // !important 的样式表规则优先级高于不带 !important 的内联样式，也不受主题变量影响。
    // 只注入一次（按 id 去重），组件重复挂载不会堆叠。
    const WARN_STYLE_ID = 'dsh-lazy-mount-warn-style'
    if (typeof document !== 'undefined' && document.getElementById(WARN_STYLE_ID) === null) {
      const styleEl = document.createElement('style')
      styleEl.id = WARN_STYLE_ID
      styleEl.textContent = [
        '.dlm-warn{',
        '  color:#d97706 !important;',
        '  -webkit-text-fill-color:#d97706 !important;',
        '  background:transparent !important;',
        '}',
        '.dlm-pill{ text-decoration:none; }',
        '.dlm-pill:hover{ background:rgba(128,128,128,0.22) !important; border-color:rgba(128,128,128,0.45) !important; }',
        '.dlm-pill:focus-visible{ outline:2px solid #4d6bfe; outline-offset:2px; }',
      ].join('\n')
      document.head.appendChild(styleEl)
    }

    async function apiGet(path) {
      const res = await fetch(API + path, { headers: { accept: 'application/json' } })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return res.json()
    }

    async function apiPost(path, body) {
      const res = await fetch(API + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.ok === false) {
        // 把后端返回的结构体挂到 error 上：/toggle 拒绝时会带 code / suggestBlock /
        // package，面板要据此显示「加入白名单」而不是只弹一行字。只保留 message 会丢信息。
        const err = new Error(data.error ?? 'HTTP ' + res.status)
        err.payload = data
        err.status = res.status
        throw err
      }
      return data
    }

    const S = {
      wrap: { padding: '4px 2px', fontSize: 13, color: 'inherit' },
      h2: { fontSize: 16, fontWeight: 600, margin: '0 0 6px' },
      hint: { fontSize: 12, opacity: 0.65, margin: '0 0 14px', lineHeight: 1.6 },
      headerRight: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 },
      // 标题行右侧的入口按钮：外观对齐 dsh-archive-manager 的 outline + sm 按钮
      // （1px 边框 + 淡底 + 8px 圆角 + 图标 14px），hover 交给注入样式表 .dlm-pill。
      pill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '5px 10px',
        borderRadius: 8,
        border: '1px solid rgba(128,128,128,0.32)',
        background: 'rgba(128,128,128,0.12)',
        color: 'inherit',
        fontFamily: 'inherit',
        fontSize: 12,
        fontWeight: 500,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      pillIcon: { width: 14, height: 14, display: 'block', flexShrink: 0 },
      toolbar: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' },
      btn: {
        fontSize: 12,
        padding: '4px 10px',
        borderRadius: 6,
        border: '1px solid rgba(128,128,128,0.35)',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
      },
      btnActive: {
        fontSize: 12,
        padding: '4px 10px',
        borderRadius: 6,
        border: '1px solid rgba(77,107,254,0.6)',
        background: 'rgba(77,107,254,0.12)',
        color: 'inherit',
        cursor: 'pointer',
      },
      tabs: {
        display: 'flex',
        gap: 4,
        marginBottom: 12,
        borderBottom: '1px solid rgba(128,128,128,0.2)',
        paddingBottom: 0,
      },
      tab: {
        fontSize: 12,
        padding: '7px 12px',
        border: 'none',
        borderBottom: '2px solid transparent',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        opacity: 0.6,
      },
      tabActive: {
        fontSize: 12,
        padding: '7px 12px',
        border: 'none',
        borderBottom: '2px solid #4d6bfe',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        opacity: 1,
        fontWeight: 500,
      },
      count: { fontSize: 12, opacity: 0.6, marginLeft: 'auto' },
      list: { display: 'flex', flexDirection: 'column', gap: 2 },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 8,
        border: '1px solid rgba(128,128,128,0.18)',
      },
      rowMain: { flex: 1, minWidth: 0 },
      iconBox: {
        width: 34,
        height: 34,
        borderRadius: 8,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(128,128,128,0.14)',
        overflow: 'hidden',
      },
      iconImg: { width: 24, height: 24, objectFit: 'contain', display: 'block' },
      iconFallback: {
        width: 24,
        height: 24,
        borderRadius: 6,
        background: 'rgba(128,128,128,0.3)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 12,
        fontWeight: 600,
        opacity: 0.7,
      },
      pkgName: {
        fontSize: 13,
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      pkgDesc: {
        fontSize: 11.5,
        opacity: 0.62,
        marginTop: 3,
        lineHeight: 1.45,
        overflow: 'hidden',
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
      },
      pkgMeta: { fontSize: 10.5, opacity: 0.42, marginTop: 4 },
      iconBtn: {
        fontSize: 11,
        padding: '3px 8px',
        borderRadius: 5,
        border: '1px solid rgba(128,128,128,0.3)',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        flexShrink: 0,
        opacity: 0.75,
      },
      switch: {
        width: 38,
        height: 22,
        borderRadius: 11,
        border: 'none',
        padding: 0,
        position: 'relative',
        cursor: 'pointer',
        flexShrink: 0,
        transition: 'background 0.18s',
      },
      knob: {
        position: 'absolute',
        top: 2,
        left: 0,
        width: 18,
        height: 18,
        borderRadius: 9,
        background: '#fff',
        transition: 'transform 0.18s',
        display: 'block',
      },
      empty: { padding: '20px 4px', fontSize: 12, opacity: 0.5, textAlign: 'center' },
      error: {
        fontSize: 12,
        color: '#e5484d',
        padding: '8px 10px',
        borderRadius: 6,
        background: 'rgba(229,72,77,0.1)',
        marginBottom: 10,
      },
      toast: {
        fontSize: 12,
        color: '#30a46c',
        padding: '8px 10px',
        borderRadius: 6,
        background: 'rgba(48,164,108,0.1)',
        marginBottom: 10,
      },
      logPanel: {
        marginTop: 16,
        padding: 12,
        borderRadius: 8,
        border: '1px solid rgba(128,128,128,0.2)',
      },
      logHead: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 8,
      },
      logList: { maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 },
      logRow: { display: 'flex', gap: 10, fontSize: 11, padding: '4px 0' },
      logTime: { opacity: 0.5, flexShrink: 0, fontVariantNumeric: 'tabular-nums' },
      logSum: { opacity: 0.8 },
      // —— 日志可视化：每次启动展开成一张卡片，逐包显示耗时与成功与否 ——
      logCard: {
        border: '1px solid var(--dsh-border, rgba(128,128,128,0.25))',
        borderRadius: 6,
        padding: '8px 10px',
        marginBottom: 8,
        fontSize: 11,
      },
      logCardHead: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
        gap: 8,
      },
      logPkgList: { display: 'flex', flexDirection: 'column', gap: 3 },
      logPkgRow: { display: 'flex', alignItems: 'center', gap: 8 },
      logPkgName: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      logPkgMs: { flexShrink: 0, opacity: 0.6, fontVariantNumeric: 'tabular-nums', minWidth: 46, textAlign: 'right' },
      barTrack: { flexShrink: 0, width: 70, height: 6, background: 'rgba(128,128,128,0.2)', borderRadius: 3, overflow: 'hidden' },
      barFill: { height: '100%', borderRadius: 3 },
      badgeOk: { color: '#16a34a', flexShrink: 0 },
      badgeFail: { color: '#dc2626', flexShrink: 0 },
      badgeWarn: { color: '#d97706', flexShrink: 0 },
      hint: { fontSize: 11, opacity: 0.65, lineHeight: 1.5 },
      // —— 白名单手动添加：输入框 + 按钮 ——
      addRow: {
        display: 'flex',
        gap: 6,
        alignItems: 'center',
        marginBottom: 8,
      },
      // —— 版本检测状态条 ——
      verBar: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        padding: '7px 10px',
        marginBottom: 10,
        borderRadius: 6,
        fontSize: 12,
        border: '1px solid var(--dsh-border, rgba(128,128,128,0.22))',
      },
      verText: { flex: '1 1 auto', minWidth: 0, lineHeight: 1.5 },
      verMuted: { opacity: 0.6 },
      verUp: { color: '#d97706', fontWeight: 600 },
      verOk: { color: '#16a34a' },
      verBtn: {
        flexShrink: 0,
        fontSize: 11,
        padding: '3px 9px',
        borderRadius: 5,
        cursor: 'pointer',
        border: '1px solid var(--dsh-border, rgba(128,128,128,0.3))',
        background: 'transparent',
        color: 'inherit',
        fontFamily: 'inherit',
      },
      // —— 「不能懒加载」体检查拒后的引导卡片 ——
      blockCard: {
        border: '1px solid rgba(217,119,6,0.45)',
        background: 'rgba(217,119,6,0.08)',
        borderRadius: 6,
        padding: '9px 11px',
        marginBottom: 10,
        fontSize: 12,
        lineHeight: 1.6,
      },
      blockHead: { fontWeight: 600, color: '#d97706', marginBottom: 4 },
      blockReason: { opacity: 0.85, marginBottom: 8, whiteSpace: 'pre-wrap' },
      blockActions: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      input: {
        flex: '1 1 auto',
        minWidth: 0,
        padding: '5px 8px',
        fontSize: 12,
        borderRadius: 5,
        border: '1px solid var(--dsh-border, rgba(128,128,128,0.3))',
        background: 'var(--dsh-input-bg, transparent)',
        color: 'inherit',
        fontFamily: 'inherit',
      },
    }

    // —— 标题行入口图标（内联 SVG，颜色跟随文字，不额外加载资源）——
    function GitHubIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          'aria-hidden': true,
          focusable: false,
          style: S.pillIcon,
          fill: 'currentColor',
        },
        h('path', {
          d:
            'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.03 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8Z',
        }),
      )
    }

    function FeedbackIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          'aria-hidden': true,
          focusable: false,
          style: S.pillIcon,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        // 对话气泡 + 一条横线：与归档管理面板的反馈图标同一语义
        h('path', { d: 'M13.6 9.1a1.6 1.6 0 0 1-1.6 1.6H6.2L3.2 13v-2.3h-.4a1.6 1.6 0 0 1-1.6-1.6V4a1.6 1.6 0 0 1 1.6-1.6h9.2A1.6 1.6 0 0 1 13.6 4z' }),
        h('path', { d: 'M4.6 6.4h6.8' }),
      )
    }

    function LazyMountSection() {
      const { useState, useEffect, useCallback, useMemo } = React

      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [config, setConfig] = useState({ lazyPackages: [] })
      const [bundles, setBundles] = useState([])
      const [installed, setInstalled] = useState([])
      const [busy, setBusy] = useState('')
      const [toast, setToast] = useState('')
      const [tab, setTab] = useState('main')
      const [logs, setLogs] = useState(null)
      const [showLogs, setShowLogs] = useState(false)
      // 白名单页签里手动输入包名用的草稿
      const [draftPkg, setDraftPkg] = useState('')
      // 「不能懒加载」体检拒绝后弹出的引导卡片：{ package, reason, code }
      const [blockPrompt, setBlockPrompt] = useState(null)

      const reload = useCallback(async () => {
        setError('')
        try {
          const data = await apiGet('/state')
          setConfig(data.config ?? { lazyPackages: [] })
          setBundles(Array.isArray(data.bundles) ? data.bundles : [])
          setInstalled(Array.isArray(data.installed) ? data.installed : [])
        } catch (e) {
          setError(String(e?.message ?? e))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        void reload()
      }, [reload])

      useEffect(() => {
        if (!toast) return undefined
        const t = setTimeout(() => setToast(''), 3500)
        return () => clearTimeout(t)
      }, [toast])

      // —— 版本检测：市场目录每日构建，可能滞后于 npm，所以面板自己直连 registry ——
      // null = 还没查过；对象 = 已有结果（ok 为 false 时带 error 说明）
      const [versionInfo, setVersionInfo] = useState(null)
      const [checkingVersion, setCheckingVersion] = useState(false)

      const checkVersion = useCallback(async (force) => {
        setCheckingVersion(true)
        try {
          const data = await apiGet('/version' + (force === true ? '?force=1' : ''))
          setVersionInfo(data)
        } catch (e) {
          setVersionInfo({ ok: false, error: String(e?.message ?? e) })
        } finally {
          setCheckingVersion(false)
        }
      }, [])

      const loadLogs = useCallback(async () => {
        try {
          const data = await apiGet('/logs')
          setLogs(Array.isArray(data.logs) ? data.logs : [])
          setShowLogs(true)
        } catch (e) {
          setError(String(e?.message ?? e))
        }
      }, [])

      // 打开面板自动查一次（走宿主端 10 分钟缓存，不会每次都打网络）
      useEffect(() => {
        void checkVersion(false)
      }, [checkVersion])

      const toggle = useCallback(
        async (pkgName, wantLazy) => {
          setBusy(pkgName)
          setError('')
          setBlockPrompt(null)
          try {
            const r = await apiPost('/toggle', { package: pkgName, lazy: wantLazy })
            setToast(r.message ?? '已保存')
            await reload()
          } catch (e) {
            const payload = e?.payload ?? {}
            // 宿主拒绝时按 source 区分引导动作：
            //   static            → 插件本身不行，引导「加入白名单」
            //   whitelist         → 是白名单挡住了，引导「移出白名单」
            //   builtin / known   → 硬约束，只能「知道了」
            if (payload.suggestBlock === true || payload.removeFromWhitelist === true) {
              setBlockPrompt({
                package: payload.package ?? pkgName,
                reason: payload.error ?? String(e?.message ?? e),
                code: payload.code ?? null,
                source: payload.source ?? null,
                action: payload.removeFromWhitelist === true ? 'unblock' : 'block',
              })
            } else if (payload.package !== undefined) {
              // 内置/手写名单这类硬约束：也给完整卡片（带包名与原因），只是没有操作按钮
              setBlockPrompt({
                package: payload.package,
                reason: payload.error ?? String(e?.message ?? e),
                code: payload.code ?? null,
                source: payload.source ?? null,
                action: 'none',
              })
            } else {
              setError(String(e?.message ?? e))
            }
          } finally {
            setBusy('')
          }
        },
        [reload],
      )

      const lazySet = useMemo(
        () => new Set(Array.isArray(config.lazyPackages) ? config.lazyPackages : []),
        [config.lazyPackages],
      )
      const noLazySet = useMemo(
        () => new Set(Array.isArray(config.noLazyPackages) ? config.noLazyPackages : []),
        [config.noLazyPackages],
      )
      // 白名单来源：noLazyAuto 里的是「按钮加的」，卸载后会自动清理；
      // 不在其中的是「手动输入包名」，永久保留。
      const noLazyAutoSet = useMemo(
        () => new Set(Array.isArray(config.noLazyAuto) ? config.noLazyAuto : []),
        [config.noLazyAuto],
      )
      // 已知不兼容名单已并入宿主 explainIneligible，随 lazyEligibility 一起下发，
      // 这里不再单独渲染（否则同一原因会显示两遍）。state 里仍保留该字段供排查。
      const setNoLazy = useCallback(
        async (pkgName, wantBlocked, manual = false) => {
          setBusy(pkgName)
          setError('')
          try {
            const r = await apiPost('/noLazy', { package: pkgName, blocked: wantBlocked, manual: manual === true })
            setToast(r.message ?? '已保存')
            await reload()
          } catch (e) {
            setError(String(e?.message ?? e))
          } finally {
            setBusy('')
          }
        },
        [reload],
      )
      // 体检拒绝后，用户点「加入白名单」：加进白名单即等于「以后别再尝试懒加载」。
      // 必须定义在 setNoLazy 之后 —— 否则渲染时会命中 TDZ（Cannot access before initialization）。
      const blockAndDismiss = useCallback(async () => {
        if (blockPrompt === null) return
        await setNoLazy(blockPrompt.package, true)
        setBlockPrompt(null)
      }, [blockPrompt, setNoLazy])

      // 白名单挡住时反过来：移出白名单（用户明确想开，只是被自己以前的标记拦着）
      const unblockAndDismiss = useCallback(async () => {
        if (blockPrompt === null) return
        await setNoLazy(blockPrompt.package, false)
        setBlockPrompt(null)
      }, [blockPrompt, setNoLazy])
      // 白名单手动添加：校验包名格式后直接沿用 setNoLazy
      const addManual = useCallback(async () => {
        const name = draftPkg.trim()
        if (name === '') return
        // 包名规则：可带 @scope/，只允许字母数字与 . _ -
        if (!/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) {
          setError(`包名格式不合法：${name}`)
          return
        }
        if (noLazySet.has(name)) {
          setError(`${name} 已在白名单中`)
          return
        }
        await setNoLazy(name, true, true)
        setDraftPkg('')
      }, [draftPkg, noLazySet, setNoLazy])
      const bundleSet = useMemo(() => new Set(bundles), [bundles])

      // 白名单页签：用 installed 里的真实元信息（版本/图标/描述），
      // 已卸载或不在 bundles 的包名仍保留占位行 —— 那种才是真的只剩个名字。
      // 之前直接从 installed 里 find，而白名单包早被宿主过滤掉了，
      // 于是白名单页签永远显示成 `v?` 的空壳。
      //
      // 内置包（dsh-lazy-mount / dshmarket / dsh-mnemon）**列进来**：
      // 它们默认就在白名单里，语义上属于「已被标记为不能懒加载」，放这里最顺。
      const noLazyRows = useMemo(() => {
        const list = []
        for (const name of noLazySet) {
          const hit = installed.find((p) => p.name === name)
          list.push(hit ?? { name, version: '?', displayName: name, description: '', missing: true })
        }
        return list
      }, [noLazySet, installed])

      // 「插件」页签：只放真正可操作的插件。
      // 白名单里的（含内置包）都归白名单页签 —— 白名单是硬约束，
      // 留在插件列表里只会让人反复去点那个永远失败的开关/按钮。
      const mainRows = useMemo(
        () => installed.filter((p) => p.blocked !== true),
        [installed],
      )

      if (loading) return h('div', { style: S.wrap }, '加载中…')

      const delaySec = Math.round((config.delayMs ?? 5000) / 1000)
      const rows = tab === 'main' ? mainRows : noLazyRows

      const renderRow = (p) => {
        const isLazy = lazySet.has(p.name)
        const inBundles = bundleSet.has(p.name)
        const isBusy = busy === p.name
        // 状态以 Host 读到的真实运行态为准：
        // 「在 bundles 里」只说明插件市场认为它已启用（设置页才能编辑），
        // 是否真的加载由 patch 里的 disabled 表达式决定，两者可以同时成立。
        const rt = p.runtime
        let meta
        if (isLazy) {
          if (rt && rt.running) meta = '懒加载 · 已唤醒'
          else if (rt && rt.absent) meta = '懒加载 · 等待挂载'
          else if (inBundles) meta = `懒加载 · 已暂停（${delaySec}s 后唤醒）`
          else meta = '懒加载 · 已暂停（不在启用列表，无法唤醒）'
        } else {
          if (rt && rt.running) meta = '正常启动'
          else if (rt && rt.absent) meta = '未启用 · 未加载'
          else if (inBundles) meta = '正常启动 · 未加载'
          else meta = '未启用'
        }
        const isNoLazyTab = tab === 'noLazy'
        // 宿主对每个插件做了「能否懒加载」静态体检，结果随 /state 下发。
        // supported=false 时：开关置灰、不开，并在行内直接给出原因 ——
        // 用户不用点一下才知道不支持。已在懒加载名单里的行不拦（它已经在用）。
        const elig = p.lazyEligibility ?? null
        const blockedByEligibility = !isLazy && elig !== null && elig.supported === false
        // 是否按「警告」呈现：**默认是**，只有宿主明确说 info 才降级成灰字。
        // 这样即使 payload 里没有 severity 字段（宿主旧代码），也仍然显示橙色警告，
        // 不会静默退回主题默认的白色。
        const isWarn = elig !== null && elig.severity !== 'info'
        // 内置包（本插件 / dshmarket / dsh-mnemon）：能列出来但不许操作。
        // 列出来是为了让人看到「它在、为什么不能动」，而不是整行消失让人以为没装。
        // 内置包的三种呈现由宿主 builtinMode 决定（@deepseek-ai/* 已不下发）：
        //   'no-switch'  不给开关；
        //   'locked-off' 开关显示成「关」且点不动 —— 它不参与懒加载，
        //                所以「开」应该是关的，只是这个关是锁死的。
        const isBuiltin = p.builtin === true
        const builtinMode = p.builtinMode ?? null
        const hideSwitch = isBuiltin && builtinMode === 'no-switch'
        const lockedOff = isBuiltin && builtinMode === 'locked-off'
        // 白名单来源标注：按钮加的项卸载后自动消失，手动输入的项永久保留
        let srcTag = ''
        if (isNoLazyTab && noLazySet.has(p.name)) {
          srcTag = noLazyAutoSet.has(p.name) ? ' · 自动（卸载后消失）' : ' · 手动（永久保留）'
        }
        if (isBuiltin) srcTag += ' · 内置'

        const initial = String(p.displayName || p.name).replace(/^@/, '').charAt(0).toUpperCase()

        return h(
          'div',
          { key: p.name, style: S.row },
          // 图标
          h(
            'div',
            { style: S.iconBox },
            p.iconUrl
              ? h('img', {
                  src: p.iconUrl,
                  alt: '',
                  style: S.iconImg,
                  onError: (e) => {
                    e.currentTarget.style.display = 'none'
                    const sib = e.currentTarget.nextSibling
                    if (sib) sib.style.display = 'flex'
                  },
                })
              : null,
            h(
              'div',
              { style: { ...S.iconFallback, display: p.iconUrl ? 'none' : 'flex' } },
              initial,
            ),
          ),
          // 文字
          h(
            'div',
            { style: S.rowMain },
            h('div', { style: S.pkgName }, p.displayName || p.name),
            p.description
              ? h('div', { style: S.pkgDesc }, p.description)
              : null,
            h(
              'div',
              { style: S.pkgMeta },
              `${p.name} · v${p.version}` + (p.hasClient ? ' · 有界面' : '') + ' · ' + meta + srcTag,
            ),
            // 「不能懒加载」的统一说明。
            // 这里只用 lazyEligibility —— 它已由宿主 explainIneligible 汇总了四类闸门
            // （内置黑名单 / 手写名单 / 用户白名单 / 静态体检），文案与点击时的拒绝理由
            // 完全一致。别再单独渲染 knownIncompatible，否则同一条原因会重复显示两遍。
            //
            // 配色由宿主的 severity 决定，面板不再按 source 猜：
            //   info → 普通灰字（正常状态：管理器自身、用户白名单、官方包）
            //   warn → 橙色警告（真问题：多行 bundle / 自省式 !!js / 运行时坑）
            //
            // 警告样式不再依赖「文字颜色能不能生效」，改成实心橙底警示条：
            //   background #d97706 + 深色字 + 加粗 + opacity 顶回 1。
            // 只要样式对象被应用，就一定是一块橙色条，不受主题覆盖文字色的影响。
            // （S.pkgMeta 自带 opacity 0.42，必须顶回 1，否则整块会变淡。）
            blockedByEligibility
              ? h(
                  'div',
                  isWarn
                    ? {
                        // 只改文字颜色（样式表里的 .dlm-warn 带 !important）；
                        // 排版保持和普通说明文字一致，不加背景/边框/加粗。
                        className: 'dlm-warn',
                        style: { ...S.pkgMeta, opacity: 1 },
                      }
                    : { style: { ...S.pkgMeta, opacity: 0.5 } },
                  isWarn
                    ? `⚠ 不支持懒加载：${elig.reason}`
                    : elig.reason,
                )
              : null,
          ),
          // 白名单按钮：内置包同样显示。
          // 内置包本来就走不到懒加载那一步（闸门会拒），但把结论写进白名单
          // 仍然有价值：它会被归到「白名单」页签，语义上更明确，也方便统一管理。
          //
          // 内置包默认就在白名单里（宿主 ensureDefaultNoLazy 补的），
          // 所以「解除」对它们没有实际意义 —— 解除后下次启动/刷新会被补回，
          // 而且它们本来也无法懒加载。按钮照常给，但 title 说清楚这点。
          noLazySet.has(p.name)
            ? h(
                'button',
                {
                  type: 'button',
                  disabled: isBusy,
                  style: S.iconBtn,
                  title: isBuiltin
                    ? '内置包默认就在白名单里；解除也不会改变它不能懒加载的事实（下次启动会被补回）'
                    : '已在白名单中，点击解除（解除后仍不可懒加载则说明是内置限制）',
                  onClick: () => void setNoLazy(p.name, false),
                },
                isNoLazyTab ? '解除' : '白名单中',
              )
            : h(
                'button',
                {
                  type: 'button',
                  disabled: isBusy,
                  style: S.iconBtn,
                  title: '标记为「不能懒加载」，写进 config.noLazyPackages，以后不再被设为懒加载',
                  onClick: () => void setNoLazy(p.name, true),
                },
                '禁止懒加载',
              ),
          // 懒加载开关：白名单页签下的插件本来就不能懒加载，不显示开关；
          // 内置包按 builtinMode 决定：'no-switch' 不显示，'locked-off' 显示成「关」但点不动。
          isNoLazyTab || hideSwitch
            ? null
            : lockedOff
              ? h(
                  'button',
                  {
                    type: 'button',
                    // 它是一个「关」的开关：不参与懒加载，所以开是关的。
                    // 但这个关是锁死的（插件硬性不支持），所以置灰、点不动。
                    disabled: true,
                    style: {
                      ...S.switch,
                      background: 'rgba(128,128,128,0.35)',
                      cursor: 'not-allowed',
                    },
                    title: elig?.reason ?? '内置包，不能参与懒加载',
                  },
                  h('span', {
                    style: { ...S.knob, transform: 'translateX(2px)' },
                  }),
                )
              : h(
                'button',
                {
                  type: 'button',
                  // 体检不通过且当前没开：直接置灰，点了也只会被宿主拒。
                  // 已在懒加载中的行仍允许点一下关掉（不能把人锁死）。
                  disabled: isBusy || blockedByEligibility,
                  onClick: () => {
                    if (blockedByEligibility) {
                      // 置灰按钮理论上点不到，但键盘/程序触发仍可能进这里，
                      // 直接把拒绝原因摊开，不要静默无反应。
                      setBlockPrompt({ package: p.name, reason: elig.reason, code: elig.code })
                      return
                    }
                    void toggle(p.name, !isLazy)
                  },
                  style: {
                    ...S.switch,
                    background: isLazy ? '#4d6bfe' : 'rgba(128,128,128,0.35)',
                    opacity: isBusy || blockedByEligibility ? 0.4 : 1,
                    cursor: blockedByEligibility ? 'not-allowed' : 'pointer',
                  },
                  title: blockedByEligibility
                    ? `不支持懒加载：${elig.reason}`
                    : (isLazy ? '点击移出懒加载' : '点击加入懒加载'),
                },
                h('span', {
                  style: {
                    ...S.knob,
                    transform: isLazy ? 'translateX(18px)' : 'translateX(2px)',
                  },
                }),
              ),
        )
      }

      // 版本状态条：把 versionInfo 的四种状态翻译成一行可读文字 + 一个重查按钮。
      // 语义化版本比较在宿主端做，这里只负责显示。
      const renderVersionBar = () => {
        const btn = h(
          'button',
          {
            type: 'button',
            style: S.verBtn,
            disabled: checkingVersion,
            title: '直接从 npm registry 查询最新版本（绕过市场目录缓存）',
            onClick: () => void checkVersion(true),
          },
          checkingVersion ? '检测中…' : '检测更新',
        )

        if (versionInfo === null) {
          return h(
            'div',
            { style: S.verBar },
            h('span', { style: S.verText },
              h('span', { style: S.verMuted }, '版本检测中…')),
            btn,
          )
        }

        const cur = versionInfo.current ?? '?'
        const latest = versionInfo.latest ?? null

        // 检测失败：网络或 registry 不可达，不影响其它功能
        if (versionInfo.ok !== true || latest === null) {
          return h(
            'div',
            { style: S.verBar },
            h('span', { style: S.verText },
              `当前版本 ${cur}`,
              h('span', { style: S.verMuted }, ' · 无法检测最新版'),
              versionInfo.error
                ? h('span', { style: S.verMuted }, `（${String(versionInfo.error).slice(0, 80)}）`)
                : null),
            btn,
          )
        }

        // 本地比线上还新：开发态常见（改了代码没发版）
        if (versionInfo.ahead === true) {
          return h(
            'div',
            { style: S.verBar },
            h('span', { style: S.verText },
              `版本 ${cur}`,
              h('span', { style: S.verMuted }, ` · 线上 ${latest} · 本地开发态领先`)),
            btn,
          )
        }

        if (versionInfo.hasUpdate === true) {
          return h(
            'div',
            { style: S.verBar },
            h('span', { style: S.verText },
              `版本 ${cur}`,
              h('span', { style: S.verUp }, ` → ${latest} 有新版本`),
              h('span', { style: S.verMuted }, '（市场目录每日构建，可能滞后；可直接从 npm 更新）')),
            btn,
          )
        }

        return h(
          'div',
          { style: S.verBar },
          h('span', { style: S.verText },
            `版本 ${cur}`,
            h('span', { style: S.verOk }, ' · 已是最新')),
          btn,
        )
      }

      return h(
        'div',
        { style: S.wrap },
        h(
          'h2',
          { style: { ...S.h2, display: 'flex', alignItems: 'center', gap: 8 } },
          '懒加载管理',
          // 客户端构建标记：用于区分「宿主版本」与「渲染进程实际加载的 client.js 版本」。
          // 宿主版本可能已是新版，但渲染进程可能还在用旧的 client 缓存；
          // 看到这个标记变了，才说明 UI 代码真的换新了。
          h(
            'span',
            { style: { fontSize: 11, fontWeight: 400, opacity: 0.45 } },
            'UI 1.5.5',
          ),
          // 仓库与反馈入口：与 dsh-archive-manager 同款「图标 + 文案」小按钮，
          // 新标签页打开，不打断当前设置页
          h(
            'span',
            { style: S.headerRight },
            h(
              'a',
              {
                className: 'dlm-pill',
                style: S.pill,
                href: REPO_URL,
                target: '_blank',
                rel: 'noreferrer',
                title: 'GitHub 仓库',
              },
              h(GitHubIcon),
              'GitHub',
            ),
            h(
              'a',
              {
                className: 'dlm-pill',
                style: S.pill,
                href: ISSUES_URL,
                target: '_blank',
                rel: 'noreferrer',
                title: '报告问题、提需求',
              },
              h(FeedbackIcon),
              '问题反馈',
            ),
          ),
        ),

        h(
          'p',
          { style: S.hint },
          `打开开关的插件不在启动时加载，DSH 启动后 ${delaySec} 秒自动挂载，改动需重启 DSH 生效。` +
            `「禁止懒加载」是硬约束，写进白名单后该插件永远不会被设为懒加载。`,
        ),

        // 版本检测状态条（市场目录可能滞后于 npm，这里直连 registry）
        renderVersionBar(),

        // Tab
        h(
          'div',
          { style: S.tabs },
          h(
            'button',
            {
              type: 'button',
              style: tab === 'main' ? S.tabActive : S.tab,
              onClick: () => setTab('main'),
            },
            `插件 (${mainRows.length})`,
          ),
          h(
            'button',
            {
              type: 'button',
              style: tab === 'noLazy' ? S.tabActive : S.tab,
              onClick: () => setTab('noLazy'),
            },
            `白名单 (${noLazyRows.length})`,
          ),
        ),

        error ? h('div', { style: S.error }, error) : null,
        toast ? h('div', { style: S.toast }, toast) : null,

        // 「不能懒加载」被拒：说明原因 + 按 source 给对应的操作按钮，开关不打开
        blockPrompt !== null
          ? h(
              'div',
              { style: S.blockCard },
              h('div', { style: S.blockHead },
                `「${blockPrompt.package}」不支持懒加载，已取消打开`),
              h('div', { style: S.blockReason }, blockPrompt.reason),
              h(
                'div',
                { style: S.blockActions },
                // 静态体检拒绝 → 加入白名单；白名单挡住 → 移出白名单；硬约束 → 无操作
                blockPrompt.action === 'block'
                  ? h(
                      'button',
                      {
                        type: 'button',
                        style: S.btn,
                        disabled: busy !== '',
                        onClick: () => void blockAndDismiss(),
                      },
                      '加入白名单',
                    )
                  : null,
                blockPrompt.action === 'unblock'
                  ? h(
                      'button',
                      {
                        type: 'button',
                        style: S.btn,
                        disabled: busy !== '',
                        onClick: () => void unblockAndDismiss(),
                      },
                      '移出白名单并重试',
                    )
                  : null,
                h(
                  'button',
                  {
                    type: 'button',
                    style: S.btn,
                    onClick: () => setBlockPrompt(null),
                  },
                  '知道了',
                ),
                h('span', { style: S.hint },
                  blockPrompt.action === 'block'
                    ? '加入白名单后，该插件永远不会被设为懒加载（仍是开机正常加载）。'
                    : blockPrompt.action === 'unblock'
                      ? '这是你自己在白名单里标记的，移出后即可开启懒加载。'
                      : '这是插件的硬性限制，无法通过白名单绕过。'),
              ),
            )
          : null,

        h(
          'div',
          { style: S.toolbar },
          h('button', { type: 'button', style: S.btn, onClick: () => void reload() }, '刷新'),
          h('button', { type: 'button', style: S.btn, onClick: () => void loadLogs() }, '启动日志'),
          h('span', { style: S.count }, `懒加载中 ${lazySet.size} 个`),
        ),

        // 白名单页签：手动输入包名添加（不限于已安装的插件）
        tab === 'noLazy'
          ? h(
              'div',
              { style: S.addRow },
              h('input', {
                type: 'text',
                value: draftPkg,
                placeholder: '输入包名手动加入白名单，如 dsh-whale-widget',
                style: S.input,
                spellCheck: false,
                onChange: (e) => setDraftPkg(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void addManual()
                  }
                },
              }),
              h(
                'button',
                {
                  type: 'button',
                  style: S.btn,
                  disabled: busy !== '' || draftPkg.trim() === '',
                  onClick: () => void addManual(),
                },
                '加入白名单',
              ),
            )
          : null,

        h(
          'div',
          { style: S.list },
          rows.length === 0
            ? h(
                'div',
                { style: S.empty },
                tab === 'main'
                  ? '没有插件'
                  : '白名单为空 —— 可在上方输入包名，或在插件页签点「禁止懒加载」',
              )
            : rows.map(renderRow),
        ),

        showLogs
          ? h(
              'div',
              { style: S.logPanel },
              h(
                'div',
                { style: S.logHead },
                h('strong', null, '启动日志（保留 7 天）'),
                h('button', { type: 'button', style: S.btn, onClick: () => setShowLogs(false) }, '关闭'),
              ),
              logs === null
                ? h('div', { style: S.empty }, '加载中…')
                : logs.length === 0
                  ? h('div', { style: S.empty }, '暂无日志')
                  : h(
                      'div',
                      { style: S.logList },
                      logs.slice(0, 20).map((r, i) => {
                        const d = new Date(r.at ?? 0)
                        const pad = (n) => String(n).padStart(2, '0')
                        const ts =
                          `${d.getMonth() + 1}/${d.getDate()} ` +
                          `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
                        const results = Array.isArray(r.results) ? r.results : []
                        const span =
                          typeof r.hostUptimeMsAtApply === 'number' && typeof r.hostUptimeMsAtWakeDone === 'number'
                            ? r.hostUptimeMsAtWakeDone - r.hostUptimeMsAtApply
                            : null
                        const okCount = results.filter((x) => x.ok).length
                        const failCount = results.length - okCount
                        const maxMs = results.reduce((m, x) => Math.max(m, x.ms ?? 0), 0)

                        return h(
                          'div',
                          { key: i, style: S.logCard },
                          h(
                            'div',
                            { style: S.logCardHead },
                            h('span', { style: S.logTime }, ts),
                            h(
                              'span',
                              { style: failCount === 0 ? S.badgeOk : S.badgeFail },
                              failCount === 0
                                ? `${okCount}/${results.length} 成功`
                                : `${okCount}/${results.length} 成功，${failCount} 失败`,
                            ),
                            span !== null ? h('span', { style: S.logSum }, `唤醒共 ${span}ms`) : null,
                            maxMs > 0 ? h('span', { style: S.logSum }, `最慢 ${maxMs}ms`) : null,
                            typeof r.hostPid === 'number' ? h('span', { style: S.logTime }, `pid ${r.hostPid}`) : null,
                          ),
                          results.length === 0
                            ? h('div', { style: S.hint }, r.note ?? '无懒加载包')
                            : h(
                                'div',
                                { style: S.logPkgList },
                                results.map((x, j) => {
                                  const ms = x.ms ?? 0
                                  // 条形按本次最慢包归一化，最低 4% 保证可见
                                  const pct = maxMs > 0 ? Math.max(4, Math.round((ms / maxMs) * 100)) : 4
                                  const color = x.ok === false ? '#dc2626' : ms > 1000 ? '#d97706' : '#16a34a'
                                  return h(
                                    'div',
                                    { key: j, style: S.logPkgRow },
                                    h('span', { style: x.ok === false ? S.badgeFail : S.badgeOk }, x.ok === false ? '✗' : '✓'),
                                    h('span', { style: S.logPkgName, title: x.package }, x.package),
                                    h(
                                      'span',
                                      { style: S.barTrack },
                                      h('span', { style: { ...S.barFill, width: `${pct}%`, background: color } }),
                                    ),
                                    h('span', { style: S.logPkgMs }, `${ms}ms`),
                                    x.preActive === false
                                      ? h('span', { style: S.badgeOk, title: '唤醒前该行没有实例，确实被延迟了' }, '已延迟')
                                      : x.preActive === true
                                        ? h('span', { style: S.badgeWarn, title: '唤醒前已有实例，说明是重复唤醒或热重载' }, '已存在')
                                        : null,
                                  )
                                }),
                              ),
                          r.reason ? h('div', { style: { ...S.hint, color: '#dc2626' } }, r.reason) : null,
                        )
                      }),
                    ),
            )
          : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'dsh-lazy-mount',
              order: 60,
              label: () => '懒加载',
            },
            LazyMountSection,
          ),
        )
      },
    }
  },
})
