# CoderTool — 远程运维工作台

CoderTool 使用 **Wails + React + TypeScript + Tailwind CSS + Vite** 构建桌面页面，参考 myHot 的视觉与交互设计。现有 Go 代码继续负责日志采集、SSH、YAML、设备和编译发布，页面通过桌面绑定调用 `backend/bridge`。

当前以 **Windows x64** 为主要运行目标；已提供 macOS 构建入口，后续在 Mac 上完成兼容性、签名和公证验证。新入口不依赖 Flutter 或单独的 Go FFI DLL，运行仍需要目标平台的 WebView。

## 已有功能

- **工作台**：配置节点、SSH 状态、本次会话任务和功能入口。
- **日志采集**：按节点选择日志类型、秒级时间范围、本地目录选择、真实任务状态、执行日志与取消。
- **配置管理**：按日志、同步、编译发布、DHCP 分组维护配置；支持内存草稿、首次保存、新建、导入、打开、行内重命名、删除和默认设置。日志规则可直接编辑，未展示字段随草稿保留，最终由 Go 校验和写入 YAML。
- **设备与服务器**：设备维护、连接检查、主机指纹确认、安装 SSH 公钥；密码仅在本次调用中传递，不写入偏好或日志。
- **编译与发布**：复用已有 Go 角色配置和执行能力，选择编译文件与发布目标，支持更新项目和发布前备份；启动前确认操作。
- **任务中心**：跟进当前进程中的真实任务，不提供重启后的历史恢复。
- **系统设置**：浅色、深色、跟随系统、文字缩放及诊断信息复制。

以下功能保持明确的实现边界：

- **文件同步**：支持本地目录只读扫描和预览队列；未实现远端同步，执行按钮禁用。
- **DHCP 报文模拟**：编辑 v4/v6 会话草稿并逐包预览；直连模式从本机网卡真实发送（v4 广播或单播，v6 组播或单播），按事务号关联响应、超时重试，并按每步的期望判定结果。yiaddr、Server-ID、IA 资源取自同一客户端前一步的真实响应，取不到就跳过后续步骤，不用假值发送。本机收不到响应时（服务端在其他网段、响应发往广播或租约地址、Windows 防火墙拦截），可勾选「设备抓包」，在目标设备上用 tcpdump 观察服务端，用于判定结果并区分「请求没送到」和「服务端没回」。本机需要能占用 UDP 68/546 端口（Linux/macOS 需要 root）。中继模式目前只预览，不发送。
- **远端目录**：通用远端文件浏览尚未接入，原后端只扫描已配置的日志目录。

## Windows 使用

已有构建产物位于 `desktop\build\bin\coderTool.exe`，可在 Windows 上启动。普通运行不需要安装 Go、Node.js 或 Flutter；需要 **WebView2 Runtime**。

程序默认从 EXE 所在目录读取业务配置。已有配置放在其他目录时，在 PowerShell 中设置 `LOGSTOOL_EXEC_DIR` 后启动：

```powershell
# 在仓库根目录运行，路径替换成你的现有配置目录。
$env:LOGSTOOL_EXEC_DIR = 'E:\YourExistingConfigDirectory'
.\desktop\build\bin\coderTool.exe
```

`LOGSTOOL_EXEC_DIR` 指向本机配置目录，日志采集输出目录可在页面中另外选择。不要用示例文件覆盖已有 YAML、`logcollector.*`、下载结果或 SSH 身份文件。

## Windows 构建与安装包

构建优先使用本机 Go 1.23.x、Node.js 24（含 npm）和 Git；缺少时会下载固定版本并校验 SHA-256，保存在 `build\toolchain\windows` 中供后续复用。首次构建需要联网。目标机器需要 WebView2 Runtime；生成安装包还需要另行安装 NSIS。

在仓库根目录的 PowerShell 中执行：

```powershell
# 不带参数：先编译 coderTool.exe，再生成 Windows 安装包。需要已安装 NSIS。
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1

# 只编译 Windows x64 GUI EXE。
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 build

# 只根据已有 EXE 生成安装包，不重新编译。
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1 build-install
```

`-ExecutionPolicy Bypass` 仅对这次启动的 PowerShell 进程生效，不修改系统执行策略。`build` 与 `build-install` 只能选一个，也可以写成 `-build`、`-build-install`。

构建入口调用 [Windows 构建脚本](scripts/build-desktop-windows.ps1)：准备工具链，将 Wails 2.10.2 CLI 安装到项目内的 `desktop\build\tools`，再通过 Wails 执行锁定依赖安装、页面构建和 Go 编译。首次构建需要取得 npm/Go 依赖。安装包仍由这个脚本调用本机 `makensis.exe` 生成，不另建打包脚本。

| 参数 | 行为 |
| --- | --- |
| 不填 | 先编译 `coderTool.exe`，再生成安装包 |
| `build` | 只编译 EXE |
| `build-install` | 只打包已有 EXE，不重新编译 |

EXE 输出为 `desktop\build\bin\coderTool.exe`。安装包输出为 `desktop\build\bin\coderTool-amd64-installer.exe`。`build-install` 要求该 EXE 已经存在。单个安装包不代表零系统依赖，WebView2 仍是运行条件。当前 NSIS 安装包流程尚未实测。

Windows 正式构建使用 Windows 工具链。本轮已在 Linux 上交叉编译 Windows GUI EXE，但这不等于验证过 Windows 窗口、WebView2、系统对话框或安装程序。

## macOS 后续支持

