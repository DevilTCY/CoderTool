# logsTool 全局 UI 风格一致性审计

日期：2026-11-06。交付范围：审计报告；未修改产品代码或设计规范。

## 1. 基准、范围与评分口径

- 主基准：[design-system/logstool/MASTER.md](../design-system/logstool/MASTER.md)。用户所写 `design-system/MASTER.md` 的实际项目路径为此文件。
- 在当前项目中未找到 `Design.md`（包括大小写变体）。`DESIGN_SPEC.md` 是旧架构文档，不能擅自替代。因而本报告尚未完成与第二份指定基准的交叉核对。
- 运行入口：[main.tsx:4](../desktop/frontend/src/main.tsx:4)，依次加载 `reference.css`、`style.css`；页面与应用弹层均来自 `App.tsx`。按最终级联审计。
- 覆盖当前 Wails 桌面应用全部 10 个页面、14 个模态使用场景、3 个非模态浮层、4 个原生对话框入口。不把 Flutter、archive、未使用参考 CSS 算作当前页面。
- 本地技能中未查到名为“DesignSystem Mode 2”的独立评分定义；采用用户明确列出的 10 个维度，不声称套用了未提供的额外标准。
- 评分均为 **0–10 分的源码暂评分**：9 表示源码与基准基本对齐；8 表示结构基本合理、仍需渲染验证；6–7 表示存在下文证据所示的问题或交互保证缺口；未给未经实测的项目 10 分。分数用于安排复核与修复，不代表视觉或无障碍验收通过。
- Playwright 浏览器启动探测失败：`Executable doesn't exist ... chromium_headless_shell-1228/.../chrome-headless-shell`。未安装依赖、未运行真实 SSH、采集、发布或配置写入。未取得本次截图、实测布局或 Windows 原生对话框证据。视觉层级、信息密度、焦点闭环及背景滚动仍需渲染复核。
- 系统原生对话框无法从 Go 调用参数推导出字体、颜色、间距、动画等实际表现，逐维列为“待验”，不伪造数字，也不按偏离 CSS Token 扣分。此项是本次审计的明确未完成边界。

**所有评分向量顺序固定：色彩一致性 / 排版层级 / 间距节奏 / 组件一致性 / 响应式 / 深色模式 / 动画 / 无障碍 / 信息密度 / 细节打磨。**

问题来源标记：

- **T：Token 使用偏离**，包含语义色和组件变体误用。
- **I：单页或组件内部问题**，包含层级、密度、内容与选中态、交互及无障碍。
- **S：设计系统约束冲突**，实现使用了规定 Token，但 Token 的实际表现不满足 MASTER 的另一项约束。不能把这类问题误报成页面随意写色值。
- **V：运行验证缺口**，不是已复现缺陷，不据此断言具体遮挡、滚动穿透或焦点逃逸。

每项低于 8 分均映射到本报告第 4 节的证据、file:line 和修复建议；共用问题集中说明，避免同一处源码重复报错。

## 2. 页面类别：逐页评分

以下包含共用外壳。G2 的搜索浮层问题影响全部页面，因此各页面无障碍分包含这个共用入口；页面分数不能再与浮层分数相加计算总分。

### P01 工作台 `/dashboard`

入口：[App.tsx:322](../desktop/frontend/src/App.tsx:322)。

评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 7 / 7**。

- 无障碍 7：G2，搜索入口没有完整的展开、关联和键盘关闭机制，来源 I。
- 信息密度 7：P-DASH，标为“最近任务”却传入整个会话任务列表，来源 I；不是四指标或双栏布局偏离 Token。
- 细节打磨 7：共享任务表的完整 ID 缺少查看入口，见 P-TASK（I）。

### P02 日志采集 `/collect`

入口：[App.tsx:502](../desktop/frontend/src/App.tsx:502)。

评分：**9 / 8 / 9 / 9 / 8 / 8 / 9 / 7 / 8 / 8**。

- 无障碍 7：G1、G2。日期、目录等启用输入框边界不足，另有共用搜索问题；来源 S、I。
- 三列表单在 1150px 以下改两列、路径跨列的规则存在。没有把“不是手机单列”当作桌面产品缺陷。

### P03 文件同步 `/sync`

入口：[App.tsx:1188](../desktop/frontend/src/App.tsx:1188)。

