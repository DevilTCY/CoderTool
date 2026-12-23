> 历史 Flutter 阶段文档：旧源码和脚本已于 2026-11-06 清理。当前 Wails 工程、构建入口及验证说明见项目根目录 README.md；本文中的旧路径和命令不再适用于当前工程。

> 文档整理（2026-11-09）：旧 FFI 协议、Flutter 实施提示词/验收报告和阶段计划已清理；下文历史目录树及待办不表示文件仍存在。当前文档从 [文档索引](docs/README.md) 进入。

> 当前架构修订：用户已明确授权 Wails + React，Windows 优先、macOS 后续支持，覆盖下文 Flutter 专属架构及禁止 Wails 的旧条款。Go 业务复用、配置兼容与真实状态要求继续有效。详见 [桌面方案](desktop/README.md)。

# logsTool 跨平台远程运维工作台——完整技术设计与 AI 实施规范

> **文档版本**：V1.0  
> **编制日期**：2026-10-29  
> **项目名称**：logsTool（显示名称：远程运维工作台 / Remote Operations Toolkit）  
> **目标工程目录**：`/root/logsTool`（WSL2 openEuler 24.03）  
> **主要技术路线**：Flutter Desktop + Go（现有业务）+ Dart FFI（C ABI）  
> **交付目标**：Linux 单个 AppImage 分发文件；Windows 单个安装 EXE；运行采用 Flutter UI + 内嵌 Go 动态库的**单进程**结构  
> **本文类型**：可直接交给 Codex / Cursor 等 AI 编程工具执行的约束性技术设计与验收规格。

---

## 0. 执行总则（AI 必须先阅读）

### 0.1 核心目标

将现有日志采集工具升级为**可长期扩展的跨平台桌面运维工作台**：

1. 以 Flutter 重新实现完整、现代、流畅的桌面 UI。
2. **原 Go 业务代码直接迁移、复用，不重写**已有 SSH、日志读取、过滤、下载、取消等功能；允许为 Flutter 新增**薄 FFI 适配层**，但不修改原有业务语义。
3. 已经有后端能力的页面必须连接真实后端；不能以假数据代替真实功能。
4. “文件同步”和“远程编译与发布”仅实现页面、静态配置表单、导航、状态占位及未来扩展点；**本阶段不得实现或执行其 Go 后端逻辑**。
5. 为未来多模块共用而预留服务器管理、任务中心、统一设计系统；现阶段任务中心仅展示真正已接入的日志采集任务。
6. Linux 优先在 WSL2 openEuler 24.03 + WSLg 下运行，架构兼容 Windows 11 和 macOS；Windows 作为第二个发布平台，macOS 暂不列入本期打包验收。
7. 发布时用户只需取得**一个分发文件**（Linux `.AppImage`、Windows `-Setup.exe`）；**不得声称 Flutter 默认可以直接生成不依赖资源文件的单个 ELF/EXE**。

### 0.2 绝对禁止

- 不得把 Flutter UI 替换成 Wails、Electron、Vue、网页、WebView 或浏览器管理页。
- 不得启动独立常驻 Go HTTP 服务、开放本地 TCP 端口来代替 FFI。
- 不得因为迁移 UI 而重新实现 SSH 公钥、主机信任、日志筛选、gzip、文件命名或传输算法。
- 不得在 UI 中显示“已完成”“同步成功”“发布成功”等虚假的占位状态。
- 不得实现未来功能的上传、删除、编译、发布、回滚、远程命令执行等业务后端。
- 不得自动接受未知/变更的 SSH 主机公钥；不得将密码、私钥、令牌明文写入 YAML、UI 设置文件或日志。
- 不得把旧版 YAML 强制升级为不兼容的格式；不得破坏用户当前的配置文件、密钥文件和已下载日志。
- 不得把“只有一个安装包/AppImage”描述成“运行时只有一个文件/零系统依赖”。
- 不得让耗时 FFI、目录读取或日志渲染阻塞 Flutter UI isolate。
- 未经源代码核实，不得宣布某个 Go 方法已实现或自行编造 API 行为。

### 0.3 当前源码证据与真实性边界

本设计核对过**较早交付的源码快照** `logsTool-Wails-OpenEuler-Go123.zip`：这是 **Wails + Vue + Go** 工程，不是 Flutter 工程。截图显示的后续版本包含更完整的 YAML 管理界面，可能比源码快照更新；当前并未取得用户 WSL2 实机上最新 `/root/logsTool` 或 `/root/logsToolNew` 的完整源代码。

因此，实施时遵循两层证据：

- **A 级：源码已核实**：本文 §2.1 列出的 Go 功能，在旧源码中确实存在；应按真实函数行为迁移。
- **B 级：截图可见、代码尚未核实**：多 YAML 文件页签、新建、导入、保存、删除、设为默认、节点编辑、远端目录浏览等。AI 必须检查用户**最新工程**是否存在对应实现，有则完整保留并接入；没有则只做页面和明确的不可用提示，不得擅自新增 Go 业务来补齐。

**源代码权威顺序**：用户实机当前完整源代码 > 后续可核实的提交 > 本设计所审计旧快照 > 截图。若存在冲突，先记录差异，保持最新业务实现不回退。

### 0.4 阶段边界

| 模块 | 本期 UI | 本期 Go 业务 | 验收预期 |
|---|---|---|---|
| App Shell / 菜单 / 主题 | 完整 | 无 | 可导航、可缩放、不卡顿 |
| 日志采集 | 完整 | **迁移已有** | 与旧程序功能等价 |
| SSH 连接 / 指纹 / 免密 | 完整 | **迁移已有** | 安全行为一致 |
| YAML 管理 | 完整界面 | **只迁移实际已有的** | 已有操作不可回退 |
| 远端目录浏览 | 完整视觉容器 | **只迁移实际已有的** | 无接口时清晰提示，不假装可浏览 |
| 本地目录选择 | 完整 | Dart 本地只读文件浏览实现 | 支持本地路径选择 |
| 文件同步 | 完整 UI 占位 | **不实现** | 不产生传输/修改 |
| 远程编译发布 | 完整 UI 占位 | **不实现** | 不触发 SSH 远程执行 |
| 服务器管理 | 完整 UI、复用已有节点配置 | **不开发新的 CRUD** | 无后端 CRUD 时只读展示 |
| 任务中心 | 已有日志任务的真实运行态 | 复用下载进度 / 取消 | 不伪造历史任务 |
| 打包发布 | 完整 | 构建 Go FFI 动态库（非业务实现） | Linux AppImage / Windows Setup |

---

## 1. 部署目标与技术决策

### 1.1 目标平台

| 属性 | Linux 主目标 | Windows 次目标 | macOS 未来目标 |
|---|---|---|---|
| 系统 | WSL2，openEuler 24.03，WSLg | Windows 11 x64 | Apple Silicon / x64（未来） |
| Flutter | Stable，桌面 Linux | 同一套 Flutter 源码，Windows Runner | 同一套 Flutter 源码 |
| Go | `/usr/local/bin/go123`（用户当前为 Go 1.23 系列） | Windows 原生 Go 1.23.x | 相应目标平台 Go 工具链 |
| ABI | `linux/amd64` `.so` | `windows/amd64` `.dll` | `.dylib`，未来 |
| 运行进程 | 一个 Flutter 进程，加载 Go 库 | 同左 | 同左 |
| 发布 | AppImage 文件 | Inno Setup 生成单个 Setup EXE | 暂未进入验收 |

注意：**编译 Go shared 库与 Flutter Release 必须使用目标平台的原生工具链完成**。不能默认在 WSL 内直接构建 Windows Flutter 可执行文件，不能将 Linux `.so` 复制到 Windows 包。

### 1.2 Flutter SDK 和依赖管理

- Flutter 使用支持稳定桌面构建及 `dart:ffi` 的**正式 Stable 版本**；基线不得低于 Flutter 3.38。第一次实施时使用 `flutter --version --machine` 取得实际已安装版本，并在仓库 `toolchains.lock.yaml` 写入完整 **major.minor.patch**、Dart 版本及对应 Git revision；之后严格使用锁定版本，禁止无计划升级。
- 项目 `pubspec.yaml` 中 Dart SDK 约束必须与锁定 Flutter 发行版兼容。提交 `pubspec.lock`；CI 使用 `flutter pub get --enforce-lockfile`（若所用 Flutter 支持该参数），否则比较 `pubspec.lock` 哈希。
- 允许的首期第三方包：`flutter_riverpod`（状态管理）、`go_router`（路由）、`window_manager`（桌面窗口）、`path_provider`（用户目录）、`shared_preferences`（少量 UI 偏好）、`ffi`（C 内存类型/分配辅助）、`intl`（显示格式化），以及测试依赖。仅在功能确实需要时引入其他包，必须记录原因与锁定版本。
- Go 保持现有业务项目的 Go module / `go.sum` 版本，不因 UI 迁移擅自升级 `golang.org/x/crypto`、YAML 库、日志解析等依赖。
- 禁止使用 `wails` 作为新项目构建入口。新入口为 `flutter run` / `flutter build`，Go FFI 使用 `go build -buildmode=c-shared`。

### 1.3 单程序交付的严格定义

**本项目约定“单程序交付”= 每个平台发布一个可分发安装/启动文件，而不是声称 Flutter 引擎、动态库和 assets 可以凭空消失。**