共用 React 页面和 Go 桥接，不需要另外建立 Flutter macOS 工程。在 Mac 上安装 Go 1.23.x、Node.js 24 和 Xcode Command Line Tools 后，于仓库根目录执行：

```bash
bash scripts/build-desktop-macos.sh
```

[macOS 构建脚本](scripts/build-desktop-macos.sh) 检查运行平台，安装固定版本 Wails，并按本机 Go 架构生成产物，输出位于 `desktop/build/bin`。它不能在 Linux 或 Windows 上生成经过验收的 macOS 应用。

macOS 构建、最低系统版本、WKWebView 兼容性、系统对话框、签名和公证均待 Mac 实机验证，当前不宣称已完成 macOS 支持验收。

## 前端开发与测试

在仓库根目录执行：

```powershell
cd desktop\frontend
npm ci
npm run build
npm test

# 安装浏览器后运行隔离的界面测试。
npx playwright install chromium
npm run test:browser
```

`npm run build` 包含 TypeScript 检查和 Vite 生产构建，资源由桌面 EXE 内嵌。`npm test` 检查桥接响应、时间范围、任务终态和事件轮询。浏览器测试注入隔离的测试绑定，不连接真实 SSH 或执行远程业务。

仅查看前端时可在 `desktop/frontend` 运行 `npm run dev`。普通浏览器没有 Wails 绑定，会明确显示后端未连接；业务操作需要从桌面程序运行。

Go 侧可分别运行已有桥接测试和桌面宿主测试：

```powershell
# 仓库根目录。
Push-Location backend
try { go test ./bridge } finally { Pop-Location }

Push-Location desktop
try { go test -tags desktop,production . } finally { Pop-Location }
```

桌面宿主测试需要目标平台的 Wails 开发依赖及已构建的 `frontend/dist`。协议测试和本地只读目录测试不连接真实设备。

## 配置与数据兼容

业务 YAML 继续由 `backend/internal/config` 严格解析，新建模板由现有 `config.template` 接口提供，详见 [配置与后端说明](docs/migration/backend_inventory.md)。设备记录、采集配置、编译配置和发布配置继续使用原 Go 实现，不因页面迁移改变业务格式。

SSH 私钥和 `known_hosts` 的位置由原 Go `config.DefaultPath()` 决定；迁移没有移动、替换或轮换这些文件。`bootstrap_password_env` 只填写环境变量名，不要把密码写入 YAML、页面偏好或日志。

未写 `logs` 时，节点默认启用 `ipplus`、`ipplus_dhcp`、`ipplus_dhcp_worker`。日志匹配、时间过滤、gzip 处理、同名防覆盖和输出命名仍以当前 Go 源码为准。两个时间都留空时不进行时间过滤；自定义类型和本地文件名沿用已有配置能力。

主题和文字缩放保存在桌面 WebView 的本地存储中，与业务 YAML 分开。

## 当前验证状态

- 历史记录已通过：TypeScript 检查、Vite 生产构建、前端协议断言、定向 Go 桥接测试、桌面本地只读目录测试及 npm 锁一致性预检；不代表本次文档整理重新执行。
- 后端全量验证仍有限制：2026-11-09 检查的 legacy 四项假 SSH 测试受沙箱监听权限阻止；详情见 [测试说明](docs/test_matrix.md)。
- 已生成：Windows amd64 GUI EXE，已确认产物为 Windows GUI 可执行文件。
- 尚未完成：Windows 原生窗口与 WebView2 实测、NSIS 安装器验证、真实设备端到端回归，以及 macOS 构建与实测。
- 当前沙箱阻止 Chromium 启动，未取得 React 新界面的渲染截图；旧 Flutter 实现截图已清理，保留的历史原型不作为当前页面验收证据。

文档入口见 [文档索引](docs/README.md)，当前状态见 [迁移报告](docs/migration/parity_report.md) 和 [桌面工程说明](desktop/README.md)。

## 工程布局

- `desktop/`：当前 Wails 桌面宿主，`frontend/` 为 React 页面。
- `backend/`：复用的 Go 业务与 JSON 桥接。
- `build.ps1`、`scripts/build-desktop-windows.ps1`：Windows 构建入口。不带参数时先编译再生成安装包；`build` 只编译，`build-install` 只打包已有 EXE。
- `scripts/build-desktop-macos.sh`：macOS 构建入口，等待 Mac 验证。
- 旧 Flutter/GPUI 源码、测试、平台工程、FFI/标准输入宿主和对应构建打包脚本已清理。
- `docs/`：现行能力、桥接、采集、测试和发布说明；`migration/` 保留当前迁移状态与工程清理记录。
- `build/` 中旧程序旁的 YAML、设备记录、日志及采集结果保留在原位置；该目录不能整体删除。
- `build/toolchain/windows`：保留当前 Windows 构建使用的本地 SDK 和版本标记；旧工具链的路径标记及可重新下载的安装包已清理。旧 `vs/` 目录因只读权限无法删除，仍待清理。
- 历史技术方案统一保留在 `DESIGN_SPEC.md`；`docs/` 下两份重复副本及无引用的旧编译输出 `docs/build_info.txt` 已清理。详细范围见 [清理记录](docs/migration/cleanup-2026-11-09.md)。

参考项目的样式和 SVG 图标许可保留于 [reference-license.txt](desktop/frontend/public/reference-license.txt)，并随构建资源嵌入程序。

## 后续考虑功能

1. API 自动测试：从 apiforx 导出接口 JSON 文件，然后自动测试正常、异常场景。