评分：**9 / 8 / 8 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。

- 无障碍 7：G1、G2，来源 S、I。
- 同步未接入、只读扫描及 disabled 主操作有明确说明，不因未实现业务而扣 UI 一致性分。长路径队列的实际列宽仍待渲染验证。

### P04 编译与发布 `/build`

入口：[App.tsx:1092](../desktop/frontend/src/App.tsx:1092)。

评分：**9 / 7 / 9 / 6 / 8 / 8 / 9 / 7 / 7 / 7**。

- 排版层级 7、组件一致性 6、信息密度 7、细节打磨 7：P-BUILD。四段步骤的选中态与展示内容脱节，来源 I。
- 无障碍 7：G1、G2，以及步骤状态无法表达真实内容切换，来源 S、I。
- 不建议改造业务流程；先确定现有导航应控制哪些已有内容，再按对应关系显示或定位。

### P05 DHCP 报文模拟 `/dhcp`

入口：[App.tsx:1166](../desktop/frontend/src/App.tsx:1166)。

评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。

- 无障碍 7：G1、G2，来源 S、I。字段来源和字段值已有独立 `aria-label`，不误报成全部无名称。
- 现有协议、直连/中继切换确实影响字段内容；没有套用编译页的“只换选中态”问题。禁用预览、发送及未接入说明符合当前基准。

### P06 设备管理 `/devices`

入口：[App.tsx:974](../desktop/frontend/src/App.tsx:974)。

评分：**9 / 8 / 9 / 7 / 8 / 8 / 9 / 6 / 8 / 7**。

- 组件一致性 7、无障碍 6、细节打磨 7：P-DEVICE、F-MENU。列表选中仅有视觉 class，右键菜单没有完整键盘操作，来源 I。
- 无障碍还包含 G1、G2，来源 S、I。
- 紧凑面板、横向字段标签、列内滚动是 MASTER 已接受变体，不将其作为全局间距漂移。`.device-form` 的均匀分布在低窗口、大字号及日志展开状态下仍待验证。

### P07 任务中心 `/tasks`

入口：[App.tsx:339](../desktop/frontend/src/App.tsx:339)，共享 [TaskTable:449](../desktop/frontend/src/App.tsx:449)。

评分：**9 / 8 / 9 / 9 / 8 / 8 / 9 / 7 / 8 / 7**。

- 无障碍 7：G2，来源 I。
- 细节打磨 7：P-TASK，任务 ID 截断后没有完整值入口，来源 I。
- “本次会话任务”显示全量会话任务与标题一致，不复用工作台“最近任务”的密度扣分。

### P08 配置管理 `/configs`

入口：[App.tsx:705](../desktop/frontend/src/App.tsx:705)。

评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 7 / 8**。

- 无障碍 7：G1、G2，来源 S、I。配置列表按钮已有 `aria-pressed`，分组已有 `aria-expanded`，滚动区已有名称，不误报缺失。
- 信息密度 7：P-CONFIG，多发布文件缺乏各自的清晰分界，来源 I。
- 列内滚动、紧凑 padding 和固定底部保存区符合 MASTER；不建议回退普通页面大间距。

### P09 系统设置 `/settings`

入口：[App.tsx:343](../desktop/frontend/src/App.tsx:343)。

评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。

- 无障碍 7：G2、P-THEME。主题 radio 组缺少方向键与 roving tabindex，来源 I。
- 字号使用 90%–125% 受控状态、持久化和 rem Token，源码对齐；本次没有实际验证缩放后的可用性。

### P10 远端目录 `/files`

入口：[App.tsx:342](../desktop/frontend/src/App.tsx:342)。虽不在侧栏显示，仍可由搜索或 hash 路径到达，纳入审计。

评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。

- 无障碍 7：G2，来源 I。
- 未接入空态及上传、删除禁用符合基准。不能为了提高“信息密度”而伪造远端内容。

## 3. 弹出页面与弹窗类别：逐入口评分

### 3.1 应用模态框：14 个使用场景

共用 AppDialog 实现位于 [App.tsx:140](../desktop/frontend/src/App.tsx:140)，样式位于 [style.css:85](../desktop/frontend/src/style.css:85)。下列分数按每个入口分别列出；源码上共用不等于忽略使用场景差异。