- Linux：`logsTool-<version>-linux-x64.AppImage`；内部包含 Flutter Runner、`libflutter_linux_gtk.so`、Flutter assets、Go `.so` 及必要资源。允许依赖 AppImage 和目标系统规定的基础库；需要在 openEuler/WSLg 实测。
- Windows：`logsTool-<version>-windows-x64-Setup.exe`；安装程序内含 Flutter EXE、Flutter DLL、Go DLL、data/；安装后目录有多个文件，用户只下载/运行单个安装器。
- AppImage 在受限 WSL 不可用 FUSE 时，验收可通过 `APPIMAGE_EXTRACT_AND_RUN=1` 或 `--appimage-extract-and-run`（视实际 AppImage 运行时版本支持情况）测试；单文件交付不改变。
- 不承诺零依赖、无需 VC++ runtime、无需 GTK/图形环境。列明实际依赖，并在打包检测记录。

### 1.4 UI 与 Go 的逻辑边界

```text
┌──────────────────────── Flutter Desktop（UI 进程） ───────────────────────┐
│ AppShell / Navigation / Pages / Riverpod State / Design System           │
│ Local read-only folder browser / UI Settings / User Interaction         │
│                 ↓ 异步命令和事件（Dart Isolate）                           │
│ FFI Client / Typed DTO / Error Mapping / Event Reducer                  │
├────────────────────────── dart:ffi / C ABI ─────────────────────────────┤
│ Go Shared Library（同一进程内，不监听端口）                                 │
│ 仅新建 C ABI 薄适配层 + 任务事件桥接 + 已有业务模块                          │
│ 现有：YAML / SSH / 主机指纹 / 免密密钥 / 日志查找与过滤 / 保存与取消           │
└────────────────────────────────────────────────────────────────────────┘

Future slots（UI ONLY）：文件同步、远程编译、发布、回滚
```

---

## 2. 现有 Go 后端迁移清单（**不写后端功能实现方案**）

### 2.1 已从旧源码核实的 Go 功能

旧源码文件及真实能力如下：

| 源文件 | 已有能力 / 方法 | 迁移要求 |
|---|---|---|
| `internal/config/config.go` | `Config`/`Node`/`LogSource`、`Load`、`Validate`、`DefaultPath`；YAML 严格字段校验 | 源码复用，保留字段、校验及默认值 |
| `internal/remote/ssh.go` | `Manager.NewManager`、`Probe`、`TrustHost`、`InstallKey`、`Connect`；Ed25519、known_hosts、root 登录检查 | 原封保留安全规则，只替换入口适配 |
| `internal/remote/ssh.go` | `ListFiles`：按配置目录扫描文件及 glob 匹配 | 不改扫描范围与匹配规则 |
| `internal/remote/stream.go` | `StreamFile`：SSH 流式获取及取消 | 不重写 SSH 读取算法 |
| `internal/logfilter/filter.go` | `NewExtractor`、`Parse`、`CopyRange`；时区、标准/自定义时间戳、多行、闭区间 | 不改日志过滤语义 |
| `app.go` | `Load`、`Reload`、`CheckAll`、`TrustHost`、`InstallKey`、`Download`、`CancelDownload` | 从 Wails 绑定层剥离逻辑，包装为 Go FFI 入口 |
| `app.go` | `Progress`（`kind/node/file/message/bytes`） | 转为等价 FFI 事件；保留真实进度消息 |
| `app.go` | `reserveOutput`、`downloadOne` | 保留文件命名、同名防覆盖、`.gz` 处理 |

旧版行为尤其注意：

1. `DownloadRequest` 包括 `aliases: string[]`、`types: string[]`、`start`、`end`、`outputDir`；时间传入 RFC3339，任一端可缺省。
2. **两端时间均留空**时按字节复制原文件；过滤时 `.gz` 文件在本地解压并筛选，非过滤则保留原 `.gz`。
3. 文件名以 `节点别名__原始文件名` 命名；重名通过 `__2` 等序号避免覆盖。**不要未经批准改为固定时间戳命名**。
4. SSH 启动检查可在已信任主机、存在引导密码环境变量时自动安装公钥；未知主机指纹必须用户核对和确认。
5. `CheckAll` 在旧版按节点顺序检查，`Download` 当前只允许一个执行中的采集任务；**UI 不得假称支持多个同时采集**。
6. 旧版进度事件是 `ssh:status`、`log:progress`；事件字段取决于真实代码，适配层可增加任务 ID，但不得改写真实业务结果。
7. 旧版 `Config.Validate` 强制 `user=root`、至少一个节点、每节点至少一个日志类型、目录为远端绝对路径。表单不得允许提交 Go 后端不接受的值。

### 2.2 已看到但未在旧快照中验证的能力

截图显示：多 YAML 配置页签、配置文件新建/导入/设为默认/删除、节点表单编辑与保存、节点按日志类型展示、连接状态、操作记录；用户另外提到“访问主机目录的子页面”。

AI 实施必须先对**最新版**执行以下审计：

```text
1. 搜索所有 Go 导出方法、配置读写、远程目录/文件列举函数。
2. 建立 docs/migration/backend_inventory.md（接口、源码路径、输入、输出、状态）。
3. 与本节表格比较；保留最新代码中真正存在的能力。
4. 存在则做 FFI 包装并接入真实 UI；不存在则标记 unavailable。
5. 任何无法确定的行为必须被归类为“待核实”，不可凭截图造后端。
```

**本期不编写未来 Go 业务实现。** 可以编写必要的 FFI 导出符号、对象初始化和事件桥接，它们属于胶水代码，不是新的同步/构建/发布功能。

### 2.3 兼容性保留项

- 保持现有 YAML 根字段 `output_dir`、`nodes`、`alias`、`host`、`port`、`user`、`timezone`、`bootstrap_password_env`、`logs`、`type`、`directory`、`patterns`、`timestamp_regex`、`timestamp_layout`。
- YAML 禁止直接新增 `sync`、`build`、`deploy` 字段：旧 Go 使用严格 `KnownFields(true)`，新增字段可能导致读取失败。未来新增功能使用独立配置文件，届时再制定迁移方案。
- **不修改原始配置文件**或用户现有 SSH 密钥/known_hosts。保留原默认目录与原文件位置，若迁移目录有变更必须先备份、询问或做显式导入。
- UI 状态、折叠、主题、窗口尺寸等保存至独立的本地设置文件，不混入 Go YAML。

---

## 3. 功能信息架构与路由

### 3.1 路由定义（固定）

| 路由 | 菜单标题 | 功能 | 阶段 |
|---|---|---|---|
| `/collect` | 日志采集 | 现有真实功能 | P0 |
| `/sync` | 文件同步 | UI-only | P0 |
| `/build-deploy` | 编译与发布 | UI-only | P0 |
| `/servers` | 服务器管理 | 现有节点只读/可用已有编辑能力 | P0 |
| `/tasks` | 任务中心 | 当前日志任务实时状态 | P0 |
| `/configs` | 配置管理 | YAML 文件选择/编辑（真实能力按审计） | P0 |
| `/remote-files` | 远端目录 | 存在真实接口则可浏览，否则明确占位 | P1 |
| `/settings` | 设置 | 本地 UI 配置与诊断 | P0 |

默认启动 `/collect`；不存在的路由转到 `/collect` 并展示非阻断提示。采用 `go_router` 的 ShellRoute 或等效固定 AppShell，不因切换页面重建 FFI Engine 或销毁执行任务状态。

### 3.2 左侧导航分组

```text
┌───────────────┬───────────────────────────────────────────────┐
│  logsTool     │ [当前页面标题]                   [状态] [设置]│
├───────────────┼───────────────────────────────────────────────┤
│ 工作台         │                                               │
│  日志采集      │               主内容区域                       │
│  文件同步      │                                               │
│  编译与发布    │                                               │
│  远端目录      │                                               │
│ ───────────  │                                               │
│ 资源           │                                               │
│  服务器管理    │                                               │
│  任务中心      │                                               │
│ ───────────  ├───────────────────────────────────────────────┤
│ 系统           │ [操作记录折叠条]                               │
│  配置管理      ├───────────────────────────────────────────────┤
│  设置          │ [上下文状态]                    [主操作按钮]    │
└───────────────┴───────────────────────────────────────────────┘
```

桌面优先；不为手机尺寸投入首期开发。侧栏全宽 `204px`，折叠宽 `64px`；顶部工具栏高 `56px`；全局状态栏高 `44px`。导航只显示被选中的一项高亮，图标 + 文本保持同一基线。导航切换不丢失主页面正在编辑但尚未提交的字段；在配置页离开时显示未保存提示。

### 3.3 应用运行时状态

```text
Booting → NativeLoading → Ready
                     ├─ Ready（全部可用）
                     ├─ Degraded（部分能力不可用）
                     └─ Failed（无法初始化，显示重试/错误详情）
```

- 启动首先加载 UI，显示简洁加载状态；异步加载 Go 库并调用版本/能力检测。
- Native 未就绪时涉及真实业务的按钮禁用；预留页面仍可访问。
- Go 库 ABI 版本不兼容时明确报告，不允许 silent fallback 到虚拟实现。
- 任意执行中的日志任务不能因为导航切换而丢失状态。

---

## 4. 全局视觉规范（Flutter Material 3）

> **历史视觉修订**：Flutter 阶段曾参考 `/root/myHot` 调整视觉；对应 `lib/app/theme/` 已删除。当前 React 视觉依据见 [设计系统](design-system/logstool/MASTER.md)，迁移结果见 [迁移状态](docs/migration/parity_report.md)。本节旧尺寸、FFI 边界和后续旧目录树仅用于追溯。

