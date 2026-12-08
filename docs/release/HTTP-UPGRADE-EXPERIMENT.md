# Windows HTTP 升级实验：Formelier

当前源码构建出的应用名为 **Formelier**，Setup 为 `Formelier-<版本> Setup.exe`，更新包为 `formelier-<版本>-full.nupkg`。本指南使用 `0.1.8 → 0.1.9` 举例；这不是已完成构建或服务器部署的声明。

更新根地址：`http://118.25.196.78/designhub/`。Windows x64 使用：

- 清单：`http://118.25.196.78/designhub/win32/x64/latest.json`
- 更新目录：`http://118.25.196.78/designhub/win32/x64/releases/<版本>/`
- 安装列表图标：`http://118.25.196.78/designhub/formelier.ico`

路径没有 `test/` 或 `stable/`。内部构建仍设置 `DESIGNHUB_UPDATE_CHANNEL=test`，用于允许指定实验 IP 的 HTTP 和未签名 Windows 验证包；正式构建仍要求 HTTPS 和签名。两种模式使用相同应用身份与目录结构，需要隔离时必须配置不同的根地址。HTTP 实验只用于内部验证。

**旧包迁移：**已经生成的 0.1.6/0.1.7 DesignHubTest 安装包仍访问 `/designhub/test/...`，其 Squirrel 包标识为 `designhub_test`。它们不会因为移动服务器文件就变成 Formelier。先手动安装一次新的 Formelier 旧版（示例 0.1.8），随后才能验证 Formelier 0.1.8 → 0.1.9 的自动更新。先退出旧应用，保留原项目库；新内部验证包继续使用历史测试配置目录。若项目库未自动打开，可手动选择原库。

## 1. 生成两个递增版本

在 Windows 仓库运行更新助手，配置相同的更新根地址和 x64，然后执行：

```powershell
pnpm install --frozen-lockfile
pnpm updates:setup
pnpm updates:build --version=0.1.8
pnpm updates:build --version=0.1.9
```

首次配置选择本机测试模式，但把根地址填写为 `http://118.25.196.78/designhub/`。本机服务不需要运行；文件将上传到服务器。

Mac 上可使用 GitHub Actions 的 **Windows installer** 工作流。在 `codex/windows-installer-*` 分支推送会构建这两个版本；从 Artifacts 下载 `Formelier-windows-x64-0.1.8` 和 `Formelier-windows-x64-0.1.9`。构建产物中的文件结构为：

```text
formelier.ico
win32/x64/latest.json
win32/x64/releases/<版本>/Formelier-<版本> Setup.exe
win32/x64/releases/<版本>/formelier-<版本>-full.nupkg
win32/x64/releases/<版本>/RELEASES
win32/x64/releases/<版本>/SHA256SUMS
```

本机助手生成的首装包另外保存在 `out/update-installers/win32/x64/<版本>/`。先保留两个版本的文件；只把初始清单（0.1.8）作为服务器的 `latest.json`，把 0.1.9 的清单另存为 `latest-0.1.9.json`，留到第 4 步发布。

## 2. 上传服务器文件

服务器每次上传限制为 500 MB：逐个上传文件，不必把两份完整安装包打成一个大 ZIP。旧版 Setup 仅用于 Windows 首装，不必上传服务器；自动升级需要新版 `.nupkg`、`RELEASES`、清单和图标。若需重复验证初始版本的下载，也可保留旧版更新文件。

将新版本的 `.nupkg`、`RELEASES`、`SHA256SUMS` 放到服务器 `/srv/designhub-updates/win32/x64/releases/0.1.9/`。把 0.1.8 的 `latest.json` 放到 `/srv/designhub-updates/win32/x64/latest.json`，把 `formelier.ico` 放到 `/srv/designhub-updates/formelier.ico`。把待发布的 0.1.9 清单暂放在 `~/latest-0.1.9.json`。

服务器校验：

```bash
cd /srv/designhub-updates/win32/x64/releases/0.1.9
sha256sum --ignore-missing -c SHA256SUMS
```

此处没有上传 Setup，因此忽略清单中缺失的 Setup 项；输出必须包含 `.nupkg` 和 `RELEASES` 的 `OK`。本地保留的完整 Artifact 可执行不带 `--ignore-missing` 的校验。发布目录只放升级文件，文件需允许 Nginx 读取。