1. **M01 保存配置修改？** — 切换配置、离开配置页、取消新建等触发；[App.tsx:626](../desktop/frontend/src/App.tsx:626)。评分：**9 / 9 / 9 / 9 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。
2. **M02 删除配置？** — 配置详情“删除配置”；[App.tsx:697](../desktop/frontend/src/App.tsx:697)。评分：**9 / 9 / 9 / 9 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。已有 danger 删除按钮和明确不可撤销说明。
3. **M03 切换配置类型？** — 新建配置时切换类型且内容已改；[App.tsx:741](../desktop/frontend/src/App.tsx:741)。评分：**9 / 9 / 9 / 9 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。
4. **M04 删除节点？** — 配置详情“删除节点”；[App.tsx:810](../desktop/frontend/src/App.tsx:810)。评分：**9 / 9 / 9 / 9 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。已有 danger 变体及保存后生效说明。
5. **M05 删除设备确认** — 设备页“删除设备”；[App.tsx:986](../desktop/frontend/src/App.tsx:986)，实际生成按钮在 [App.tsx:315](../desktop/frontend/src/App.tsx:315)。评分：**7 / 8 / 9 / 7 / 8 / 8 / 9 / 7 / 8 / 7**。低分：色彩 7、组件 7、细节 7 → M-DANGER（T、I）；无障碍 7 → M-LOCK（V）。
6. **M06 信任设备指纹确认** — 安装公钥时设备未受信任；[App.tsx:1009](../desktop/frontend/src/App.tsx:1009)。评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。长指纹由共用段落 `overflow-wrap:anywhere` 承接，不误报无换行。
7. **M07 开始编译发布确认** — “开始编译发布”；[App.tsx:1114](../desktop/frontend/src/App.tsx:1114)。评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。不是删除操作，不机械要求使用 danger。
8. **M08 删除编译/发布角色配置确认** — 编辑模态框内“删除”；[App.tsx:1128](../desktop/frontend/src/App.tsx:1128)。评分：**7 / 8 / 9 / 7 / 8 / 8 / 9 / 7 / 8 / 7**。低分：色彩 7、组件 7、细节 7 → M-DANGER（T、I）；无障碍 7 → M-LOCK、M-NEST（V）。
9. **M09 操作失败** — 全局异步错误汇总；[App.tsx:358](../desktop/frontend/src/App.tsx:358)。评分：**9 / 8 / 9 / 8 / 8 / 8 / 9 / 6 / 8 / 7**。低分：无障碍 6、细节 7 → M-ESC（I），另有 M-LOCK、M-NEST（V）。
10. **M10 页面启动失败** — React 错误边界；[main.tsx:12](../desktop/frontend/src/main.tsx:12)。评分：**9 / 8 / 9 / 8 / 8 / 8 / 8 / 7 / 8 / 8**。低分：无障碍 7 → M-LOCK（V）。Esc 同样被阻止；启动错误没有可返回的完整页面，不能直接套用普通错误的关闭策略，应保留明确的重新加载恢复入口。错误边界在 MotionConfig 外，但弹窗本身未增加 JS 动画。
11. **M11 新建/编辑合并编译与发布配置** — 编译页“新建配置”或编辑 `.build.yaml`；[App.tsx:1091](../desktop/frontend/src/App.tsx:1091)、[App.tsx:1121](../desktop/frontend/src/App.tsx:1121)。评分：**7 / 8 / 9 / 7 / 8 / 7 / 9 / 6 / 8 / 7**。低分：色彩 7、深色 7 → M-JSON（T）；组件 7、无障碍 6、细节 7 → M-NAME（I），无障碍还包括 G1、M-LOCK、M-NEST（S、V）。
12. **M12 编辑编译配置** — 编译页编辑 `.builder.yaml`；[App.tsx:1092](../desktop/frontend/src/App.tsx:1092)。评分：**7 / 8 / 9 / 7 / 8 / 7 / 9 / 6 / 8 / 7**。低分与 M11 相同：M-JSON、M-NAME、G1、M-LOCK、M-NEST。
13. **M13 编辑发布配置** — 发布目标行“编辑”；[App.tsx:1101](../desktop/frontend/src/App.tsx:1101)。评分：**7 / 8 / 9 / 7 / 8 / 7 / 9 / 6 / 8 / 7**。低分与 M11 相同：M-JSON、M-NAME、G1、M-LOCK、M-NEST。
14. **M14 安装 SSH 公钥密码框** — 安装公钥流程；[App.tsx:381](../desktop/frontend/src/App.tsx:381)、[App.tsx:1015](../desktop/frontend/src/App.tsx:1015)。评分：**9 / 9 / 8 / 8 / 8 / 8 / 9 / 7 / 8 / 8**。低分：无障碍 7 → M-PASSWORD、G1、M-LOCK（I、S、V）。

