# logsTool 设计系统

> **版本：1.0｜状态：已确认定稿｜日期：2026-11-06**
> 适用范围：`desktop/` 的 Wails + React / TypeScript + Tailwind CSS 桌面界面，Windows 优先，macOS 后续支持。
> 本版本依据 UI UX Pro Max 生成基线、当前源码审计及用户确认的取舍制定。规范已定稿；用户随后授权修改代码，D1–D4 已落实到源码。浏览器启动被沙箱阻止，尚未完成渲染、交互及实机验收。

## 1. 使用与来源

新建或修改页面时，先读本文件，再查 `design-system/logstool/pages/[page-name].md`。页面覆盖文件仅覆盖其明确声明的差异；没有覆盖文件时使用本规范。当前未创建页面覆盖文件。

已确认的紧凑设备页、配置页变体直接在本文件定义。后续新增例外需记录用途及影响，不将偶然的局部样式自动提升为全局规范。

实现入口与证据：

- [reference.css](../../desktop/frontend/src/reference.css)：双主题语义色、字体和圆角 token。
- [style.css](../../desktop/frontend/src/style.css)：组件及紧凑页样式。
- [App.tsx](../../desktop/frontend/src/App.tsx)：页面、主题切换、交互和动效。
- [icons.tsx](../../desktop/frontend/src/icons.tsx)：内联 SVG 图标体系。
- [main.go](../../desktop/main.go)：桌面窗口尺寸。
- [CODE_ALIGNMENT.md](CODE_ALIGNMENT.md)：生成器与代码差异、确认记录和验证边界。该报告是审计记录，不覆盖本规范。

样式入口先加载 reference.css，再加载 style.css；判断已有组件需检查完整级联。旧 Flutter 入口、参考截图和参考 CSS 中未使用的规则不代表当前产品实现。

## 2. 产品定位与风格

面向开发与运维人员的专业桌面远程运维工作台，以日志采集、设备连接、配置编辑和任务监控为核心。

风格：现代简约、操作导向、紧凑而清晰；分组侧栏、卡片分区、细边框、轻阴影、圆角控件、胶囊标签、线性图标、明暗主题与克制动效。

保留已实现的青色双主题和系统字体。页面按任务工作流组织，突出上下文、输入、操作与真实反馈；普通内容容器保持静态。不可用功能保持明确的禁用状态与原因，成功状态必须来自真实结果。

## 3. 颜色与主题

使用现有语义 token，不引入与 `--accent` 或 Tailwind `--color-accent` 冲突的平行主色体系。Tailwind 色名映射现有变量，组件按用途取色。

| 用途 | 语义 token | 浅色 | 深色 |
|---|---|---|---|
| 页面背景 | `--bg` | `#faf9f6` | `#13191c` |
| 凹陷背景／搜索轨道 | `--bg-sunk` | `#f3f3ef` | `#182024` |
| 弱背景 | `--bg-muted` | `#e9ede9` | `#202a2f` |
| 主表面 | `--surface` | `#ffffff` | `#1a2226` |
| 次表面 | `--surface-2` | `#fdfdfb` | `#1d272b` |
| 抬升表面 | `--raised` | `#ffffff` | `#202a2f` |
| 侧栏 | `--sidebar` | `#fdfdfb` | `#161e21` |
| 表头背景 | `--daybar` | `#f0f2ee` | `#182024` |
| 主文字 | `--ink` | `#202a30` | `#e7eceb` |
| 次主文字 | `--ink-2` | `#303c42` | `#d2dada` |
| 次文字 | `--ink-3` | `#59656b` | `#a5b0b3` |
| 辅助文字 | `--ink-4` | `#657176` | `#89979d` |
| 默认边界 | `--line` | `#dfe4e1` | `rgba(255, 255, 255, 0.08)` |
| 强调边界 | `--line-strong` | `#d1d9d5` | `rgba(255, 255, 255, 0.12)` |
| 弱分隔线 | `--line-soft` | `#e9ede9` | `rgba(255, 255, 255, 0.06)` |
| 强调／主操作 | `--accent` | `#176b75` | `#12ccd8` |
| 强调 hover | `--accent-ink` | `#145f68` | `#2ce2e8` |
| 强调弱背景 | `--accent-soft` | `rgba(23, 107, 117, 0.08)` | `rgba(18, 204, 216, 0.12)` |
| 强调更弱背景 | `--accent-softer` | `rgba(23, 107, 117, 0.05)` | `rgba(18, 204, 216, 0.06)` |
| 强调前景 | `--accent-contrast` | `#ffffff` | `#000000` |
| 说明 | `--note` | `#526f72` | `#8fb8a8` |
| 危险文字 | `--hot` | `#b3402a` | `#d86a52` |
| 危险弱背景 | `--hot-soft` | `rgba(179, 64, 42, 0.08)` | `rgba(216, 106, 82, 0.12)` |
| 警告色 | `--amber` | `#b8873a` | `#d3b26a` |
| 警告文字 | `--amber-ink` | `#7c5a24` | `#d3b26a` |
| 警告弱背景 | `--amber-soft` | `rgba(184, 135, 58, 0.1)` | `rgba(211, 178, 106, 0.12)` |
| 成功色 | `--ok` | `#2f7d5c` | `#5fc79a` |
| 成功文字 | `--ok-ink` | `#2a6e51` | `#7fd1ad` |
| 成功弱背景 | `--ok-soft` | `rgba(47, 125, 92, 0.1)` | `rgba(95, 199, 154, 0.12)` |

