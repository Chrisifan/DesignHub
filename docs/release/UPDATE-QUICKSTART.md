# Mac / Windows 更新助手

目标：准备旧版安装包、生成新版更新目录，并验证“检查 → 下载 → 重启安装”。脚本不会自动安装应用、创建签名证书、修改系统信任或上传服务器。

## 从这里开始

先安装 Node.js 22+、pnpm 10.23.0，在仓库目录运行一次 `pnpm install`。

- Mac：双击 [tools/updates-mac.command](../../tools/updates-mac.command)。如 Finder 限制打开，可在仓库终端运行 `pnpm updates`。
- Windows：双击 [tools/updates-windows.cmd](../../tools/updates-windows.cmd)，或在 PowerShell 运行 `pnpm updates`。

助手菜单有首次配置、环境检查、构建、启动本机更新服务、打开安装包目录、Mac 签名指引。一次选择执行一个操作，结束后重新打开助手执行下一项。配置保存在 `.designhub-updates/config.json`，不提交 Git，不保存账号密码。

## 推荐：先验证本机构建

1. 选择“首次配置”，通道选 **1 本机测试**，地址保留 `http://127.0.0.1:18765/`。Mac 原生架构通常直接接受默认值；Windows 选择 x64。
2. Mac 填写钥匙串中的代码签名身份；没有时运行下面的签名指引。Windows 测试通道不需要签名证书。
3. 选择“环境检查”，按提示补齐依赖或签名。
4. 选择“构建”，首次默认版本取源码版本，例如 `0.1.0`。完成后保存的安装包在 `out/update-installers/<平台>/<架构>/0.1.0/`。
5. **安装旧版**：Mac 解压 ZIP，将 `Formelier.app` 放进 `/Applications` 后运行；Windows 双击 `Formelier-0.1.0 Setup.exe`，不要用便携 ZIP。
6. 打开测试版，使用一个新的测试项目库，导入图片并保存画布位置。
7. 再选择“构建”，自动建议 `0.1.1`。保留旧版安装，不要手动安装新生成的安装包。
8. 再开一个终端或助手窗口，选择“启动本机更新服务”，保持窗口运行。
9. 回到已安装的旧版：**设置 → 应用更新 → 检查更新 → 下载更新 → 重启并安装**。
10. 确认版本变为 `0.1.1`，图片、画布、项目及连接配置仍在。也测试模型/批处理任务活跃时安装会被阻止。

如果本机端口冲突，重新配置为其他端口后，旧版和新版都必须重新构建；更新地址是编译进应用的。

### 同样操作的命令

```bash
pnpm updates:setup
pnpm updates:doctor
pnpm updates:build --version=0.1.0
pnpm updates:open
```

先安装 `0.1.0`，再执行：

```bash
pnpm updates:build --version=0.1.1
pnpm updates:serve
```

以上命令在 Mac 终端和 Windows PowerShell 都可使用。构建不会改写源码的 `package.json`，已有相同版本的发布目录/安装包会被拒绝覆盖。首次版本号可自行指定，只接受 `major.minor.patch`。

## Mac 本机签名

```bash
pnpm updates:signing
```

已有有效 Developer ID 身份可直接使用。没有时，助手提供“钥匙串访问 → 证书助理 → 创建证书”的本机自签名代码签名指引。需要你手动创建证书及按 macOS 提示设置信任；脚本不会更改信任存储。新旧版本必须使用同一证书及私钥。

测试模式跳过 Apple 公证及正式 Gatekeeper 发布检查，但仍验证包的代码签名、预期签名证书和架构；不允许 ad-hoc 身份 `-`。本机自签名方案仍需在你的系统上验证实际 Squirrel 安装行为，不能据此宣称可对其他 Mac 正常分发。若原生更新器拒绝测试身份，请使用 Developer ID；不要关闭系统安全机制来伪造验收通过。

## 指定 HTTP 服务器的升级实验

当前测试通道允许 `http://118.25.196.78/designhub/`。完整的服务端部署、Windows 操作和排查步骤见 [HTTP 升级实验](HTTP-UPGRADE-EXPERIMENT.md)。此前已发出的 DesignHubTest 包仍使用旧地址和身份，需要手动安装一次新的 Formelier；不能靠更改服务器目录直接切换。HTTP 和未签名包仅用于测试，正式分发继续使用 HTTPS 和签名。

## GitHub Actions 生成 Windows 更新包

提交并推送到 `codex/windows-installer-*` 分支后，**Windows update package** 工作流构建当前默认版本 0.1.15。手动入口可指定 `version` 和 `update_base_url`；默认根地址为 `http://118.25.196.78/designhub/`，仅用于现有内部验证模式。

在 Artifacts 下载 `Formelier-update-windows-x64-<版本>`，结构为：