### 3.2 非模态浮层：3 个，单列而不冒充模态框

1. **F01 全局搜索结果** — 任一页面工具栏输入搜索；[App.tsx:315](../desktop/frontend/src/App.tsx:315)。评分：**9 / 8 / 9 / 7 / 7 / 8 / 9 / 6 / 7 / 7**。低分：组件 7、无障碍 6、细节 7 → G2；响应式 7、密度 7 → F-SEARCH（I）。
2. **F02 设备右键菜单** — 设备行、未分组区域、设备分组右键；[App.tsx:973](../desktop/frontend/src/App.tsx:973)、[App.tsx:979](../desktop/frontend/src/App.tsx:979)。评分：**9 / 8 / 8 / 7 / 7 / 8 / 9 / 5 / 8 / 7**。低分：组件 7、无障碍 5、细节 7 → F-MENU；响应式 7 → F-MENU-SIZE（I）。
3. **F03 全局 toast** — 配置更新、连接完成、任务启动等；[App.tsx:358](../desktop/frontend/src/App.tsx:358)。评分：**9 / 8 / 9 / 9 / 8 / 8 / 9 / 8 / 8 / 8**。无低于 8 分项。已有 `role="status"`、关闭按钮名称和不挤正文布局。自动消失的实际阅读体验待验证，未因存在 5 秒计时就直接判定违规。

### 3.3 原生系统对话框：4 个，保留实机审计缺口

下列每个入口的十维结果均为：**待验 / 待验 / 待验 / 待验 / 待验 / 待验 / 待验 / 待验 / 待验 / 待验**。不计入应用模态分，也不把它们的系统样式视作擅自引入新色值或字体。

- **N01 本地目录选择**：采集页或同步页“浏览”；前端 [App.tsx:468](../desktop/frontend/src/App.tsx:468)，宿主 [main.go:123](../desktop/main.go:123)。使用 `OpenDirectoryDialog`。
- **N02 导入 YAML 文件选择**：配置页“导入 YAML”；[App.tsx:730](../desktop/frontend/src/App.tsx:730)、[main.go:126](../desktop/main.go:126)。已限定 `*.yaml;*.yml` 文件过滤器。
- **N03 关闭窗口：配置尚未保存**：[main.go:137](../desktop/main.go:137)。默认、取消均为“继续编辑”。
- **N04 关闭窗口：任务仍在进行**：[main.go:140](../desktop/main.go:140)。默认、取消均为“继续运行”。

需 Windows 实机检查每个入口的明暗外观、中文/长路径布局、高 DPI、键盘焦点、Esc、取消与父窗口恢复。N03/N04 是窗口生命周期确认，不是浏览器 `alert/confirm` 误用。是否将它们改为应用内风格属于产品规范决策，不能从 MASTER 推导出必须改写。

## 4. 低分项：证据与具体建议

### G1 — 启用输入框轮廓对比度不足（P1，S）

- 位置：[style.css:30](../desktop/frontend/src/style.css:30)，`input,select,textarea` 使用 `--surface` 与 `--line-strong`；[reference.css:108](../desktop/frontend/src/reference.css:108)、[reference.css:166](../desktop/frontend/src/reference.css:166)。
- 契约：[MASTER.md:73](../design-system/logstool/MASTER.md:73) 必要非文字边界 3:1，而 [MASTER.md:147](../design-system/logstool/MASTER.md:147) 又指定当前输入框 Token。
- 证据：输入与周围面板都是 surface，非聚焦空输入框依赖边框呈现轮廓。浅色 `--line-strong` 对 surface 约 **1.44:1**；深色按白色 12% 与 surface 最终合成，约 **1.45:1**。这是局部不透明/alpha 边框计算，不是整站对比度扫描。
- 建议：先针对必要控件边界确认现有语义 Token 的适用方案，保留装饰分隔线现状。不能直接全局加深 `--line-strong`，也不能自行把文字 Token 重新解释为边界 Token。若 MASTER 的现有用途映射不能表达合规方案，**修复前询问用户是否新增或调整边界 Token**。禁止临时硬编码新色值。
- 影响：采集、同步、编译、DHCP、设备、配置页与角色编辑、密码框。全部使用者共用一项根因，不重复计算缺陷数。