在已有 HTTP server 块中加入以下配置；服务器还需允许 TCP 80：

```nginx
server {
    listen 80;
    server_name 118.25.196.78;

    location = /designhub/win32/x64/latest.json {
        alias /srv/designhub-updates/win32/x64/latest.json;
        default_type application/json;
        add_header Cache-Control "no-store" always;
        limit_except GET HEAD { deny all; }
    }
    location = /designhub/formelier.ico {
        alias /srv/designhub-updates/formelier.ico;
        default_type image/x-icon;
        add_header Cache-Control "no-store" always;
        limit_except GET HEAD { deny all; }
    }
    location /designhub/ {
        alias /srv/designhub-updates/;
        autoindex off;
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        limit_except GET HEAD { deny all; }
    }
}
```

已有同一 IP 站点时只合并 location，避免重复 server_name。运行 `sudo nginx -t && sudo systemctl reload nginx`。这些 URL 必须直接返回文件，不能重定向到登录页或其他地址。

## 3. Windows 首装并记录数据

PowerShell：

```powershell
$base = 'http://118.25.196.78/designhub'
(Invoke-RestMethod "$base/win32/x64/latest.json").version
Invoke-WebRequest -UseBasicParsing -Method Head "$base/formelier.ico" | Select-Object StatusCode
```

预期版本 `0.1.8`，图标返回 200。先确认图标可访问，再安装 `Formelier-0.1.8 Setup.exe`。退出旧应用并打开新安装的 Formelier；确认当前版本 0.1.8。检查资源管理器、开始菜单、任务栏和“已安装的应用”图标。

使用专门的测试项目库，创建项目、导入图片、调整画布位置并配置测试模型连接。关闭再打开确认保存成功。原测试版的配置和项目库不要删除。

## 4. 发布新版清单

新版更新文件校验完成后，原子替换清单：

```bash
sudo cp ~/latest-0.1.9.json /srv/designhub-updates/win32/x64/latest.json.next
sudo chmod 644 /srv/designhub-updates/win32/x64/latest.json.next
sudo mv /srv/designhub-updates/win32/x64/latest.json.next /srv/designhub-updates/win32/x64/latest.json
```

PowerShell 验证：

```powershell
$manifest = Invoke-RestMethod "$base/win32/x64/latest.json"
$manifest.version
$feed = "$base/win32/x64/$($manifest.releaseDirectory)RELEASES"
(Invoke-WebRequest -UseBasicParsing $feed).Content
Invoke-WebRequest -UseBasicParsing -Method Head "$base/win32/x64/releases/0.1.9/formelier-0.1.9-full.nupkg" | Select-Object StatusCode
```

预期版本 `0.1.9`，RELEASES 中包名为 `formelier-0.1.9-full.nupkg`，包返回 200。不能只重命名 `.nupkg`；包的内部身份、RELEASES 与构建配置必须一致。

## 5. 在应用内验证升级

只运行已安装的 0.1.8，不要双击 0.1.9 Setup。应用启动约 30 秒后、之后每 30 分钟自动检查；也可从设置手动检查。

发现更新后，左下角显示更新图标。点击并确认“下载并更新”，图标按收到的实际字节显示百分比；到 100% 后继续校验，原生更新器准备完成后自动保存并重启安装。有活跃任务或保存失败时保留“已就绪”，任务完成后点击“重启并安装”。

重启后确认版本 0.1.9，项目、图片、画布位置和模型连接仍保留，再运行一次模型连接测试。还需验证下载失败重试，以及活跃模型/批处理任务阻止重启。Nginx 日志应包含 `latest.json`、`RELEASES` 和 `.nupkg` 请求；客户端缓存交给原生更新器后，不应第二次从公网下载同一包。

Windows ARM 虚拟机运行 x64 包会使用模拟层，仍需在 Intel/AMD Windows 实机补验。重复实验优先恢复首装前虚拟机快照；回退清单不会使已安装客户端自动降级。

此前 `out/windows-installer-0.1.6`、`out/windows-installer-0.1.7` 和 HTTP 实验 ZIP 是历史产物，名称与路径不会被本次源码变更改写。需要重新构建才能验证新名称、图标、无 test 路径和准确进度；脚本测试通过不等于真实 Windows 安装升级已经验收。
