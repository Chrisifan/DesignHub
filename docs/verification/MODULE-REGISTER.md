# 模块测试、checklist 与回归登记

> **2026-10-14 V1 状态入口：** [当前验证状态](CURRENT-STATUS-2026-10-14.md)。以下旧记录保留为历史证据；其中 document、revision、Brand Kit、Workbench 与项目包导出范围已由 [ADR 0029](../adr/0029-project-canvas-v1-baseline.md) 替代。项目包导入仍受支持。

| 模块 | 当前 V1 状态 |
| --- | --- |
| M01–M05 | 实现已存在，等待当前基线完整回归与对应原生/人工证据 |
| M06 | 离线实现已存在；真实兼容后端仍为外部门禁 |
| M07–M08 | 实现已存在，等待流式项目包导入、性能安全、安装升级和签名发布证据 |

## 2026-10-05 剩余 IPC 注册边界

- project-library lifecycle、credentials、document export 注册抽为独立 registrar，保持 trusted sender、active library、keyring 和导出归档行为。
- 聚焦验证：project-library 8/8，credentials/export 5/5；lint、typecheck 通过。
- agent/portfolio 复杂注册、ImageToolsPage 后端拆分和大包内存优化仍未完成。

## 2026-10-04 内容 IPC 注册边界

- designer、brand、asset、scene、revision 注册抽为独立 registrar，保持活动库、可写库和持久化兼容字段映射。
- 聚焦内容验证：6 files / 12 passed；lint、typecheck 通过。
- agent、export-document 注册拆分和项目包大文件优化仍未完成。

## 2026-10-03 project IPC 注册边界

- 项目生命周期注册抽为独立 registrar，保持活动库、可写库和 project-store 行为。
- 聚焦 project 验证：2 files / 4 passed；lint、typecheck 通过。
- agent、export-document 注册拆分和项目包大文件优化仍未完成。

## 2026-10-03 profile IPC 注册边界

- profile load/save 注册抽为独立 registrar，保持 trusted sender、profile schema 和头像归一化行为。
- 聚焦 profile 验证：2 files / 6 passed；lint、typecheck 通过。
- agent、project、export-document 注册拆分和项目包大文件优化仍未完成。

## 2026-10-03 项目包 IPC 注册边界

- 项目包导入/导出注册抽为独立 registrar，保持活动 libraryId、可写库、可信发送方和归档实现不变。
- 聚焦 package 验证：2 files / 3 passed；lint、typecheck 通过。
- main.ts 其余领域拆分和项目包大文件优化仍未完成。

## 2026-10-03 搜索 IPC 注册边界

- search rebuild/query 注册抽为独立 registrar，保持活动 libraryId、可信发送方和索引 store close 语义。
- 聚焦 search 验证：2 files / 3 passed；lint、typecheck 通过。
- agent、project、export、backup 注册拆分和项目包大文件优化仍未完成。

## 2026-10-03 支持型 IPC 注册边界

- backup、export-history、diagnostics 注册抽为独立 registrar，保持活动库、可信窗口和领域存储行为不变。
- 聚焦支持型 IPC 验证：4 files / 6 passed；lint、typecheck 通过。
- agent、project、export-document 注册拆分和项目包大文件优化仍未完成。
创建：2026-09-08；更新：2026-09-13。本文件是实施与回归协议。Electron 框架已选；M01–M08 的可验证契约已落地，未覆盖的平台、真实模型、签名与人工质量前提继续单列。

| 模块 | 当前状态 | 实现前测试/清单文件 | 必须回归的直接消费者 |
| --- | --- | --- | --- |
| M01 | 部分验证；基础外壳、bridge、规则、构建与 macOS 原生 smoke 已完成，双平台/发布门禁开放 | [M01 记录](M01.md) | M02–M08 |
| M02 | 部分验证；工作区格式、单写者锁、项目/废纸篓/备份存储、Electron 入口与项目包导入导出已完成；Windows 与发布验证开放 | [M02 记录](M02.md) | M03、M04、M06、M07、M08 |
| M03 | 部分验证；设计师发布/默认/归档、作品集候选审阅、工作区持久化、空状态/只读/不可变回归与有界轮询已完成；真实分析、素材生成与历史集成仍开放 | `docs/verification/M03.md` | M04、M06、M07、M08 |
| M04 | 部分验证；简报确认、项目容器、项目元数据快照、品牌/设计师归属、修订与图像候选定稿已完成；跨设备包闭包、崩溃恢复与实时提供方仍开放 | `docs/verification/M04.md` | M02 的完整备份校验、M05、M06、M07、M08 |
| M05 | 部分验证；画布 schema、Konva 编辑、中文文本、遮罩、撤销/恢复与工作区文档场景持久化已实现；大图、IME、跨平台原生与视觉性能开放 | `docs/verification/M05.md` | M06、M07、M08 |
| M06 | 部分验证；连接边界、本机端点/模型配置、上下文隔离、任务状态/幂等、重试/取消、设计师交接、草稿任务与图像候选审阅已实现；真实提供方、系统钥匙串与远端取消语义开放 | `docs/verification/M06.md` | M03、M04、M07、M08 |
| M07 | 部分验证；工具目标、选区/遮罩、版本绑定导出、项目/只读包策略已实现；真实编码器、归档闭包、原生 worker 与人工图像质量开放 | `docs/verification/M07.md` | M02、M04、M08 |
| M08 | 部分验证；本地检索、诊断白名单、设置、候选审阅与发布验收入口已实现；原生双平台、签名、真实模型和全链路证据开放 | `docs/verification/M08.md` | 改动涉及的基础模块与整条交付旅程 |

## 模块记录的必填内容

实施前创建每个模块记录，填写：模块目标、批准范围、具体测试 ID、前置状态、输入、操作、预期输出、文件及契约、依赖研究来源和 checklist。先有测试与 checklist，再写应用实现。功能后端、前端与原生差异按同一用例关联证据，不通过新增目录层级代替职责清楚。

每条执行结果包括代码提交或文件快照、日期、OS、依赖版本、命令及退出码、输出摘要或附件位置、通过/失败/未执行、失败恢复。真模型用量及费用只记录提供方可证实信息，不存 Key。

任务完成状态只有：未开始、实施中、部分验证、已验证、需回归、被前提阻塞。模块全部用例覆盖后才能标已验证；假适配器和单平台通过标部分验证。

## checklist 模板

