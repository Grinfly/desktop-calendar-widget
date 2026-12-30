# CanDo MCP 2.2（Windows）

## 交给 AI 配置

1. 更新到支持 --mcp 的 CanDo，在「设置 → 扩展」安装并启用 mcp.cando-ext。保持 CanDo 运行。
2. 展开 CanDo MCP，点「复制指令」，发送给能编辑本机配置的 AI 客户端。指令包含当前程序的实际路径。
3. 按客户端要求重载或重启，调用 cando_get_settings 验证。移动程序后请重新复制指令。

也可选「复制配置」获取通用 JSON，或「复制命令」查看命令行。服务名为 cando，传输为 stdio，命令为 CanDo 可执行文件的完整路径，唯一参数为 --mcp。升级时替换旧的 Node.js 启动项并移除旧密钥。无需安装 Node.js。

宿主使用 Windows 本机命名管道，检查会话和程序路径，不监听网络端口。插件启用时，本机同一会话内能启动该程序的应用可以通过它读写待办和部分设置。仅在可信环境中启用，用完可以停用插件。

## 时间与归档

请同时更新主程序和插件。查询返回已有的 createdAt（创建）、updatedAt（内容编辑）、completedAt（完成）和 archivedAt（长期待办归档），时间由主程序维护，以 ISO 8601 UTC 返回。旧记录缺失的时间不会推算。取消完成、恢复待办会清除相应时间。创建和更新长期待办可以传 archived，完成与归档相互独立。

cando_list_tasks 的 timeField 可选上述字段或 lastEditedAt（优先使用更新时间，未编辑时取创建时间）。from 包含起点，to 排除终点，使用带时区的 ISO 时间。缺少所选时间的记录不参与筛选。只传 archived 时仅查询长期待办。

例如查询本地时间 2026 年 12 月归档的长期待办。

```json
{"dateKey":null,"timeField":"archivedAt","from":"2026-12-01T00:00:00+08:00","to":"2027-01-01T00:00:00+08:00"}
```

## 工具

| 名称 | 用法 |
| --- | --- |
| cando_list_tasks | dateKey 省略查全部、null 查长期、YYYY-MM-DD 查某日。可传 id、keyword、done、offset、limit（默认 50，最多 100）。返回 total、items，不传图片内容。 |
| cando_create_task | 必填 dateKey、title，可填 note、done 和 color（如 黄色）。 |
| cando_update_task | 用查询返回的 dateKey 和 id 定位，传入需要修改的 title、note、done 或 color。空字符串可清除备注或颜色。 |
| cando_move_task | 传 dateKey、id、toDateKey。移动原项，保留 ID、备注、图片、颜色、完成状态及原有时间。 |
| cando_copy_task | 参数同移动。副本保留标题、备注、图片和颜色，使用新 ID 和创建时间，初始未完成，不继承归档及提醒。 |
| cando_delete_task | 删除前确认目标，传 dateKey、id 和 confirm=true，永久删除。 |
| cando_get_settings | 查看下列五项设置。 |
| cando_update_settings | backgroundOpacity 为 0–100 整数，pinMode 可选 floating、normal、desktop，showWorkRestBadges、followWallpaper、followWallpaperText 为布尔值。 |

color 可填内置色名或 ID：暖杏 peach、沙米 sand、薄荷 sage、天青 sky、雾玫 rose、淡紫 lavender、柠黄 lemon。黄色、yellow 均对应 lemon。旧客户端传入的 #RRGGBB 会按 RGB 距离匹配最接近的色板圆点。查询返回色板 ID。

移动和复制均需更新主程序及插件。来源 dateKey、目标 toDateKey 均可为 YYYY-MM-DD 或 null（长期待办）。例如将长期待办移到 2026 年 12 月 30 日时，调用 cando_move_task 并传入 `{"dateKey":null,"id":"查询返回的原 ID","toDateKey":"2026-12-30"}`。图片由主程序直接保留，返回 imageCount。避免用创建再删除模拟移动。目标有同名记录时默认拒绝，用户确认保留两条后可传 allowDuplicate=true。移动到同一位置不改变数据。已归档或带提醒的长期待办需先恢复或处理提醒，亦可直接复制。

修改通过宿主内存状态和保存队列执行。保存失败时内存中可能已有修改，超时或断线也可能发生在保存后。请先查询再决定是否重试。暂不支持编辑提醒、图片编辑、系统时钟和扩展管理。

## 开发

从项目根目录运行，主项目依赖需已安装。

```sh
npm ci --prefix extensions/mcp/server
node extensions/mcp/build.mjs
node --test extensions/mcp/server/test.mjs
npm run test:extensions
```

构建产物为 dist-extensions/mcp.cando-ext。默认测试使用内存数据。将 CANDO_TEST_EXE 设为运行中的 CanDo 可执行文件绝对路径，可额外通过 stdio 列出工具并只读查询设置。
