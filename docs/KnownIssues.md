# 已知问题与待办

本文件随仓库走 Git。Mnemon 那边只保留索引，不作为正文来源。

最后更新：2026-11-29

---

## 待实现

### R1 · 市场上已关闭的插件不应出现在懒加载面板

**需求原文**：
> 市场上关闭的，懒加载这个插件上就不需要显示了，也不再管。如果市场的插件是开启状态，懒加载也是开启状态，那么就走懒加载。

**期望行为矩阵**：

| 插件市场 | 懒加载开关 | 期望结果 |
|---|---|---|
| 关闭 | 任意 | 面板**不显示**该插件，完全不介入 |
| 开启 | 开启 | 走懒加载（延迟唤醒） |
| 开启 | 关闭 | 正常启动（立即加载） |

**当前问题**：

`index.js` 的 `apply()` 里有一段「迁移旧配置」逻辑，会强制把懒加载包加回 bundles：

```js
// index.js apply() 内
for (const p of cfg.lazyPackages) {
  if (!bundles.includes(p) && isManageable(p)) {
    bundles.push(p)      // 用户在市场关掉后，下次启动又被加回 → 关不掉
    changed = true
  }
}
```

**修改方向**：

- 懒加载包**不在 bundles 里** → 视为用户主动关闭 → 从 `lazyPackages` 移除，且**不写回** bundles
- `/state` 与面板列表过滤掉不在 bundles 的包

**必须保留的约束**：

bundles 决定「设置页是否可编辑」，patch 决定「是否加载」。不能把包从 bundles 彻底删掉，只能改「关了就移出懒加载名单」。

**待确认**：

用户在市场重新开启该插件时，是否要自动恢复到懒加载名单？
- 若「否」：实现简单，用户需手动再打开开关
- 若「是」：需额外持久化「曾经懒加载过」的历史名单

---

## 待查

### B2 · `/api/dsh-lazy-mount/state` 返回 401

**现象**：2026-11-29 起该接口从免鉴权变为 `401 unauthorized`。对照组 `/api/nonexistent-xyz` 同样 401，说明**鉴权发生在路由匹配之前**。

**影响**：无法用 curl 快速自检，只能读磁盘文件。

**待查**：DSH 是否升级后加了全局 host 鉴权。若确认，需改用带 cookie 的请求（cookie 可从 `D:\aitools\dsh\home\.credentials.yaml` 的 `client-connection/browser-session` 派生）。

---

## 已修复

### B1 · 插件完全不生效（2026-11-29 修复，`a4ecc6a`）

**现象**：重启后懒加载毫无反应，当日 jsonl 无新增记录，`apply.log` 也不生成。

**根因**：包名从 `@local/dsh-lazy-mount` 改为 `dsh-lazy-mount` 时改了 4 处，漏了第 5 处 —— **插件包自己的 bundle patch** `src/lazy-mount/cordis.patch.yml`：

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

---

## 环境备忘

| 项 | 值 |
|---|---|
| 插件源码 | `D:\项目\dsh工具\懒加载插件\src\lazy-mount` |
| profile | `D:\aitools\dsh\home\profiles\desktop` |
| 挂载方式 | junction `node_modules\dsh-lazy-mount` → 源码目录 |
| 状态文件 | `.dsh-lazy-mount/config.json` |
| 启动结果日志 | `.dsh-lazy-mount/logs/<日期>.jsonl` |
| apply 痕迹 | `.dsh-lazy-mount/apply.log`（每次启动一行，无需开关） |
| 调试日志 | 设 `LAZY_MOUNT_DEBUG=1`，输出到 `DSH_HOME\.dsh-lazy-mount\debug.log` |

> 注意：调试开关是 `LAZY_MOUNT_DEBUG`，不是 `DSH_LAZY_MOUNT_DEBUG`（已改名且不兼容旧名）。
