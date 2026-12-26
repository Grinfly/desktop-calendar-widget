# 蚕豆 Windows 更新发布

## 在应用里检查

启动后会在后台检查一次。打开设置，滚动到底部，点击「检查更新」可再次检查。时钟模式下，点击任务栏时间即可打开蚕豆。选择「暂不更新」后，同一个版本不再主动弹窗，仍可手动检查。

点击「立即更新」后，应用显示下载进度。Tauri 验证安装包签名，通过后保存待办，再启动 NSIS 覆盖安装并重启。验证或保存失败时中止。只有包含更新插件的安装版能走这条升级路径，旧版 0.1.8 用户需先手动安装 0.2.0。

## 发布渠道

固定仓库为 Grinfly/desktop-calendar-widget，客户端读取 [最新正式版清单](https://github.com/Grinfly/desktop-calendar-widget/releases/latest/download/latest.json)。若最新正式版缺少 latest.json，客户端会报告无法获取清单。安装 0.2.0 后，只有发布更高版本才会出现更新提示。不要将缺少清单的版本设为 Latest。

每个正式版发布同一轮构建生成的三个附件，文件名保持不变。安装包、同名 .sig 签名和 latest.json 分别上传。不要把压缩包当成更新附件。发布前须确认清单里的 HTTPS 链接与正式 Release 标签和文件名一致。

## 本机签名构建

1. 使用 Windows x64、Node.js 24、Rust stable MSVC、Visual Studio C++ Build Tools 和 Windows SDK。在项目根目录运行 `npm ci`。
2. 将 package.json、package-lock.json、src/lib/version.ts、src-tauri/tauri.conf.json、src-tauri/Cargo.toml 和 Cargo.lock 中的应用版本同步到新的三段版本号。更新 docs/release-notes.txt。
3. 在生成密钥的 Windows 账户下执行 `./scripts/build-local-release.ps1`。产物在 `release-artifacts/v<版本号>/`。脚本会在本机回环地址模拟旧版请求，下载并验签实际安装包，检查改动后的文件被拒绝，不安装测试包。
4. 在 GitHub 创建对应的正式 Release，例如 v0.2.0，附上三个文件并设为 Latest。若采用下方自动流程，不要重复手工发布。

## GitHub Actions

工作流为 `.github/workflows/release-windows.yml`。默认采用本机签名发布。若要改用自动发布，配置签名密钥后将仓库变量 CANDO_AUTO_RELEASE 设置为 true。启用前先检查仓库权限和工作流，限制正式标签的创建权限，确保只运行可信代码。将当前签名私钥作为仓库 Actions secret `TAURI_SIGNING_PRIVATE_KEY` 保存。当前使用 Windows DPAPI 保护私钥，无需另设密钥口令。只有在授权发布且已确认仓库归属后才向 GitHub 配置此密钥。也可始终采用本机签名和手工上传，私钥不离开本机。

本机密钥文件位于 `%LOCALAPPDATA%\CanDoSigning\updater.dpapi`，公钥已嵌入应用。DPAPI 文件绑定当前电脑和用户，单独复制到另一台电脑通常不能解密。重装系统前请用可信密码管理器安全备份解密后的私钥。不要把私钥、解密结果或密钥文件放到源码、日志、聊天或 Release 附件中。丢失签名密钥后，已安装版本将无法验证新密钥签发的更新。

完成配置后，将包含工作流的正式版本提交推送至仓库并推送对应的 vX.Y.Z 标签，自动构建、验签并发布。在 GitHub 上发布前，检查更新功能只能读取仓库原有的发布内容。