### G2 — 全局搜索缺少展开关联与键盘关闭机制（P1，I）

- 位置：[App.tsx:315](../desktop/frontend/src/App.tsx:315)。当前 input 只有名称、值与 onChange；浮层没有关联 id、展开状态或关闭处理；没有 Escape/方向键管理。
- 建议：给搜索输入增加对应的展开与控制关联；若按 combobox 实现，补齐匹配的选项语义、活动项和键盘导航。选择一种完整模式，不只加角色。支持 Esc 关闭、明确的焦点返回与无结果反馈；不新增色值、字体或间距。
- 范围：所有页面的共用外壳、F01。搜索结果包含导航按钮和节点信息，具体辅助技术模式需在实施前根据现有操作确定。

### P-DASH — “最近任务”与全量会话列表不一致（P2，I）

- 位置：[App.tsx:322](../desktop/frontend/src/App.tsx:322)、[App.tsx:449](../desktop/frontend/src/App.tsx:449)。工作台与任务中心传入同一完整 `tasks`，TaskTable 全量倒序渲染。
- 建议：工作台输出有明确范围的近期摘要，把全量查看保留给现有“全部任务”；复用 TaskTable 的样式。摘要数量是内容策略，不新增布局 Token。当前证据确认没有摘要限制，未声称已经出现某个像素高度的拥挤。

### P-BUILD — 步骤选中状态与内容展示脱节（P1，I）

- 位置：[App.tsx:1038](../desktop/frontend/src/App.tsx:1038)、[App.tsx:1092](../desktop/frontend/src/App.tsx:1092)。`step` 仅传给 Tabs，下面编译配置、文件、发布目标、执行计划没有根据 step 分支展示或定位。
- 建议：若保留“步骤”视觉，令选中项控制对应已有区块的显示或键盘可达定位，并让语义状态与当前内容一致。现有内容不变，只修正导航与展示关系；在此之前不添加新的页面容器和 spacing。密度分反映缺少分段这一源码事实，实际拥挤程度仍待渲染核对。

### P-DEVICE — 设备列表缺少可读的选中状态（P2，I）

- 位置：[App.tsx:973](../desktop/frontend/src/App.tsx:973)。设备行仅切换 `className="selected"`，没有 `aria-pressed` 或匹配模式下的选中语义。
- 对照：[App.tsx:719](../desktop/frontend/src/App.tsx:719) 配置文件按钮已有 `aria-pressed`。
- 建议：复用配置列表现有的可访问选中表达；保留设备列表外观及紧凑 Token。右键菜单另见 F-MENU，不把两个根因混为一项。

### P-TASK — 截断任务 ID 没有完整值入口（P2，I）

- 位置：[App.tsx:449](../desktop/frontend/src/App.tsx:449)，只显示 `t.id.slice(0,12)`，无完整值说明或详情入口。
- 建议：保留表格紧凑展示，同时提供键盘、辅助技术可达的完整 ID/复制入口；不能只依赖鼠标 title。复用既有按钮和反馈样式。
- 同样影响工作台任务表，两处细节评分均包含此项；根因只记录一次。

### P-CONFIG — 多发布文件缺少同级分界（P2，I）

- 位置：[App.tsx:852](../desktop/frontend/src/App.tsx:852)。每个文件套 `.publish-file`，当前两份已加载 CSS 均无对应选择器；分隔只在外层发布节点的 `.log-editor`。
- 建议：为各发布文件复用已有 `.log-editor` 分隔和 `h3` 文字层级，保留现有 `--space-*`、`--line-soft`、`--type-small`，不引入新的 gap 或任意色值。
- 这是源码分组层级不足；不声称已测得用户无法区分条目。需在多个文件、多个节点数据下视觉确认。

