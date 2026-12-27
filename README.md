<div align="center">

**简体中文** · [English](./README.en.md)

![蚕豆 CanDo — 把今天，放在桌面上。](docs/screenshots/v0.2.2/hero-zh.png)

[![GitHub release](https://img.shields.io/github/v/release/Grinfly/desktop-calendar-widget?style=flat-square&color=218454)](https://github.com/Grinfly/desktop-calendar-widget/releases/latest)
![Windows 10 / 11](https://img.shields.io/badge/Windows-10%20%2F%2011-176fbc?style=flat-square)
[![GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-7360ad?style=flat-square)](./LICENSE)

**[下载 Windows 版](https://github.com/Grinfly/desktop-calendar-widget/releases/latest)** · [官方网站 ↗](https://www.cando.xin/) · [更新日志](https://github.com/Grinfly/desktop-calendar-widget/releases) · [问题反馈](https://github.com/Grinfly/desktop-calendar-widget/issues)

</div>

**蚕豆（CanDo）** 是一款开源的 Windows 桌面日历。点开日期写下待办，回到月历就能看到每天的完成进度。还没定日期的事，先放进长期待办。

## 核心功能

| 功能 | 用法 |
| --- | --- |
| 每日待办 | 用颜色区分任务，拖动调整顺序，复制前一天或指定日期的待办。 |
| 长期待办 | 在备注里粘贴截图，按状态筛选任务，给重要事项设置单次或重复提醒。 |
| 任务栏入口 | 开启「替换系统时间日期面板」后，点主屏或副屏的时钟就能打开今天的待办。 |
| 桌面外观 | 窗口可置顶、调整大小。背景不透明度可调至 0%–100%，也可以使用本地图片。 |
| 数据与备份 | 待办保存在本机。通过「设置 → 待办备份」导出或导入记录。 |
| 启动与更新 | 可选开机自启，在应用内检查并安装更新。 |

## 界面预览

以下图片使用 v0.2.2 的网页演示组件和示例数据。月历中的农历、节气和节日来自可选扩展。

<table>
  <tr><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/calendar.png" width="400" alt="月历与农历扩展"><br><b>月历与农历扩展</b></td><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/tasks.png" width="400" alt="每日待办与颜色标记"><br><b>每日待办与颜色标记</b></td></tr>
  <tr><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/long.png" width="400" alt="长期待办与状态筛选"><br><b>长期待办与状态筛选</b></td><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/alarm.png" width="400" alt="到点提醒与重复日期"><br><b>到点提醒与重复日期</b></td></tr>
</table>

## 快速上手

1. 在 [最新发行版](https://github.com/Grinfly/desktop-calendar-widget/releases/latest) 的 **Assets** 中下载 Windows 10 / 11 x64 版本。常规安装选 `*-setup.exe`，免安装选 `*-portable.exe`。
2. 打开蚕豆，点今天的日期，输入一条待办，按回车保存。
3. 如需提醒，进入「长期待办」，添加任务后点旁边的铃铛，选好时间和重复日期后保存。

**提醒需要蚕豆保持运行。** 可以把窗口收到托盘。退出程序或电脑休眠期间错过的提醒会在恢复运行后补发。

## 安装扩展

从 [发行页](https://github.com/Grinfly/desktop-calendar-widget/releases/latest) 下载所需的 `.cando-ext` 文件，在「设置 → 扩展 → 安装扩展」中选中它。

| 扩展包 | 功能 |
| --- | --- |
| `lunar.cando-ext` | 农历、节气和节日 |
| `typography.cando-ext` | 字体、字形、文字颜色和自动对比度 |
| `world-invasion.cando-ext` | 根据天气、地震等实时信息显示特效，需联网 |

扩展与主程序共享页面环境，当前没有安全沙箱。请只安装来自可信来源的扩展。

## 开发

使用 React 19、TypeScript、Vite 和 Tauri 2 构建。开发环境需要 Node.js、Rust（MSVC）、Visual Studio 2022 C++ 生成工具、Windows SDK 和 WebView2。

```sh
git clone https://github.com/Grinfly/desktop-calendar-widget.git
cd desktop-calendar-widget
npm ci
npm run tauri dev
```

扩展 API 1 支持待办读写、事件订阅、独立存储和面板注册。参考 [开发指南](docs/extensions.md) 和 [示例扩展](extensions/sdk-example/)。

```sh
npm run test:extensions
npm run build:extension -- sdk-example
npm run build:ext:lunar
```

扩展包输出至 `dist-extensions/`。构建签名发行版需配置 `TAURI_SIGNING_PRIVATE_KEY`，再运行 `npm run build:windows`。安装包位于 `src-tauri/target/release/bundle/`。

---

[GPL-3.0-only](LICENSE) · [品牌资源](branding/)
