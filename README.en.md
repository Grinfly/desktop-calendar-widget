<div align="center">

[简体中文](./README.md) · **English**

![CanDo — Today, on your desktop.](docs/screenshots/v0.2.2/hero-en.png)

[![GitHub release](https://img.shields.io/github/v/release/Grinfly/desktop-calendar-widget?style=flat-square&color=218454)](https://github.com/Grinfly/desktop-calendar-widget/releases/latest)
![Windows 10 / 11](https://img.shields.io/badge/Windows-10%20%2F%2011-176fbc?style=flat-square)
[![GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-7360ad?style=flat-square)](./LICENSE)

**[Download for Windows](https://github.com/Grinfly/desktop-calendar-widget/releases/latest)** · [Website ↗](https://www.cando.xin/) · [Release notes](https://github.com/Grinfly/desktop-calendar-widget/releases) · [Report an issue](https://github.com/Grinfly/desktop-calendar-widget/issues)

</div>

**CanDo (蚕豆)** is an open-source desktop calendar for Windows. Select a date to add tasks, then return to the month view to see your progress at a glance. Keep tasks without a fixed date on the long-term list.

## Features

| Feature | What you can do |
| --- | --- |
| Daily tasks | Color-code tasks, drag to reorder them, or copy a list from yesterday or another date. |
| Long-term tasks | Paste screenshots into notes, filter by status, and set one-time or recurring reminders. |
| Taskbar clock | Enable the optional clock shortcut to open today’s tasks from the primary or secondary display. |
| Desktop appearance | Pin or resize the window, adjust background opacity from 0% to 100%, or choose a local image. |
| Local backups | Tasks stay on your computer. Export or import them under Settings → Task backup. |
| Startup and updates | Start CanDo at sign-in and check for and install updates from the app. |

## Screenshots

These previews use the v0.2.2 web demo with sample data and a Chinese interface. The optional lunar calendar extension adds lunar dates, solar terms, and festivals.

<table>
  <tr><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/calendar.png" width="400" alt="Month view with the lunar calendar extension"><br><b>Month view with the lunar calendar extension</b></td><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/tasks.png" width="400" alt="Daily tasks with color labels"><br><b>Daily tasks with color labels</b></td></tr>
  <tr><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/long.png" width="400" alt="Long-term tasks and filters"><br><b>Long-term tasks and filters</b></td><td align="center" width="50%"><img src="docs/screenshots/v0.2.2/alarm.png" width="400" alt="Reminder settings and repeat days"><br><b>Reminder settings and repeat days</b></td></tr>
</table>

## Getting started

1. Open the [latest release](https://github.com/Grinfly/desktop-calendar-widget/releases/latest) and expand **Assets**. For Windows 10 or 11 on x64, choose `*-setup.exe` for the installer or `*-portable.exe` to run without installing.
2. Open CanDo, select today’s date, type a task, and press Enter.
3. To schedule a reminder, add a task under Long-term tasks (长期待办). Click the bell beside it, choose the time and repeat days, then save.

**Keep CanDo running for reminders.** You can hide the window in the system tray. CanDo delivers missed reminders when the app starts again or the computer wakes up.

## Installing extensions

Download a `.cando-ext` file from the [release page](https://github.com/Grinfly/desktop-calendar-widget/releases/latest). Open Settings (设置) → Extensions (扩展) → Install extension (安装扩展) and select the file.

| Package | Features |
| --- | --- |
| `lunar.cando-ext` | Chinese lunar dates, solar terms, and festivals |
| `typography.cando-ext` | Fonts, styles, text colors, and automatic contrast |
| `world-invasion.cando-ext` | Visual effects based on live weather and earthquake data. Requires internet access. |

Extensions run in the same page as the app, without a security sandbox. Only install extensions from sources you trust.

## Development

CanDo uses React 19, TypeScript, Vite, and Tauri 2. To build locally, install Node.js, Rust with the MSVC toolchain, Visual Studio 2022 C++ Build Tools, the Windows SDK, and WebView2.

```sh
git clone https://github.com/Grinfly/desktop-calendar-widget.git
cd desktop-calendar-widget
npm ci
npm run tauri dev
```

Extension API 1 supports task access, event subscriptions, per-extension storage, and custom panels. See the [developer guide (Chinese)](docs/extensions.md) and [sample extension](extensions/sdk-example/).

```sh
npm run test:extensions
npm run build:extension -- sdk-example
npm run build:ext:lunar
```

Extension packages are written to `dist-extensions/`. To build a signed release, set `TAURI_SIGNING_PRIVATE_KEY` and run `npm run build:windows`. Installers are written to `src-tauri/target/release/bundle/`.

---

[GPL-3.0-only](LICENSE) · [Brand assets](branding/)