### P-THEME — 主题 radio 组的键盘模式不完整（P2，I）

- 位置：[App.tsx:80](../desktop/frontend/src/App.tsx:80)。`radiogroup` 内使用三个 `button role="radio"`，未实现方向键和 roving tabindex。
- 建议：实现与 radio 语义一致的组内导航和单一 Tab 入口，保留现有 ThemeSwitch 外观、Token 和实时系统主题订阅。
- 影响侧栏和设置页两处 ThemeSwitch；共享问题只记一次。

### M-LOCK — 缺少显式背景滚动锁定保证（P1 复核项，V）

- 位置：[App.tsx:143](../desktop/frontend/src/App.tsx:143)、[App.tsx:368](../desktop/frontend/src/App.tsx:368)、[App.tsx:425](../desktop/frontend/src/App.tsx:425)。均调用 showModal，但未实现应用滚动容器锁定/恢复。
- 应用外壳 body 不是唯一滚动者：[style.css:30](../desktop/frontend/src/style.css:30) 的 `main`、日志 pre，以及设备/配置列滚动区都有独立滚动。仅锁 body 不能证明任务完成。
- 建议：先实测模态打开时 wheel、触控板、PageDown 是否能改变背景 main/内列/日志的 scrollTop；若能改变，采用支持嵌套计数与恢复的滚动锁，确保对话框内部仍可滚动。不引入新的视觉 Token。
- **未实测滚动穿透**。本项低分是缺少明确实现与运行证据的保守评分，不能写成“已确认所有弹窗滚动穿透”。

### M-DANGER — 删除确认复用了普通 primary 确认（P1，T、I）

- 位置：[App.tsx:315](../desktop/frontend/src/App.tsx:315)，反馈 confirm 固定标题“请确认操作”、按钮“确认”、`kind:'primary'`；删除入口 [App.tsx:986](../desktop/frontend/src/App.tsx:986)、[App.tsx:1128](../desktop/frontend/src/App.tsx:1128)。
- 契约：[MASTER.md:71](../design-system/logstool/MASTER.md:71)，危险动作使用 hot 体系。
- 建议：上述删除入口复用已有 AppDialog 的 danger action，按钮分别写“删除设备”“删除配置”，在正文明确对象。可参照现有 [App.tsx:697](../desktop/frontend/src/App.tsx:697)，不新增危险红色或按钮体系。
- 指纹信任与开始执行不是删除场景，不能因为使用同一 helper 就一律改 danger。

### M-ESC — 普通操作失败弹窗阻止 Esc 关闭（P1，I）

- 位置：[App.tsx:149](../desktop/frontend/src/App.tsx:149) `preventDefault()` 后仅在 `!options.error` 时结束；操作失败入口传 `error:true`，见 [App.tsx:358](../desktop/frontend/src/App.tsx:358)。
- 建议：将“错误语气”与“是否允许关闭”的行为配置分开。普通操作失败应让 Esc 等价于关闭按钮，保留明确重试入口和焦点恢复。启动错误独立定义恢复策略，不能令关闭后只剩空白页。

### M-NAME — 编辑模态可访问名称与可见标题不一致、缺少描述（P1，I）

- 位置：[App.tsx:373](../desktop/frontend/src/App.tsx:373)，固定 `aria-label="编辑角色配置"`；可见标题按角色变化，见 [App.tsx:1121](../desktop/frontend/src/App.tsx:1121)。未关联标题或描述。
- 契约：[MASTER.md:161](../design-system/logstool/MASTER.md:161) 要求名称、描述和焦点管理。
- 建议：关联当前可见 h2 的 id，增加简洁的已有任务说明并通过 `aria-describedby` 引用；说明使用现有段落样式，不新增字体或间距。
- Modal 没有 AppDialog 的显式 trigger 恢复代码，但原生 dialog 本身可能恢复焦点，不能仅因没有手写代码就判“焦点不恢复”。实际关闭、删除后触发按钮消失时的恢复另列 M-NEST 验证。

### M-JSON — JSON 内联错误被普通字段说明色覆盖（P1，T）