```text
formelier.ico
win32/x64/latest.json
win32/x64/releases/<版本>/formelier-<版本>-full.nupkg
win32/x64/releases/<版本>/RELEASES
win32/x64/releases/<版本>/SHA256SUMS
```

该工作流只生成已安装客户端所需的更新文件，不生成首次安装的 Setup。把文件部署到旧版客户端实际配置的根地址，先校验并上传不可变版本目录及图标，最后原子替换 `latest.json`。验证自动升级时运行已安装的旧版 Formelier，由应用下载和安装更新；如果需要首次安装，使用之前保存的 Setup，或明确构建一个安装包。

此工作流不上传自有服务器，也不替代正式签名三平台发布。正式发布继续使用 `release-check`。本机更新助手仍可显式构建首装包，见前述说明。

## 构建模式与应用身份

| 项目 | 本机测试 test | 正式 stable |
| --- | --- | --- |
| 应用/可执行文件 | Formelier | Formelier |
| Mac Bundle ID | com.chrisifan.designhub | com.chrisifan.designhub |
| Windows Squirrel 包 | formelier | formelier |
| 清单路径 | <平台>/<架构>/latest.json | <平台>/<架构>/latest.json |
| HTTP | 允许 localhost、127.0.0.1、::1，以及指定实验 IP 118.25.196.78 | 禁止，只接受 HTTPS |
| Mac 验证 | 指定证书签名、架构 | Developer ID 团队签名、Gatekeeper、公证流程 |
| Windows 签名 | 允许未签名，仅内部验证 | 必须通过正式签名校验 |

两种构建模式使用同一个应用身份和发布路径；不要同时发布到同一根地址，也不要同时安装验证包和正式包。需要隔离时，配置不同更新根地址，并使用专门的测试项目库。为保留历史数据，内部验证构建仍沿用旧测试版的用户配置目录；正式构建沿用原 designhub 配置目录。测试版设置页显示本机测试通道。测试编译模式不会继承 Apple 公证账号或 Windows 正式签名文件配置。

## 改成服务器分发

配置时可以为任一通道填写真实 HTTPS 地址，例如 `https://download.example.com/designhub/`。构建后将 `out/updates/` 中的平台目录及 `formelier.ico` 上传到该路径。Mac 和 Windows 使用相同根地址，并分别在原生平台构建；合并两端目录时保留各自的平台子目录。

先上传 `formelier.ico`（Windows 安装列表图标）和 `<平台>/<架构>/releases/<版本>/` 的所有文件并核对 `SHA256SUMS`，最后原子替换 `latest.json`。助手不会上传。`updates:serve` 只启动本机 HTTP 文件服务；它不会自动把 HTTPS 域名转发到本机。

正式通道需要签名环境变量，详见 [正式发布配置](ONLINE-UPDATES.md)。选择“2 正式发布”后仍可用同一个构建命令；缺少凭据时会在构建前提示。凭据仅通过环境变量提供，不写入助手配置。

## 常见提示

- **“找不到 Mac 签名身份”**：运行 `pnpm updates:signing`，检查钥匙串包含证书和私钥，并运行 `security find-identity -v -p codesigning`。
- **“当前运行方式不支持在线升级”**：正在用开发服务器/Electron 开发入口；改为运行已安装的 `.app` 或 Setup 安装版。
- **“版本已存在”**：换一个更高版本；脚本不覆盖旧安装包或已发布包。
- **“无法检查更新”**：先启动本机服务；核对配置地址、端口、通道与旧版实际编译配置。
- **“Windows 未知发布者”**：内部未签名测试包的可能提示；不要将它作为正式可信分发包。
- **“pnpm 找不到”**：先安装 pnpm 并重新打开终端。Windows 请通过 `pnpm updates` 或附带 CMD 启动器运行。

实际验收包含旧版安装、新版发现/下载/替换、数据保留和活跃任务保护。脚本测试或文件生成成功不等于已经完成原生安装验收。

## 仅生成 Windows 更新包

Windows CI 现在默认构建 0.1.15 更新包，Artifact 名称为 `Formelier-update-windows-x64-<版本>`。工作流先打包应用运行时，再调用仓库现有 Squirrel 的 `ReleasePackage.CreateReleasePackage` API 生成完整 `.nupkg` 和 `RELEASES`，不调用生成 Setup 的 `--releasify` 路径。更新包内部仍包含应用 EXE 和 Squirrel 更新器，它们是升级所需运行文件，并不是额外的首次安装包。

`DESIGNHUB_UPDATE_ONLY=true` 让发布整理脚本不要求或复制 Setup；此模式目前只支持现有 Windows 内部验证通道，不改变正式签名发布流程。上传目录仍为 `win32/x64/latest.json`、`win32/x64/releases/<版本>/` 和根目录 `formelier.ico`。先上传不可变版本文件并校验 `SHA256SUMS`，最后替换 `latest.json`。这些文件用于已安装的 Formelier，首次安装仍需此前的 Setup。