- [ ] 对应官方资料与候选取舍有日期及准确版本。
- [ ] 实现前已经写出可观察行为测试与验收清单。
- [ ] 行为测试 Red 失败与原因已记录；不是安装/路径报错代替 Red。
- [ ] Green 输出、类型检查、箭头函数规则和修改 diff 已核对。
- [ ] 业务成功、错误、取消、重复操作与恢复场景已验证。
- [ ] 适用的临时目录/真数据库/原生系统能力已验证。
- [ ] 当前模块的 UI 空态、只读、模型不可用、键盘与双语已验证。
- [ ] 涉及视觉实现时，已有 UI 设计师对该模块相关页面、状态、双语和响应式行为的交付或明确确认；M01 窗口外壳可直接依据已确认的 UI 基础规范。
- [ ] 适用的 [UI01–UI10](../product/UI-FOUNDATIONS.md#14-实现前测试与验收矩阵)已先写测试并在对应平台、主题、语言和缩放组合留证据。
- [ ] 受影响的已验证模块已登记并回归。
- [ ] 没有超出首版计划的抽象、接口或未使用依赖。
- [ ] 未执行项有真实原因，未被记为通过。

## 变更回归记录

2026-09-28：功能闭环推进（变更 ID M05-M06-M07-20260928-01）。Workbench/CanvasWorkspace 新增候选画布隔离分支，完成候选自动选择、真实图层选择回传、原图/结果比较和确认/放弃路径；任务 runtime 将重启中的 queued/running 任务标记为 `unknown`，同步 IPC/存储校验及远端请求元数据；图像工具新增 ToolCandidate、持久化 mask、具体 provider capability 和 ImageToolJob/ImageToolItem 路径/聚合状态域模型。全量本地回归：unit 138 files/825 passed/8 skipped、integration 29 files/129 passed、E2E 41/41、native source 2 passed/packaged 1 skipped、provider 3/3、lint/typecheck/build/diff-check 通过。原生文件选择器、批处理执行器、完整 remove-background 真实结果质量、项目包大文件恢复、live provider 和发布门禁仍开放，不将 M05/M06/M07 标为已验证。

后续每个影响已验证模块的改动追加一行，字段为：变更 ID、原因、目标文件、变更前验证版本、影响模块/契约、需重跑测试 ID、实际结果、证据路径、是否恢复已验证。没有历史变更时不伪造示例为真实记录。

2026-09-09：按用户决定从 Tauri 切换 Electron；新增 ADR 0024、Electron 资料报告并改写 M01 前置。Tauri/SQLite 一次性探针保留为历史，不能作为 Electron 回归证据。没有既有已验证的应用模块，因此不伪造“回归通过”；Electron 宿主/事务/凭据实现确定后须覆盖 M02–M08 直接消费者。

2026-09-09：用户确认 UI 基线；新增 Figma DesignHub Frame allowlist、明暗主题共用布局、无标题栏和原生毛玻璃降级、四字按钮、防异常换行、抽屉、动效及 UI01–UI10。影响 M01 窗口外壳和基础组件、M05 画布布局及 M02–M08 的界面验收。当前没有已验证应用模块，不登记回归通过；后续首次实现及任何相关改动按 M01 E11–E16 与适用 UI 编号留证据。

2026-09-09：用户确认本机操作者档案、分模块 UI 交付门槛与本地诊断包边界。本机操作者只提供显示身份，历史保存名称快照；首版诊断仅预览并主动导出，不自动联网发送。影响 M04 修订/时间线、M08 设置/诊断以及 M02–M08 的视觉实施前置。当前无已验证应用模块，不登记回归通过；首次实现按相关计划和 checklist 留证据。

2026-09-09：用户确认 Q1–Q66 冻结为 DesignHub V1 实施基线。依赖版本和工程实验继续按 G01–G11 与模块门槛选择，不视为重新打开产品范围；新增或修改产品能力必须先登记基线变更、受影响模块、测试与回归范围。

2026-09-13：M08 工作区备份设置持久化新增 `src/features/workspace/settings.ts`、settings storage/IPC channels and Storage UI hydration. The change uses existing Node atomic file primitives and no new dependency. Direct consumers M01 (preload/bridge/build), M02 (workspace internal allowlist/backup closure), M07 (backup/export boundary) and M08 were revalidated with focused tests; full regression follows the module commit. Windows, concurrent external writers and signed release remain open.

2026-09-13：M08 持久化本地检索索引新增 SQLite `search-index.sqlite` 存储、受信 rebuild/query channels and Studio consumer. It reuses `better-sqlite3` and existing substring/filter contracts; no new dependency or cloud index is introduced. Direct consumers M01 (bridge/build), M02 (workspace backup allowlist), M04 (project metadata), M08 (library UI) require focused and full regression; large-workspace, Windows and crash-rebuild evidence remain open.

2026-09-09：M02 Task 1 引入 `better-sqlite3`、Forge native-unpack 插件并收窄 unit 测试扫描范围，影响 M01 构建、打包配置和测试入口。M01 unit/integration/lint/typecheck/build 全部回归通过，macOS Playwright Electron smoke 1/1 通过；Forge package 仍在 GitHub Electron artifact 获取阶段因 `ENOTFOUND` 失败，Windows、安装与发布状态不恢复为已验证。证据见 [M01](M01.md) 与 [M02](M02.md)。

2026-09-10：M02 Task 2 增加 main-only 项目存储、Electron storage smoke、Vite native external 和 Forge 精确保留规则，影响 M01 main/build/package。unit 13/13、integration 29/29、lint/typecheck/build 通过；本地镜像下 macOS arm64 package 与 source/packaged storage smoke 2/2 曾通过，并确认 `.node` 位于 `app.asar.unpacked`。随后只增加项目完整性校验与回归测试，最终树重打包和 native 套件请求被审批策略拒绝，因此 Windows、最终 artifact、签名安装和 UI 仍保持开放，未伪记为已验证。

2026-09-12：UI 布局回归（变更 ID UI-20260912-01）。目标文件为 `src/app/styles/tokens.css`、`src/app/styles/studio.css`、`src/app/studio/library.css`、`src/app/studio/persona.css`；影响 M01 基础 UI、M03 设计师库、M04 项目/素材页及 M07 导出/模型页的布局契约。主内容容器改为无外层卡片背景/边框/圆角/阴影，独立项目卡保留卡片样式；页面内容、设计师列表和检查器明确内部滚动所有者，并统一 6px 双主题滚动条 token。先执行契约 Red，再实现 Green；layout-contract 3/3、unit 56/56、integration 65/65、lint、typecheck、build、diff check 均通过。Playwright E2E 因环境缺少 Chromium 可执行文件未完成，下载尝试无结果，未记为通过；需在具备浏览器运行时后补 UI01–UI10 及双语/主题回归。
2026-09-12：UI 布局回归（变更 ID UI-20260912-02）。针对截图反馈，目标文件为 `src/app/studio/library.css`、`src/app/studio/persona.css` 与 `tests/integration/layout-contract.test.ts`。主分栏区域改为 flex 填满页面可用高度并保持左右拉伸对齐；素材网格与搜索框共享左基线；品牌列表与详情顶部对齐；交付空态与原稿 footer 样式隔离；设置页移除孤立首尾分割线；设计师页使用高特异性规则关闭外层滚动，仅保留列表/检查器内部滚动。先新增 4 条失败契约再实现；layout-contract 4/4、unit 56/56、integration 66/66、lint、typecheck、build、diff check 均通过。浏览器截图回归仍受同一 Playwright Chromium 前提阻塞，未记为通过。
2026-09-12：设计师页滚动边界回归（变更 ID UI-20260912-03）。用户反馈设计师页面外侧仍存在滚动；目标文件为 `src/app/styles/window.css`、`src/app/styles/studio.css`、`tests/integration/layout-contract.test.ts`、`tests/e2e/studio.spec.ts` 与 UI 验收文档。根节点/应用壳层/Studio 现在固定在窗口视口并裁剪外层溢出，Studio 不再使用 680px 人工最小高度；设计师列表和检查器保留内部滚动所有权。先收紧正则并新增 1 条失败契约，随后实现 Green；layout-contract 5/5、integration 67/67、unit 56/56、lint、typecheck、build、diff check 均通过；设计师专项浏览器旅程 1/1 通过。同步将与“标题由面包屑承载”冲突的 E2E 可见性断言改为节点存在性，并在导航矩阵加入 1280/1024 外层纵向溢出断言；最近一次完整浏览器套件 14/16，余下 2 条为 headless 毛玻璃断言环境差异，未归因于本次滚动改动。新增矩阵断言后的完整重跑因本地提权审批超时未执行，不伪记为通过。
2026-09-12：M02 Task 5 工作区入口与 Electron bridge（变更 ID M02-20260912-01）。目标文件为 `src/platform/contracts.ts`、`src/platform/desktop.ts`、`src/desktop/preload.ts`、`src/desktop/ipc/workspace.ts`、`src/desktop/main.ts`、`src/app/App.tsx`、`src/app/studio/Studio.tsx`、`vite.preload.config.ts` 及相关测试。新增受信 sender/origin 下的创建/打开 handler、typed preload API、main-only `WorkspaceHandle` 替换与关闭、欢迎页真实创建/打开流程；真实工作区不再注入示例项目。先执行 focused Red（4 failures），再 Green；unit 60/60、integration 68/68、lint、typecheck、build、diff check 通过；macOS native 2 passed/1 skipped。构建回归发现 preload 清空共享输出目录会删除 `main.cjs`，新增配置契约并修复为保留主进程产物。E03 目前为代码审查证据，双工作区原生切换 harness、Windows、打包 artifact 与项目持久化 UI 仍开放。

2026-09-12：M04 manual project persistence follow-up（变更 ID M04-20260912-01）。新增 active-project list/create contracts over the existing M02 project index, trusted `project:list-active`/`project:create` IPC, and Studio hydration/manual creation for writable workspaces. Focused storage/IPC/Studio suites 3 files/15 tests passed; unit 55/149, integration 22/96, lint, typecheck, build, and diff check passed. Read-only listing uses validated manifests without mutating the index. Packaged/native persistence, Windows, and richer document/brief/designer metadata remain open.

2026-09-12：M03 workspace persistence follow-up（变更 ID M03-20260912-01）。设计师档案、默认值与编辑草稿改由 `.designhub/designers.json` 和受信 IPC 管理；后续修复内置档案兜底、只读 UI、发布版本不可变及引用档案归档。聚焦存储/IPC/UI 通过；真实原子故障注入、M06 分析和跨平台门禁仍开放。

2026-09-12：M04 project metadata follow-up（变更 ID M04-20260912-02）。项目 manifest 增加 brief、设计师/品牌快照、文档尺寸、归档和时间戳；新增 get/update metadata IPC；重开、重命名和归档测试通过。资产字节、修订内容、备份/包闭包和 Windows/打包验证仍开放。

2026-09-12：M04/M05/M06 storage bridge follow-ups（变更 ID M04-20260912-03、M05-20260912-02、M06-20260912-01）。资产 manifest/内容寻址、工作区文档场景、真实项目工作台和 provider 凭据设置 UI 接入；受影响的资产、场景、工作台、连接与全量静态/单元/集成回归已重跑通过。真实 codec、Konva 导出、系统钥匙串、模型网络、Windows 与签名发布仍开放。
2026-09-12：M06 creation-draft 回接（变更 ID M06-20260912-02）。对话创建现在通过稳定的 `creation-draft` 来源提交持久任务，UI 不再在对话模式直接创建项目；项目工作台对话继续使用 `project` 来源。回归范围为 task service、agent IPC、Studio/NewDesignPage、任务列表；focused 6 files/8 tests、lint、typecheck、diff check 通过。真实 provider、审阅后建项目、原生密钥链与跨平台任务恢复仍开放。
2026-09-12：M07 codec/export follow-up（变更 ID M07-20260912-02）。导出入口现在实际调用 Sharp/pdf-lib 将 renderer 输出转换为目标 PNG/JPEG/WebP/PDF，并拒绝未知源格式；新增真实透明 PNG→JPEG 与 GIF 拒绝回归。M07 codec/export focused 6/6、unit、integration、lint、typecheck、build、diff check 通过；ICC/字体、原生 worker、真实文件对话框与归档流式包仍开放。
2026-09-12：M06 task cancellation UI（变更 ID M06-20260912-03）。任务列表为排队/运行任务增加停止操作，成功调用 host bridge 后将条目标记为 cancelled；新增 LibraryPages 回归，focused unit、lint、typecheck、diff check 通过。远端取消语义仍按 provider 能力保持未验证。
2026-09-12：M06 draft review metadata（变更 ID M06-20260912-04）。持久任务增加脱敏的用户可见 `requestText`，任务列表显示简报/请求摘要，支持重启后的草稿审阅；没有保存凭据或隐藏提示。focused task/storage/UI、lint、typecheck、diff check 通过。
2026-09-12：M06 bridge contract regression（变更 ID M06-20260912-05）。任务 API 新增后更新 Electron native smoke bridge 白名单；`pnpm test:native` 2 passed/1 skipped，未改变 renderer 能力边界。打包 storage、系统钥匙链和 Windows 仍开放。
2026-09-12：M06 explicit retry state（变更 ID M06-20260912-06）。`TaskRuntime.retry` 为失败/取消任务生成新的 queued attempt，保留原记录并复用 request ID，不自动调用 provider；新增 runtime 回归，unit、lint、typecheck、diff check 通过。真实 provider 幂等查询与 UI 重试入口仍开放。
2026-09-12：macOS packaged gate（变更 ID M08-20260912-01）。`pnpm package` 生成 Electron 44.3.0 macOS arm64 包，使用实际 packaged executable 的 native smoke/storage 3/3 通过；SHA-256 `588478afc5f2bc73b6433d6e565a214dc830144be39a3d79805723292754ccd8`。M01/M02/M08 的 macOS 包内路径与 native SQLite 门禁恢复为已验证；Windows、签名/公证、钥匙串和升级卸载仍需真实环境。

2026-09-12：最终回归（变更 ID REL-20260912-01）。最终树执行 unit 63 文件/181 测试、integration 22 文件/96 测试、browser E2E 24/24、native 2 passed/1 skipped、lint/typecheck/build/diff check 全部通过；仅 packaged storage、真实模型/codec、系统钥匙串、Windows 与签名发布保留为外部门禁。

2026-09-12：M05 工作台属性持久化（变更 ID M05-20260912-07）。`Workbench` 的标题、位置和不透明度编辑现在更新活动 `TextLayer` 并通过 `saveDocumentScene` 写回工作区文档；画布拖拽/加载继续同步检查器状态。先新增真实项目标题编辑失败测试再实现；全量 unit 70 files/221 tests、lint、typecheck 通过。影响 M05 P04 及 M06/M07 工作台消费者，已完成直接回归；原生进程恢复、打包存储和 Windows 仍开放。
2026-09-12：M06 重试执行（变更 ID M06-20260912-07）。新增 `TaskRuntime.run`、`AgentTaskService.retry`、受信 retry IPC/preload bridge 和任务列表重试按钮；失败/取消任务复用已持久化 requestText 与 provider/source，创建新 attempt 并真实再次执行适配器，原终态记录保持不变。先写服务/IPC/UI Red，再 Green；focused 4 files/28 tests、lint、typecheck 通过。真实 provider 幂等、远端取消、系统钥匙串和 Windows 仍开放。
2026-09-12：M06 creation-draft 审阅确认（变更 ID M06-20260912-08）。Studio 读取已完成 `creation-draft` 任务结果，在新建设计页展示可审阅简报；用户明确确认后才切换到手动创建项目路径。先新增 `NewDesignPage` Red，再 Green；相关 unit、lint、typecheck 通过。真实 provider、跨进程恢复和原生打包仍开放。
2026-09-12：M07 桌面导出桥接（变更 ID M07-20260912-03）。新增受信 `document:export` IPC/preload 合约、原生保存对话框和场景 SVG/Sharp/pdf-lib 转换；交付页对真实工作区启用 PNG/JPEG/PDF 导出并返回路径/hash，示例工作区保持禁用。先执行 IPC Red 再实现；export 场景/IPC、LibraryPages、lint、typecheck 通过。分层素材合成、ICC/字体、归档包流式导出、Windows 仍开放。
2026-09-12：M08 诊断包导出（变更 ID M08-20260912-02）。新增受信 `diagnostics:export` IPC/preload 合约和原生 JSON 保存；设置页启用本地诊断包导出，仅允许脱敏 `runtime/errorCode` 字段。先执行 IPC Red 再实现；diagnostics IPC、LibraryPages、lint、typecheck 通过。取消/磁盘错误恢复、Windows 和人工扫描仍开放。
2026-09-12：M05 初始场景引导（变更 ID M05-20260912-08）。真实项目文档首次打开且无场景文件时，`CanvasWorkspace` 通过受控 bridge 保存初始有限场景，使未编辑项目也能导出；已有场景继续只读加载。先新增空场景保存 Red，再 Green；CanvasWorkspace 3/3、lint、typecheck 通过。影响 M07 导出消费者，已完成直接回归。
2026-09-12：M07 native codec 启动回归（变更 ID M07-20260912-04）。将 Sharp/pdf-lib 从主进程顶层导入改为导出调用懒加载，修复打包 Electron storage smoke 启动超时；更新 bridge 白名单并重打包。macOS arm64 `pnpm test:native` 3/3、build、lint、typecheck 通过。
2026-09-12：M03 作品集分析桥接（变更 ID M03-20260912-02）。权利确认且输入来源非空时，DesignerLibrary 通过 `designer-draft` 来源提交分析任务，再进入候选审阅；未连接模型时仍保留诚实失败状态。先新增 bridge Red，再 Green；DesignerLibrary focused、lint、typecheck 通过。真实模型候选生成、授权来源下载与跨平台仍开放。
2026-09-12：最终整体验证（变更 ID REL-20260912-02）。最新树执行 `pnpm test:unit` 73 files/231 tests、`pnpm test:integration` 22 files/96 tests、`pnpm test:e2e` 24/24、macOS arm64 packaged `pnpm test:native` 3/3、`pnpm lint`、`pnpm typecheck`、`pnpm build`、`git diff --check`，全部通过。开放项仍为真实 provider/模型质量、原生系统钥匙串、Windows、签名/公证、项目 ZIP 跨设备闭包、ICC/字体与人工图像质量。

2026-09-12：M02 workspace management UI/bridge（变更 ID M02-20260912-02）。新增项目废纸篓与工作区备份的受信 IPC/preload 合约；Storage 页面接入真实废纸篓列表、恢复/永久删除确认、备份创建和备份恢复后重新打开工作区。先执行 IPC/UI Red，再 Green；focused IPC 4/4、Storage UI 1/1、lint/typecheck 通过。计划中的定时备份、Windows/打包恢复与原生文件对话框门禁仍开放。

2026-09-12：M04 project operations UI/duplication（变更 ID M04-20260912-03）。新增项目复制存储与受信 `project:duplicate` bridge；项目详情页接入重命名、归档、复制，保留只读工作区禁写约束。先执行存储/Studio Red，再 Green；focused project storage/IPC/Studio 31 tests、lint、typecheck、build 通过。跨工作区项目包、流式归档与完整历史闭包仍按 M07 开放。

2026-09-13：M03 portfolio completion polling（变更 ID M03-20260913-01）。作品集分析任务在首次查询仍为 `running` 时，使用 500ms 有界轮询读取同一任务；完成结果才解析候选，失败、查询异常、超时和组件卸载都会清理状态/计时器并显示恢复文案。先补 fake-timer Red 回归，再 Green；`DesignerLibrary` focused 15/15、`pnpm lint`、`pnpm typecheck`、`git diff --check` 通过。真实 provider、授权来源传输、原生人物素材和跨平台图像质量仍开放。

2026-09-12：M07 project package ZIP/export（变更 ID M07-20260912-05）。采用 `fflate` 0.8.2；新增包清单编解码、受信 `project:package-export` bridge、项目目录闭包导出和交付页入口。先执行 codec/IPC/UI Red，再 Green；focused 22 tests、lint、typecheck、build 通过。导入解包、流式大文件、跨设备闭包与 Windows 原生对话框仍开放。
2026-09-12：M07 project package ZIP/import（变更 ID M07-20260912-07）。新增受信 `project:package-import` bridge、原生 ZIP 选择、包清单验证、项目元数据/文档场景/受管素材提取与来源包去重标记；项目库加入导入入口。先执行 storage/IPC/Studio Red，再 Green；focused 21 tests、unit 77/249、integration 22/97、lint、typecheck、build、diff check 全部通过。流式大包、Windows 对话框、跨设备闭包与人工扫描仍开放。

2026-09-12：M07 offline resize tool（变更 ID M07-20260912-06）。新增 `resizeScene` 比例缩放契约并接入 Workbench 工具面板，离线调整画布尺寸后通过现有 scene bridge 持久化。先执行 transform/Workbench 测试，再 Green；focused 15 tests、lint、typecheck 通过。模型图像编辑、原生 worker、人工质量与大图性能仍开放。
2026-09-12：M04/M05 workspace-backed revision history（变更 ID M04-20260912-04）。新增按文档落盘的修订状态、受信 load/commit/finalize IPC/preload 合约，并在 Workbench 历史面板接入保存版本与定稿。先执行 storage/IPC/Workbench Red，再 Green；focused 18 tests、unit 79/254、integration 22/97、lint、typecheck、build、diff check 全部通过。跨文档历史比较、进程崩溃恢复、Windows 与真实 provider 结果仍开放。
2026-09-12：revision bridge native regression（变更 ID M01-20260912-02）。因新增项目包与修订 API 更新 Electron preload bridge 白名单测试；`pnpm test:native` 2 passed、1 skipped（未配置 packaged executable），lint/typecheck 通过。Windows 与 packaged path 仍开放。
2026-09-12：真实工作区状态文案（变更 ID UI-20260912-04）。目标文件为 `src/app/studio/Studio.tsx`、`src/app/studio/Workbench.tsx`、`src/app/studio/LibraryPages.tsx`；影响 M04 项目/素材状态、M05 工作台历史、M07 交付相邻页面。持久项目显示 `Local`/`Saved`，示例预览保留 `Example`/`Unsaved preview`，并同步真实项目历史与素材说明。unit 77 files/245 tests、integration 22 files/97 tests、lint、typecheck、build、diff check 全部通过；无数据契约变化，直接消费者已完成回归。
2026-09-12：真实项目交付/品牌/素材说明（变更 ID UI-20260912-05）。目标文件为 `src/app/studio/LibraryPages.tsx`；真实项目不再显示示例原稿/示例元数据说明，品牌快照、受管素材和导出状态按工作区语义展示；示例预览仍保留只读提示。LibraryPages focused 17 tests、lint、typecheck、diff check 通过。

2026-09-15：真实工作区数据边界（变更 ID UI-20260915-01）。项目、设计师、素材和品牌页不再向真实工作区注入示例数据；空集合显示空状态，加载失败显示明确错误状态。移除用户可见的内置设计师筛选与隐式默认，空设计师库可持久化；旧状态在存储读取时规范化。unit 480/480、integration 115/115、E2E 25/25、native 2 passed/1 skipped、lint、typecheck、build、diff-check 与 release-check 本地命令全部通过；Windows、签名/公证、Keychain、真实 provider 与 packaged executable 仍为外部门禁。

2026-09-12：M04 workspace-backed brand CRUD（变更 ID M04-20260912-05）。品牌状态新增 `.designhub/brands.json` 原子存储与受信 `brand:load-state`/`brand:save-state` bridge；品牌页在真实工作区支持加载、新建、编辑、删除，示例预览仍使用只读内置数据。先写 storage/IPC/UI Red，再 Green；focused 4 files/26 tests、lint、typecheck、diff check 通过。项目已有品牌快照不随品牌库编辑自动升级；字体二进制、M06 分析和 Windows/打包门禁仍开放。

2026-09-12：M04 designer attribution/switching（变更 ID M04-20260912-06）。项目列表/详情贯穿 `activeDesignerVersionId` 与设计师快照，工作区项目可显式切换设计师，修订提交记录当前设计师版本和名称快照。修改影响 M04 项目元数据与 M05 工作台历史，Studio/Workbench 直接回归 2 文件/30 测试、lint/typecheck 通过；多贡献者交接和自定义人物图像解析仍开放。

2026-09-12：M04/M05 revision continuation（变更 ID M04-20260912-07）。修订可携带不可变场景快照，工作台历史支持“比较”和“继续”，继续编辑会以旧修订为父版本保存新分支；旧记录无快照时明确不可恢复。模型、持久化修订存储与 Workbench 直接回归 3 文件/26 测试、lint/typecheck/diff check 通过。

2026-09-12：M05/M04 managed image previews（变更 ID M05-20260912-09）。画布和素材详情通过现有 `asset:read` bridge 加载受管图像字节并使用本地对象 URL 预览，外部引用保持不下载；影响 CanvasWorkspace、素材库和导出前预览。直接回归 2 文件/23 测试、lint/typecheck 通过；复杂格式解码和大图性能仍开放。

2026-09-12：M08 local search integration（变更 ID M08-20260912-03）。Studio 项目搜索接入现有 allowlisted 内存索引，覆盖标题、简报、品牌快照、尺寸和贡献者标签，并按工作区隔离；新增 Studio 回归，相关 unit/integration、lint/typecheck 通过。持久 FTS 索引和压力基准仍开放。

2026-09-12：M07 workbench background tools（变更 ID M07-20260912-08）。工作台工具面板新增“去除背景”和“替换背景”入口，均明确显示模型依赖并转到连接设置，不伪造离线结果；Workbench focused 17 tests、lint/typecheck 通过。真实 provider 执行、输出修订提交与图像质量仍开放。

2026-09-12：M04 multi-document project flow（变更 ID M04-20260912-08）。项目元数据中的文档 ID/名称/尺寸贯穿项目详情、工作台和交付，第二及后续文档可打开独立场景并显示自己的画布尺寸；新增 Studio/Workbench/LibraryPages 回归，53 tests、lint/typecheck 通过。关联尺寸布局转换和独立定稿仍待 M07 全链路验证。

2026-09-12：native bridge regression（变更 ID M01-20260912-03）。品牌 load/save API 加入 preload 白名单后更新 Electron smoke 期望并重跑；`pnpm test:native` 2 passed、1 skipped（未配置 packaged executable）。

2026-09-12：M06 secure provider credentials（变更 ID M06-20260912-09）。主进程使用 Electron `safeStorage` 保存/读取连接密钥并供 Agent adapter 使用，renderer 仍无读回 API；integration credential、agent IPC、lint/typecheck/build/native smoke 均通过。系统钥匙串可用性、真实 provider 和 Windows 仍开放。

2026-09-12：M05–M08 implementation pass。M05 canvas recovery follow-up、M06 agent/provider contracts and secure-origin hardening、M07 tools/delivery boundaries、M08 local search/settings/release gates were implemented as independent commits and full unit/integration/lint/typecheck/build/e2e/native smoke gates were rerun. Current aggregate evidence: unit 53 files/143 tests, integration 22 files/96 tests, browser E2E 24/24, native Electron 2 passed/1 skipped. Remaining open gates are explicitly listed in each module record and RELEASE.md: real provider/model capability, native system keychain, Windows host, signed/notarized installer, packaged storage test, large-image/manual quality and cross-device closure.

选择回归范围的规则：

- 改依赖、宿主、公共类型或原生桥接：测试所有直接消费者，必要时跑完整关键旅程。
- 改数据格式、资源清单或删除：回归移动、备份、恢复、包导入导出和历史引用。
- 改画布序列化：回归历史、工具基版本绑定、导出像素/文字和定稿。
- 改提供方/任务：回归创建前对话、设计师分析、项目生成、取消/中断、成本提示与重复结果。
- 改过滤/展示：回归命中字段、旧署名、空态、双语与键盘；不无理由重跑收费生成。
- 改窗口材质、主题、字体、基础组件、断点、按钮文案或浮层：回归两平台窗口行为、UI01–UI10、画布色彩/性能及直接消费者。

2026-09-13：最终整体验证（变更 ID REL-20260913-01）。在最新主分支串行完成 `pnpm test:unit`（83 files/294 tests）、`pnpm test:integration`（23 files/100 tests）、`pnpm test:e2e`（24/24）、`pnpm test:native`（2 passed/1 skipped，未设置 `DESIGNHUB_PACKAGED_APP_PATH`）、`pnpm lint`、`pnpm typecheck`、`pnpm build` 与 `git diff --check`，全部退出 0。native 必须在 build 完成后单独执行；并行 build/native 的一次尝试出现启动时序失败，单独重跑确认无代码回归。`.idea/` 为用户已有未跟踪目录，未纳入提交。

2026-09-13：M04 关联尺寸创建（变更 ID M04-20260913-01）。Studio 在已定稿文档上提供 `新建尺寸` 入口，创建独立文档并记录源文档/定稿修订来源；无定稿源时拒绝创建，原有文档元数据在更新时保留。先新增 Studio Red 回归，再 Green；focused Studio/metadata 2 files/22 tests、lint、typecheck、diff check 通过。关联布局转换、跨文档比较、独立定稿的 M07/M05 全链路质量验证仍开放。

2026-09-13：M04 多贡献者署名与关联场景转换（变更 ID M04-20260913-02）。项目元数据新增去重贡献者 ID 列表，详情页提供多选署名（活跃设计师固定为主署名）；Workbench 保存版本/候选定稿写入 lead/direction/revision 贡献。关联尺寸创建读取源定稿场景并按目标尺寸缩放后保存为独立场景。先观察 Workbench/Studio Red，再 Green；受影响 project storage/IPC、metadata、Studio、Workbench 5 files/53 tests、lint、typecheck、diff check 通过。语义排版转换、跨文档比较、真实模型/图像质量和平台发布门禁仍开放。

2026-09-13：M03 自定义人物形象项目展示（变更 ID M03-20260913-04）。项目详情 `DesignerHero` 现在消费工作区加载的自定义设计师档案，不再因非内置 ID 回退默认人物；缺少 artwork 仍显示明确待生成状态。先新增自定义档案 Red，再 Green；focused `DesignerHero` 1/1、lint、typecheck、diff check 通过。原生人物位图生成与真实模型质量仍开放。

2026-09-13：M03 新建设计自定义人物（变更 ID M03-20260913-05）。新建设计页接收工作区设计师档案列表，允许选用自定义档案并在选择器/人物 Hero 使用其 artwork；缺少图像仍显示待生成状态。先新增 NewDesignPage Red，再 Green；focused 3/3、lint、typecheck、diff check 通过。真实人物素材生成和跨平台图像质量仍开放。

2026-09-13：M07 WebP 交付格式（变更 ID M07-20260913-09）。交付页格式选择器补齐底层已有的 WebP 编码能力，沿用现有导出 bridge、尺寸和失败语义。先新增 LibraryPages Red，再 Green；delivery/Library focused 6 files/39 tests、lint、typecheck、diff check 通过。颜色管理、打包 codec 与人工图像质量仍开放。

2026-09-13：M07 定稿修订交付选择（变更 ID M07-20260913-10）。交付页来源选择器在存在 `finalizedRevisionId` 时提供“已定稿”，导出前读取对应修订的不可变场景快照；缺少修订或场景时明确失败，不伪造定稿结果。先新增 `LibraryPages` Red，再 Green；focused 22/22、lint、typecheck、diff check 通过。改动影响 M04 修订定稿与 M07 导出，已完成直接回归；归档流式包、颜色管理、Windows 与人工质量仍开放。

2026-09-13：M07 定稿交付全量回归（变更 ID REL-20260913-04）。M07 交付页改动后串行执行 unit 84 files/303 tests、integration 23 files/100 tests、browser E2E 24/24、native 2 passed/1 skipped、lint、typecheck、build 与 diff check，全部退出 0。未配置 packaged executable；Windows、签名/公证、真实 provider、颜色管理和人工图像质量仍开放。

2026-09-13：M04 素材拖放与剪贴板导入（变更 ID M04-20260913-03）。工作区素材主区域新增拖放和剪贴板图像导入，统一走受管 `asset:import` bridge；无名剪贴板图像生成 `clipboard.<ext>` 名称，示例/只读仍不写入。先新增 LibraryPages Red，再 Green；focused 24/24、lint、typecheck、diff check 通过。原生拖放、解码质量、Windows 与大图性能仍开放。

2026-09-13：M05 多文档尺寸场景初始化（变更 ID M05-20260913-02）。工作台空白场景初始化改用当前文档持久化宽高，避免关联方图显示正确元数据但编辑场景仍为海报尺寸。先新增 Workbench Red，再 Green；focused 23/23、lint、typecheck、diff check 通过。进程恢复、原生字体/IME、Windows 与大图性能仍开放。

2026-09-13：M07 多文档交付选择（变更 ID M07-20260913-11）。交付页在多文档项目中提供文档选择，所选文档统一驱动预览尺寸、当前/定稿修订读取和导出请求，并在切换文档时重置来源选择。先新增 LibraryPages Red，再 Green；focused 25/25、lint、typecheck、diff check 通过。批量导出、归档流式包、Windows 与人工图像质量仍开放。

2026-09-13：M07 项目归档副本（变更 ID M07-20260913-12）。交付页“同时归档到项目”选项接入平台导出契约，Electron 主进程在当前可写项目 `exports/` 目录独占写入导出副本，外部目标仍为主产物；只读工作区拒绝归档写入。先新增 LibraryPages/IPC Red，再 Green；focused 27/27、lint、typecheck、diff check 通过。归档索引、流式包、Windows 与碰撞恢复体验仍开放。

2026-09-13：M07 归档副本全量回归（变更 ID REL-20260913-06）。归档选项接入主进程后串行执行 unit 84 files/309 tests、integration 23 files/100 tests、browser E2E 24/24、native 2 passed/1 skipped、lint、typecheck、build 与 diff check，全部退出 0。未配置 packaged executable；Windows、签名/公证、真实 provider、颜色管理和人工图像质量仍开放。

2026-09-13：M05 图层管理操作（变更 ID M05-20260913-03）。CanvasWorkspace 图层列表新增上下移、复制、删除，所有操作生成新校验场景并通过既有 scene bridge 持久化，复制自动生成唯一 ID 并选中副本。先新增 CanvasWorkspace Red，再 Green；focused 5/5、lint、typecheck、diff check 通过。多选语义编辑、遮罩质量、Windows 与大图性能仍开放。

2026-09-13：M05 图层命名与语义多选（变更 ID M05-20260913-04）。场景层支持可选持久化名称，图层列表与检查器可重命名；Shift 多选改为可切换成员，检查器支持多选图层的不透明度、可见性与锁定批量编辑并保持混合状态安全。先新增 scene/CanvasWorkspace Red，再 Green；focused 2 files/13 tests、lint、typecheck、diff check 通过。框选、组变换、遮罩与原生字体/IME 仍开放。

2026-09-13：M04/M05/M07 素材详情动作与画布接入（变更 ID M04-20260913-04）。素材详情新增“放入画布”“作为参考”“替换选中图像”三个独立动作，Studio 路由到当前项目文档并通过 scene bridge 持久化；参考图层显式标记并从 SVG 交付排除。先新增 scene/CanvasWorkspace/LibraryPages/Studio/export Red，再 Green；focused 5 files/60 tests、lint、typecheck、diff check 通过。外部引用下载、解码器尺寸、栅格合成、Windows 与人工图像质量仍开放。

2026-09-13：M05 图层命名与语义多选全量回归（变更 ID REL-20260913-07）。共享场景模型支持可选图层名称与多选属性编辑后，串行执行 unit 84 files/316 tests、integration 23 files/100 tests、browser E2E 24/24、lint、typecheck、build 与 diff check，全部退出 0；native 未在本提交重复执行，既有 native 门禁仍按当前 packaged 前提记录。

2026-09-13：M05/M07 组合回归（变更 ID REL-20260913-05）。图层管理与多文档交付改动后串行执行 unit 84 files/308 tests、integration 23 files/100 tests、browser E2E 24/24、native 2 passed/1 skipped、lint、typecheck、build 与 diff check，全部退出 0。未配置 packaged executable；Windows、签名/公证、真实 provider、颜色管理和人工图像质量仍开放。

2026-09-13：M04 持久化文档卡片元数据（变更 ID M04-20260913-05）。项目详情卡片改用 `documentEntries` 的名称与尺寸，保留无元数据示例回退，点击仍绑定对应文档 ID。先新增 Studio Red，再 Green；focused Studio/Library 2 files/47 tests、lint、typecheck、diff check 通过。语义排版转换、跨文档比较与平台门禁仍开放。

2026-09-13：macOS packaged native 回归（变更 ID REL-20260913-02）。使用现有 `out/designhub-darwin-arm64/designhub.app/Contents/MacOS/designhub` 设置 `DESIGNHUB_PACKAGED_APP_PATH` 执行 `pnpm test:native`，source smoke、main storage 与 packaged storage 共 3/3 通过；Windows、签名/公证、升级卸载与钥匙串持久化仍开放。

2026-09-13：M03 描述建师任务闭环（变更 ID M03-20260913-02）。工作区内按描述创建设计师时提交 `designer-draft` 任务，消息包含风格说明与创作原则；完成任务解析为候选，运行中复用 500ms/12 次有界轮询，失败或不可用不展示伪造候选；无工作区示例仍保持离线预览。先新增描述路径 Red 回归，再 Green；`DesignerLibrary` focused 16/16、lint、typecheck、diff check 通过。真实 provider、授权来源传输、人物位图和跨平台图像质量仍开放。

2026-09-13：M03 描述建师全量回归（变更 ID REL-20260913-03）。实现提交后串行执行 unit 83 files/295 tests、integration 23 files/100 tests、browser E2E 24/24、lint、typecheck、build、diff check；源码 native 2 passed/1 skipped，使用现有 macOS arm64 packaged executable 后 native 3/3 passed。Windows、签名/公证、钥匙串持久化、真实 provider 和人工图像质量仍开放。

2026-09-13：M03 即时完成任务回归（变更 ID M03-20260913-03）。提交接口直接返回 `completed` 时现在立即解析候选，不依赖二次任务列表查询；新增回归后 `DesignerLibrary` 17/17 通过，最新全量 unit 83 files/296 tests、integration 23 files/100 tests、E2E 24/24、lint/typecheck/build/diff check 及 native smoke 均通过。现有 packaged executable 冒烟 3/3 通过；该包未因本次 renderer 修复重新打包，Windows、签名/公证、真实 provider 与人工质量仍开放。

2026-09-13：M07 工作台完整图像工具入口（变更 ID M07-20260913-13）。工具面板新增“移除对象”“局部重绘”“扩展画布”“放大图像”，统一复用现有 `ImageTool` 任务提交与连接回退语义；先观察 Workbench Red，再 Green，Workbench 24/24、lint、typecheck、diff check 通过。真实 provider、选区/遮罩交互、原生 worker、输出落版和人工图像质量仍开放。

2026-09-13：M04/M05 修订署名可见性（变更 ID M04-20260913-14）。工作台历史显示修订中冻结的设计师贡献者、角色和本机操作者快照；无名称时回退版本 ID，不读取当前设计师库覆盖历史。先观察 Workbench Red，再 Green，Workbench 25/25、lint、typecheck、diff check 通过。旧历史迁移、项目级完整署名视图和真实 provider 署名仍开放。

2026-09-13：M08 历史贡献者检索（变更 ID M08-20260913-04）。本地全文匹配纳入 `contributorIds`，Studio 索引使用活跃与历史贡献者 ID 的去重并集，避免只按当前设计师命中。先观察 filter Red，再 Green；filter 3/3、Studio 搜索回归、lint、typecheck 通过。持久 FTS、贡献者名称快照索引和大工作区压力验证仍开放。

2026-09-13：M02 工作区备份目标与周期（变更 ID M02-20260913-15）。Storage 持久化工作区级备份目标、上次成功产物和手动/每日/每周周期；应用运行期间按到期策略复用原目标执行，不可用时失败并保留恢复入口。先观察周期策略 Red，再 Green；backup schedule 与 LibraryPages focused 30/30、lint、typecheck、diff check 通过。进程外调度、崩溃耐久、Windows 与打包恢复仍开放。

2026-09-13：M04 设计师主署名归一化（变更 ID M04-20260913-15）。项目元数据创建与更新现在始终将活跃设计师放在去重贡献者列表首位；切换活跃设计师不会丢弃已有方向贡献，后续修订署名可稳定继承主署名。先新增 metadata Red，再 Green；metadata 6/6、project-store/Studio/Workbench 30/30、lint、typecheck、diff check 通过。历史旧数据迁移、真实提供方署名和跨设备验证仍开放。

2026-09-13：M04 项目复制/导入关联链路（变更 ID M04-20260913-16）。项目复制与项目包导入保留文档的 `sourceDocumentId`、`sourceRevisionId` 和 `finalizedRevisionId`，不再丢失关联尺寸来源。先新增 project-store Red，再 Green；project-store/metadata 12/12、lint、typecheck、diff check 通过。跨设备包闭包和大包流式处理仍属 M07 发布门禁。

2026-09-13：M04 项目多设计师展示（变更 ID M04-20260913-17）。项目卡片和详情页展示贡献者去重并集及对应人物形象；主设计师仍保留版本号，缺少当前档案时使用历史 ID 回退，读写权限不改变署名可见性。先新增 Studio Red，再 Green；Studio/DesignerHero/Workbench 47/47、lint、typecheck、diff check 通过。历史名称迁移和真实提供方署名仍开放。

2026-09-13：M04 项目包刷新映射（变更 ID M04-20260913-18）。Studio 初次打开与项目包导入后的刷新统一消费完整 `ActiveProject` 元数据，保留贡献者、设计师/品牌快照、文档尺寸及关联来源，避免导入后回退到示例占位。先新增 Studio Red，再 Green；Studio 导入回归 1/1、静态检查通过。

2026-09-13：M07 非主文档定稿选择修复（变更 ID M07-20260913-14）。交付页定稿资格改为依据当前选中文档的 `finalizedRevisionId`，不再错误依赖项目顶层 `documentId`；多文档项目可正确导出第二及后续文档的定稿修订。先新增 `LibraryPages` Red，再 Green；focused 交付/导出 48/48、lint、typecheck、diff check 通过。归档流、颜色管理、Windows 与人工图像质量仍开放。
2026-09-13：M07 项目包条目分类（变更 ID M07-20260913-15）。主进程项目包遍历复用路径分类策略，区分输出、预览、对话、凭据、字体与普通项目文件，确保只读交付白名单不会因默认标记而携带私有内容。先新增 package-policy Red，再 Green；package/IPC/export focused 10/10、lint、typecheck、diff check 通过。归档流、跨设备闭包、Windows 与人工扫描仍开放。
2026-09-13：M07 工作台区域工具选择（变更 ID M07-20260913-16）。工作台局部工具在提交前显示现有遮罩编辑器并要求有效选区，应用区域后通过 typed image-task 回调传递，取消/清除不创建任务。先新增 Workbench Red，再 Green；Workbench/MaskEditor/target focused 30/30、lint、typecheck、diff check 通过。provider 遮罩栅格化、真实模型执行、Windows 与人工质量仍开放。
2026-09-13：M05/M07 工作台会话状态文案（变更 ID UI-20260913-08）。工作台底部状态根据是否绑定工作区显示“本地会话”或“示例会话”，修正真实项目仍显示预览状态的问题。先新增 Workbench Red，再 Green；Workbench focused 回归通过，lint、typecheck、diff check 通过。进程恢复、打包存储、Windows 与人工视觉门禁仍开放。
2026-09-13：M06/M07 图像工具任务溯源（变更 ID M06-20260913-10）。图片编辑任务贯穿保存所选工具与有限区域，Studio、可信 IPC 与任务存储共同校验，避免局部操作参数在桥接处丢失。先新增 task-service Red，再 Green；task-service/IPC/task-store focused 17/17、lint、typecheck、diff check 通过。provider 遮罩栅格化、真实模型、Windows 与人工质量仍开放。
2026-09-13：M06 provider 图像编辑元数据（变更 ID M06-20260913-11）。OpenAI-compatible image-edit adapter 在 multipart 请求中携带工具与区域元数据，和任务记录保持一致；原图、遮罩与凭据边界不变。先新增 adapter Red，再 Green；adapter/task-service focused 16/16、lint、typecheck、diff check 通过。真实 provider 对自定义字段的支持、遮罩栅格化与跨平台验证仍开放。

2026-09-13：M08 工作区设置与持久化检索索引（变更 ID M08-20260913-12）。新增 `.designhub/settings.json` 和 `search-index.sqlite`，并通过受信 IPC 接入 Storage/Projects 页面；M02 备份 allowlist 与集成用例同步更新。focused storage/IPC/Studio/backup 17+25+35 tests、lint、typecheck、diff check 通过；真实 Windows、并发写者、崩溃恢复和大工作区基准仍开放。

2026-09-13：M05/M06/M07 候选定稿场景同步（变更 ID M07-20260913-17）。工作台定稿图像候选时同时更新当前场景、持久化文档并将同一场景快照写入不可变修订，修复“历史已定稿但画布仍显示旧图”偏差。先新增 Workbench Red，再 Green；focused Workbench、lint、typecheck、diff check 通过。真实 Provider 输出、栅格质量和跨平台视觉证据仍开放。

2026-09-13：M08 检索启动顺序修复（变更 ID M08-20260913-13）。Projects 页面等待持久化索引重建完成后再查询，避免首次打开时查询竞态造成项目短暂消失。先新增 Studio Red，再 Green；focused Studio 1/1、lint、typecheck、diff check 通过。崩溃恢复与大工作区基准仍开放。

2026-09-13：M01/M08 检索 IPC 输入校验（变更 ID M08-20260913-14）。重建通道拒绝 malformed records before storage invocation, preserving the trusted bridge contract. 先新增 search IPC Red，再 Green；focused 2/2、lint、typecheck 通过。

2026-09-13：M08 持久化检索索引损坏恢复（变更 ID M08-20260913-15）。可写工作区检测到损坏的 `search-index.sqlite` 或 sidecar 时会移除并重建，源项目数据不受影响；只读工作区对缺失/损坏索引 fail-closed 返回空结果。先执行真实文件损坏 Red，再 Green；storage 3/3、integration search-index 100/100、lint、typecheck、diff check 通过。影响 M01 bridge/build、M02 备份内部清单和 M08 Studio 检索，事务中断、Windows 与大工作区压力证据仍开放。

2026-09-13：M08 工作区设置符号链接边界（变更 ID M08-20260913-16）。`settings.json` 读取和写入拒绝符号链接/非普通文件，避免跨工作区读取或替换外部目标；外部文件保持不变。先执行真实 symlink Red，再 Green；settings/IPC 346/346、backup integration 100/100、lint、typecheck、diff check 通过。影响 M01 bridge、M02 备份设置闭包和 M08 Storage，Windows reparse point 与最终检查后的竞态仍开放。

2026-09-13：M08 检索索引符号链接边界（变更 ID M08-20260913-17）。`search-index.sqlite` 被替换为外部符号链接时，可写模式只移除链接并在工作区内重建，只读模式 fail-closed，外部 SQLite 目标保持不变。先执行真实 symlink Red，再 Green；storage 4/4、integration search-index 100/100、lint、typecheck、diff check 通过。影响 M01 bridge、M02 备份清单和 M08 检索，Windows reparse point 与最终检查后的竞态仍开放。

2026-09-13：M06 能力感知任务重试（变更 ID M06-20260913-12）。失败图片生成任务按原能力重新调用 image adapter；缺少可恢复原图的图片编辑任务明确不重试，避免错误路由到 chat 或伪造输入。先新增 task-service Red，再 Green；focused task-service 13/13、lint、typecheck、diff check 通过。影响 M06 task runtime/IPC/UI 的重试语义，图片编辑可恢复源资产绑定、真实 provider 与远端幂等仍开放。

2026-09-13：M04 受管素材符号链接边界（变更 ID M04-20260913-18）。`readAsset` 读取前校验资产文件为项目内普通文件，拒绝外部符号链接并保持外部目标不变。先执行真实 symlink Red，再 Green；asset-store 6/6、assets/scene integration 100/100、lint、typecheck、diff check 通过。影响 M04 素材存储、M05 画布预览和 M07 导出前读取，Windows reparse point 与大图解码仍开放。

2026-09-13：M04 新建项目尺寸预设（变更 ID M04-20260913-19）。新增受限尺寸解析契约并让本地项目/预览创建实际使用所选 `1080 × 1440`、`1080 × 1080` 或 `1920 × 1080` 文档尺寸；无效/超大值在创建前拒绝。先新增 size Red，再 Green；size/Studio 2 files/353 tests、lint、typecheck、diff check 通过。影响 M04 创建、M05 场景初始化与 M07 交付尺寸，任意自定义尺寸仍通过工作台调整工具处理。

2026-09-13：M06 任务状态符号链接边界（变更 ID M06-20260913-13）。`tasks.json` 读取/写入拒绝符号链接，避免跨工作区加载或替换外部任务状态；外部目标保持不变。先执行真实 symlink Red，再 Green；task-store/IPC 4/4、task-recovery integration 100/100、lint、typecheck、diff check 通过。影响 M06 任务恢复、M08 任务列表及 M02 备份清单，Windows reparse point 与最终检查后的竞态仍开放。
2026-09-13：M03 设计师状态符号链接边界（变更 ID M03-20260913-04）。`designers.json` 读取和写入拒绝外部符号链接，避免跨工作区读取或替换设计师库状态；先执行真实 symlink Red，再 Green；designer-store focused 3/3、lint、typecheck 通过。影响 M03/M04/M06 设计师消费者，Windows reparse point 与最终检查后的竞态仍开放。
2026-09-13：M06 系统凭据条目与迁移（变更 ID M06-20260913-21）。主进程采用 `@napi-rs/keyring` 2.0.0，将每个连接映射到固定 `DesignHub` service 的独立 OS 凭据条目；旧 `safeStorage` 密文文件只在全部条目成功写入后删除，失败保留旧文件但不作为运行时回退。先观察缺失模块/Forge retention Red，再 Green；security/IPC/integration focused 4 files/14 tests、unit 98 files/421 tests、integration 23 files/105 tests、lint/typecheck/build/diff check、source native 2 passed/1 skipped 通过。新 `pnpm package` 因 Forge 复制阶段 `20.205.243.166:443` 超时失败，当前包体、实际 keychain、Windows、签名与升级迁移仍开放。
2026-09-13：M04 品牌与修订状态符号链接边界（变更 ID M04-20260913-20）。`brands.json` 与按文档保存的修订状态拒绝外部符号链接，避免跨工作区读取；先执行真实 symlink Red，再 Green；brand-store 4/4、revision-store 3/3、lint、typecheck 通过。影响 M04/M05/M06/M07 历史与导出消费者，Windows reparse point 与最终检查后的竞态仍开放。
2026-09-13：M07 项目包路径唯一性边界（变更 ID M07-20260913-18）。项目包创建和 ZIP 解码拒绝重复 manifest 路径，避免同一路径 payload 的歧义覆盖；先执行 duplicate-path Red，再 Green；project-package focused 5/5、lint、typecheck 通过。影响 M04 导入和 M08 发布流程，大包流式与跨设备闭包仍开放。
2026-09-13：M04/M07 项目包素材闭包校验（变更 ID M04-20260913-21）。导入前验证受管素材路径、唯一哈希、压缩包存在性和字节哈希，缺失素材在创建项目之前以 `INVALID_PACKAGE` 拒绝；先执行缺失素材 Red，再 Green；project-store focused 7/7、typecheck 通过。影响 M04 导入、M05 素材读取与 M07 项目包，流式大包、跨设备和 Windows 仍开放。
2026-09-13：M05 画布草稿项目隔离（变更 ID M05-20260913-08）。`EditSession` 默认草稿键同时包含项目与文档 ID，避免同名文档跨项目恢复；先执行跨项目恢复 Red，再 Green；canvas recovery integration 5/5、canvas unit 18/18、typecheck 通过。影响 M06/M07 项目上下文消费者，崩溃耐久、IME 与跨平台存储仍开放。
2026-09-13：M04/M07 导入历史身份闭包（变更 ID M04-20260913-22）。项目包导入改写复制的修订 `projectId` 为新项目身份，保留修订 ID、场景和贡献；先执行历史身份 Red，再 Green；project-store focused 8/8、lint、typecheck 通过。影响 M05 历史读取和 M07 交付，历史迁移与跨设备验证仍开放。
2026-09-13：M04/M07 项目包文件预检（变更 ID M04-20260913-23）。项目包导入在创建项目之前预检全部声明 payload 与修订 JSON，格式错误不会遗留空项目；先执行 malformed-history Red，再 Green；project-store focused 9/9、lint、typecheck 通过。磁盘满回滚、大包流式与跨设备仍开放。
2026-09-13：M04 文档身份校验（变更 ID M04-20260913-24）。项目元数据拒绝重复文档 ID 及路径样式 ID，避免产生不可打开的场景文件；先执行 duplicate/traversal Red，再 Green；metadata focused 7/7、lint、typecheck 通过。历史异常数据迁移仍开放。
2026-09-13：M07 导出目标迟到冲突保护（变更 ID M07-20260913-19）。导出在渲染/编码后再次检查目标路径，目标在初次检查后出现时返回 `TARGET_EXISTS`，不写入或重命名临时文件；先执行迟到目标 Red，再 Green；export-document focused 6/6、lint、typecheck 通过。目标盘故障、原子 no-replace 和 Windows 仍开放。
2026-09-13：M06 图片任务空结果保护（变更 ID M06-20260913-14）。图片生成/编辑适配器返回空列表时任务失败并记录 `IMAGE_RESULT_EMPTY`，不产生伪候选。先执行空结果 Red，再 Green；task-service focused 12/12、lint、typecheck 通过。真实提供方部分成功语义、远端取消与跨平台仍开放。
2026-09-13：M06 对话成本持久化（变更 ID M06-20260913-15）。对话任务完成时保存适配器报告的 `cost`（未知保留 `null`），避免任务列表丢失费用上下文；先执行成本丢失 Red，再 Green；task-service focused 13/13、lint、typecheck 通过。真实提供方账单和 usage 对账仍开放。
2026-09-13：M06 图片重试参数保留（变更 ID M06-20260913-16）。任务记录持久化图片生成的 model/size/count，能力感知重试复用原请求参数；先执行参数丢失 Red，再 Green；task-service/task-store focused 18/18、lint、typecheck 通过。提供方幂等与计费仍开放。
2026-09-13：M02/M04 项目文件符号链接边界（变更 ID M02-20260913-16）。项目 manifest、内容清单、SQLite 与废纸篓元数据读取前验证为项目目录内普通文件；外部同身份 manifest 以 `PROJECT_NOT_FOUND` fail-closed。先执行真实 symlink Red，再 Green；project-store integration 16/16、lint、typecheck 通过。Windows reparse point 与最终检查后的竞态仍开放。
2026-09-13：M01/M02 工作区 manifest 符号链接边界（变更 ID M01-20260913-05）。工作区打开在普通格式与未来格式只读路径均拒绝 symlink manifest，避免外部身份被接受；先执行真实 symlink Red，再 Green；workspace-open integration 11/11、lint、typecheck 通过。Windows reparse point 与最终检查后的竞态仍开放。
2026-09-13：M01 工作区 manifest 异步竞态回归（变更 ID M01-20260913-06）。symlink 校验保留异步 `readFile` 路径，恢复目录替换故障注入；workspace-open/open-identity 12/12、lint、typecheck 通过。
2026-09-13：M04 项目包导入发布原子性（变更 ID M04-20260913-25）。导入 payload 复制移入项目临时目录，在发布和索引之前完成；注入复制失败不会留下 active 项目，原 operationId 可重试。先观察 project-store Red，再 Green；project-store focused 10/10、lint、typecheck 通过。磁盘满、进程终止、大包流式和跨设备仍开放。
2026-09-13：M05 只读画布写入边界（变更 ID M05-20260913-09）。只读工作区禁用 Workbench/CanvasWorkspace 场景、图层、修订和 provider 任务写入；先观察 Workbench Red，再 Green；Workbench focused 29/29、lint、typecheck 通过。原生只读窗口、Windows 与打包恢复仍开放。
2026-09-13：M06 终态任务重启幂等（变更 ID M06-20260913-17）。任务运行时加载已完成/失败/取消记录后直接保持终态，不因内存去重表丢失而重复提交修订；先观察 runtime Red，再 Green；runtime focused 6/6、lint、typecheck 通过。真实跨进程回调、远端幂等与打包恢复仍开放。
2026-09-13：M04 项目包元数据预检（变更 ID M04-20260913-26）。导入前通过共享项目 schema 校验 metadata，畸形文档列表统一返回 `INVALID_PACKAGE` 且不创建项目；先观察 project-store Red，再 Green；project-store focused 11/11、lint、typecheck、diff check 通过。历史迁移、磁盘满和跨设备仍开放。
2026-09-13：M06/M08 不可重放图像任务提示（变更 ID M06-20260913-07）。任务记录标记未持久化遮罩，任务列表对作品集视觉任务及缺少受管原图/遮罩/选区的图像编辑隐藏通用重试按钮，改为明确提示重新选择来源；先观察 task-service/LibraryPages Red，再 Green；2 files/54 tests、lint、typecheck、diff check 通过。遮罩持久化、远端结果查询/幂等、真实 provider 与跨平台仍开放。
2026-09-13：M06 遮罩重试状态闭合（变更 ID M06-20260913-08）。图像编辑任务显式保存 `hasMask`，无遮罩记录为 false 允许受管原图重试，带遮罩或未知旧记录 fail-closed；先观察 task-service Red，再 Green；task-service/LibraryPages/task-store focused 59/59、lint、typecheck、diff check 通过。遮罩持久化和远端幂等仍开放。
2026-09-13：M03/M06 作品集视觉来源桥接（变更 ID M03-20260913-06）。设计师作品集创建新增 HTTP(S) 链接与本地图片文件来源，文件在 renderer 侧转为 base64 后通过专用 `vision-analysis` 任务提交；可信 IPC 拒绝 `file:` URL、非法 base64、越界批次与非 `designer-draft` 来源，任务记录不保存原始字节。先观察 task-service/IPC/DesignerLibrary Red，再 Green；3 files/41 tests、lint、typecheck、diff check 通过。授权抓取、真实 provider 质量/取消、人物位图持久化、Windows 与人工图像质量仍开放。

2026-09-13：M07 归档副本失败可恢复（变更 ID M07-20260913-20）。外部导出完成后，项目 `exports/` 归档副本冲突或目标盘失败不再撤销外部产物；导出结果返回 `archived: false` 与错误码，交付页保留外部路径并提示重试。先观察 export-document Red，再 Green；export/IPC/LibraryPages focused 39/39，lint、typecheck、diff check 通过。导出历史记录、归档索引/流式写入、Windows 与可移动磁盘仍开放。
2026-09-13：M07 导出历史记录（变更 ID M07-20260913-21）。每次桌面导出在工作区 `.designhub/export-history.json` 原子记录项目/文档/修订、格式、目标、哈希、归档结果和成功状态；交付页显示最近记录，历史写入失败不会撤销已发布文件。先补 model/storage/IPC/UI Red，再 Green；focused 4 files/36 tests、lint、typecheck、diff check 通过。外部路径存活检查、归档索引/流式写入、Windows 与人工扫描仍开放。
2026-09-13：M07 导出历史目标可用性（变更 ID M07-20260913-22）。读取导出历史时检查外部目标是否仍存在，交付页保留记录并明确显示“目标已移动”，不把失效路径当作可用文件。先补 LibraryPages 回归，再 Green；export-history/Library focused 4 files/37 tests、lint、typecheck、diff check 通过。重新导出入口、归档索引/流式写入、Windows 与人工扫描仍开放。
2026-09-13：M07 历史修订重新导出（变更 ID M07-20260913-23）。成功历史记录提供“重新导出”操作，按记录的文档/修订/格式读取不可变场景并重新选择目标，不覆盖旧文件。先补 LibraryPages Red，再 Green；focused LibraryPages 34/34、lint、typecheck 通过。归档索引/流式写入、Windows 与人工扫描仍开放。
2026-09-13：M01/M07 native bridge 白名单回归（变更 ID M01-20260913-07）。新增 `listExportHistory` 后更新 Electron source smoke 的固定 bridge 名称清单；`pnpm test:native` 2 passed、1 skipped（未配置 packaged executable），lint、typecheck、diff check 通过。

2026-09-13：M03 作品集分析输入边界（变更 ID M03-20260913-05）。视觉分析在适配器调用前拒绝重复/非法来源 ID、来源声明不一致、非 HTTP(S) 图片 URL、无效 Base64、超长描述和超过八项的批次；先观察 portfolio Red，再 Green；portfolio/analysis focused 9/9，lint、typecheck、diff check 通过。真实来源抓取、授权、图像生成和跨平台质量仍开放。

2026-09-13：M02 备份目标包含边界（变更 ID M02-20260913-17）。备份目标若位于源工作区内部会在暂存前返回 `INVALID_BACKUP_DESTINATION`，防止备份递归纳入自身；先观察真实临时目录 Red，再 Green；backup-migration 14/14 通过。可移动磁盘、进程终止、Windows 与最终检查竞态仍开放。

2026-09-13：M05 取消请求令牌失效（变更 ID M05-20260913-10）。取消画布编辑批次会清除 AI 请求令牌，迟到结果即使回到原始基线也不会写入草稿；先观察 canvas-recovery Red，再 Green；canvas/CanvasWorkspace/scene focused 19/19，lint、typecheck、diff check 通过。进程终止、提供方取消和打包恢复仍开放。
2026-09-13：M06 受管源素材图像重试（变更 ID M06-20260913-18）。图像编辑任务持久化 `sourceAssetId`，失败重试从主进程受管素材存储重新加载原图并复用原能力；带区域遮罩的编辑因遮罩字节未持久化而明确不可重试。先补 task-service/task-store 边界回归，再 Green；focused 2 files/23 tests、integration 23 files/105 tests、lint、typecheck、diff check 通过。提供方幂等、远端取消、遮罩持久化、Windows 与打包恢复仍开放。
2026-09-13：M06/M08 中断任务恢复（变更 ID M06-20260913-19）。运行时加载工作区任务时将遗留 `queued/running` 标记为 `failed/RESULT_UNKNOWN_AFTER_RESTART` 并持久化，任务列表显示“结果未知”且仅允许用户显式重试，不自动重发云请求。先补 runtime Red，再 Green；runtime/LibraryPages focused 41/41、task-recovery integration 1/1、lint、typecheck 通过。远端结果查询、跨进程回调、Windows 与打包恢复仍开放。
2026-09-13：M01/M02/M06/M08 packaged recovery 回归（变更 ID REL-20260913-01）。串行执行 `pnpm build`、`pnpm package` 后，使用最新 macOS arm64 packaged executable 执行 `DESIGNHUB_PACKAGED_APP_PATH=... pnpm test:native`，native 3/3 通过；可执行文件 SHA-256 `588478afc5f2bc73b6433d6e565a214dc830144be39a3d79805723292754ccd8`。Windows、签名/公证、钥匙串、真实提供方和人工图像质量仍开放。
2026-09-13：M06 提供方连接配置（变更 ID M06-20260913-20）。固定 OpenAI-compatible 连接现在可在本机配置端点及对话、视觉、生成、编辑模型；配置以原子文件写入 Electron `userData`，凭据继续只存安全存储。配置 schema 只接受 HTTPS 或 loopback HTTP，拒绝 URL 凭据、查询/片段、未知字段和 `apiKey`；受信 preload/IPC 仅允许主 frame 读取或写入。适配器按能力读取已选模型，并保留环境变量作为未配置时的兼容回退。设置页默认配置引用引发的重复渲染以真实超时回归复现后修复；IPC/文件写入拒绝会显示可恢复的保存失败状态。focused provider/config/UI 6 files/55 tests、unit 96 files/401 tests、integration 23 files/105 tests、E2E 24/24、native source smoke 2 passed/1 skipped、lint、typecheck、build、diff check 通过。真实提供方执行、原生钥匙串、Windows 与远端取消/幂等语义仍开放。

2026-09-13：M07 图像工具参数贯通（变更 ID M07-20260913-24）。Workbench 的每个模型图像工具通过现有 Modal/ToolInspector 配置明确 schema 参数；可信 image-edit IPC、任务状态存储、受管源素材重试以及 OpenAI-compatible multipart 请求共同保留并校验 `toolParams`。先观察 Workbench/IPC/task-store/task-service/provider adapter 9 项 Red，再补 managed-source retry 和 UI invalid-parameter Red；Green 为 8 个聚焦文件/80 测试以及最终 unit 96/407、integration 23/105、E2E 24/24、native source 2 passed/1 skipped、build/lint/typecheck/diff check。影响 M05 Workbench、M06 task/IPC/provider 直接消费者，已完成其聚焦回归；真实 provider 扩展、遮罩栅格化、原生 worker 和人工图像质量仍是外部发布门禁。

2026-09-13：M03/M06 受管设计师形象生成（变更 ID M03-20260913-07）。设计师候选现在可显式提交 `designer-draft` 图像生成任务；主进程将生成位图原子保存到活动工作区 `.designhub/designer-artwork`，任务不绑定文档也不创建画布候选。候选预览和发布档案只保存 `artworkAssetId` 与 `designhub-artwork://<id>`，Electron 主进程以活动工作区为边界解析受控协议并返回位图响应，CSP 只新增该本地图片方案。先观察服务/存储/IPC/UI 缺失和 D19 data-URL/CSP/协议 404 Red，再 Green；focused 7 files/61 tests、unit 97/417、integration 23/105、E2E 24/24、package 后 native 3/3、lint、typecheck、build、diff check 通过。影响 M03 持久化、M06 图像生成/重试与 M01 native bridge，已全部重新验证；真实 provider 输出、远端下载、Windows 渲染和人工形象质量仍属外部门禁。

2026-09-14：V1 release-ready closure（变更 ID REL-20260914-01）。新增离线 provider conformance harness（conversation/stream/vision/image generation/image editing）、显式 live smoke、图像颜色空间 fail-closed 校验、项目包闭包报告与路径/哈希边界、诊断敏感字段扫描、100 项目检索基准、安装升级手验入口及 Forge macOS/Windows makers。串行 `pnpm release:check` 通过：unit 101/477、integration 25/115、E2E 25/25、native source 2 passed/1 skipped、lint/typecheck/build/diff check 全部通过；新打包 macOS arm64 executable native 3/3 通过，SHA-256 `588478afc5f2bc73b6433d6e565a214dc830144be39a3d79805723292754ccd8`。`pnpm test:provider` 3/3 通过，live smoke 默认 blocked；Windows、签名/公证、Keychain、真实 provider、跨设备闭包、先进 codec、大图性能和人工视觉质量继续作为外部门禁。

2026-09-15：创建入口 V1 收敛（变更 ID UI-20260915-02）。项目库仅保留手动新建项目；项目内 P07 对话仍以既有 `project` 来源运行。设计师仅能从检查后的作品集来源解析、审阅并发布，移除描述、直接保留及从现有档案派生的新建路径。侧栏移除“设置”，但本机操作者入口及直接 Settings 页面保留。聚焦 `DesignerLibrary`/`PersonaRepository` 20/20、`DesignerLibrary`/`PersonaInspector`/`PersonaRepository`/`LibraryPages` 62/62 与 Studio/LibraryPages/settings IPC 71/71 通过；全量 `pnpm test:unit` 101 files/481 tests、`pnpm test:integration` 25 files/115 tests、`pnpm lint`、`pnpm typecheck`、`pnpm build`、`git diff --check`、`pnpm test:e2e` 26 tests 和 `pnpm test:native` 2 passed/1 skipped 均通过。未配置 packaged executable 的原生用例按设计跳过；Windows、签名/公证、Keychain 与真实 provider 门禁未因此恢复为完成。

## 发布前检查

先查登记中是否还有需回归状态，再核对主计划最终闸门。失败不能用“后面整体测一下”关闭；缺失外部条件只阻塞相关验收，并记录负责人需要提供的是网络、平台设备还是发布凭据。

## 当前工作树进度核对（2026-09-24）

当前完成度、命令输出和推进顺序见[当前完成度与推进基线](CURRENT-STATUS-2026-09-24.md)。本次核对确认：M01–M08 仍全部是“部分验证”；首次启动引导/profile 聚焦套件 7 个文件、32 个测试通过，但全量 unit 为 135 个文件、736 通过/61 失败/8 跳过，integration 为 29 个文件、128 通过/3 失败；E2E 因旧 workspace 启动选择器未迁移而未通过，native 为 1 通过/1 失败/1 跳过。`lint`、`typecheck`、`build` 和 `git diff --check` 通过，但不能抵消失败回归或外部发布门禁。项目库迁移和首次启动引导相关改动必须完成受影响模块回归后，才可恢复任何“已验证”状态。

## 当前工作树本地完整性收口（2026-09-25）

单项目库身份和首次启动 bridge 已迁移到 `libraryId`/`ProjectLibraryDescriptor`；持久化兼容字段 `workspaceId` 保留。浏览器 fixture 先返回已完成 profile，再通过 `chooseProjectLibrary` 进入固定临时库；native smoke 使用 `DESIGNHUB_TEST_USER_DATA` 隔离 profile、project-library 设置和 provider 配置，并验证新 bridge 白名单及旧 workspace lifecycle API 不存在。最新结果为 unit 135 files/800 passed/8 skipped、integration 29 files/129 passed、E2E 41/41、native source 2 passed/packaged 1 skipped、provider 3/3，lint/typecheck/build/diff-check 通过。Provider 任务现在持久化实际模型并在重试时复用；项目包 E2E 覆盖首次导入失败后的恢复。旧 workspace manifest/recent-workspace 不扫描、不迁移、不写入；Windows、签名公证、Keychain、live provider 和人工视觉门禁继续 blocked。

2026-09-25：本地完整性收口复核（变更 ID LOCAL-20260925-01）。修正 E2E 导航 helper 对 dialog/drawer 与入场动画的等待，更新 Designers destination 契约；ProjectCanvasStage 增加 window resize 尺寸同步，避免视口缩放后 Konva canvas 保留旧宽度；收紧 release package-scan 的 key 形状正则，避免 `sk-generation-details` 等合法 bundle 类名误报。最终 `pnpm release:check` 为 `passed-with-blockers`：unit 135 files/796 passed/8 skipped、integration 29 files/129 passed、E2E 39/39、native source 2 passed/1 skipped、lint/typecheck/build/diff-check 和 package scan 均通过。Windows、签名/公证、packaged native、Keychain、installer upgrade 和 live provider 仍是外部门禁；不宣称 Windows、签名、公证、真实 provider 或 packaged runtime 已通过。
### 2026-09-28：候选修订、mask 和 provider 工具能力矩阵

- `TaskRecord` 现在可保存图像工具候选的基础场景、候选场景、受管素材引用和 provider 元数据；Workbench 结果先显示在候选画布，确认通过 `applyToolResult` 提交不可变修订。
- mask 支持矩形/笔刷 PNG 栅格化，任务仅保存 `maskAssetId`；缺失或不可重载 mask 的历史任务不提供自动重试。
- provider adapter 增加按具体工具的 mask、透明度、尺寸、参数范围、远端取消/查询能力校验。
- 新增 image-tool job 原子 JSON 存储与相对路径校验；原生目录选择、worker、跨作业公平调度和结果导入 IPC 仍开放。
- 证据：候选/Workbench/task-service 107 passed、mask/provider/task storage/IPC/job store 聚焦 116 passed；typecheck/lint/diff-check 通过。
- 边界：真实 provider 质量、项目包大文件恢复、智能编排、样机、Windows、签名、公证、Keychain 和人工视觉质量仍 blocked。
# 2026-10-02 M05/M06/M07 IPC 注册边界优化

- 任务列表/候选构图以及 settings/provider 注册从 main.ts 抽为独立、可测试的 registrar；公共频道、libraryId 边界和 trusted bridge 语义不变。
- 聚焦门禁：14 files / 117 passed / 8 skipped；lint、typecheck、build、git diff --check 通过。
- 未关闭项：main.ts 其余领域注册拆分、完整 browser E2E 稳定重跑、renderer bundle warning、ZIP 大包流式、真实 provider、Windows、签名/公证、Keychain、packaged native 和人工视觉质量。

# 2026-09-28 功能闭环补充

M07 图像工具：画布候选、mask、provider 能力矩阵、批量 scanner/worker/scheduler/publisher、IPC/preload 和批量页面已进入本地可验证状态。批量页面已接入扫描预检、拒绝项预览、结果打开/reveal、输出目录和显式导入素材库。真实 provider、native packaged、Windows、签名、公证、Keychain 和人工视觉质量保持 blocked。

2026-10-01：M07 高级创建入口与项目包交接（变更 ID M07-20261001-01）。新建项目抽屉接入标准/智能构图/样机模式；候选场景经正式 `isScene` 校验后进入 Workbench，确认前不创建 revision。内置手机屏幕、海报画框和包装袋模板执行源尺寸/颜色校验，真实透视与遮挡仍作为人工门禁。项目包新增存储层 archive builder，跨项目库集成验证源库隔离后导入、重开、编辑、再导出；外部 archive 采用临时文件和 no-replace 发布。聚焦高级创建、图像工具、项目包共 21 files / 247 passed / 8 skipped；typecheck、lint、build、diff check 通过。ZIP 流式、固定内存、大包 benchmark、真实 provider、Windows、签名、公证、Keychain、native packaged 和人工视觉质量仍开放。

2026-10-01：M06/M07 本地候选恢复（变更 ID M06-M07-20261001-02）。智能构图和样机候选接入 `TaskRecord.result.compositionCandidate`、任务 JSON 校验及受信 publish/resolve bridge；Workbench 按项目和文档恢复未解决候选，并以 `candidateResolution` 记录确认/放弃，避免重启重复出现；publish 失败时不再展示仅存于 renderer 的候选。全量结果：unit 148 files / 905 passed / 8 skipped，integration 30 files / 131 passed，E2E 47/47，native source 2 passed / packaged 1 skipped，provider 3/3，lint/typecheck/build/diff-check 通过。ZIP 流式大包、真实 provider、Windows、签名/公证、Keychain、packaged native 和人工视觉质量仍开放。

2026-10-01：M06/M07 代码优化推进。任务错误分类抽为纯 helper，批量图像工具页面的纯视图计算抽为 view-model，主进程 image-tool IPC 注册抽为独立注册器；公共 runtime identity、typed IPC、TaskRecord 和候选修订契约不变。聚焦任务、image-tools、IPC 与 UI 测试通过；完整 E2E 本轮因 web server ERR_CONNECTION_REFUSED 未形成全量证据。
2026-10-02：M05/M06/M07 代码优化续记。Workbench 候选筛选/场景解析抽为 `candidate-controller`，任务刷新与清理抽为 `task-polling`；新增纯函数回归覆盖候选恢复、候选排序、立即刷新和幂等清理。`pnpm test:focused` 9 files/108 passed/8 skipped；新鲜全量 unit 153 files/921 passed/8 skipped，integration 30/131，lint/typecheck/build/diff-check 通过。renderer 初始 chunk 824.91 kB，ImageToolsPage chunk 28.70 kB；Vite bundle warning、完整 browser E2E 服务器稳定性、ZIP 大包流式、真实 provider、Windows、签名/公证、Keychain、packaged native 和人工视觉质量继续开放。

2026-10-05：IPC registrar continuation。portfolio inspection/selection/discard 已抽出到 `register-portfolio.ts`；conversation、design generation、image generation/editing、artwork、slot retry、task cancel/retry 已抽出到 `register-agent.ts`。`main.ts` 不再直接调用 `ipcMain.handle`，公共 channel、`libraryId` 授权和原有业务回调保持不变。`pnpm test:focused` 41 files/182 passed/8 skipped，lint/typecheck/diff-check 通过。storage/domain service 深度拆分、bundle warning、完整 E2E 稳定性和外部发布门禁仍开放。

2026-10-05：ImageTools preview state continuation。结果预览读取和缓存生命周期抽为 `use-image-tool-previews.ts`，页面组件不再直接持有异步读取 refs；新增 2 条 hook 回归测试。`pnpm test:focused` 42 files/184 passed/8 skipped，lint/typecheck/diff-check 通过。其余批量页面分层、后端职责拆分和 renderer bundle warning 仍开放。

2026-10-06：代码优化内部边界（变更 ID OPT-20261006-01）。新增 `task-record-factory.ts`、`task-state-machine.ts` 和 `image-tool-commands.ts`，保留现有 TaskRecord、typed IPC、候选修订和批量作业语义；先执行 Red 再 Green。`pnpm test:focused` 45 files / 191 passed / 8 skipped，`pnpm test:perf` 2/2，`pnpm test:unit` 170 files / 946 passed / 8 skipped，`pnpm test:integration` 30 files / 131 passed，lint/typecheck/build/diff-check 通过。任务 executor/recovery 深拆、页面后端完整边界、内存和 bundle 优化仍开放。

2026-10-07：代码优化增量（变更 ID OPT-20261007-01）。任务 executor/recovery/candidate/runtime adapter、ImageTools 页面分层、批量 scheduler/job-store 恢复边界、Workbench selection/tool-submit controller、task service factory、共享 fixture 和 package/image-tools benchmark 已加入。公共 `libraryId`、typed IPC、TaskRecord 和候选修订协议未改变。renderer bundle、严格 ZIP 固定内存、其余 desktop service 下沉和外部发布门禁仍开放。

2026-10-07：剩余优化本地关账（变更 ID OPT-20261007-02）。新增 `desktop/services/provider-service.ts`、`image-tool-service.ts`、`project-package-service.ts` 并从 `main.ts` 下沉批量 provider、素材导入和项目包对话框业务；Vite 以函数式 `manualChunks` 分离 canvas，入口 chunk 499.19 kB，构建 warning 消失。`pnpm release:check` 实际通过 unit 176/965（8 skipped）、integration 30/131、E2E 47/47、native source 2 passed/packaged 1 skipped、provider 3/3、lint/typecheck/build/diff-check/package scan 435 files。严格 ZIP 固定内存和所有外部发布/人工质量门禁仍为 blocked。

2026-10-14：M04/M05 ProjectCanvas 粘贴与选择持久化（变更 ID M04-M05-20261014-01）。画布在激活期间接收图片剪贴板文件并复用拖放的受管素材/`ProjectDesign` 追加路径；只读、非图片、对话输入框和模态对话框内粘贴不触发画布导入。`canvasLayout` 新增规范化的选中设计 ID，并与视口/节点共用 250 ms 防抖写入、跨项目串行保存、在途本地权威和卸载冲刷；只读会话选择保持本地权威，同时 designs/tasks 继续轮询。先观察 metadata、IPC、ProjectCanvas、真实存储重开及保护边界 Red，再 Green；`pnpm release:check` 为 `passed-with-blockers`：focused 189、unit 768 passed/3 skipped、integration 116、E2E 50、native source 2 passed/packaged 1 skipped，lint/typecheck/build/docs/contracts/diff/package scan 通过。模型生成/工具输出等其余输入闭环、Windows、签名/公证、Keychain、packaged native、真实 provider 和人工质量仍开放。


## 2026-12-04：项目设计 Agent 增量（AGENT-20261204-01）

影响 M01 主进程生命周期/可信 IPC/预加载与更新工作闸门、M05 项目画布、M06 模型任务/协议/恢复、M07 图像工具/遮罩/验收与导出、M08 备份。实施前测试边界见[计划检查表](../superpowers/plans/2026-12-04-design-agent-upgrade.md)，行为和门禁见[验证记录](2026-12-04-design-agent-upgrade.md)。新增可持久恢复的项目 Run、预算、审批、部分验收、独立搜索、记忆与有界上下文；保留既有绘图路径。

最新完整 unit/integration 为 252 files，1570 passed / 6 failed / 3 skipped；六项是此前记录的 radius/layout 断言及 provider inpaint 断言，因此相关模块保持“部分验证”。TypeScript、全量 ESLint、contract/docs/build/diff 检查通过；source native 3/3、macOS arm64 package 后 packaged Agent/OCR/export/reload 和 storage 3/3 通过。新增五项运行状态复核回归在修复前失败、修复后通过。60 次真实质量评测为 0/60 pending，Tavily 实网、真实 provider、Windows、签名/公证与中文代表样本质量继续开放。浏览器全量 E2E 为 55 passed / 44 failed；失败包含旧项目按钮选择器、样式及其他工作流，全部失败仍需单独基线核对和迁移，不以 native 通过替代全量或外部门禁。


## 2026-12-05：设计工作统一对话入口（CHAT-20261205-01）

用户明确要求所有设计工作通过现有对话完成，撤除独立 Agent 面板、开关和第二套目标表单。M05 输入框支持运行中消息引导和独立 Stop；M06 持久化消息与步骤所属轮次，思考即时中断重规划、已发工具在安全边界结束，旧需求自动修图不跨轮执行；M01 增加受信、串行、带图片作用域校验的消息 IPC；设置移入连接页及项目连接抽屉。详细行为见 [ADR 0032](../adr/0032-conversation-is-the-design-entry.md) 与[验证记录](2026-12-05-conversation-design-workflow.md)。

最终全量 unit/integration 为 255 files、1613 passed / 6 failed / 3 skipped，六项旧 radius/layout/provider 断言继续开放。相关浏览器 8/8，source native 回归 3/3，最终 source/packaged 统一对话—生图中追加消息—OCR—导出—重载—连接设置各 1/1 通过。类型、全量 lint、contracts/docs/build/diff/package 通过；明暗主题和 1024 截图已查看。真实 provider/Tavily、Windows、签名公证、60 次质量评测及此前浏览器全量失败继续作为发布前未完成项。


## 收起侧栏标题栏点击修复（SIDEBAR-HIT-20261205-01）

用户反馈收起侧栏后的后退、前进及展开按钮不可点击。定位为浮动侧栏控件与底层项目标题栏的 Electron 原生 drag rectangle 重叠。修复将项目标题栏容器设为 no-drag，仅项目名称和中间空白保留 drag，历史按钮明确 no-drag；维持按钮位置、导航状态及原生窗口拖动能力。

实施前新增浏览器回归，观察原标题栏 computed app-region=drag 导致失败；修复后同用例通过。Electron 测试使用 pointer 坐标点击，验证展开、后退、首页收起后的前进及项目恢复，source 1/1 通过；现有侧栏浏览器用例另有 5/5 通过。相关 Studio/window-options 单元 7/7，类型、全量 lint、build、diff 检查和 macOS arm64 package 通过。前进/后退只在对应历史存在时启用。临时证据 `/tmp/designhub-sidebar-hit-red.log`、`-hit-green.log`、`-native.log`、`-unit.log`、`-build.log`、`-package.log`；全库既有失败不因此标记通过。

同一点击回归在最新 macOS arm64 打包应用中 1/1 通过，证据 `/tmp/designhub-sidebar-packaged-native.log`。本次未提交、推送或发布。

## 收起侧栏背景与边角（SIDEBAR-SURFACE-20261206-01）

实施前验收计划：明暗主题下，macOS 收起后的窗口按钮区域与项目标题栏背景连续一致；紧贴侧栏的首个可见面板左侧上下角不露深色楔形底层；分栏、仅对话和仅画布均覆盖。展开后保留原有面板圆角和侧栏材质。回归侧栏导航及 Electron 原生按钮坐标点击，查看截图，再执行类型、lint、构建及打包验证。影响范围为 M01 窗口背景与 M05 工作区壳层。

结果：实施前明暗主题均复现顶部像素颜色不一致；修复后新视觉用例 2/2 通过，覆盖三种布局、展开后圆角恢复与首页收起后的顶部连续性，现有侧栏用例 6/6 通过。顶部底色和项目工具栏共用高度变量，侧栏材质从工具栏下方开始，首个可见面板的左侧上下角改为直角，消除露底。Electron source 1/1、最新 macOS arm64 packaged 1/1 原生点击回归通过；已查看明暗主题原生截图。类型、全量 lint、最终测试文件 lint、build、package、docs 和 diff 检查通过。证据 `/tmp/designhub-sidebar-surface-{red,visual,e2e,native,packaged,typecheck,lint,build,package}.log`，截图 `/tmp/designhub-sidebar-native-{dark,light}-review.png`。不涉及真实提供方请求；此前全库失败及跨平台发布门禁继续开放。

## 对话处理过程恢复（CONVERSATION-PROGRESS-20261206-01）

启动状态查询修正计划（AGENT-LIST-20261207-05）：截图后端 design-agent:list 在 projectExists → getProjectMetadata 校验旧 metadata 时抛 DOCUMENT_SCHEMA_REMOVED。前端不再重复轮询不足以处理启动首次请求。仅在该只读列表查询的项目校验阶段识别明确旧格式错误并返回空动态，不初始化执行服务；其他错误继续暴露，写操作保留旧格式拒绝，可信窗口/工作区/项目作用域检查不变。验收旧项目多次读取无 rejected IPC、正常项目列表不受影响、服务初始化错误与磁盘错误不被吞、旧项目写入仍拒绝、实际旧 metadata 复验、相关测试及类型/lint/build/package/docs/diff。不迁移真实项目，不改动并行中的尺寸/预算变更。

结果：只在 list 的 context 校验捕获精确 DOCUMENT_SCHEMA_REMOVED，返回 []；不覆盖服务初始化、磁盘异常或写操作错误。先观察旧格式 list 回归 rejected，再修复；6 files/30 tests 通过，包含重复读取、正常列表、磁盘错误、服务同名异常不被吞、旧项目写入拒绝与可信来源边界。用当前真实工作区 49 份项目 metadata 调用相同严格 metadata 校验和列表 handler，只读复验 49 次返回成功，其中 7 个旧格式项目未初始化服务，0 次异常；此复验隔离了真实 runtime 初始化，不等同于重新启动当前应用。类型、全量 lint、build、macOS arm64 package 通过。证据 `/tmp/designhub-agent-list-{red,tests,real,types,lint,build,package}.log`。真实项目未修改。

首页空动态修正计划（HOME-ACTIVITY-20261207-04）：用户截图首页显示空“项目动态/状态暂未更新，正在重试”，定位 HomeProjectActivity 用 loadFailed 绕过无动态时隐藏规则，同时 :has(.home-project-activity) 改变主表单布局。仅在有真实项目动态时渲染该区域，轮询失败不单独生成空模块；保留已知活动与已有项目导航状态，读取失败时静默保留最后快照。验收初次/持续查询失败无空区域、真实活动仍可见可跳转、结束后即便读取失败也不残留模块，明暗浏览器截图、相关回归与类型/lint/build/package/docs/diff。

结果：只读核对当前 hub 全部项目 metadata：41 项可解析，7 项旧项目触发 DOCUMENT_SCHEMA_REMOVED；首页逐项目状态查询经过相同 getProjectMetadata 校验，将该固定错误当成临时故障每 2500ms 重试。hook 现在仅对明确旧格式错误在当前作用域停止无效轮询，其他项目继续轮询，临时故障继续重试并保留快照。HomeProjectActivity 仅有真实动态时渲染，移除首页通用重试文案，不再以错误创建空模块并改变布局；不迁移或改动真实旧项目。先观察空区域与固定错误重试两项回归失败，再修复；3 files/16 tests 通过。浏览器 1/1 覆盖实际失败周期、明暗截图、动态随后出现和项目跳转，已查看截图。类型、全量 lint、build、macOS arm64 package 通过。证据 `/tmp/designhub-home-activity-{red,schema-red,tests,browser,types,lint,build,package}.log`、`/tmp/designhub-home-activity-{light,dark}.png`。

普通图片导出修正计划（IMAGE-EXPORT-20261207-03）：使用最新真实图片调用 exportSceneToFile PNG 路径，复现 SVG 内嵌 Base64 超出 XML 解析器约 10MB 缓冲限制，错误含 Resource limit exceeded / XML_PARSE_HUGE。入口明确 format=png，无 PSD 调用。画布单图全尺寸、无旋转/透明度变换时直接使用 sharp 编码图片，避免无意义 SVG 包装；其他场景保留既有图层合成。验收大于 Base64/XML 阈值的有效图片可导出、尺寸/像素/透明保留，图层变换不误用单图路径、引用层不输出、缺失素材仍失败；再次导出真实图片并比较像素，运行导出相关回归及类型/lint/build/package/docs/diff。无新增依赖，不改变项目原始数据。

结果：用最新素材 asset-2810218c5aa0946c（PNG 7,725,831 bytes，2731×4096）调用普通导出，原实现抛出 libxml Buffer size limit exceeded，未进入 PSD 分支。先补有效大 PNG 回归并观察相同错误，再添加严格限定的全画布单图直接编码路径；其他可见图层或位置/透明度变换仍走原合成。5 files/27 tests 通过，覆盖大图完整像素、透明、偏移/透明度、引用层排除、缺失素材、格式/IPC。真实素材再次导出成功，结果 `/tmp/designhub-real-export-fixed-yRrBU0/latest-image.png`，尺寸 2731×4096，与原图 RGBA 逐像素完全一致；未调用 provider、未修改真实项目。类型、全量 lint、build、macOS arm64 package 通过，证据 `/tmp/designhub-image-export-{red,tests,types,lint,build,package}.log`。本次解决普通画布单图导出；复杂场景 SVG 仍使用既有路径。

手动工具消息修正计划（TOOL-MESSAGE-20261207-02）：M05 右键工具任务直接将内置英文 requestText 显示为用户消息，且未展示已保存的 sourceDesignId/sourceAssetId。复用现有工具文案集中管理模型 prompt 与本地化显示名称，历史与新任务均按工具类型生成操作说明；显示实际原图缩略图/名称，点击定位画布，原图已删除时仍可按受管 asset 预览并明确不可定位，不猜测目标。保留自定义编辑描述、普通对话原文及 Agent 子任务隐藏。验收中英切换、全部工具、精确原图关联/删除回退/点击定位、已有历史与模型调用参数不变；组件/浏览器明暗窄栏及类型/lint/build/package/docs/diff。无新增依赖。

结果：抽出原有 imageToolCopy 供提交与消息显示共用，保留原始模型 prompt；手动工具消息以当前界面语言显示操作名，隐藏与内置 prompt 完全一致的 requestText，保留用户自定义描述及 toolParams.prompt。原图卡使用精确 sourceDesignId/assetId 并可定位画布；仅缺少设计 ID 的旧记录回退按素材定位，已删除或无来源信息均明确提示，避免误指同素材另一节点，附件中同一来源去重。先观察 3 项回归失败；3 files/103 tests 通过，含全部工具标签、语言切换、自定义描述、原图定位/删除及原有提交流程。自动水印测试更新为允许一次来源缩略图读取，继续验证无需结果预览。浏览器 1/1 通过并查看 1024 宽明暗截图：来源点击确实持久化选中源图、卡片无溢出。类型、全量 lint、build、macOS arm64 package 通过。证据 `/tmp/designhub-tool-message-{red,tests,types,lint,build,browser,package}.log`、`/tmp/designhub-tool-message-{light,dark}.png`。未调用真实 provider。

中断文案修正计划（CONVERSATION-COPY-20261207-01）：仅调整 M05 对话中的结束兜底提示，按主动停止、普通暂停、重启恢复、规划超时/格式错误、拒绝确认、策略迁移及未知原因说明现状和可用下一步；不推测未知错误为网络故障，不将暂停归因为用户操作。未确认的图片请求优先提醒核对结果与重复费用。保留最终答复不重复、历史消息不追加提示、已有审批/补充信息入口。验收中英组件回归、类型/lint/build/package/docs/diff，无新增依赖。

结果：结束兜底按 pauseReason 提供中英文原因与对话内下一步，未知错误使用中性提示；主动停止使用新要求入口，暂停/超时/规划异常说明可发送“继续”。图片结果未知优先提示核对结果和重复费用，不以普通停止掩盖。历史轮次与已有最终答复仍不追加兜底。先观察 12 项旧文案回归失败，再实现；3 files/44 tests 通过。类型、全量 lint、build、macOS arm64 package 通过，证据 `/tmp/designhub-interruption-copy-{red,tests,types,lint,build,package}.log`。仅文案呈现，无运行协议或任务执行行为变更。

画布重复刷新排查计划（CANVAS-REFRESH-20261206-08）：M05 画布每 1200ms 接收新的 designs 数组，useAssetImages 将数组引用变化视为全量资源失效，重新 readAsset、创建 URL 和解码；较慢的读取/解码被后续轮询取消。先用不变快照、加载中连续快照回归确认，再按 library/project/asset 身份保留加载与已解码图片，仅增删或替换资源时更新。验收重复快照/改名/位置变化不重读、不替换已有图片；新增图不重载旧图；移除/切项目/卸载回收 URL 并隔离迟到结果；浏览器真实轮询与占位替换回归、类型/lint/build/package/docs/diff。

结果：先观察相同素材快照重复 readAsset 与慢解码被取消的两项回归失败，再将加载改为库/项目范围内按 assetId 复用；新增结果逐张加载，不等待全部图片解码，不重载已有图。移除、替换和切项目回收 URL、隔离迟到读取/解码；失败仅重试对应素材。5 files/141 tests 通过，覆盖素材生命周期、画布交互、占位、任务轮询与持久布局。浏览器画布定位 1/1、对话进度 2/2 通过：空闲及生成中各经过至少三轮真实轮询，资源读取次数保持不变，新增结果正常出现且拖动/占位位置不变；已查看生成中/完成截图。首轮浏览器计数把封面/对话缩略图读取也纳入初次总量，已改为观测实际读取基线后比较连续轮询，无生产代码豁免。类型、全量 lint、build、macOS arm64 package 通过；证据 `/tmp/designhub-canvas-refresh-{red,unit,browser,browser-placement,types,lint,build,package}.log`、`/tmp/designhub-placement-{pending,results}.png`。只使用本机 fixture，无真实 provider 请求。

附件缩小计划（COMPOSER-ATTACHMENT-20261206-07）：按用户红框缩小输入框内附件卡片，卡片由 180×54px 调整到 148×42px，缩略图由 38px 调整到 28px，保留名称省略、预览和删除。只修改既有 CSS，无新增依赖；验收既有首页/项目窄栏附件浏览器回归、明暗截图和构建打包。

结果：已应用上述尺寸并收紧内边距、间距和圆角。既有 composer 浏览器回归 2/2 通过，覆盖附件预览/删除、明暗主题和项目窄栏；已查看明暗截图。build 与 macOS arm64 package 成功。证据 `/tmp/designhub-attachment-compact-{build,browser,package}.log`、`/tmp/designhub-composer-home-{light,dark}.png`。本次仅缩小输入附件卡片。

体验修正计划（CONVERSATION-FEEDBACK-20261206-06）：用户要求扫光更明显、更慢、流式更顺滑并恢复画布生成占位。定位：扫光 span flex=1 使背景按整行宽移动，短文字可见扫光时间很短且亮暗差小；正文按实际网络块直接替换，无短时显示缓冲；新 Agent generate-image 经 image-generation 子任务执行，旧画布占位仅识别 design-generation slots 或带 tool 的图像编辑任务。验收：活跃文字按内容宽度慢速高对比扫光，减少动态效果仍可读；只对已接收文字做逐帧短缓冲，最终文本无重复、无跨消息残留，历史不回放；运行中生成/编辑按计划尺寸显示一个占位，结果继承占位坐标，不与子任务重复，失败/取消清除、未知状态保留。补针对性单元与原生生图进行中截图/尺寸/结果替换回归，检查明暗主题及打包应用。

结果：扫光按实际文字宽度运行，周期 2.4s → 4.8s，明暗主题扩大基础文字与高光的对比，只有活跃步骤应用；reduced-motion/forced-colors 保留静态可读文字。新增 useStreamedText 对已收到的公开过程和答复做逐帧短缓冲，按剩余字符动态追赶，最终尾段继续显示至完整，不回放历史、不串消息，减少动态效果直接呈现已接收全文。该显示缓冲不改变网络请求、工具执行或模型返回内容。

新增 run-owned 画布占位映射，依据已验证图像步骤及其尺寸创建稳定节点，在子任务轮询前即可显示；解析生成/编辑/放大/尺寸变换的尺寸与源图锚点，子任务不再重复创建占位。最终图片继承同一占位节点坐标，结果数据尚未刷新到前端时保留占位；取消/失败移除，未知付费结果继续显示未知状态。新 Agent 的运行状态也启用既有快速任务刷新。复用原有虚线占位和画布布局，不新增依赖。

验证：先复现占位路径缺失，8 files/175 tests 通过，覆盖显示缓冲逐帧推进、完成尾段、历史切换、任务清理；生成/编辑尺寸、发布期间占位保留、结果坐标继承、失败/停止/未知状态及外部项目过滤。浏览器 2/2 覆盖 4.8s 动画、文字内容宽度、明暗高光截图、reduced-motion、完成去重和过程折叠。Electron source 与最新 macOS arm64 packaged 各 1/1，通过真实生图未返回时断言一个占位、结果发布后清零、连续网络分片平滑显示及多轮对话；打包文本绘制更新间隔中位数 8.6ms（本机 40ms 网络分片 + 显示缓冲，非网络延迟）。已查看明暗动画中心帧与真实窗口占位截图 `/tmp/designhub-progress-running-{dark,light}.png`、`/tmp/designhub-feedback-canvas-review.png`。类型、全量 lint、build、package、docs、diff 检查通过，证据 `/tmp/designhub-feedback-*.log`。仅本机 fixture 服务，无真实付费调用；此前全库和外部发布门禁继续开放。

多轮额度修正计划（CONVERSATION-BUDGET-20261206-05）：用户指出默认 12 次工具执行门槛不适用于持续对话。删除普通工具次数的默认确认门槛；仅显式指定工具上限的内部/测试调用保留约束。模型/图片/搜索等自动执行限额以当前用户请求为作用域，累计 used 保留审计，新增持久化请求起点；运行中引导必须等已派发工具到安全边界再更新起点，不退款、不重发。重试/继续/重载不重置额度，新的用户消息才能更新请求范围；保留未知付费结果的显式确认及单图自动纠正约束。旧默认工具次数确认迁移为暂停且不自动发起提供方调用，新消息可继续；保留混合预算或真实权限确认。测试覆盖普通单请求>12工具、多轮模型/图片累计跨限额、in-flight指导、重启/未知请求、旧确认迁移、显式额度和审批，验证消费预算与自动纠正的所有消费者。无需新增依赖，不更改用户项目文件或调用真实提供方。

结果：普通对话不再启用 toolExecutions 默认门槛（兼容字段只供显式设限调用），模型上下文不再向正常对话声明 12 次上限。新增 `budget.requestStart` 在新消息被持久化并应用指导的安全边界记录累计用量；reserve、预算修改与自动纠正统一使用当前请求增量，累计 usage/cost、未知付费请求及按图片的纠正计数均保留。重载、继续、审批与选择目录不刷新请求额度。旧工具次数确认移除对应项，纯次数确认变为暂停且不执行任何提供方调用；混合图片额度、权限、未知结果确认保留，新用户消息可继续。未直接写入用户项目数据。

验证：先观察 3 项回归失败，修复后 10 files/120 tests 通过；覆盖单请求 18 次普通工具、16 次用户请求累计 16 次图片/32 次模型请求、当前请求图片额度真实超限、审批的相对用量、重载基线、持久化累计值大于本轮上限、自动纠正跨历史消费、运行中指导/未知请求等。Electron source 与最新 macOS arm64 packaged 各 1/1 通过：完整流式引导—生图—检查—导出后，再连续发送 13 条用户要求，累计 19 次工具执行，没有次数确认，重载后历史恢复正常，图片提供方调用仍为 1 次。类型、全量 lint、最后相关文件 lint、build、package、docs、diff 检查通过。证据 `/tmp/designhub-request-budget-*.log`。仅本机 fixture 提供方；真实付费服务、Windows、签名与原全库门禁继续开放。

OneLoop 对齐计划（CONVERSATION-ONElOOP-20261206-04）：只读参考 `/Users/sifan/Documents/worklab/OneLoop/packages/client-loop/src/components/ai-elements/reasoning.tsx`、`pages/workflow/ProjectWorkspace.tsx` 及其流式测试。参考行为：过程与正文独立，首个正文增量出现时自动收起过程，手动展开可保留，流式增量由 IPC 事件接收。最新二号机运行记录显示最终说明又被保存为 kind=thinking，且 reply 步骤后仍有下一轮规划，证实重复来源。验收：公开说明/正文稳定归属，同一最终答复只在正文出现一次；显式 reply 完成后不再请求额外规划；增量事件按帧合并、保留作用域/顺序/取消与轮询恢复，回归真实网络多分片推进而非仅最终文本；无任务管理面板。新增 runtime、service、消息层级、作用域事件及浏览器/原生用例，再构建打包复核。

结果：按 OneLoop 参考分离过程与正文，正文首个增量到达时自动折叠过程，手动展开保持；使用同一个 Markdown 正文节点从预览更新到最终结果，旧记录中思考更新与已完成答复重复时只保留正文。普通文本在工具执行后的输出归入 reply，结构化顶层文本不再硬编码 thinking；prompt 明确不在普通文本与 discuss 参数重复回复。显式 purpose=reply 最后执行完成后直接结束规划，避免额外请求再次复述结论。过程采用参考的缩进轨迹，活跃工具与真实公开说明继续扫光；无虚构等待说明，也未恢复任务管理面板。

新增受限 `design-agent:changed` 事件：仅当前项目库、受信主窗口接收，preload 提供只读订阅和取消订阅；renderer 按帧合并快照，过滤作用域/旧快照，离开页面取消订阅及待绘制帧。运行中事件替代原 400ms 显示轮询，1500ms 轮询只做恢复（无事件接口仍保留 400ms 兼容）。公开文字合并间隔降为 24ms，草稿在落盘等待前即可发送；用户消息和执行边界仍需持久化成功再发送，完整工具执行保持原约束。快照时间单调递增以拒绝乱序。自动跟随改为绘制前直接滚动，避免每个增量重启平滑滚动；用户向上阅读可停止跟随。未新增依赖，OneLoop 引用已补充 THIRD_PARTY_NOTICES.md。

验证：14 files/236 tests 通过，覆盖终结答复后不再规划、普通结论归入正文、旧思考/结论重复、事件作用域/乱序/退订及项目消费者。浏览器 2/2、source Electron 1/1、最新 macOS arm64 packaged 1/1 通过；真实 SSE 测试每 40ms 发送 4 字，打包 UI 记录 9 次连续增量，间隔中位数 41.7ms（`/tmp/designhub-oneloop-stream-timing-packaged.json`），尚未返回完整工具参数时已更新正文，结束后结论仅一份，规划调用恰为 4 次（无额外终结调用）。已查看过程、正文首段自动折叠和最终答复截图 `/tmp/designhub-oneloop-progress-*.png`。类型、全量 lint、build、package、diff 检查通过，日志 `/tmp/designhub-oneloop-stream-*.log`。未触发真实付费提供方请求、未修改用户运行历史；服务端缓冲及外部发布门禁不由本机 fixture 证明。

实时文本修正计划（CONVERSATION-STREAM-20261206-03）：只读核对最新 EVA 生成记录，确认 `progress` 为空而具体说明和结论由 `discuss.params.message` 返回。现有 adapter 仅在 tool call 完成后发布工具参数，导致这些文字无法流式显示；前端还隐藏了工具前的 discuss 说明。验收：原生/结构化协议的公开 discuss 消息在 JSON 与网络请求未结束前按真实分片增量展示，工具参数必须完整验证后才执行；过程保存具体公开说明，结论在正文增量展示并与完成消息去重；中断后的旧预览不串入新轮，不暴露其他参数或 reasoning 字段，保留无任务面板约束。使用成熟 `@streamparser/json` 的 partial token/value 功能（官方 npm 文档已查阅）处理转义和分片，避免正则修补不完整 JSON；JSON.parse 继续负责执行前完整校验。相关流解析、adapter、runtime、service、UI 测试先 Red，再验证本机流式提供方与打包应用。无真实付费重放，不修改用户项目记录。

结果：adapter 将工具参数分片作为不可执行草稿事件传递，service 只提取 `propose_steps.steps[*].params.message` 且工具为 discuss 的公开文字，原生/结构化两种模式均支持；结构化顶层公开 text 同样支持增量。新增可选 purpose 区分过程说明与答复，兼容旧协议按已执行工具推断；不读取私有 reasoning。进度带消息/步骤身份和类型，使用原有 revision/abort 保护写入。过程中的已完成说明保留在折叠记录，回复草稿在正文更新，完成后用最终答复替换并去重。discuss 允许在依赖图片检查未通过时如实说明问题，不再因检查阻止解释，图像与导出的检查约束继续保持。

采用 MIT 的 `@streamparser/json@0.0.26`（官方仓库 juanjoDiaz/streamparser-json、npm 文档），其增量 token/value 和层级信息支持白名单字段提取；JSON.parse 无法解析未闭合字符串，手写正则不能可靠处理转义，故不用于草稿展示。完整工具调用仍需既有协议验证，任何草稿均不安装或执行计划。未修改用户最新 EVA 运行记录，未调用真实付费提供方。

验证：扩展 12 files/164 tests 通过，最后 UI/解析/runtime 3 files/58 tests 通过；新增原生/结构化 service 用例证明参数未结束时公开文本已经持久化且 toolExecutions=0，解析用例覆盖字段顺序、非白名单数据与转义消息的每个分割边界。浏览器 2/2 通过；Electron source 与最新 macOS arm64 packaged 各 1/1 通过，本机 SSE 测试先发送结论前半句、等待 UI 可见，再发后半句并再次等待 UI 可见，此时请求/参数仍未结束且尚无对应执行步骤，最后结束后只显示一份答复。已查看具体过程说明、流式结论前半句和完成状态截图。类型、全量 lint、最终测试文件 lint、build、package、docs、diff 检查通过。证据 `/tmp/designhub-stream-*.log`、`/tmp/designhub-stream-review-*.png`。此前全库失败、真实服务是否缓冲 SSE、Windows 与发布门禁继续开放。

后续修正验收（CONVERSATION-CLEAN-20261206-02）：用户明确否定将内部任务操作放入对话，即使折叠也不接受。删除接受结果、部分完成状态、继续、检查结果、任务详情、预算编辑与记忆面板；保留实时思考/工具调用/扫光、正文及图片，以及确实需要输入的遮罩/导出目录和显式付费授权。失败检查不要求用户点击接受，不自动绕过检查或增加额度；用户直接通过输入框追加要求。结束时过程折叠，仅末次工具之后的最终回复进入正文，避免执行前的意图说明与最终答复混排。先增加截图场景回归，再验证类型、lint、聚焦测试、浏览器和打包应用。

本次修正结果：新增 partial/失败检查场景先 Red，移除控件后消息与时间线 17/17、输入框与项目消费者回归 121/121 通过。浏览器 2/2 覆盖思考流式更新、工具扫光、减少动态效果、完成折叠及截图中失败检查场景无管理控件；已查看明暗主题截图 `/tmp/designhub-conversation-clean-partial-{light,dark}.png`。最新 macOS arm64 打包应用完整运行中引导—生图—检查—导出—重载 1/1 通过，并确认对话无上述内部控件。类型、全量 lint、最终相关文件 lint、build、package、docs、diff 检查通过，证据 `/tmp/designhub-conversation-clean-*.log`。保留底层检查状态、执行预算与授权约束，不自动接受不合格结果；本次改动仅收敛消息呈现，原全库失败与外部发布门禁继续开放。

实施前验收计划：沿用 Agent 融入前的紧凑处理过程，执行期间实时展示面向用户的思考进度及实际工具调用，当前步骤文字扫光；完成后折叠过程，正文回复和图片独立展示。运行中不提前显示验收结果，预算、记忆、暂停/停止管理收进任务详情，输入框保留停止及追加消息。覆盖思考→工具→检查→完成、运行中引导跨轮归属、等待输入/审批/失败恢复、明暗主题及 reduced-motion。验证流式公开进度在请求结束前持久化，取消后的旧进度不得覆盖新方向；不展示提供方私有 reasoning 字段。影响 M05 消息呈现与 M06 规划进度传递。

结果：恢复既有 process 折叠层级，实时步骤逐行显示工具名称及状态，仅当前步骤与公开规划进度文字扫光；完成后折叠，正文与图片独立。等待补充要求时，原轮仍在执行的工具保持可见；新轮不重复显示思考状态或旧验收结果。预算、记忆、暂停和备用停止入口归入任务详情，记忆仅在展开后加载，避免每次进度刷新触发记忆查询。保留审批、遮罩、导出目录与继续操作。

规划改用现有 adapter.streamChat，原生工具模式的公开 content 增量经节流持久化，由现有 400ms 轮询展示；结构化模式仍在完整 envelope 校验后显示公开文本，提供方无公开文本时保留真实思考阶段提示，不伪造思考。未读取 reasoning 字段。进度绑定消息与规划 revision，旧请求在中断/引导后不能写入新方向。使用现有 React details、CSS animation、provider streaming，无新增依赖。

先观察消息层级 2 项、runtime 进度 1 项和 service 流式进度 1 项失败，再修复。聚焦 9 files/128 tests、扩展消费者回归 10 files/145 tests、最后修改后的 3 files/78 tests 通过；浏览器 1/1 覆盖实时更新、三阶段工具、完成折叠、任务详情、扫光及 reduced-motion，Electron source 与最新 macOS arm64 packaged 同一完整引导—生图—检查—导出—恢复各 1/1 通过。原生测试在规划未结束前断言公开文本可见、在图片尚未返回前断言生成工具与动画可见。已查看明暗主题、1024 与原生思考/执行/完成截图。类型、全量 lint、build、package、docs、diff 检查通过。证据 `/tmp/designhub-conversation-progress-*.log`、`/tmp/designhub-progress-*.png`、`/tmp/designhub-conversation-review-*.png`。仅本机 fixture provider，无真实付费请求；既有全库失败与外部发布门禁未标记完成。

## 2026-12-12 飞书本机 Agent 接入

- 影响：加密凭据与可信 IPC、项目/素材及 Agent 对话桥接、设置页面、后台生命周期和 macOS 打包。
- 飞书模块 35 tests / 5 files；含设置、项目/Agent IPC 与生命周期的聚焦回归 116 tests / 10 files；浏览器流程 1/1；typecheck、完整 lint、build、docs 与契约检查通过。
- macOS arm64 测试包已在仓库外、独立配置下启动并完成真实项目存储 smoke。
- 既有设计 Agent 服务/runtime 扩大回归有 26 处失败；真实飞书账号授权、付费出图与 Windows 待验证。见[验证记录](2026-12-12-feishu-local-agent.md)。

## 2026-12-13 设置项行式布局

- 对话与搜索、外观、常规以及适用的飞书/模型编辑字段改为左侧名称、右侧控件；普通行 64px、控件 36px，窄屏行统一 84px。
- 常规设置删除重复标题和大段提示，保留简短状态与必要错误，更新说明按需展开。
- 93 项组件测试、9 项浏览器测试通过；TypeScript、聚焦 ESLint 和 renderer build 通过。见[验证记录](2026-12-13-settings-row-layout.md)。

## 2026-12-13 飞书授权加载与布局修复

- 修复 Electron 主进程误用二维码浏览器入口导致无法生成 PNG；二维码准备限制为 15 秒，超时/授权过期可重试，取消后忽略旧回调及凭据。官方浏览器授权入口在二维码渲染失败时仍可用。
- 加载、授权及连接状态在内容区居中，操作保留底部右侧，删除常驻的前置条件说明；轮询恢复遗漏的状态事件。
- 聚焦回归 96 tests / 7 files、浏览器 2/2、生产主进程 bundle 二维码原生回归 1/1 通过；TypeScript、聚焦 ESLint、完整 build 通过。隔离 Electron 探针 187ms 获取真实飞书授权链接并生成 PNG 后取消，未完成账号授权或设计生成。见[验证记录](2026-12-13-feishu-registration-repair.md)。