- 位置：[App.tsx:111](../desktop/frontend/src/App.tsx:111)，错误为 `span.danger`；[style.css:30](../desktop/frontend/src/style.css:30)，`.field>span { color:var(--ink-3) }` 的特异性高于 `.danger { color:var(--hot) }`。
- 结果：最终使用普通次文字色，浅色与深色都丢失错误语义色。不是 `--hot` Token 缺失。
- 建议：给已有字段错误状态一个能够覆盖普通 label span 的精确规则，引用现有 `--hot`；保留 `aria-invalid` 与 `aria-describedby`，不新增色值。

### M-NEST — 嵌套模态焦点与关闭恢复需运行复核（P1 复核项，V）

- 位置：[App.tsx:1128](../desktop/frontend/src/App.tsx:1128) 在编辑 dialog 内打开确认 dialog；JSON onBlur 错误会走全局错误队列，见 [App.tsx:103](../desktop/frontend/src/App.tsx:103)、[App.tsx:358](../desktop/frontend/src/App.tsx:358)。
- 建议：验证顶部 dialog 的 Tab/Shift+Tab、Esc、关闭确认后的焦点回到编辑按钮/输入，以及删除导致编辑层移除后的合理恢复。按实测决定是否需要对话框栈管理；不得直接断言“嵌套原生 dialog 必然不工作”。

### M-PASSWORD — 密码说明没有关联到对话框/输入（P2，I）

- 位置：[App.tsx:385](../desktop/frontend/src/App.tsx:385)、[App.tsx:396](../desktop/frontend/src/App.tsx:396)。有名称与 label，说明 p 无 id，也未被描述属性引用。
- 建议：将“仅用于本次连接，不保存”的现有说明关联为输入/对话框描述；沿用当前字体、间距、表面和颜色。保留密码清空行为。
- 打开时已有 `input.focus()`；关闭后未显式恢复触发元素，但需要实测原生恢复再决定是否补足，不能误报为已复现故障。

### F-SEARCH — 搜索结果无高度约束与内部滚动（P2，I）

- 位置：[style.css:30](../desktop/frontend/src/style.css:30) `.search-results` 仅固定 width/position；[App.tsx:315](../desktop/frontend/src/App.tsx:315) 全量输出匹配节点，没有结果摘要或边界。
- 建议：复用已有弹层的窗口相对高度约束与 `overflow:auto` 模式，控制结果数量或分组摘要，确保小窗口与大字号下选项仍可达。固定尺寸若无法从 MASTER 的已有模式复用，实施前询问是否补充 Token，不能随意写新 max-height。
- 目前证据是约束缺失，不声称某个实际节点数量已经溢出屏幕。

### F-MENU — 右键菜单没有完整键盘进入和操作方式（P1，I）

- 位置：[App.tsx:906](../desktop/frontend/src/App.tsx:906) 只监听全局 Escape/点击/resize 关闭；[App.tsx:979](../desktop/frontend/src/App.tsx:979) 有 menu/menuitem，却没有初始聚焦、方向键导航、关闭后焦点管理；容器级入口仅有 onContextMenu。
- 建议：提供可键盘触发的现有按钮入口或等效操作，打开后聚焦菜单项，补齐适合 menu 的方向键/Home/End/Esc 与焦点返回；保留 `--surface`、`--line`、`--radius-control`、`--shadow-pop`。
- 菜单不是模态，不要求 trap 或禁止背景滚动；正确目标是操作与焦点符合非模态菜单模式。

### F-MENU-SIZE — 右键菜单定位使用假定尺寸（P2，I）

- 位置：[App.tsx:973](../desktop/frontend/src/App.tsx:973)、[App.tsx:979](../desktop/frontend/src/App.tsx:979)，定位按窗口减 160/100；[style.css:38](../desktop/frontend/src/style.css:38) 只设 `min-width:150px`，无与定位一致的高度/最大边界约束。
- 建议：按菜单实际渲染尺寸和可视区域校正定位，字号变化后重算；使用已有窗口边界/滚动处理模式。无需新增字体、色值或 spacing。
- 这是定位对变长内容不稳健的源码证据，实际裁切需要 125% 字号和窗口边缘数据验证。

## 5. 弹窗专项：focus trap、Esc、背景滚动、alert/confirm

### AppDialog（M01–M10）