### 4.1 颜色 Token（浅色优先）

```dart
// lib/app/theme/design_tokens.dart
static const Color canvas       = Color(0xFFF5F7FA);
static const Color surface      = Color(0xFFFFFFFF);
static const Color surfaceMuted = Color(0xFFF8FAFB);
static const Color primary      = Color(0xFF0F766E);
static const Color primaryHover = Color(0xFF115E59);
static const Color textPrimary  = Color(0xFF1F2937);
static const Color textSecond   = Color(0xFF667085);
static const Color border       = Color(0xFFE2E8F0);
static const Color success      = Color(0xFF16803C);
static const Color warning      = Color(0xFFB45309);
static const Color danger       = Color(0xFFDC2626);
static const Color info         = Color(0xFF2563EB);
```

颜色使用统一 `ColorScheme` 和语义 Token，不得在各页面散落硬编码十六进制色值。深色模式本期可以不实现；但主题 Token 必须允许未来替换。

### 4.2 密度与尺寸（Desktop Compact）

| 元素 | 明确值 |
|---|---|
| 默认窗口大小 | 1280 × 820 logical px |
| 最小窗口大小 | 1000 × 650 logical px |
| 主内容水平内边距 | 20px |
| 主内容竖直内边距 | 16px |
| 标准输入框 | 高 36px，圆角 8px |
| 主操作按钮 | 高 40px，圆角 8px |
| 次要按钮 | 高 34–36px |
| 卡片 | 圆角 10px，边框 1px，阴影近乎不可见 |
| 标准行高 | 44–48px |
| 普通间距 | 4/8/12/16/24px 六档（按需用） |
| 页面标题 | 20px、字重 600 |
| 分区标题 | 14px、字重 600 |
| 正文 | 13px、字重 400 |
| 辅助文字 | 12px、字重 400 |
| 表格列头 | 12px、字重 600 |
| 图标 | 16–20px，避免 24px 图标泛滥 |

字体：优先系统无衬线中文回退，在需要的 `TextStyle(fontFamilyFallback: [...])` 中配置系统字体回退，并在 Linux/Windows 真机验证中文字符。**不得因为字体缺失导致 UI 空白**。不强制打包第三方付费字体。

### 4.3 交互样式

- 输入：`OutlineInputBorder`，常态浅灰 1px、焦点主色 1.5px；默认不填底色。
- 表格：白底，hover 用极浅灰；选中用主色低透明背景，不使用大块深绿色标签。
- 状态：颜色 + icon + 文本联合表达，不依赖颜色单独传递状态。
- 危险操作：红色 icon/text + 二次确认，禁止和主色按钮混用。
- 无用大面积阴影、渐变、发光边框、全局玻璃拟态、终端荧光绿一律禁止。
- 所有长路径 `ellipsis` + tooltip + 可复制；输入框可水平滚动显示全文。
- 按钮至少具备 default/hover/pressed/focus/disabled/loading 六态（适用者）。

### 4.4 可用性与键盘

| 键 | 行为 |
|---|---|
| `Ctrl+S` | 仅配置编辑页执行保存；无写入能力时提示不可用 |
| `Ctrl+F` | 焦点移到当前表格/列表搜索框 |
| `Ctrl+R` | 刷新当前数据页（绝不自动重复运行采集） |
| `Esc` | 关闭当前 Dialog/菜单；采集取消必须点击确认 |
| `Enter` | 表单输入时按控件默认，不允许意外触发危险操作 |
| `Tab` / `Shift+Tab` | 合理顺序切换焦点 |

鼠标滚轮、触控板、键盘方向键必须可用；弹窗中的输入框焦点不能在刷新模型时丢失；窗体缩放不应导致 overflow 报错。

---

## 5. 页面详规：日志采集 `/collect`

### 5.1 页面区域

从上到下：

1. 页标题、说明、真实 SSH 总状态。
2. 顶部双栏：左侧**当前 YAML 配置选择**，右侧**采集设置**（时间范围和输出目录）。
3. 远端节点区域：紧凑表格 + 全选 + 类型筛选 + 连接检查。
4. 可折叠操作记录与实际日志任务进度。
5. 固定底部操作栏：节点/任务计数、取消、开始采集。

不沿用旧版“每个节点一张大卡片”的布局。

### 5.2 当前配置卡

- 展示文件名（最多 1 行）、可复制完整路径、最近加载时间（仅确有记录时显示）。
- 使用下拉框选择已发现的 YAML 文件；若已配置但有未保存修改，切换前弹确认。
- `管理配置` 跳 `/configs`，不在主页面堆放新建/删除按钮。
- 配置变化后刷新节点、日志类型和 Go 连接状态；用户已经勾选的节点/类型按 **alias/type 同名交集**尽量保留，失效项移除。

### 5.3 时间范围

- `开始`、`结束` 为两个可选 `DateTime` 控件，显示 `yyyy-MM-dd HH:mm:ss`，秒级精度。
- 默认为空；两个均为空代表**完整原文件**，不能把空值当作“今天”。
- 快捷操作：开始 = 当前时刻 / 结束 = 当前时刻 / 清空（不默认自动填充）。
- 允许只填开始或只填结束；两者都有值时校验 `start <= end`，失败阻止执行。
- UI 明确显示时区提示：选定时间按**当前运行环境本地时间**解析，提交 Go 时必须编码为带 UTC 偏移的 RFC3339 时间字符串；Go 读取远端日志时仍按**各节点 YAML 的 `timezone`**解释无时区日志时间。不得传无时区格式给现有 Go `timeBound`。
- 如果用户选定跨节点时间范围，提交代表同一时间线上的绝对时间边界；不对每个节点单独更改查询时刻。

### 5.4 本地保存路径

- 默认为 YAML `output_dir`；为空时沿用**现有 Go 默认路径**，不能无说明改目录。
- 提供可输入路径字段、`浏览`按钮、`恢复默认`操作。
- 浏览弹出 Flutter 自绘的**本地目录选择器**（§11），避免受原生 GTK 对话框外观影响；只访问**运行平台本地文件系统**。
- 可选择 `/root/...`、`/mnt/c/...` 等 WSL Linux 路径；不得把 Windows `C:\...` 原样传给 Linux 程序。
- 路径非空且必须是合法本地目录；是否可创建/写入以现有 Go 返回结果为准。不要仅凭 UI 权限判断就保证成功。

### 5.5 节点与日志类型选择模型

- 节点表格列：勾选（40px）、节点名（最小 140px）、地址（最小 180px）、日志类型（剩余宽）、SSH 状态（120px）、操作（72px）。
- 行高建议 `52px`；节点别名粗体、`root@host:port` 次文本；右侧状态显示“就绪/需初始化/待信任/错误/检查中”。
- `全选`、`取消全选`、`检查连接`；表格上方提供类型全局过滤器（筛显示或筛选择要区分）。
- **真实选择数据结构**使用 `Set<NodeAlias>` 和 `Set<LogType>`；当前旧后端 `DownloadRequest` 支持**节点集合 × 类型集合**的交集，不支持每节点完全独立的类型子集。UI 不得暗示可以对每个节点提交不同的类型集合；若未来需要，需在新后端版本另行设计。
- 类型在某节点不存在：不能显示为该节点实际会采集。全局类型过滤只是帮助定位，不改变后端支持性。
- 不满足 `至少一个节点` 和 `至少一个类型` 时禁用主按钮，并显示原因。
- 点击某个节点的 `更多` 仅提供“查看配置”“检查 SSH”“查看已支持的日志类型”；远程文件浏览无接口时该选项禁用。

### 5.6 SSH 初始化与错误交互

对应 `Probe` 状态模型：

| 后端 `state` | UI | 用户操作 |
|---|---|---|
| `ready` | 绿色图标 + 免密可用 | 无 |
| `untrusted` | 黄色 + 待信任 | 显示 SHA256 指纹确认弹窗 |
| `needs_setup` | 黄色 + 需初始化 | 输入一次密码并调用已有 `InstallKey` |
| `error` | 红色 + 失败 | 查看原始错误摘要、重试 |
| 未检查 | 灰色 + 未检查 | 点击检查 |

- 主机指纹窗口必须显示 `host:port`、`SHA256:...`、防中间人风险提示；用户须主动确认，取消不得写 known_hosts。
- 密码对话框使用 obscured text；只在内存临时持有，调用后清空，不保存至 Flutter preferences，也不记录在日志。
- 服务器主机密钥发生变化不得提供“一键忽略所有错误”。
- 不允许把 `ready` 文案写成“永久在线”：它只代表**上一次实际检查通过**；展示检查时间，失效后更新。

### 5.7 开始、取消、进度

- 点击“开始采集”先执行前端字段校验，提交 `logs.startDownload`；只调用**已有** Go `Download` 的 FFI 包装。
- 每次实际开始产生一个前端/FFI task ID，保持单任务运行限制；重复点击不可二次启动。
- 采集中主按钮替换为状态显示并显示独立“取消采集”（先确认后调用既有 `CancelDownload`）。
- 进度只显示**真实事件支持的维度**：已保存文件数、失败数、当前节点、文件名、已写入字节。如果 Go 没有总文件大小或全部文件计数，显示**不确定进度指示器**，禁止制造“47%”。
- 任务完成展示真实汇总，失败项可查看详细错误；旧后端不支持逐失败项重试，因此本期不得出现可执行的“只重试失败文件”按钮。
- 导航切换或关闭控制台不应取消正在执行的任务；退出应用时如有任务，必须询问“取消并退出 / 继续运行 / 返回”。