`--well`、代码高亮、selection 及其他已有语义色继续使用 reference.css 对应主题值；不要为单页随意重配。

- 主题支持浅色、深色、跟随系统，通过根元素 `data-theme` 切换。每个新增状态都需检查两种主题。
- 主操作用 `--accent` 与 `--accent-contrast` 配对；hover 用 `--accent-ink`。危险动作使用 hot 体系，不挪用主操作色。
- 状态通过文本／图标／语义同时表达，颜色不能承担唯一信息。
- 普通文字对实际背景至少 4.5:1；大字及必要非文字控件边界／状态按相应 3:1 要求验证。装饰性分隔线不自动等同于控件边界。
- alpha 背景、透明边框、hover 和弹层按最终合成结果检查，不能仅凭 token 值宣称合格。禁用态需明确辨识且无动作，不以降低透明度代替 disabled 语义。
- 允许保留当前局部例外：dialog 遮罩通常 `#0006`，早期 password-dialog 为 `#0007`；滚动条使用 style.css 的 `--scrollbar-thumb`／hover 双主题变量。未要求本次新增遮罩 token；以后复用时优先抽取语义变量。

## 4. 字体与文字层级

使用本地系统字体，不引入外链字体或新字体依赖。统一后的正文／标题字体入口采用现有 `--font-sans`，等宽内容采用 `--font-mono`；对应现有字体栈：

```css
--font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif;
--font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace;
```

body 现使用 `--font-sans`，品牌标记、代码与执行日志使用 `--font-mono`；已统一字体入口（D1）。

100% 显示比例下的视觉基准：

| 用途 | 字号 | 补充 |
|---|---|---|
| 基础正文／默认控件 | 14px | 正文默认行高 1.5 |
| 页面标题 h1 | 28px | 字距 -0.7px |
| 面板标题 h2 | 15px | 对话框标题变体 17px |
| 小标题 h3 | 13px | 配置组标题变体 12px |
| 指标数值 | 30px | 字重 600 |
| 表格／字段标签／日志代码 | 12px | 日志控制台行高 1.8 |
| 辅助说明 | 11px | 部分页脚 10px，需实机验证可读性 |

这些 px 是基准视觉尺寸，不要求文本永远固定像素。用户字号设置作用于正文、标题及控件；现通过 `--type-*` rem 字号配合 90%–125% 根字号实现，输入控件随行高增高、导航项采用最小高度并可换行。设置受控并持久化，非法值回退至 100%，超范围值限制在可用范围。实际布局可用性仍须完成浏览器验证。

根字号默认 14px，因此 `1rem = 14px`；不可把 16px 与 1rem 写成等价值。后续采用 rem 或统一缩放机制时，按基准尺寸换算并验证，不单独修改根字号后声称完成缩放。

## 5. 间距、圆角与阴影

### 间距

基础间距档位为 4、8、12、16、20、24、28、32px，分别对应 style.css 的 `--space-1` 至 `--space-8`。用途优先于数字整齐，已替换对应的 margin、padding、gap 字面值（D2）。