- **Focus trap**：使用原生 `dialog.showModal()`，由浏览器提供模态焦点边界和背景 inert。源码具备机制，不报告“缺少手写 trap”。Tab 循环与嵌套场景未实测。
- **初始/恢复焦点**：取消按钮有 autoFocus，effect 记录 trigger 并在关闭时恢复；没有取消按钮的错误场景依赖原生初始焦点。M01 的“继续编辑”内部 value 为 cancel，同样命中 autoFocus。
- **Esc**：M01–M08 映射 cancel；M09/M10 被 error 分支阻止。M09 应修，M10 需保持启动恢复策略。
- **背景滚动**：没有显式锁定，见 M-LOCK；原生 inert 不等于已完成滚动验证。
- **alert/confirm**：未发现 `window.alert`、`window.confirm` 或浏览器阻塞式调用。`FeedbackContext.confirm` 是自建 AppDialog 包装，不应仅凭函数名误报；但两个删除场景误用了普通 primary，见 M-DANGER。

### Modal 角色编辑（M11–M13）

- **Focus trap**：原生 showModal；需验证多层 dialog 的最上层焦点边界。
- **Esc**：onCancel 调用 onClose，已有关闭机制。
- **焦点恢复**：依赖原生行为，未实测触发元素仍在/已删除两种状态。
- **背景滚动**：M-LOCK；**alert/confirm**：内部删除调用自建 AppDialog，非浏览器 confirm。
- 名称/描述及错误颜色问题分别见 M-NAME、M-JSON。

### 密码框（M14）

- **Focus trap**：原生 showModal；**初始焦点**：显式 focus 密码输入。
- **Esc**：调用 finish(null)，清空密码、关闭并移除 dialog。
- **恢复焦点**：依赖原生行为，待验；**背景滚动**：M-LOCK。
- **alert/confirm**：无浏览器阻塞式调用；描述关联见 M-PASSWORD。

### 搜索、右键菜单、toast（F01–F03）

- 均为非模态，不要求 focus trap 或背景滚动锁。
- 搜索缺少 Esc 关闭；右键菜单已有 Esc 关闭但缺少焦点导航；toast 有名称明确的关闭按钮和 status 语义。
- 不建议为了形式统一，把这些非模态反馈全部改成阻塞 dialog。

### 原生对话框（N01–N04）

- 焦点边界、Esc 和父窗口行为由 Wails/系统对话框管理，本次无法实测，不标通过。
- N03/N04 源码已声明安全的默认、取消按钮。源码配置不能证明目标平台的全部键盘和主题表现。
- 目录、文件选择，以及关闭窗口确认均有对应合理用途，未发现 browser alert/confirm 误用。

## 6. 已确认符合的事项与后续顺序

源码符合：当前语义颜色及明暗主题入口、系统字体、rem 字号和缩放设置、基础间距 Token、面板与输入圆角、既有紧凑页例外、SVG 图标、静态面板无上浮、CSS 与 Motion 的减少动态分支，以及 toast 的 status 语义。MASTER 明确允许的遮罩色、局部补偿值和设备/配置密度不作为“发现硬编码即违规”。

建议修复批次（仅排序，尚未执行）：

1. **第一批：共用交互与语义**。普通错误 Esc、删除确认 danger、编辑模态名称/描述、JSON 错误色、搜索与右键菜单键盘机制。滚动与嵌套焦点先实测再按问题修复。
2. **第二批：页面内部一致性**。编译步骤与内容关系、设备选中语义、主题 radio 键盘、工作台近期摘要、任务完整 ID、配置发布文件分组。
3. **第三批：Token 决策与渲染验收**。G1 需要先由用户确认既有 Token 的映射或是否新增/调整 Token；补齐 Design.md 后复核第二基准；按 1024×680、1150/1151 断点、1440×900，浅/深主题、90/100/125% 字号、长路径、多节点、多发布文件及日志展开状态验收；Windows 原生弹窗单独验收。

**修复硬约束**：不引入新的色值、字体、间距值。能用现有 Token 和组件表达时复用；MASTER 无法覆盖时先暂停该项并询问用户是否新增 Token。不得借审计报告自行修改 MASTER、业务代码或未接入功能。

本次完整度：源码范围盘点与逐项暂评分已完成；Design.md 对照、浏览器渲染评分和四个原生对话框的十维实机评分尚未完成。以上边界不视作验收通过。
