# React 桌面入口

Wails 2.10.2 + React 19.3.0 + React Router 8.4.0 + Tailwind CSS 4.3.3 + Vite 8.3.3。页面沿用参考项目的语义色板、线条图标、细边框、分组侧栏、胶囊控件、主题切换与 Motion 动画。HashRouter 适应内嵌资源地址，无需 Node 服务或 Go HTTP 服务。

独立 Go module 通过 replace 指向 ../backend，直接调用已有 bridge。复用后端源码和依赖。桌面入口仅提供现有 JSON 桥接、本地目录/配置选择、只读文件预览、任务和未保存配置关闭保护。默认配置目录为 EXE 所在目录，可用 LOGSTOOL_EXEC_DIR 指向原配置目录。设备分组等界面数据写在该 EXE 旁的 webview 目录；安装目录不可写时改存本机缓存，并按安装路径区分。SSH 身份和 known_hosts 沿用原 config.DefaultPath()，没有移动或替换。

## 页面

工作台、日志采集、配置、设备、编译发布、任务、文件同步、DHCP、远端目录和设置。服务器管理页面已移除，旧地址返回工作台；远端目录仅保留未接入说明，侧栏隐藏。采集保持逐节点类型、秒级时间范围、完整文件下载、真实进度与取消。配置按四类分组，支持内存草稿、首次保存、行内改名和离开保护；日志类型和匹配规则可直接编辑，未展示字段随草稿保留。编译发布支持合并 `.build.yaml` 并兼容旧配置，Go 仍负责 YAML 序列化与业务校验。设备保留检查、指纹确认与安装公钥，密码使用 password 输入且不持久化。编译发布调用现有 profiles/build 接口，执行需确认。任务终态仅来自后端事件。

同步只有真实本地只读预览/队列操作，不执行远端传输。DHCP 页编辑 v4/v6 会话草稿并逐包预览。直连模式通过 dhcp.start / dhcp.status / dhcp.cancel 真实收发，可选通过设备 SSH 抓包观察服务端；中继模式只预览。通用远端目录继续明确未接入。

## 远程编译

编译配置中的 `builder.device` 引用全局设备，使用该设备的 SSH 连接。选中的文件并发编译，各自先切换目录再执行 `command`。文件可选字段 `work_dir`（界面“编译目录”）支持相对项目路径或绝对路径；未填写时，若 `path` 指向远端已有目录，则进入该模块目录编译；否则使用 `project_path`，兼容原有产物路径配置。执行日志会打印最终工作目录。发布仍按 `path` 读取产物，发布配置应使用文件路径并通过 `work_dir` 指定编译目录，命令中的输出路径需与其对应。例如：

```yaml
builder:
  device: compiler
  project_path: /opt/project
  branch: main
  files:
    - name: api
      path: bin/api
      work_dir: services/api
      command: go build -o ../../bin/api .
server:
  nodes: []
```

发布配置的 `files` 是各节点共用的发布阶段、路径、备份路径和重启设置，节点的 `files` 只列文件名。节点里写了 `path` 的旧格式条目继续按节点自己的设置发布，编译发布页可一键提取为公共配置：

```yaml
server:
  files:
    - name: dhcp
      stage: 替换文件
      path: /usr/local/appsys/normal/package/dhcp_dhcp/server_ipplus_dhcp
      restart: true
  nodes:
    - device: 10.2.19.71
      files: [dhcp]
```

在编译发布页勾选编译产物时，如果当前模式需要发布，已选发布配置的各节点会自动加上该文件（公共配置没有时按已有节点路径预填）；取消勾选只撤回尚未保存的自动添加。

stdout 和 stderr 实时进入执行日志，并按文件保存到程序配置目录的 `build-logs/`（远程副本位于项目目录的 `.logstool-compile/`）。编译命令退出码为 0 判定成功，非 0 或切换目录失败判定失败；失败文件不进入发布流程，其余文件继续执行。

## Windows

需要 WebView2 Runtime。构建脚本优先使用本机 Go 1.23.x、Node.js 24 和 Git，缺少时下载并校验固定版本，保存在项目 build/toolchain/windows。根目录 PowerShell 执行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1` 时先编译再生成安装包，输出 desktop/build/bin/coderTool.exe 和 desktop/build/bin/coderTool-amd64-installer.exe。参数 `build` 只编译 EXE，`build-install` 只打包已有 EXE。生成安装包需要先安装 NSIS。执行策略仅对本次启动的 PowerShell 进程生效。单个安装包仍有 WebView2 系统依赖。脚本将固定版本 Wails CLI 安装到项目 build/tools，前端使用 npm ci 锁定版本。

## macOS

在 Mac 上安装 Go、Node 和 Xcode Command Line Tools 后执行 `bash scripts/build-desktop-macos.sh`。按本机架构构建，共用页面和业务桥接。最低系统版本、WKWebView 兼容、签名和公证均需后续 Mac 实机验收，本轮未验证。

## 验证

Windows 使用、配置目录、完整构建命令和工程布局统一见 [仓库 README](../README.md)。

在仓库根目录进入 `desktop/frontend`，执行 `npm ci`、`npm run build`、`npm test`。通过 `npx playwright install chromium` 安装浏览器后执行 `npm run test:browser`。浏览器测试仅注入隔离的模拟绑定，不连接真实服务器，覆盖主题、页面、采集参数和取消。纯浏览器开发时若无 Wails 绑定，页面明确显示后端未连接。

历史记录中 TypeScript/Vite 生产构建、前端协议断言、backend/bridge 测试和 Windows amd64 交叉编译通过。当前四项前端断言覆盖响应失败、时间范围、任务终态与事件轮询。2026-11-09 的后端全量验证仍有四项本地假 SSH 测试受监听权限限制。此次文档整理未重跑测试或构建；验证范围见 [测试说明](../docs/test_matrix.md)。未启动 Windows 原生窗口或运行安装器。沙箱禁止 Chromium 的 setsockopt，无法完成截图目检；构建通过不代表实机界面验收。React Router/Motion 发布模块的 use client 打包提示不影响本客户端工程。

参考项目复制的样式与图标遵守 MIT，其许可随静态资源嵌入：frontend/public/reference-license.txt。
