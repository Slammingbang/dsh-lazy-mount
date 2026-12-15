# dsh-lazy-mount

为 DeepSeek Harness（dsh）准备的**插件懒加载管理器**：把重型插件的加载推迟到窗口可用之后，并在设置面板里选择延迟哪些插件。

> Defer heavy plugin activation until after the window is usable, with a settings page to pick which plugins.

## 界面预览

![懒加载管理面板 · 插件页预览：逐个开关是否懒加载](docs/assets/preview-plugins.png)

![懒加载管理面板 · 白名单页预览：不能懒加载的包可解除或手动加入](docs/assets/preview-whitelist.png)

![启动日志预览：每次启动逐包唤醒耗时与成功与否](docs/assets/preview-startup-log.png)

## 安装

```bash
dsh plugin install dsh-lazy-mount
```

装好后打开 **设置 → 懒加载**，勾选要延迟的插件。

## 它做什么、不做什么

**能做**：让指定插件不在启动时加载，改为启动约 5 秒后唤醒。功能不丢，只是晚几秒就绪。

**不能做**：让窗口更早出现。dsh 桌面壳的显示顺序固定为「全部插件加载完 → 发 ready → 才 window.show()」，窗口一定晚于所有插件就绪。

各插件前端体积、缓存冷热才是启动耗时的大头，与本插件无关。如果期望「装了快一倍」，那不是它。

## 面板能做什么

设置 → 懒加载，两个页签：

- **插件**：逐个开关「是否懒加载」。不支持的插件开关直接置灰并给出原因。
- **白名单**：被标记为「不能懒加载」的包，可解除，也可手动输入包名加入（支持 `@scope/name`）。

另外：

- **仓库与反馈入口**：标题行右侧的「GitHub」/「问题反馈」药丸按钮，在浏览器新标签页直接打开。
- **开启前体检**：点开关时静态分析该插件的 bundle patch，判断外部禁用主行会不会把它弄坏；
  不通过就拒绝打开、不写任何配置，并提示加入白名单。
- **版本检测**：状态条直连 npm registry 显示「当前 / 最新」版本，不受市场目录滞后影响。
- **改动下次启动生效**：当前这次启动内改开关只写配置、不重载插件，避免插件当场被卸载。

## DSH 版本兼容

同一个包同时适配新旧宿主：`0.2.2-rc.2` 及以后由宿主在路由分发前完成准入并把 `peer`
交给 handler，本插件收到 `peer` 即放行；更早的宿主没有这道准入，插件回落到自查。
两者都拿不到时按 503 失败关闭（校验不可用时宁可让面板报错，也不把写接口暴露出去）。

## 完整文档

设计原理、三个容易踩的坑、启动日志字段、已知限制与实测数据，都在仓库里：

**<https://github.com/Slammingbang/dsh-lazy-mount>**

- [工作原理与设计约束](https://github.com/Slammingbang/dsh-lazy-mount#工作原理给想看代码的人)
- [已知问题与待办](https://github.com/Slammingbang/dsh-lazy-mount/blob/main/KnownIssues.md)

## License

MIT