### 5.8 操作记录控制台

- 空闲时默认折叠：高 `36px`，显示最新状态与展开箭头。
- 展开时默认高 `200px`，范围 `120–320px`，允许拖拽高度。
- 日志 UI 为中性色背景 + 等宽字体，信息级别使用语义色，不用整块深色荧光控制台。
- 提供清空**当前视图**、复制当前可见记录、导出当前日志文本（导出文件是 UI 操作，不是远端日志下载）。
- UI 仅保留最近 `2000` 条事件，超出从头移除；需要保留错误/终态摘要。刷新高频事件合并更新，每秒 UI 构建次数有明确上限（见 §12）。

---

## 6. 页面详规：配置管理 `/configs`

### 6.1 总布局

```
上方：配置文件下拉 | 新建 | 导入 | 设为默认 | 删除
下方：左侧节点侧栏（260px） | 右侧选中节点编辑区（剩余）
底栏：未保存状态 / 校验信息                         取消 / 保存
```

不要在一个 `SingleChildScrollView` 中同时堆叠全部节点表单。

### 6.2 文件级操作权限（避免“看起来能用”）

- 配置文件发现、切换、导入、新建、删除、保存、默认文件设置等操作，先检查实际最新工程是否已有对应实现。
- 有真实实现：通过适配层迁移原方法与一致的校验/备份行为。
- 没有真实实现：界面可见但操作禁用，tooltip 为“当前后端未提供该操作”；**绝对不因为 UI 需要而新增 Go YAML 写入业务**。
- Flutter 层可以记忆 `最近选择的配置文件路径` 和 UI 布局，但不得将其假装为真实 Go 默认配置设置。

### 6.3 左侧节点列表

- 搜索节点别名、主机 IP；选中项高亮；每项显示 `alias + host`。
- 支持滚动；顶部右侧 `＋`（仅有实际创建节点能力时可用）。
- 节点别名是当前 Go 的稳定标识；编辑后需要刷新 UI 的选择关联，但不得无校验地使原有采集配置丢失。

### 6.4 节点编辑表单

| 字段 | 控件 | 规则 |
|---|---|---|
| `alias` | 单行输入 | 必填、非空、唯一、禁止路径分隔符 |
| `host` | 单行输入 | 必填 |
| `port` | 数字输入 | 1–65535，默认 22 |
| `user` | 只读/固定 `root` | 当前后端只支持 root |
| `timezone` | 可搜索选择/输入 | `Asia/Shanghai`、`UTC` 等；最终须通过 Go 校验 |
| `bootstrap_password_env` | 输入环境变量名 | 只记录名称，不记录密码；界面文案明确 |
| 每类日志 `type` | 输入或只读 | 必填；基于实际后端校验 |
| `directory` | 路径输入 | Linux 远端绝对路径；不得用本地目录对话框代替 |
| `patterns` | 多个 glob 输入 | 至少一个，合法 glob |
| `timestamp_regex/layout` | 高级设置 | 正则与 layout 配对，保持与旧 Go 逻辑一致 |

将“日志类型”做成有层级的可折叠行，默认展开已选中节点的类型列表；不使用三四层嵌套滚动。日志类型不能只显示路径而隐藏 pattern：否则现有 Go 的配置无法完整维护。

### 6.5 草稿、保存和 YAML 兼容

- 每次切换配置生成独立 `ConfigDraft`，深拷贝模型，禁止直接编辑 Riverpod 内的后端快照。
- 修改输入字段仅更新草稿；提交前执行表单本地校验，再调用**真实已存在的** Go 配置保存/校验入口（若源代码有）。
- 如果旧源码没有 `Save`，不能直接调用不存在的接口；保存按钮禁用、明确说明限制，同时保持日志采集功能可用。
- `Ctrl+S`、页面退出/切换配置时都使用同一脏状态机制。
- 即便未来扩展配置字段，也不能在现有严格 YAML 中写入未知键。
- 不在本期增加全量 YAML 文本编辑器的实际写盘能力；可提供只读预览入口（仅有真实源内容可读取时）。

---

## 7. 页面详规：服务器管理 `/servers`

本期是**已有 YAML 节点资源的统一只读视图**，供后续日志、同步、编译/发布共用相同的节点引用。

### 7.1 展示字段

| 字段 | 来源 | 备注 |
|---|---|---|
| 节点 ID | 当前配置路径 + alias 派生稳定 UI ID | 不改变现有 Go `alias` |
| 别名 | YAML `alias` | 展示 |
| 主机 | YAML `host` | 展示 |
| 端口 | YAML `port` | 展示 |
| 用户 | YAML `user` | 当前为 root |
| 时区 | YAML `timezone` | 展示 |
| 日志类型数 | YAML `logs.length` | 展示 |
| SSH 状态 | `Probe` 的真实结果 | 包含最近检查时间 |
| 角色 | UI 描述 | 不能因此产生新的 Go 部署角色业务 |

提供搜索、状态过滤、查看详情、检查连接、跳到配置管理。无已核实的节点 CRUD API 时，不开放增删改操作。多个配置文件中相同 alias 的节点不是同一个 ID；默认以当前配置文件的节点为范围。

### 7.2 未来共享模型约定

服务器条目是**展示/引用对象**；日志、同步、构建、部署未来分别拥有自己的业务配置。**现在不新增这些业务配置写盘格式。** 页面可显示“未来用途：采集 / 同步 / 构建 / 发布”的图标，但不将其标记为已授权执行能力。

---

## 8. 页面详规：文件同步 `/sync`（仅 UI 占位）

### 8.1 页面字段

| UI 项 | 类型 | 默认与规则 |
|---|---|---|
| 本地文件/目录 | 路径文本 + Flutter 目录/文件选择 | 默认空 |
| 目标节点 | 多选 | 从当前 YAML 已加载节点获取真实显示数据 |
| 远端目标路径 | 路径文本 | 默认空，可填写但本期不执行 |
| 同步模式 | 单选 | `复制并覆盖` / `仅传输变化项`（仅 UI 文案） |
| 保留目录结构 | checkbox | 默认开（仅 UI） |
| 冲突策略 | 下拉 | `询问` / `跳过` / `覆盖`（仅 UI） |
| 预估文件列表 | 空态框 | 文案“预览尚未接入” |
| 执行按钮 | disabled | `功能开发中，暂不可执行` |

允许用户切换和填写表单，但不因尚无后端而保存为正式同步配置；默认仅在当前 UI 会话内保存草稿。不得出现真实上传、下载、删除、`rsync`、`scp` 命令调用。

### 8.2 空态与操作反馈

页面顶部右上固定轻量“规划中”标识，主按钮永久禁用（直到后端真正接入）。任何用户可以点的“了解功能”只弹出规划说明；不能执行远程命令，也不能产生“完成任务”。

---

## 9. 页面详规：编译与发布 `/build-deploy`（仅 UI 占位）

采用四步横向或纵向步骤器，**所有字段都只是可填的表单草稿**。

| 步骤 | 字段 | UI 行为 |
|---|---|---|
| 1 编译服务器 | 目标服务器、代码目录 | 节点下拉使用真实 YAML，目录字段自由输入 |
| 2 编译任务 | 项目名称、代码分支、编译命令模板、产物路径 | 本期纯表单，不执行、不开 shell |
| 3 发布服务器 | 多目标节点、发布路径、备份选项、服务名称 | 本期纯表单，未保存到后端 |
| 4 执行与验证 | 执行策略、发布预览、日志/健康检查区域 | 显示“功能尚未接入”，禁用开始/回滚 |

**关键约束**：

- 不实现构建脚本执行、拉取代码、传输二进制、修改配置、重启服务、健康检查或回滚。
- “预览”只显示用户刚输入的字段摘要，不得做真正的服务端状态检查。
- 编译服务器与发布服务器在 UI 的数据模型中分开引用；不要在 `Node` 上增加破坏现有 YAML 的必填属性。
- 执行、保存为模板、发布、回滚按钮均禁用；tooltip 明确写“该功能将在后续版本接入 Go 后端”。

---

## 10. 页面详规：任务中心 `/tasks` 与设置 `/settings`

### 10.1 任务中心

- 本期只接入已存在的日志采集任务；表格列：任务 ID、类型、创建/开始时间、状态、节点数、成功/失败、耗时、查看。
- 仅真实运行期间创建任务；无持久化任务历史的 Go 实现时，仅展示**当前进程会话内任务记录**，重启后记录清空。
- 状态枚举：`queued`、`running`、`succeeded`、`failed`、`cancelled`；`queued` 仅表示已接受但尚未执行的本地状态，不自动引入任务队列。
- 当前 Go 未提供准确总字节/总文件数时，进度为 indeterminate；不显示伪百分比。
- 点击任务进入详情，展示采集参数快照（不含密码）、事件列表和实际保存文件路径。
- 文件同步、编译、发布类型仅存在于 UI 文案或禁用过滤器，不产生假任务。

### 10.2 设置

- 一般：主题（本期“跟随浅色”或浅色）、导航展开/折叠、默认控制台高度、语言（本期简体中文，保留英文键）。
- 环境：Flutter/Dart 版本、Go FFI 版本、运行系统、架构、当前配置路径、UI 设置目录、SSH 数据目录（只读）。
- 诊断：复制脱敏诊断信息；**绝不包含 SSH 密码、私钥正文、环境变量值**。
- UI 偏好本地存储：Flutter preferences 或 App Support 路径下 `ui_settings.json`。不可写入业务 YAML。
- 开机自动运行、自动升级、远程脚本执行不在本期范围。

