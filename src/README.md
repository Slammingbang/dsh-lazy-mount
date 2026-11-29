# dsh-lazy-mount

为 DeepSeek Harness（dsh）准备的**插件懒加载管理器**：把重型插件的加载推迟到窗口可用之后，并在设置面板里选择延迟哪些插件。

> Defer heavy plugin activation until after the window is usable, with a settings page to pick which plugins.

## 安装

```bash
dsh plugin install dsh-lazy-mount
```

装好后打开 **设置 → 懒加载**，勾选要延迟的插件。

## 它做什么、不做什么

**能做**：让指定插件不在启动时加载，改为启动约 5 秒后唤醒。功能不丢，只是晚几秒就绪。

**不能做**：让窗口更早出现。dsh 桌面壳的显示顺序固定为「全部插件加载完 → 发 ready → 才 window.show()」，窗口一定晚于所有插件就绪。

各插件前端体积、缓存冷热才是启动耗时的大头，与本插件无关。如果期望「装了快一倍」，那不是它。

## 完整文档

设计原理、三个容易踩的坑、启动日志字段、已知限制与实测数据，都在仓库里：

**<https://github.com/Slammingbang/dsh-lazy-mount>**

- [工作原理与设计约束](https://github.com/Slammingbang/dsh-lazy-mount#工作原理给想看代码的人)
- [已知问题与待办](https://github.com/Slammingbang/dsh-lazy-mount/blob/main/docs/KnownIssues.md)

## License

MIT