- 默认主区 padding：24px 28px 32px；toolbar 横向 28px。
- 默认面板 padding 与下间距：20px；工作台卡片 gap 20px，指标 gap 16px。
- 设备／配置紧凑页：主区 16px 28px，面板 16px，标题分隔及操作区常用 12px。
- 保留按钮 7px 13px、输入 9px 12px、紧凑输入 6px 10px、表单 gap 18px、字段 gap 7px，分别通过 `--control-padding`、`--input-padding`、`--input-padding-compact`、`--form-gap`、`--field-gap` 复用；其他局部补偿保持原值，不无差别取整。

### 圆角

复用现有 token：mark 5px、control 8px、tile 10px、card 12px、panel 14px、sheet 16px。胶囊使用 999px。

按当前组件形态映射：普通按钮／输入 8px，列表 hover 区 10px，`.panel`／常用 dialog／toast 12px。`.panel` 类名不等于必须使用 14px 的 `--radius-panel`；应使用匹配实际形态的 `--radius-card`。已有组件已按 D2 引用对应圆角 token，胶囊使用 `--radius-pill`，直角保持 0；数值保持基准不变。

### 阴影

| Token | 浅色 | 深色 |
|---|---|---|
| `--shadow-card` | `0 1px 2px rgba(32, 42, 48, 0.025)` | `none` |
| `--shadow-card-hover` | `0 3px 12px rgba(32, 42, 48, 0.055)` | `none` |
| `--shadow-soft` | `0 4px 12px rgba(28, 39, 51, 0.06)` | `0 6px 18px rgba(0, 0, 0, 0.35)` |
| `--shadow-thumb` | `0 1px 2px rgba(28, 39, 51, 0.1), 0 1px 1px rgba(28, 39, 51, 0.04)` | `0 1px 2px rgba(0, 0, 0, 0.45)` |
| `--shadow-pop` | `0 12px 32px rgba(28, 39, 51, 0.12)` | `0 16px 40px rgba(0, 0, 0, 0.45)` |

普通卡片使用 card，滑块使用 thumb，弹层和 toast 使用 pop；深色普通卡片无投影。hover 阴影仅用于实际交互元素，静态面板不增加悬浮位移或点击暗示。

## 6. 桌面布局与组件

### 窗口和导航

- 默认窗口 1440×900，最小 1024×680；侧栏展开 204px，折叠 64px，toolbar 高 54px。
- 导航按概览／工作空间／资源／系统分组，当前页面有明确选中态与 `aria-current`。
- 工作台保留四指标与双栏面板；通用内容区滚动，设备／配置页外层固定、列内独立滚动。
- 当前内容布局在 1150px 及以下切换部分列宽或收起辅助列。reference.css 中其他断点不自动视为页面已实现的响应规则。
- 保留底部可折叠执行日志；表格允许容器内横向滚动，不能遮挡关键操作和键盘焦点。

### 按钮与输入

- 复用现有 `button`、`.primary`、`.danger`，不新增一套生成器按钮类。普通按钮背景 surface、1px line 边框、8px 圆角、7px 13px padding；hover 用 bg-sunk。
- primary 使用 accent/contrast，danger 使用危险文字；禁用采用原生 disabled。按控件语义选择指针，静态面板不显示 pointer。
- 输入框使用 surface、1px line-strong、8px 圆角、9px 12px padding，继承基础字体；设备页紧凑输入为 6px 10px。
- 可见键盘焦点使用 2px accent outline，offset 3px；不通过移除 outline 让焦点消失。字段须具备可访问名称，错误关联到对应输入。

### 面板、列表与表格

- `.panel` 为 surface 背景、1px line、12px 圆角、card 阴影；默认 padding 20px，设备／配置页 16px。
- 普通面板是静态内容容器，不能统一套用点击 cursor、hover 位移或强阴影。
- 表格 12px，表头 daybar，单元格默认 padding 13px 12px，行分隔 line-soft，hover accent-softer；保留清晰表头和容器内滚动。
- Tabs、chips、badge、主题切换为胶囊；选中使用 accent-soft 或 surface 滑块，语义选中态与视觉同步。

### 弹层、反馈与日志

- 复用原生 dialog 和现有 AppDialog。常用 `.app-dialog` 为 surface 背景、1px line、12px 圆角、24px padding、pop 阴影，默认最大 460px，编辑变体最大 720px，受窗口宽高限制且可滚动。
- `.app-dialog.password-dialog` 最终为 12px／24px；独立旧 `.modal` 的 16px 圆角只作为已有变体保留，不提升为统一 dialog 规则。采用最终 CSS 级联结果，不引入统一白底或 backdrop blur。
- dialog 具备名称、描述和键盘操作；打开后管理焦点，关闭后恢复焦点，破坏性操作保留明确确认。
- toast 顶部居中、不挤压正文，surface 背景、12px 圆角、10px 16px padding、pop 阴影；状态反馈采用对应可访问语义。
- 执行日志为等宽文字，展开内容区约 200px 高并内部滚动；任务状态与日志展示真实业务事件。