---

## 11. 目录浏览：现代化统一设计

### 11.1 Flutter 自绘目录浏览器的角色

必须区分两种路径来源：

1. **本地浏览**：运行 Flutter 的主机本地目录（WSL Linux 上包括 `/mnt/c/...`），首期通过 Dart `dart:io` 实现只读目录浏览 + 最终选择路径；这是 UI 层配套功能，不是新 Go 远端业务。
2. **远程浏览**：SSH 服务器文件系统，需要 Go 现有远端目录列举能力。只有审计确认最新 Go 后端已具备接口才能接入；否则显示规划空态并禁用远端打开/选择操作。

绝对不能把在 WSL 中浏览到的 `/root/...` 误当成所选远端服务器的 `/root/...`。

### 11.2 浏览器布局

```
┌───────────── 目录浏览器 ─────────────────────────────────┐
│ [节点/本地位置] [上一级] /usr/local/appdata/normal  [刷新]│
├──────────────────┬─────────────────────────────────────┤
│ 左侧目录树 240px │ 右侧文件列表                          │
│ /                │ 名称     类型   大小   修改时间      │
│  usr             │ 目录 / 文件（按需加载）              │
│   local          │                                     │
│    appdata       │                                     │
├──────────────────┴─────────────────────────────────────┤
│ 当前选中完整路径                      [取消] [选择此目录] │
└────────────────────────────────────────────────────────┘
```

- 面包屑路径可点击上级；也支持在输入框中直接键入绝对路径后点击跳转。
- 左侧目录树按需加载一级；右侧列表显示名称、类型、大小、修改时间（元信息可用时）。
- 目录默认排在文件前，按名称自然排序；提供刷新和过滤（只影响当前列表）。
- 目录加载使用后台 Dart isolate 或异步 `Directory.list` 流，不得同步遍历整个磁盘。
- 遇到 `Permission denied`、符号链接循环、不存在路径、网络断开时展示具体错误和返回上一级入口。
- 本地输出目录选择仅允许目录；日志文件路径的远端选择需要远端能力真实存在。
- 文件列表空态不出现模拟文件名；视觉设计只允许开发预览使用带醒目标识的 mock 数据，Release 禁止。
- 关闭弹窗返回原页面，不应无意清空路径输入；确认后回填标准化路径。

### 11.3 远端浏览兼容规则

如果最新版 Go 工程的远端文件浏览已实现，按原有接口及权限直接接入；若只支持 `ListFiles` 对已配置日志目录的扫描，**不能冒充通用目录浏览能力**。需要展示“当前后端只支持日志目录扫描，远端目录浏览尚未接入”。

---

## 12. Flutter ↔ Go FFI 协议（唯一联动方案）

> 本节只定义**新 UI 与已有 Go 后端之间的桥接契约**，不设计新的 Go SSH、文件同步、构建或发布算法。采用稳定的 C ABI + JSON 请求/响应 + 事件轮询，避免 Dart UI thread 上同步运行长任务。

### 12.1 共享库产物

| 系统 | 库文件名 | Go 构建模式 |
|---|---|---|
| Linux x64 | `liblogstool_backend.so` | `-buildmode=c-shared` |
| Windows x64 | `logstool_backend.dll` | `-buildmode=c-shared` |
| macOS 未来 | `liblogstool_backend.dylib` | 相应架构 `c-shared` |

Go `cmd/ffi/main.go` 负责导出 C ABI，原有业务放在 `backend/` 兼容模块；`main()` 为空函数，只满足 `c-shared` main 包要求。`//export` 只能声明 C ABI 接口；不得从 C 向 Dart 直接返回 Go 对象指针。

### 12.2 C ABI（V1 固定）

```c
// ffi/logstool_abi.h (规范性声明；以生成的 c-shared 导出头对照)
#ifdef __cplusplus
extern "C" {
#endif

int   lt_api_version(void);                 // 返回 1
char* lt_init(const char* request_json);    // 初始化，返回响应 JSON
char* lt_call(const char* request_json);    // 短调用，返回响应 JSON
char* lt_poll_events(int max_events);       // 读取至多 max_events 条真实事件
void  lt_free(char* native_allocated_ptr);  // 释放上述返回值

#ifdef __cplusplus
}
#endif
```

内存规则：

- Dart 以 UTF-8 + NUL 结尾字符串传入；本次调用期间保持内存有效，调用完成由 Dart 释放其输入分配。
- Go 输出 JSON 必须由 `C.CString` 或等效 C heap 分配；Dart 消费后必调 `lt_free`；不得用 Dart allocator 释放 Go 返回指针。
- 返回 `NULL` 仅代表底层意外错误；正常业务错误必须使用响应 JSON，UI 不可因此崩溃。
- 所有接口输入 JSON 上限 `1 MiB`；超出返回 `INVALID_REQUEST`，不得无限分配。
- 函数不可直接向 Flutter Widgets 更新状态，所有 GUI 变化由 Dart 状态管理驱动。
- ABI 版本不等于 1：立即阻止业务调用，展示“前后端版本不兼容”。

### 12.3 命令请求协议（JSON）

```json
{
  "requestId": "uuid-string",
  "method": "ssh.checkAll",
  "params": {}
}
```

成功响应：

```json
{
  "requestId": "uuid-string",
  "ok": true,
  "data": {},
  "error": null
}
```

失败响应：

```json
{
  "requestId": "uuid-string",
  "ok": false,
  "data": null,
  "error": {
    "code": "SSH_UNTRUSTED",
    "message": "首次连接需确认主机指纹",
    "details": {}
  }
}
```

规范：`requestId` 必须回显；`ok`、`data`、`error` 三字段必须存在；失败时 `error.code` 和 `message` 必填。不可把 Go panic 详情、密码或原始机密信息直接回传到日志区。

### 12.4 实际可映射的方法（只封装已有能力）

| method | params | data | 对应已有 Go 能力 |
|---|---|---|---|
| `app.capabilities` | `{}` | 能力列表和版本 | 薄适配自身 |
| `config.load` | `{ "path": "..." }` | `{path, config}` | `Load`/`Reload` |
| `ssh.checkAll` | `{}` | `Status[]` | `CheckAll` |
| `ssh.trustHost` | `{alias, fingerprint}` | `Status` | `TrustHost` |
| `ssh.installKey` | `{alias, password}` | `Status` | `InstallKey` |
| `logs.startDownload` | `DownloadRequest` | `{taskId}` | 启动已有 `Download` |
| `logs.cancelDownload` | `{taskId}` | `{accepted}` | `CancelDownload` |

`config.load` 的 `path` 为空时遵循旧 `Load` 行为（当前默认配置），非空时只有在**没有进行中的采集**时才允许切换。

已有 Go `Download` 是耗时同步函数：薄适配层启动一个 Go goroutine 调用它，**立即**返回 taskId；原有进度通过事件队列输出。禁止 Dart 直接同步等待 `Download` 返回。

`app.capabilities` 示例（真实性由运行时审计决定）：

```json
{
  "abiVersion": 1,
  "backendVersion": "migrated-existing",
  "features": {
    "logCollection": true,
    "sshBootstrap": true,
    "configWrite": false,
    "configProfiles": false,
    "remoteDirectoryBrowser": false,
    "fileSync": false,
    "buildDeploy": false
  }
}
```

`false` 是**示例的安全默认值**，不是对用户最新版功能的断言：若最新 Go 确实具备 `configWrite`、`configProfiles`、`remoteDirectoryBrowser`，必须增加真实方法映射并将标识置 true；否则保持 false。不允许仅为了启用按钮而改布尔值。

### 12.5 下载请求（与现有 Go 数据结构一致）

```json
{
  "requestId": "c101",
  "method": "logs.startDownload",
  "params": {
    "aliases": ["master", "slave72"],
    "types": ["ipplus", "ipplus_dhcp_worker"],
    "start": "2026-10-29T09:00:00+08:00",
    "end": "2026-10-29T10:00:00+08:00",
    "outputDir": "/root/logsTool/downloads"
  }
}
```

- 空边界传 `""`，不是 `null` 或 `0001-...`；完全日志采集传 `start:"", end:""`。
- `aliases` 和 `types` 必须至少有一个元素；用户选择值严格来自已加载真实配置。
- 返回 taskId 后启动轮询事件，执行中禁止再次启动；Go 原单采集限制保持不变。

### 12.6 事件协议

`lt_poll_events(max_events)` 输出：

```json
{
  "events": [
    {
      "eventId": 101,
      "taskId": "task-1",
      "type": "log.progress",
      "timestamp": "2026-10-29T09:15:03Z",
      "payload": {
        "kind": "saved",
        "node": "master",
        "file": "master__server.log",
        "message": "/root/logsTool/downloads/master__server.log",
        "bytes": 1048576
      }
    }
  ],
  "hasMore": false
}
```

- `eventId` 在同一进程内单调递增，`timestamp` 为实际事件生成时间（UTC RFC3339）。
- 事件 `type` 至少包括：`ssh.status`、`log.progress`、`log.terminal`、`bridge.warning`。
- 现有 Go 进度 `kind` 原样透传：`start`、`info`、`saved`、`error`、`cancelled`、`done`；真实终态由 `Download` 返回值 + 取消上下文统一判定，避免重复完成。
- `log.terminal` 只生成一次，包含 `{taskId, status, savedCount, failedCount, message}`；如果这些计数不可准确计算，字段可为 `null`，不能估算。
- 事件队列有界，建议最多 `4096` 条。高频普通进度可合并，**终态、错误、主机指纹事件不可丢弃**；需要背压或单独保留关键事件容量。队列溢出时必须发可见警告，不能静默丢结果。
- `max_events` 允许 1–200，超过按 200 截断；UI 一次最多消费 200 条，再按 `hasMore` 继续拉取。

