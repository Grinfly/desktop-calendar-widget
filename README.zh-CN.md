<div align="center">

# 蚕豆 · CanDo

**把日历和待办，轻轻放在桌面上。**

<br />

[![Version](https://img.shields.io/badge/version-0.2.2-blue?style=flat-square)](./src/lib/version.ts)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D6?style=flat-square)](#)
[![GitHub](https://img.shields.io/badge/GitHub-Grinfly%2Fdesktop--calendar--widget-181717?style=flat-square&logo=github)](https://github.com/Grinfly/desktop-calendar-widget)
[![Tauri](https://img.shields.io/badge/Tauri-2-FFC131?style=flat-square&logo=tauri&logoColor=black)](https://tauri.app)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)

**[English](./README.md)** | **简体中文**

</div>

---

**蚕豆（CanDo）** 是一款 Windows 桌面日历待办小组件。名字来自「Calendar + Todo」，谐音 Can Do / 蚕豆——能办、好记。

小巧、透明、可钉在桌面上，帮你一眼看到日期和今天要做什么。农历、节气和节日以扩展包单独安装。

## 功能亮点

| 模块 | 说明 |
|------|------|
| 月历视图 | 公历月历；安装农历扩展后显示农历 / 节气 / 节日 |
| 待办进度 | 日期下方彩色横线：黄色=未完成，绿色=已完成，按比例分段 |
| 当日待办 | 添加、勾选、编辑、删除；支持行颜色与长文本展开 |
| 长期待办 | 不绑定日期的任务；支持备注、颜色、进行中筛选及安排到今天 |
| 备注图片 | Ctrl+V 粘贴截图，点击备注里的图片锚点或缩略图打开独立预览，支持缩放、拖动和切图 |
| 钉住模式 | 悬浮置顶 / 贴到桌面（关闭置顶，融入壁纸层） |
| 透明背景 | 设置中调节不透明度 20%–100% |
| 系统托盘 | 直接打开今日待办、本月日历和设置 |
| 任务栏时钟 | 点击主屏或副屏的任务栏时间打开今日待办，支持钉住、缩放与尺寸记忆 |
| 到点提醒 | 长期待办支持单次和按星期重复提醒，需保持蚕豆在后台运行 |
| 个性化设置 | 支持开机自启、自定义背景图片和调节图片浓度。 |
| 应用更新 | 从 GitHub Releases 检查并安装签名更新，v0.1.8 用户需先手动安装 v0.2.0 |
| 小蚕豆模式 | 在设置中开启，把窗口缩成可拖动的蚕豆图标；点击打开今天的待办，使用标题栏按钮收起 |
| 本地存储 | 数据保存在 `%APPDATA%/desktop-calendar-widget/data.json` |
| 扩展 | 设置中从 `.cando-ext` 文件安装；未安装的功能不进主程序 |

## 截图

<p align="center">
  <table>
    <tr>
      <td align="center"><img src="docs/screenshots/calendar.png" alt="月历视图" width="240" /></td>
      <td align="center"><img src="docs/screenshots/tasks-color.png" alt="待办列表与行颜色" width="240" /></td>
      <td align="center"><img src="docs/screenshots/tasks-empty.png" alt="空待办与添加输入" width="240" /></td>
    </tr>
  </table>
</p>

<p align="center">
  <sub>月历视图 · 待办与行颜色 · 添加待办</sub>
</p>

## 环境要求

- Windows 10 / 11
- Node.js 18+
- Rust（MSVC toolchain）
- Visual Studio 2022 C++ 工具链
- Windows 10 SDK
- WebView2（通常已预装）

## 开发

```bash
git clone https://github.com/Grinfly/desktop-calendar-widget.git
cd desktop-calendar-widget
npm install
npm run tauri dev
```

若 Git Bash 下 Rust 链接失败，请使用：

```bash
scripts/build-windows.bat
```

## 打包

```bash
scripts/build-windows.bat
```

安装包输出目录：`src-tauri/target/release/bundle/`

## 扩展

主程序不含农历。扩展包（`.cando-ext`）需单独构建并在设置中安装：

```bash
npm run build:ext:lunar
```

产物：`dist-extensions/lunar.cando-ext`。打开设置 → 安装扩展，选中该文件。卸载后扩展目录会从 `%APPDATA%/desktop-calendar-widget/extensions/` 删除。

扩展开发接口、兼容规则和示例见 [扩展开发文档](docs/extensions.md)。API 1 支持任务读写、事件订阅、独立存储、首页/设置面板和启停清理。

## 技术栈

- **前端**：React 19 · TypeScript · Vite
- **桌面**：Tauri 2
- **日期**：date-fns；农历扩展使用 lunar-javascript

## 品牌资源

图标与品牌预览见 [`branding/`](./branding/) 目录。

---

<div align="center">

**蚕豆 · CanDo** — 轻量桌面，把今天看清楚。

</div>
