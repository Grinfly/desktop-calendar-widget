# CanDo MCP

将运行中的 CanDo 接入本机 MCP 客户端。客户端通过 stdio 启动 Node 服务，插件主动连接 127.0.0.1 的 37651 端口。服务不直接打开日历文件。一次只运行一个客户端实例。

## 安装和配对

1. 使用包含本目录对应宿主改动的 CanDo。旧版不支持 settings:read 和 settings:write，会拒绝加载插件。
2. 在 CanDo 设置中安装 dist-extensions/mcp.cando-ext 并启用。展开插件的「MCP 本机配对」，生成并复制密钥。
3. 将 dist-extensions/cando-mcp.toml 中的内容合并到 Codex 的 config.toml，替换密钥占位符。也可以在 MCP 客户端中选择 stdio，命令填 node，参数填 cando-mcp.mjs 的绝对路径，环境变量 CANDO_MCP_KEY 填复制的密钥。需要 Node.js 22 或更高版本。
4. 重启客户端，等插件显示已连接。先尝试「查询 CanDo 中所有未完成的长期待办」。

其他支持 JSON 的客户端可参考以下配置，路径和密钥需要替换。

```json
{
  "mcpServers": {
    "cando": {
      "command": "node",
      "args": ["C:/path/to/dist-extensions/cando-mcp.mjs"],
      "env": { "CANDO_MCP_KEY": "替换为插件生成的密钥" }
    }
  }
}
```

密钥保存在本机插件存储和客户端配置中。仅授权可信客户端和插件，勿将密钥提交到仓库。重置密钥会断开旧连接，更换客户端配置后再启动。停用插件会停止连接。服务没有外网监听，配对后通过 Web Crypto 加密传输。若端口被占用，请先关闭重复的服务进程。

## 工具

| 名称 | 用法 |
| --- | --- |
| cando_list_tasks | dateKey 省略查全部、null 查长期、YYYY-MM-DD 查某日。可传 id、keyword、done、offset、limit（默认 50，最多 100）。返回 total、items，不传图片内容。 |
| cando_create_task | 必填 dateKey、title，可填 note、done 和 color（如 #228866）。 |
| cando_update_task | 用查询返回的 dateKey 和 id 定位，传入需要修改的 title、note、done 或 color。空字符串可清除备注或颜色。 |
| cando_delete_task | 删除前确认目标，传 dateKey、id 和 confirm=true，永久删除。 |
| cando_get_settings | 查看下列五项设置。 |
| cando_update_settings | backgroundOpacity 为 0–100 整数，pinMode 可选 floating、normal、desktop，showWorkRestBadges、followWallpaper、followWallpaperText 为布尔值。 |

修改通过宿主内存状态和保存队列执行。保存失败时内存中可能已有修改，超时或断线也可能发生在保存后。请先查询再决定是否重试。暂不支持任务改期、提醒、图片编辑、系统时钟和扩展管理。

## 开发

从项目根目录运行，主项目依赖需已安装。

```sh
npm ci --prefix extensions/mcp/server
node extensions/mcp/build.mjs
node --test extensions/mcp/server/test.mjs
npm run test:extensions
```

构建脚本生成插件、独立服务和带本机路径的配置模板。测试会临时使用上述端口，通过 SDK 客户端和内存宿主验证连接与读写，不接触个人日历。设置 CANDO_TEST_SERVER 为打包脚本的绝对路径可以测试构建产物。桌面宿主另按主项目流程构建。