### 12.7 Dart FFI worker（强制异步）

**仅一个长期存活的 `BackendIsolate` 负责 Go FFI 调用**：

```text
Flutter UI Isolate                      Backend Worker Isolate
  Provider/Riverpod                      DynamicLibrary.open(...)
       │          request/SendPort               │
       ├────────────────────────────────────────>│ lt_call(...)
       │<────────────────────────────────────────┤ response
       │                                         │ lt_poll_events(...)
       │<────────────────────────────────────────┤ event batch
       ▼                                         ▼
  UI reducer / Widget rebuild              Go goroutines
```

- worker 内初始化动态库及事件轮询，避免 UI isolate 执行任何可能耗时的 native 调用。
- 轮询间隔：有任务时 `200ms`；空闲时 `750ms`；拉到 `hasMore:true` 时立即继续获取下一批，直到耗尽或达到每轮预算。
- 事件传到 UI 后，按 taskId 聚合为精简 `TaskViewState`；控制台仅保留最近 2000 条。
- worker 关闭与 App 生命周期绑定，正常退出先取消进行中任务，再释放动态资源；不提供随页面切换重建动态库的路径。
- 不使用 Dart 直接的跨 isolate 共享可变 Go 指针；跨 isolate 只传 JSON/不可变 DTO。

### 12.8 错误码表（本期固定）

| code | 触发语义 | 前端行为 |
|---|---|---|
| `INVALID_REQUEST` | 字段/格式/大小错误 | 字段提示或错误弹窗 |
| `NOT_READY` | Go 尚未初始化 | 禁用并可重试 |
| `ABI_MISMATCH` | API 协议不一致 | 阻断业务 |
| `UNIMPLEMENTED` | 当前后端无接口 | 标记功能规划中 |
| `CONFIG_INVALID` | YAML 解析/校验失败 | 展示错误与路径 |
| `CONFIG_BUSY` | 采集中禁止切换配置 | 提示先结束任务 |
| `SSH_UNTRUSTED` | 主机未信任 | 指纹弹窗 |
| `SSH_AUTH_REQUIRED` | 需要初始化免密 | 密码弹窗 |
| `SSH_HOST_KEY_CHANGED` | 主机公钥变化 | 阻断连接，安全告警 |
| `SSH_CONNECTION_FAILED` | 连接错误 | 行内状态、支持重试 |
| `TASK_BUSY` | 已有日志任务 | 阻止重复提交 |
| `TASK_CANCELLED` | 用户取消 | 终态显示取消 |
| `BACKEND_ERROR` | 其他 Go 错误 | 脱敏展示并保留详细诊断 |

Go 原始错误可映射到上述 UI 语义，但不能无依据转换为“成功”。

### 12.9 FFI 加载与平台库路径

- Linux Release：从 Flutter executable 对应 bundle 的 `lib/liblogstool_backend.so` 定位；开发态可使用构建脚本指定绝对路径，并在日志中明确打印库来源。
- Windows Release：加载应用安装目录内的 `logstool_backend.dll`（由安装包复制，避免从 PATH 任意加载同名 DLL）。
- 用 Flutter Runner 的可执行路径推导 Release bundle，不使用当前工作目录推导用户配置文件路径。
- `lt_init` 使用显式配置路径或 Go 的原默认配置查找逻辑；必须返回实际使用路径及是否成功。
- 库缺失、权限错误、架构不匹配时显示阻断型初始化错误，不 crash/黑屏。

---

## 13. 状态模型与文件结构

### 13.1 Flutter 状态模型

```text
AppRuntimeState
  nativeState: booting|ready|degraded|failed
  capabilities: FeatureCapabilities
  currentConfigPath: String?

ConfigState
  sourceSnapshot: ConfigDTO
  draft: ConfigDTO?
  dirty: bool
  loadStatus: idle|loading|ready|error

SSHState
  statuses: Map<NodeAlias, SshStatusDTO>
  checkedAt: Map<NodeAlias, DateTime>

CollectState
  selectedAliases: Set<String>
  selectedTypes: Set<String>
  startAt: DateTime?
  endAt: DateTime?
  outputDir: String
  activeTaskId: String?

TaskState
  sessionTasks: List<TaskViewState>
  activeTask: TaskViewState?
  recentEvents: Queue<TaskEventDTO>

UIShellState
  route: String
  navigationExpanded: bool
  consoleExpanded: bool
  consoleHeight: double
```

禁止把全局配置、SSH 状态、任务进度集中堆在一个无分层 `ChangeNotifier` 中；使用 Riverpod 的独立 provider/notifier，跨页面单例状态只初始化一次。

### 13.2 目录结构（规范性）

```text
/root/logsTool/
├── README.md
├── DESIGN_SPEC.md                 # 本文复制至此
├── toolchains.lock.yaml
├── pubspec.yaml
├── pubspec.lock
├── analysis_options.yaml
├── lib/
│   ├── main.dart
│   ├── app/
│   │   ├── app.dart
│   │   ├── app_router.dart
│   │   ├── app_shell.dart
│   │   └── theme/
│   │       ├── design_tokens.dart
│   │       ├── app_theme.dart
│   │       └── app_typography.dart
│   ├── core/
│   │   ├── bridge/
│   │   │   ├── backend_worker.dart
│   │   │   ├── ffi_symbols.dart
│   │   │   ├── backend_client.dart
│   │   │   ├── backend_protocol.dart
│   │   │   └── backend_errors.dart
│   │   ├── models/
│   │   ├── providers/
│   │   ├── widgets/
│   │   │   ├── app_panel.dart
│   │   │   ├── app_table.dart
│   │   │   ├── empty_state.dart
│   │   │   ├── status_indicator.dart
│   │   │   ├── log_console.dart
│   │   │   └── path_field.dart
│   │   └── services/
│   │       ├── local_directory_browser.dart
│   │       └── ui_preferences.dart
│   ├── features/
│   │   ├── log_collection/
│   │   ├── file_sync/
│   │   ├── build_deploy/
│   │   ├── server_management/
│   │   ├── task_center/
│   │   ├── config_management/
│   │   ├── remote_files/
│   │   └── settings/
│   └── l10n/
├── backend/                      # 已有 Go 业务代码迁入；保持独立 Go module
│   ├── go.mod
│   ├── go.sum
│   ├── internal/
│   │   ├── config/
│   │   ├── remote/
│   │   └── logfilter/
│   ├── legacy/                   # 需要时迁入原 app.go 的业务层，不保留 Wails runtime 依赖
│   └── cmd/
│       └── ffi/
│           └── main.go          # 仅 C ABI 适配入口
├── ffi/
│   └── logstool_abi.h
├── linux/                        # Flutter linux runner
├── windows/                      # Flutter windows runner
├── assets/
│   └── icons/
├── test/
│   ├── widget/
│   ├── states/
│   ├── protocol/
│   └── golden/
├── integration_test/
│   └── navigation_test.dart
├── scripts/
│   ├── build-go-linux.sh
│   ├── build-go-windows.ps1
│   ├── build-flutter-linux.sh
│   ├── build-flutter-windows.ps1
│   ├── package-appimage.sh
│   └── verify-release.sh
├── packaging/
│   ├── linux/
│   │   └── logstool.desktop
│   └── windows/
│       └── logsTool.iss
└── docs/
    ├── migration/
    │   ├── backend_inventory.md
    │   ├── api_mapping.md
    │   └── parity_report.md
    ├── ffi_protocol.md
    ├── test_matrix.md
    └── release_checklist.md
```

若当前真实 Go 目录不是上述结构，优先保留原 module 的包名、import path 和测试，移动路径时只作必要 import 调整。Flutter 项目根在 `/root/logsTool`；**旧 Wails 源码应先完整备份**，不要直接删除原 `frontend/` 及 `wails.json`，可放到 `archive/wails-legacy/`（仅本地，不打包进 Release）。

### 13.3 版本与配置文件位置

- Linux UI prefs：使用 `path_provider` 返回 App Support 路径的应用子目录；不将偏好写进 `/root/logsTool` 源码目录。
- Go SSH 私钥/known_hosts：优先保留现有路径（旧快照为 `~/.config/RemoteLogCollector/`）；不得重新生成新私钥导致免密失效。
- 本地输出：保持用户 YAML 值及 Go 原回退逻辑。
- Windows 文件路径一律 `package:path` 或 `path_provider` / platform API 正规化；不可拼接硬编码 `/` 假定 OS。

---

## 14. 性能与稳定性预算

本期所有指标都要在**Release 模式**验证；Debug 模式仅用于开发，不用作性能验收基准。

| 项目 | 验收目标 | 验证方法 |
|---|---|---|
| 主窗口拖动/缩放 | 主观无持续卡顿、无白屏 | WSLg 实机连续拖动和调整 2 分钟 |
| 导航页面切换 | 95% 操作在 150ms 内响应（不包括后端网络） | Flutter 性能跟踪/手工录屏 |
| 静态节点列表滚动 | 60fps 目标，允许 WSLg 显示链路波动；无明显长时间停顿 | Profile/Release 模式 |
| 1,000 条节点或文件列表 | 列表按需构建，不一次创建全部行 | Widget 测试 / Profile |
| FFI 短命令 | UI isolate 不被阻塞 | isolate 边界检查 |
| 控制台 | UI 最多 2,000 条事件；高频批量更新 | 10,000 事件压力测试 |
| 不活动时事件轮询 | 750ms 左右，不导致持续高 CPU | `top` / Task Manager |
| 错误处理 | Go 错误返回时 Flutter 不崩溃 | 异常路径测试 |

