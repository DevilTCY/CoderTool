# AGENTS.md

## 当前用户授权覆盖旧架构限制

当前主入口为 desktop/：Wails 2 + React/TypeScript + Tailwind CSS + Vite，Windows 优先，macOS 后续支持。参考 /root/myHot 实际源码。保留 backend/bridge、backend/legacy、backend/internal 的业务与依赖，仅新增桌面宿主、JSON 桥接和本地只读选择/预览。不新增同步、通用远端浏览后端；已有编译发布按当前源码保留。DHCP 报文模拟经用户授权新增 Go 收发后端 backend/internal/dhcpsim（仅标准库）：直连模式从本机发包，按事务号关联响应，可选在目标设备上经 SSH 用 tcpdump 观察服务端；中继模式目前只预览，不发送。Windows 使用 build.ps1，Mac 使用 scripts/build-desktop-macos.sh。旧 Flutter/GPUI 源码、测试、平台工程、FFI/标准输入入口和构建脚本已按用户要求清理；历史文档仅作迁移记录。禁止覆盖用户 YAML 或 SSH 密钥。

## 旧架构记录（已退役，不作为当前实施要求）

你正在实现 `logsTool`：Flutter Desktop UI + Go 已有业务 + Dart FFI。目标 Linux 是 WSL2 openEuler 24.03，Go 使用 `/usr/local/bin/go123`。用户要求单个分发文件（Linux AppImage / Windows 单安装 EXE），**不是单 ELF/EXE 无依赖**。严格以 `DESIGN_SPEC.md` 为规范，先审计真实源码、写清已实现能力，再逐步实施。必须复用旧 Go 日志采集、SSH、YAML、取消功能；只允许为适配 Flutter 新建 FFI 导出与事件桥接，禁止重写业务逻辑。文件同步和远程编译发布**仅做 Flutter UI，不编写 Go 业务，不执行远程命令，不返回假成功**。无法确认的配置管理或远端目录功能先审计，存在则迁移，否则标记未实现。每阶段跑测试、更新迁移报告，不擅自更换 Flutter/Wails 架构，不擅自升级 Go 依赖，不破坏现有 YAML/SSH 私钥。

实机工程在 `/root/logsToolNew`。权威行为以 `backend/legacy` 与 `backend/internal` 的当前源码为准，不以设计文档里审计过的旧 Wails 快照覆盖已有能力。