## 7. 图标与动效

图标沿用 icons.tsx 内联 SVG，不要求新增图标库。基础 viewBox 为 24×24、strokeWidth 1.7、currentColor、圆角端点／连接；默认 18px。已有导航 17px、主题 15px、搜索 16px、空态 25px 等按用途保留。新图标优先采用相应用途尺寸，避免同层级随意混用。

装饰图标隐藏于辅助技术；独立图标按钮必须有可访问名称。工具栏菜单已改用现有 IconMenu SVG，并提供可访问名称及展开状态（D3）。

- 普通按钮背景／文字过渡 150ms；Tabs 滑块 220ms；主题 View Transition 180ms。复用现有技术，不新增动画依赖。
- 只有有助于识别状态变化的交互才使用动效。hover 保持布局稳定，不给静态面板添加上浮效果。
- `prefers-reduced-motion` 同时覆盖 CSS、View Transition 和 Motion 的 JS 动画；减少动态时直接呈现可用终态。已通过实时媒体查询订阅与 MotionConfig 处理运行中偏好变化；减少动态时 Tabs 使用静态滑块、日志内容直接显示／移除，不进入布局及高度动画（D4）。

## 8. 代码对齐状态

用户已授权本次修改。以下为源码实施状态；勾选不代表浏览器和 Windows 实机验收通过。

- [x] **D1 字体与缩放**：统一字体入口，全部组件文字字号使用 rem token，受控字号设置具备持久化与范围校验；导航可随文本增高和换行。
- [x] **D2 间距与圆角**：基础间距和重复控件尺寸已抽取 token，圆角统一引用现有 token，保留必要局部值和紧凑密度。
- [x] **D3 图标**：工具栏使用现有 IconMenu SVG，具备名称与 aria-expanded，保留折叠交互。
- [x] **D4 减少动态**：实时监听系统偏好，减少动态时使用静态 Tabs 与日志分支；普通模式保留现有动效。

现有 tests/browser.mjs 已补充字号缩放／持久化／非法值、双主题及窗口断点、保存入口可达、SVG 菜单和运行中减少动态切换断言。脚本语法检查通过；Chromium 因沙箱 `shutdown: Operation not permitted` 无法启动，新增浏览器断言尚未执行。

## 9. 实施后的验收要求

下面是 UI 实施后的验收要求；当前浏览器启动受阻，这些项目尚未完成，不勾选为通过：

- [ ] 浅色／深色／跟随系统均可用，文字及实际控件状态对比度符合第 3 节。
- [ ] 1024×680、1440×900、更宽桌面及 1150px 断点前后内容不被遮挡；内层滚动、表格和底部日志可操作。
- [ ] Tab 导航、可见焦点、控件名称、对话框焦点管理及关闭恢复可用。
- [ ] 用户字号设置实际生效，中文、长路径、错误消息及表格文本仍可读，关键操作不丢失。
- [ ] 减少动态偏好覆盖 CSS 和 JS 动画，静态终态内容完整。
- [ ] 未接入功能明确说明原因，运行／完成／失败状态源于真实后端结果。
- [ ] Windows 原生窗口实机验收；macOS 在支持阶段补齐独立平台验证。

## 10. 决策与验证记录

2026-11-06 用户确认：接受 C1–C10 的规范适配，保留现有产品颜色、字体、密度和组件形态；D1–D4 初始列为后续代码对齐，用户随后授权实施且现已落实到源码；修正 G1 生成模板内部矛盾。已移除不适用的营销布局、蓝橙色模板、外链字体要求及错误按钮示例，正式规则以本文件为准。

已完成静态源码核对及部分不透明色对计算，证据见 CODE_ALIGNMENT.md。本次前端协议测试、TypeScript 检查、Vite 生产构建、浏览器脚本语法及基准样式 token 等价检查通过。浏览器启动因沙箱限制失败，未做渲染、Windows 原生窗口验收或完整无障碍测试。未修改 Go 业务、依赖、用户 YAML 或密钥；未执行真实 SSH、日志采集或发布。