具体 Flutter 技巧：

- 列表使用 `ListView.builder`/虚拟构建组件；不使用 `shrinkWrap: true` 嵌套大量列表。
- 表单小范围重建，不因为一个 SSH 进度事件重建整页。
- 日志事件 `200ms` 节流/合并，终态立即推送。
- 避免在 Widget `build()` 中执行磁盘读写、JSON 大量解码、同步 FFI、排序大列表。
- 动画 120–180ms，使用标准轻量过渡，不加大面积模糊和高成本阴影。
- 远程网络超时沿用已有 Go 行为；UI 体现连接中/错误，不通过增加无限重试掩盖错误。

---

## 15. 安全与隐私约束

1. 使用现有 Go `known_hosts` 逻辑；未知/替换的主机指纹必须人工确认，不提供无条件信任模式。
2. SSH 私钥只能驻留 Go 既有的权限受控路径，Flutter 不读取或展示私钥正文。
3. SSH 密码 UI 用一次性字段，调用结束清空，异常和事件日志必须脱敏。
4. 密码环境变量只作为已有 Go 的 bootstrap 输入，不写入 YAML 的值本身；`bootstrap_password_env` 是**环境变量名**。
5. FFI JSON 请求日志只允许字段摘要，不打印 `ssh.installKey` 的 `password`。
6. Go 后端执行的远程命令仍由现有代码确定；新 UI 占位不能将任意命令作为可执行参数传给后端。
7. `CONFIG_INVALID` 或文件损坏不能自动覆盖旧配置；保存只在真实已实现的保存能力下执行。
8. 只读本地目录浏览器不得自动删除、覆盖文件。
9. 文件同步/发布页面必须始终保持操作禁用，未来正式开放前另行进行危险操作确认/权限设计。
10. Release 诊断输出需包含版本/环境/错误代码而非凭据、私钥或完整敏感日志正文。

---

## 16. 构建、打包与发布规范

### 16.1 工程初始化策略

1. 完整备份现有 `/root/logsTool`，保留版本历史；生成 `docs/migration/backend_inventory.md`。
2. 在相同 Git 仓库创建 Flutter UI 与新 `backend/` 目录，旧 Go 业务直接迁入（保留测试）。
3. 先打通**一个真实能力**（例如 config.load），再迁 SSH/日志能力；UI 不得先造假数据完成“看似成功”的集成。
4. 将 Flutter/Go 工具链版本实际值记录到 `toolchains.lock.yaml`；记录 go module sum、Flutter lockfile。
5. 不使用 `wails build` 构建新产品。

### 16.2 Linux Go FFI 库构建（规范脚本内容）

在 openEuler 原生 Linux 环境执行；使用**现有** `/usr/local/bin/go123`：

```bash
cd /root/logsTool/backend
GOTOOLCHAIN=local \
CGO_ENABLED=1 \
CC=gcc \
/usr/local/bin/go123 build \
  -buildmode=c-shared \
  -o ../build/native/linux-x64/liblogstool_backend.so \
  ./cmd/ffi
```

注：构建脚本必须先 `mkdir -p ../build/native/linux-x64`；应读取 `go123 version` 并失败时停止。`c-shared` 编译时确保传入本机 gcc，`go.mod` 最低 Go 版本不超过指定工具链能力。

### 16.3 Flutter Linux 构建

```bash
cd /root/logsTool
flutter pub get
flutter analyze
flutter test
flutter build linux --release
```

Flutter Release bundle 一般在 `build/linux/x64/release/bundle/`。打包脚本必须将 Go `.so` 复制到**FFI 运行时已约定的** `bundle/lib/`，并验证 ELF 架构及动态依赖。不得只拷贝 Flutter 主可执行文件。

### 16.4 Linux AppImage

`scripts/package-appimage.sh` 的规范行为：

1. 检查 `flutter build linux --release` 产物、Go `.so`、桌面图标、`.desktop` 文件齐全。
2. 创建 AppDir：`usr/bin/logsTool`、`usr/lib/`（Flutter 与 Go 依赖）、`usr/share/...`（图标、desktop、assets 等），确保 RPATH/启动器能找到依赖库。
3. 使用固定版本且可复现的 AppImage 打包工具（例如 linuxdeploy + appimagetool），记录下载来源与 SHA256，不要每次构建无条件抓取不固定的最新工具。
4. 输出 `dist/logsTool-<version>-linux-x64.AppImage`，并执行 `sha256sum`。
5. 在 WSLg 上从**非工程目录**直接启动 AppImage 验证，确保没有隐式依赖源码目录或构建路径。
6. 若 FUSE 不可用，按 AppImage 运行时实际支持的提取执行方式测试；报告限制，而非认定失败是 Flutter 业务问题。

**说明**：AppImage 兼容性与目标 openEuler / glibc / GTK3 / WSLg 实机有关；需实际运行验证，不能仅凭 `file` 命令断言可分发。

### 16.5 Windows Go 库及 Flutter 构建

必须使用 Windows 原生开发环境（Visual Studio C++ 工具链、Flutter Windows desktop 和 Windows Go）。`scripts/build-go-windows.ps1` 至少完成：

```powershell
Set-Location <repo>\backend
$env:CGO_ENABLED='1'
# Windows 构建需要已验证的 cgo C 编译工具链。
go build -buildmode=c-shared -o ..\build\native\windows-x64\logstool_backend.dll .\cmd\ffi
```

规范：脚本中真实 repo 路径通过 `$PSScriptRoot` 推导，`<repo>` 只是说明性占位，不要原样运行。Go 1.23.x 使用 Windows 对应编译器；确认 DLL architecture 是 x64。然后运行 `flutter build windows --release`，将 Go DLL 和所有 Flutter 产物放入安装包待打包目录。

Inno Setup 项目 `packaging/windows/logsTool.iss` 必须输出**单个** `dist/logsTool-<version>-windows-x64-Setup.exe`，安装时包含所有 DLL/data；记录 VC++ runtime 的检查/安装策略，不得把只含 EXE 的目录当作完整发行版。

### 16.6 macOS（本期不验收）

仅保持 Flutter/Go adapter API 不依赖平台；不生成虚假的 macOS 构建包。后续在 macOS 原生环境处理 `.dylib`、签名、公证、`.dmg`，另立实施任务。

---

## 17. 测试矩阵与验收用例

### 17.1 UI 单元 / Widget 测试

| ID | 操作 | 预期 |
|---|---|---|
| UI-001 | 启动并进入 `/collect` | 显示布局，未初始化时有可见提示 |
| UI-002 | 1000×650 尺寸窗口浏览所有页面 | 无 overflow、主操作不被遮挡 |
| UI-003 | 1280×820 显示 5 个节点 | 大部分节点不需滚动即可看到 |
| UI-004 | 缩放窗口、折叠左侧栏 | 状态保留、无空白/闪烁 |
| UI-005 | 时间都留空 | 请求 `start:"", end:""` |
| UI-006 | 只填开始/只填结束 | 允许提交有效边界 |
| UI-007 | 开始 > 结束 | 禁止提交，显示明确校验提示 |
| UI-008 | 未选节点或日志类型 | 开始采集不可点击 |
| UI-009 | 新建/编辑 YAML 草稿后切换页面 | 脏状态拦截，未写盘 |
| UI-010 | 后端 `configWrite=false` | 保存按钮不可执行，有原因说明 |
| UI-011 | 后端 `remoteDirectoryBrowser=false` | 远程浏览入口禁用/占位 |
| UI-012 | 文件同步页点击操作区 | 不能发出后端调用 |
| UI-013 | 编译发布页填写命令 | 不能执行任何远程命令 |
| UI-014 | 事件注入 10000 条 | 不无限增长，UI 仍可交互 |
| UI-015 | 断开后端/库缺失 | 显示错误和重试，不黑屏 |
| UI-016 | 任务执行时切换路由 | 任务状态与事件保持 |

### 17.2 FFI 协议测试

| ID | 输入 | 预期 |
|---|---|---|
| FFI-001 | `lt_api_version()` | 返回 1 |
| FFI-002 | 合法 `config.load` | 正确的响应 envelope |
| FFI-003 | 无效 JSON | `INVALID_REQUEST`，进程不崩溃 |
| FFI-004 | 未实现 method | `UNIMPLEMENTED` |
| FFI-005 | 1 MiB 以上参数 | `INVALID_REQUEST` |
| FFI-006 | 多次请求/响应 | requestId 匹配，内存释放正确 |
| FFI-007 | 错误或 panic | 返回脱敏错误，不导致 Dart crash |
| FFI-008 | 高密度事件 | 不丢重要终态，有限队列 |
| FFI-009 | 长时间真实采集 | 主 UI 线程不被同步调用阻塞 |
| FFI-010 | 连续取消 | 幂等或明确返回拒绝，不产生重复终态 |

### 17.3 原 Go 业务回归（必须运行旧测试和实机验证）

