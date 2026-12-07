# Windows HTTP 升级实验：0.1.4 → 0.1.5

更新根地址已编译到本次两个测试包：`http://118.25.196.78/designhub/`（HTTP 80 端口）。应用检查的清单是 `http://118.25.196.78/designhub/test/win32/x64/latest.json`。

仅 `test` 通道额外接受指定 IP 118.25.196.78 的 HTTP；任意公网 HTTP 仍被拒绝，`stable` 仍要求 HTTPS。HTTP 和未签名测试包不能防止传输被篡改，只用于可控测试。源码中的 SHA-256 校验用于核对上传文件，不能替代签名和 HTTPS。

## 本次文件

- 首装：`out/windows-installer-0.1.4/test/win32/x64/releases/0.1.4/DesignHubTest-0.1.4 Setup.exe`。
- 更新：`out/windows-installer-0.1.5/test/win32/x64/releases/0.1.5/`，包含 `RELEASES`、`.nupkg`、Setup 和 `SHA256SUMS`。
- 部署目录：`out/http-upgrade-experiment/`。`public/` 含两个完整版本的 release 目录，初始 `latest.json` 指向 0.1.4；`publish/` 含分别指向两个版本的清单；`nginx.conf` 是独立站点示例。

旧 0.1.3 包的更新地址仍是 localhost，不能靠服务器改变它。先手动安装 0.1.4。两个新包都叫 DesignHubTest，使用相同的 Squirrel 应用身份、独立测试通道；升级测试时只手动安装旧版，不要双击 0.1.5 Setup。

## 1. 上传到服务器

服务器需要已有 SSH 登录、Nginx，云安全组和主机防火墙允许 TCP 80。把下面的 `USER` 换成你自己的服务器账号。先在 Mac 的项目根目录执行：

```bash
ssh USER@118.25.196.78 'mkdir -p ~/designhub-http-lab'
scp -r out/http-upgrade-experiment/. USER@118.25.196.78:~/designhub-http-lab/
```

登录服务器执行（需要 sudo 权限）：

```bash
sudo mkdir -p /srv/designhub-updates
sudo cp -R ~/designhub-http-lab/public/. /srv/designhub-updates/
sudo find /srv/designhub-updates -type d -exec chmod 755 {} +
sudo find /srv/designhub-updates -type f -exec chmod 644 {} +
(cd /srv/designhub-updates/test/win32/x64/releases/0.1.4 && sha256sum -c SHA256SUMS)
(cd /srv/designhub-updates/test/win32/x64/releases/0.1.5 && sha256sum -c SHA256SUMS)
```

若 IP 上还没有 Nginx 站点，参考以下完整 server 块，新建对应站点配置；已有站点就把两个 `location` 合并到该 IP 的 HTTP server 块，避免重复的 server_name：

```nginx
server {
    listen 80;
    server_name 118.25.196.78;

    location = /designhub/test/win32/x64/latest.json {
        alias /srv/designhub-updates/test/win32/x64/latest.json;
        default_type application/json;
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

检查并重载：`sudo nginx -t && sudo systemctl reload nginx`。这个路径必须直接返回文件，不能跳转到登录页、HTTPS 或其他地址。不需要数据库或更新 API。不要把源码、密钥或证书放到该目录。

## 2. 从 Windows 验证网络，然后安装旧版

Windows PowerShell 执行：

```powershell
$base = 'http://118.25.196.78/designhub'
$manifest = Invoke-RestMethod "$base/test/win32/x64/latest.json"
$manifest.version
```

预期显示 `0.1.4`。如果失败，先检查 Nginx 路径、TCP 80 和文件权限；此时不要继续升级操作。

退出已有 DesignHubTest，双击 0.1.4 Setup 安装。打开后等待至少 30 秒，使安装器锁释放。在设置的“应用更新”区确认当前版本为 0.1.4；检查更新应显示已是最新版本。

使用专门的测试项目库（建议放在 Windows 本地磁盘）。创建测试项目、导入一张图片、调整画布位置，配置一个测试模型连接。记录项目名和画布位置，关闭再重开确认保存成功。此步骤用来对比升级前后的数据。

## 3. 发布 0.1.5 清单

两个版本的 release 文件已经上传并校验后，在服务器执行以下原子替换。不要覆盖任何已发布的版本文件：

```bash
sudo cp ~/designhub-http-lab/publish/latest-0.1.5.json /srv/designhub-updates/test/win32/x64/latest.json.next
sudo chmod 644 /srv/designhub-updates/test/win32/x64/latest.json.next
sudo mv /srv/designhub-updates/test/win32/x64/latest.json.next /srv/designhub-updates/test/win32/x64/latest.json
```

从 Windows 再验证：

```powershell
$manifest = Invoke-RestMethod "$base/test/win32/x64/latest.json"
$manifest.version
$feed = "$base/test/win32/x64/$($manifest.releaseDirectory)RELEASES"
(Invoke-WebRequest -UseBasicParsing $feed).Content
Invoke-WebRequest -UseBasicParsing -Method Head "$base/test/win32/x64/releases/0.1.5/designhub_test-0.1.5-full.nupkg" | Select-Object StatusCode
```

预期：版本 `0.1.5`、RELEASES 中包名为 `designhub_test-0.1.5-full.nupkg`、包的 HEAD 请求返回 200。

## 4. 在应用内完成升级

回到已安装的 0.1.4：设置 → 应用更新 → 检查更新 → 下载更新。下载完成后先选择稍后安装，确认应用仍可操作；结束模型、批处理和导出任务，再点击“重启并安装”。

应用重新打开后检查：当前版本变为 0.1.5；测试项目、图片、画布位置和模型连接仍保留。重新运行一次模型连接测试。再次检查更新应显示已是最新版本。在 Nginx access.log 中应能看到 latest.json、RELEASES 和 nupkg 的 GET 请求。

可在下载就绪后启动一个模型任务，再尝试重启安装：应被阻止或延后；任务结束后才允许安装。此项需在真实 Windows 安装版操作，不以单元测试替代。

## 排查与重复实验

- 旧包仍访问 localhost：确认安装的是这里的 0.1.4；0.1.3 不能用于这次服务器升级实验。
- 清单可打开但应用无法发现：核对当前版本低于服务器版本、通道为 test、架构为 x64，检查返回是否有重定向或缓存。
- 可以发现但下载失败：核对同一版本目录下 RELEASES 和 nupkg 存在、未被重命名或改写；重新运行 sha256sum 并查看 Nginx 请求日志。
- 下载完成但不能安装：先结束活跃任务并等保存完成，确保当前运行的是 Setup 安装版。
- 在 ARM Windows 虚拟机里运行 x64 包会使用模拟层，结果仍需在 Intel/AMD Windows 实机补验。
- 需要重复从 0.1.4 开始时，优先恢复安装前的虚拟机快照；不要把修改清单指回旧版当成自动降级。安装后可能保留已下载的新版本缓存，单纯改清单不能清除它。

打包与文件验证不代表已经在该服务器完成发布，也不代表实际 Windows 安装升级已验收。本次产物附带构建信息和校验值，应在执行实验后记录实际结果。
