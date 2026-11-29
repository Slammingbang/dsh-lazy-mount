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

      const reload = useCallback(async () => {
        setError('')
        try {
          const data = await apiGet('/state')
          setConfig(data.config ?? { lazyPackages: [], excludedPackages: [] })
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
      const bundleSet = useMemo(() => new Set(bundles), [bundles])

      // 按 excluded 分组，保持 Host 给的顺序（= config.order 稳定序）
      const mainRows = useMemo(() => installed.filter((p) => !p.excluded), [installed])
      const excludedRows = useMemo(() => installed.filter((p) => p.excluded), [installed])

      if (loading) return h('div', { style: S.wrap }, '加载中…')

      const delaySec = Math.round((config.delayMs ?? 5000) / 1000)
      const rows = tab === 'main' ? mainRows : excludedRows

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
          ),
          // 排除 / 恢复按钮
          h(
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
          // 懒加载开关（排除页也保留，方便直接切换）
          h(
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
          `打开开关的插件不在启动时加载，DSH 启动后 ${delaySec} 秒自动挂载。改动需重启 DSH 生效。点「排除」可把不关心的插件移到第二个页签。`,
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

        h(
          'div',
          { style: S.list },
          rows.length === 0
            ? h('div', { style: S.empty }, tab === 'main' ? '没有插件' : '没有已排除的插件')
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
                      logs.slice(0, 100).map((r, i) => {
                        const d = new Date(r.at ?? 0)
                        const ts =
                          `${d.getMonth() + 1}/${d.getDate()} ` +
                          `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
                        const okCount = (r.results ?? []).filter((x) => x.ok).length
                        const total = (r.results ?? []).length
                        const summary =
                          r.event === 'lazy-mount'
                            ? `懒加载 ${total} 个 · ${okCount} 成功`
                            : r.note ?? r.event ?? '?'
                        return h(
                          'div',
                          { key: i, style: S.logRow },
                          h('span', { style: S.logTime }, ts),
                          h('span', { style: S.logSum }, summary),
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