| ID | 用例 | 验证 |
|---|---|---|
| GO-001 | 读取合法 YAML | 与旧程序相同结果 |
| GO-002 | 无效 YAML / alias 重复 | 与旧程序相同校验行为 |
| GO-003 | 未信任主机 | 必须要求用户确认指纹 |
| GO-004 | 错误主机指纹 | 阻断，不能绕过 |
| GO-005 | 首次 SSH 公钥安装 | 真实验证成功后可免密 |
| GO-006 | 全量日志下载 | 文件字节内容与旧版一致 |
| GO-007 | 仅开始边界 | 过滤结果与旧版一致 |
| GO-008 | 仅结束边界 | 过滤结果与旧版一致 |
| GO-009 | `.gz` 全量及按时间过滤 | 后缀与内容遵循旧版规则 |
| GO-010 | 多行日志 | 多行跟随上一条时间戳行为不变 |
| GO-011 | 重复采集同名文件 | 不覆盖，按旧版加后缀 |
| GO-012 | 下载取消 | 终止操作并返回取消状态 |
| GO-013 | 不同节点时区 | 对无时区日志按 YAML 解析 |
| GO-014 | 已有功能最新版额外测试 | 迁移前后功能无回退 |

### 17.4 Linux / Windows 发布验收

- Linux：`flutter analyze` 无 error；`flutter test` 全绿；Go tests 全绿；FFI 库真实可加载；AppImage 从其他目录启动；WSLg 中文正常；窗口拖动和目录浏览不卡死。
- Windows：安装 EXE 包含全部 Flutter/Go 资源；能运行、能打开本地目录；SSH 真实连通/日志采集回归（具备测试环境时）；不存在对 WSL 工程绝对路径的运行时依赖。
- 如仅在 Linux 完成验收，必须在 `release_checklist.md` 标注 Windows 为未验收，不得宣称全平台交付完成。

---

## 18. AI 分阶段实施指令（每阶段必须可验收）

> **强制执行顺序。** 未通过前一阶段验收不得批量推进下一阶段；每阶段报告新增/修改文件、运行命令、测试结果、已知限制。不得让 AI 在缺失源代码时“凭想象复现”已有 Go 功能。

### P0：源码盘点和保护

- [ ] 复制或提交当前工程完整备份（含 Go、旧 UI、YAML 示例，不包含用户密钥/密码）。
- [ ] 列出真实 Go 业务 package、所有公开方法、是否已有 YAML 写入/远端目录 API。
- [ ] 产出 `docs/migration/backend_inventory.md`、`api_mapping.md`；判明旧快照与实机最新版差异。
- [ ] 确认当前 Linux Flutter SDK、Go 编译器、GTK3/WSLg、C 编译器和架构。
- [ ] 明确保留真实配置目录和 SSH 私钥目录，不修改用户数据。

**验收**：可复核的真实 Go API 清单；旧后端测试能单独运行。

### P1：Flutter 框架 + 设计系统

- [ ] 创建 Flutter Linux/Windows desktop 工程。
- [ ] Material 3 主题、字体、导航、顶部栏、页标题、底部状态栏。
- [ ] 全部 8 个路由可进入；预留页面严格显示“规划中”。
- [ ] Riverpod 基础状态、错误/空态组件、桌面窗口大小和最小约束。
- [ ] 为所有页面建设不依赖后端的 Widget 测试。

**验收**：无 Go 库时可打开 UI 并正确进入降级状态；所有导航能展示、不溢出。

### P2：FFI 基础桥接

- [ ] Go 业务代码迁到 `backend/`，原单元测试保持通过。
- [ ] C ABI 五个符号、JSON envelope、错误映射和能力矩阵。
- [ ] Dart 长期存活 Backend Worker isolate、加载、请求响应、事件批处理。
- [ ] `config.load` 接真实 Go；验证 YAML 结果和旧程序一致。
- [ ] FFI 内存释放和异常测试。

**验收**：Flutter 在 openEuler 成功加载 `.so`、读取用户现有 YAML，任务尚未接入也能稳定运行。

### P3：迁移 SSH + 日志采集

- [ ] 原 `CheckAll`/`TrustHost`/`InstallKey` 通过 FFI 调用。
- [ ] 原 `Download` 用 goroutine 包装为任务启动；原 `Progress` 映射到事件队列。
- [ ] 取消、完成/失败、文件结果全部使用真实 Go 事件。
- [ ] 新主页面真实节点列表、时间输入、类型选择、输出目录。
- [ ] Go 原业务回归 GO-001 至 GO-013。

**验收**：真实测试节点采集文件与旧版本逐项等价；窗口仍流畅。

### P4：配置/服务器/任务/目录 UI

- [ ] 完成主从式配置页面；仅接入真实已实现的配置写入和多 YAML 操作。
- [ ] 服务器管理真实只读数据和 SSH 状态。
- [ ] 任务中心会话级真任务；可折叠操作台。
- [ ] Flutter 本地文件浏览弹窗；远端浏览按能力矩阵控制。
- [ ] 实现未保存提示、错误空态、搜索与排序。

**验收**：现有功能没有丢失，尚未接入的能力不会显示成功或执行按钮。

### P5：未来功能 UI 占位

- [ ] 文件同步页面全部指定字段、真实节点选择、状态占位。
- [ ] 编译发布四步骤表单、布局与用户输入草稿。
- [ ] 所有 `StartSync`、`StartBuild`、`StartDeploy` 一律**不提供可执行 FFI 后端实现**。
- [ ] 集成测试证明这些页面不会调用任何 Go 远程业务。

**验收**：视觉完整，后台行为为空，明确“规划中”。

### P6：性能、打包与验收

- [ ] Release 性能检查、窗口缩放、10000 事件压力测试。
- [ ] Linux Go shared 库和 Flutter bundle 完整构建。
- [ ] 单个 AppImage 制作与 WSLg 真机启动验证。
- [ ] Windows 原生构建与单文件安装包（如 Windows 工具链可用）。
- [ ] 更新 `README.md`、`release_checklist.md`、`parity_report.md`，记录尚未验证平台。

**验收**：至少 Linux 的单文件分发产物可运行；日志采集真实功能与旧版一致；未开发功能绝不执行。

---

## 19. 交付清单与最终 Definition of Done

必须交付：

1. 可编译的 Flutter Desktop 源码、完整页面、统一主题、Riverpod 状态、8 个路由。
2. 原 Go 业务源码及原测试，附具体迁移映射，不改变旧业务行为。
3. Go FFI 适配层、稳定 C ABI、Dart FFI worker、事件/错误协议及测试。
4. 本地现代目录选择组件；远端目录真实能力按源码审计接入或不可用占位。
5. 文件同步及编译发布的完整 UI 布局和禁用执行按钮，**没有任何新增远程业务后端实现**。
6. `toolchains.lock.yaml`、`pubspec.lock`、Go `go.mod/go.sum`、Linux/Windows 构建脚本、AppImage 与安装包定义。
7. `backend_inventory.md`、`api_mapping.md`、`parity_report.md`、`test_matrix.md`、`release_checklist.md`。
8. Linux Release AppImage；若已具备 Windows 原生编译环境，另交 Windows 单安装 EXE，若未做则清楚记录未完成。

### 完成判定

- 用户可以在 Flutter 新 UI 上真实连接 SSH、确认指纹、初始化免密、选择日志并采集到指定路径；产物命名/内容与旧后端一致。
- UI 页面不再依赖 Wails/WebView；Flutter/Go 同进程通过 FFI 通信。
- 所有预留页面都已经设计好，但不会触发文件同步、编译、发布等未实现远端操作。
- 目标 Linux 版本支持一个 `.AppImage` 文件分发；若在目标系统存在 FUSE/系统动态库限制，交付中明确说明和已测启动方式。
- 操作窗口、滚动、导航、实时记录达到 §14 所定义的验收表现。
- 测试、清单、限制和回归报告真实可复核；无截图替身数据、假连接状态、假任务完成。

---

## 20. 供 AI 工具复制的实施约束（建议放入 `AGENTS.md`）

> 你正在实现 `logsTool`：Flutter Desktop UI + Go 已有业务 + Dart FFI。目标 Linux 是 WSL2 openEuler 24.03，Go 使用 `/usr/local/bin/go123`。用户要求单个分发文件（Linux AppImage / Windows 单安装 EXE），**不是单 ELF/EXE 无依赖**。严格以本文件为规范，先审计真实源码、写清已实现能力，再逐步实施。必须复用旧 Go 日志采集、SSH、YAML、取消功能；只允许为适配 Flutter 新建 FFI 导出与事件桥接，禁止重写业务逻辑。文件同步和远程编译发布**仅做 Flutter UI，不编写 Go 业务，不执行远程命令，不返回假成功**。无法确认的配置管理或远端目录功能先审计，存在则迁移，否则标记未实现。每阶段跑测试、更新迁移报告，不擅自更换 Flutter/Wails 架构，不擅自升级 Go 依赖，不破坏现有 YAML/SSH 私钥。

---

## 21. 官方技术依据（供实现与二次校验）

- Flutter 桌面支持与构建：<https://docs.flutter.dev/platform-integration/desktop>
- Flutter Linux 构建与 bundle 分发：<https://docs.flutter.dev/platform-integration/linux/building>
- Flutter Windows 构建及安装包分发：<https://docs.flutter.dev/platform-integration/windows/building>
- Flutter FFI 集成：<https://docs.flutter.dev/platform-integration/bind-native-code>
- Go `-buildmode=c-shared` 官方说明：<https://pkg.go.dev/cmd/go#hdr-Build_modes>

> 本设计以目标架构、边界契约、UI 与验收为重点，**不包含新 Go 业务的实现方案**。真实后端函数和用户最新工程以源码审计结果为准。
