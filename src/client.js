/**
 * dsh-lazy-mount — Client 端
 *
 * Settings 里的「懒加载」页：
 *   Tab 1「插件」  — 未排除的插件，可开关懒加载，每行有排除按钮
 *   Tab 2「已排除」 — 被排除的插件，可恢复
 *
 * 开关后列表位置不变（Host 端用 config.order 保序）。
 */

window.__ModuleLoader__.load({
  id: 'dsh-lazy-mount',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/api/dsh-lazy-mount'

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
      if (!res.ok || data.ok === false) throw new Error(data.error ?? 'HTTP ' + res.status)
      return data
    }

    const S = {
      wrap: { padding: '4px 2px', fontSize: 13, color: 'inherit' },
      h2: { fontSize: 16, fontWeight: 600, margin: '0 0 6px' },
      hint: { fontSize: 12, opacity: 0.65, margin: '0 0 14px', lineHeight: 1.6 },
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

    function LazyMountSection() {
      const { useState, useEffect, useCallback, useMemo } = React

      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [config, setConfig] = useState({ lazyPackages: [], excludedPackages: [] })
      const [bundles, setBundles] = useState([])
      const [installed, setInstalled] = useState([])
      const [busy, setBusy] = useState('')
      const [toast, setToast] = useState('')
      const [tab, setTab] = useState('main')
      const [logs, setLogs] = useState(null)
      const [showLogs, setShowLogs] = useState(false)
      // 已知不能懒加载的插件及原因，由 /state 提供
      const [knownIncompatible, setKnownIncompatible] = useState([])
      // 白名单页签里手动输入包名用的草稿
      const [draftPkg, setDraftPkg] = useState('')

      const reload = useCallback(async () => {
        setError('')
        try {
          const data = await apiGet('/state')
          setConfig(data.config ?? { lazyPackages: [], excludedPackages: [] })
          setBundles(Array.isArray(data.bundles) ? data.bundles : [])
          setInstalled(Array.isArray(data.installed) ? data.installed : [])
          setKnownIncompatible(Array.isArray(data.knownIncompatible) ? data.knownIncompatible : [])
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

      const loadLogs = useCallback(async () => {
        try {
          const data = await apiGet('/logs')
          setLogs(Array.isArray(data.logs) ? data.logs : [])
          setShowLogs(true)
        } catch (e) {
          setError(String(e?.message ?? e))
        }
      }, [])

      const toggle = useCallback(
        async (pkgName, wantLazy) => {
          setBusy(pkgName)
          setError('')
          try {
            const r = await apiPost('/toggle', { package: pkgName, lazy: wantLazy })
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

      const exclude = useCallback(
        async (pkgName, wantExcluded) => {
          setBusy(pkgName)
          setError('')
          try {
            const r = await apiPost('/exclude', { package: pkgName, excluded: wantExcluded })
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

      const lazySet = useMemo(
        () => new Set(Array.isArray(config.lazyPackages) ? config.lazyPackages : []),
        [config.lazyPackages],
      )
      const noLazySet = useMemo(
        () => new Set(Array.isArray(config.noLazyPackages) ? config.noLazyPackages : []),
        [config.noLazyPackages],
      )
      // 后端 /state 返回的已知不兼容名单（含原因），按包名索引
      const knownIncompatibleOf = useCallback(
        (pkgName) => (knownIncompatible ?? []).find((x) => x.name === pkgName) ?? null,
        [knownIncompatible],
      )
      const setNoLazy = useCallback(
        async (pkgName, wantBlocked) => {
          setBusy(pkgName)
          setError('')
          try {
            const r = await apiPost('/noLazy', { package: pkgName, blocked: wantBlocked })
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
        await setNoLazy(name, true)
        setDraftPkg('')
      }, [draftPkg, noLazySet, setNoLazy])
      const bundleSet = useMemo(() => new Set(bundles), [bundles])

      // 按 excluded 分组，保持 Host 给的顺序（= config.order 稳定序）
      const mainRows = useMemo(() => installed.filter((p) => !p.excluded), [installed])
      const excludedRows = useMemo(() => installed.filter((p) => p.excluded), [installed])
      // 白名单页签：既包含已装插件里被拉黑的，也包含只存在于配置里的包名
      // （后者可能已卸载或不在 bundles，仍要能看到并解除）
      const noLazyRows = useMemo(() => {
        const list = []
        for (const name of noLazySet) {
          const hit = installed.find((p) => p.name === name)
          list.push(hit ?? { name, version: '?', displayName: name, description: '', missing: true })
        }
        return list
      }, [noLazySet, installed])

      if (loading) return h('div', { style: S.wrap }, '加载中…')

      const delaySec = Math.round((config.delayMs ?? 5000) / 1000)
      const rows = tab === 'main' ? mainRows : tab === 'excluded' ? excludedRows : noLazyRows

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
        const isExcludedTab = tab === 'excluded'
        const isNoLazyTab = tab === 'noLazy'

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
              `${p.name} · v${p.version}` + (p.hasClient ? ' · 有界面' : '') + ' · ' + meta,
            ),
            // 已知不能懒加载的插件：说明原因，避免用户反复尝试
            knownIncompatibleOf(p.name)
              ? h(
                  'div',
                  { style: { ...S.pkgMeta, color: '#d97706' } },
                  `⚠ ${knownIncompatibleOf(p.name).reason}`,
                )
              : null,
          ),
          // 排除 / 恢复按钮（白名单页签不显示，那里只有「解除」）
          isNoLazyTab
            ? null
            : h(
                'button',
                {
                  type: 'button',
                  disabled: isBusy,
                  style: S.iconBtn,
                  title: isExcludedTab ? '恢复到常用列表' : '从常用列表排除',
                  onClick: () => void exclude(p.name, !isExcludedTab),
                },
                isExcludedTab ? '恢复' : '排除',
              ),
          // 白名单按钮：把「此插件不能懒加载」的结论写进 config.noLazyPackages
          noLazySet.has(p.name)
            ? h(
                'button',
                {
                  type: 'button',
                  disabled: isBusy,
                  style: S.iconBtn,
                  title: '已在白名单中，点击解除（解除后仍不可懒加载则说明是内置限制）',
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
          // 懒加载开关：白名单页签下的插件本来就不能懒加载，不显示开关
          isNoLazyTab
            ? null
            : h(
                'button',
                {
                  type: 'button',
                  disabled: isBusy,
                  onClick: () => void toggle(p.name, !isLazy),
                  style: {
                    ...S.switch,
                    background: isLazy ? '#4d6bfe' : 'rgba(128,128,128,0.35)',
                    opacity: isBusy ? 0.5 : 1,
                  },
                  title: isLazy ? '点击移出懒加载' : '点击加入懒加载',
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

      return h(
        'div',
        { style: S.wrap },
        h('h2', { style: S.h2 }, '懒加载管理'),
        h(
          'p',
          { style: S.hint },
          `打开开关的插件不在启动时加载，DSH 启动后 ${delaySec} 秒自动挂载，改动需重启 DSH 生效。` +
            `「排除」只是不在这里显示；「禁止懒加载」是硬约束，写进白名单后该插件永远不会被设为懒加载。`,
        ),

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
              style: tab === 'excluded' ? S.tabActive : S.tab,
              onClick: () => setTab('excluded'),
            },
            `已排除 (${excludedRows.length})`,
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
                  : tab === 'excluded'
                    ? '没有已排除的插件'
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
