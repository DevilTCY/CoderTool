# logsTool 设计系统源码对照（确认归档）

日期：2026-11-06。下文第 1–6 节为初始审计记录，当时未修改产品源码；用户后续授权的实施状态见第 7 节。

> **确认状态：用户已确认取舍，MASTER.md v1.0 已定稿。** 下文 C1–C10、D1–D4、G1 保留审计时的建议措辞与证据，不再表示等待审批；正式实施规则以 [MASTER.md](MASTER.md) 为准。D1–D4 已在后续授权中落实到源码，浏览器交互验证仍受阻。

## 1. 生成与扫描范围

项目名称取自 `desktop/wails.json` 与界面品牌：logsTool。项目根目录名 logsToolNew，不触发 IPAM Go 1.17 专属规则。

项目内没有 `skills/ui-ux-pro-max/scripts/search.py`，使用已安装的同名 skill 脚本，实际持久化命令：

```bash
python3 /root/.agents/skills/ui-ux-pro-max/scripts/search.py "现代简约的专业桌面运维工作台，采用分组侧栏与卡片布局，搭配细边框、圆角控件、线性图标和明暗主题。" --design-system --persist -p "logsTool" --output-dir /mnt/e/GoProject/logsToolNew
```

先预览生成结果：分类 General，风格 Minimalism & Swiss Style，布局 Hero + Features + CTA，字体 Outfit / Work Sans，蓝橙色板。进行一次更窄的 `desktop operations dashboard minimal dark mode` 检索，仍返回 Operations Landing / Glassmorphism，未解决场景误匹配；该次结果未持久化。遵从用户指定的原始查询生成基线，并在 MASTER 各节旁标注不适用项，避免当成有效实现指令。脚本退出码 0。UI Skills 路由 CLI 的 `npx --no-install ui-skills list --category design-system` 因网络连接 EPERM 未完成；未安装包，继续使用已读取的本地 UI UX Pro Max skill 和 Python 脚本。

补充执行 React stack 查询 `semantic theme reduced motion`，结果主要为语义 HTML、Effect Event、Context；不作为已解决 Motion 减少动态问题的证据。

扫描范围：

- [main.tsx](../../desktop/frontend/src/main.tsx)：先导入 reference.css，再导入 style.css；后者的组件样式和后置规则须参与判断。
- [reference.css](../../desktop/frontend/src/reference.css)：字体、语义色、圆角和双主题 token。
- [style.css](../../desktop/frontend/src/style.css)：完整组件样式、紧凑页后置覆盖和滚动区域。
- [App.tsx](../../desktop/frontend/src/App.tsx)：路由、主题切换、控件、弹层、字号缩放、Motion。
- [icons.tsx](../../desktop/frontend/src/icons.tsx)：内联 SVG 基类。
- [main.go](../../desktop/main.go)：默认／最小窗口。
- AGENTS.md 与 desktop/README.md：当前入口与产品边界。旧 Flutter 和参考截图不作为当前样式事实。

当前目录没有可用 Git 仓库，`git status --short` 报 not a git repository；本次仅创建 design-system 下两份文档，未覆盖既有文件。

## 2. 实际用色与生成基线

**C1：建议规范向代码现实妥协。** 代码已经有完整双主题语义色，蓝橙色板只是新生成器的通用推荐，并非品牌约束。建议采用如下实际值，不因颜色不同要求全站改色：

- 页面 `--bg`：浅色 `#faf9f6`，深色 `#13191c`；生成基线 Background 为 `#F8FAFC`，未给出深色映射。
- 表面 `--surface`：浅色 `#ffffff`，深色 `#1a2226`；侧栏 `--sidebar`：`#fdfdfb` / `#161e21`。
- 主文字 `--ink`：`#202a30` / `#e7eceb`；次文字 `--ink-3`：`#59656b` / `#a5b0b3`；辅助文字 `--ink-4`：`#657176` / `#89979d`。
- 强调 `--accent`：`#176b75` / `#12ccd8`；强调色前景 `--accent-contrast`：白 / 黑。
- 边界 `--line`：`#dfe4e1` / 白色 8% alpha；强边界 `--line-strong`：`#d1d9d5` / 白色 12% alpha。
- 危险 `--hot`：`#b3402a` / `#d86a52`；警告 `--amber`：`#b8873a` / `#d3b26a`；成功 `--ok`：`#2f7d5c` / `#5fc79a`。soft / ink 变体不能忽略。
- 组件普遍使用语义变量。遮罩 `#0006`／`#0007`、滚动条 rgba 是实际例外，应在定稿决定是否补齐 token，不应误报全站颜色硬编码。

静态计算：按 sRGB 相对亮度计算不透明颜色对；不是浏览器渲染测试。浅色／深色分别为：主文字对 surface 14.63:1 / 13.53:1，次文字 6.00:1 / 7.27:1，辅助文字 5.03:1 / 5.36:1，主按钮前景对 accent 6.18:1 / 10.65:1。这些组合满足普通文字 4.5:1；未验证透明叠色、placeholder、禁用态、hover、所有背景和交互边界，不据此宣布全站对比度通过。

**G1：生成模板自身有错。** Palette 指定 Accent 前景为黑色，Buttons 示例却用白色；`#ffffff` 对 `#EA580C` 仅 3.56:1。Cards 表格指定白色 Card，但示例使用 Background 色。应修规范模板，不能让现有实现迁就这些矛盾。

## 3. 字体、字号与间距

**C2：建议保留系统字体。** body 实际为 `system-ui,-apple-system,'Segoe UI','Microsoft YaHei',sans-serif`；日志／代码用 `ui-monospace,Consolas,monospace`。Outfit / Work Sans 未在入口加载，也不能替代中文回退，建议不新增 Google Fonts 网络依赖。

实际字号：根字号默认 14px；h1 28px，h2 15px，h3 13px；指标数值 30px；表格／字段标签 12px，辅助文字 11px，页脚部分 10px；app-dialog h2 为 17px。建议保留信息密度，小字在实机和缩放下验证可读性，不能单凭小于 16px 判违规。

**D1：建议代码对齐质量规则。** reference.css 的 `--font-sans` 包含更多 macOS／中文回退，body 却重复声明另一套列表；建议统一入口。App.tsx 设置页通过修改 `document.documentElement.style.fontSize` 提供字号缩放，但样式大量使用 px，主要正文和标题不会随根字号变化；应在后续修复字体缩放策略，而非在规范中将该行为合理化。定位：style.css 的 body/h1/h2/table，App.tsx 的 `logsTool.scale` 初始化与设置页。

**C3：建议适配紧凑桌面间距。** 页面默认 padding 24px 28px 32px，panel padding/margin-bottom 20px；dashboard gap 20px，metrics gap 16px；设备／配置页容器 padding 16px 28px、panel 16px、标题下间距 12px。建议补充 12/20/28px 档位，紧凑页独立覆盖；无需把所有页面变成 24/32/48px 的宽松布局。

**D2：建议归并 token。** spacing 尚无组件共用 token，button padding 7px 13px、form gap 18px、field gap 7px 等需要按用途归并。不要把所有奇数值当作视觉缺陷；边框补偿、文字行高等需结合渲染决定。圆角已有 5/8/10/12/14/16px token，但组件多数仍硬编码 8/10/12/16px；建议引用现有 token，胶囊 999px 列为形态例外。

生成的 `16px / 1rem` 在当前 14px 根字号下不是等值，定稿不能照抄。

## 4. 组件形态、阴影与布局

**C4–C8：建议规范适配现有语义组件。**

- 按钮：默认 8px 圆角、7px 13px padding，primary 使用 accent/contrast，danger 以危险文字表达；hover 改背景，150ms 过渡，无上浮。不引入生成器 `.btn-primary` 等平行类名。
- 面板：surface + 1px line + 12px 圆角，20px padding（紧凑页 16px）；普通 Panel 不可点击，不应用生成器的 pointer 和位移。
- 阴影：浅色 `--shadow-card` 为 `0 1px 2px rgba(32,42,48,.025)`，深色 none；弹层 `--shadow-pop` 为浅色 `0 12px 32px rgba(28,39,51,.12)`、深色 `0 16px 40px rgba(0,0,0,.45)`。保留已有层级，不换成统一强阴影。
- 输入：默认 8px 圆角、9px 12px padding，设备页 6px 10px；focus-visible 为 2px accent outline，offset 3px。保留现有键盘焦点处理，不按模板硬编码蓝色。
- Tabs、主题切换、chips、badge：胶囊轮廓，选中采用弱 accent 底色或 surface 滑块；Tabs 使用 220ms Motion 滑块。
- Dialog：最终常见为 `.app-dialog` 12px 圆角／24px padding，460px 上限，编辑框 720px；原生 dialog `showModal()`，主题 surface、`#0006` backdrop。旧 `.modal` 16px／24px 与旧 password-dialog 16px／26px 不应覆盖后置 `.app-dialog` 规则的事实。定稿按组件变体说明。
- Toast：顶部居中、surface 背景、12px 圆角、10px 16px padding、pop 阴影；日志区为底部可折叠等宽内容。

**C9–C10：建议改成桌面工作台结构和验收范围。** 当前 204px 侧栏／折叠 64px，54px toolbar，主区滚动；设备／配置页固定外容器、内层独立滚动，1150px 断点调整内容列。`reference.css` 保留的 700/941/1176 等断点或阅读页 token 不代表当前组件已采用该布局。默认窗口 1440×900，最小 1024×680（main.go:164）。建议按最小／默认／宽窗口验证，删除 Hero、购买 CTA、375px 手机无横滚等不适用门槛，保留键盘、双主题、缩放和不遮挡焦点要求。

## 5. 应保留原则、后续修代码的差异

- **D3 图标一致性**：icons.tsx 的 SVG 默认 size 18、strokeWidth 1.7、currentColor、圆角端点；实际导航 17、主题 15、搜索 16、空态 25 等。建议保留内联图标体系，定义用途尺寸，工具栏 `☰`（App.tsx:296）后续替换为同风格 SVG。`☰` 是字符图形，不应误称 emoji；不要求为了模板指定库而引入新依赖。
- **D4 减少动态**：CSS 有 reduced-motion 规则，ThemeSwitch 也判断偏好再调用 startViewTransition；但 Tabs Motion 滑块（App.tsx:46）与 console height 动画（App.tsx:332）未接入 useReducedMotion / MotionConfig。CSS 不能单独关闭这些 JS 动画，建议后续补齐并验证。
- 已存在原生按钮／输入、可见焦点、导航 aria-current、dialog 标签和 toast role=status；这些可保留。未做完整无障碍审计，不声称所有焦点、控件命名和键盘路径均通过。

## 6. 用户确认与验证边界

已确认 C1–C10：规范向已实现的桌面产品身份与密度适配；已确认 D1–D4：保留质量原则，列为后续代码对齐项；G1 的错误模板已从正式 MASTER.md 移除。用户本次确认仅用于文档定稿，代码改造尚未实施。

以上分类是有证据的建议，不是依据新模板追溯认定旧代码违规。颜色、字体和桌面布局没有先验的已批准新规范，因此归入“规范适配现状”；缩放功能不生效、两套字体入口、减少动态遗漏等属于代码质量差异。

本次仅文档生成与静态源码核对，未运行 Go／业务测试，未更改 CSS/TSX/Go、YAML 或密钥，未新增依赖。未进行浏览器渲染、Windows 原生窗口验收或全状态对比度检查；定稿后若授权代码对齐，再进行相关渲染与行为验证。本次未创建页面覆盖文件；已确认的设备／配置紧凑页变体收录于正式 MASTER.md。


## 7. 用户授权后的代码实施（2026-11-06）

用户在定稿后明确要求“修改代码”，授权实施 D1–D4。本节更新当前状态，前面保留初始审计时的源码事实和分类；正式规则及状态见 MASTER.md。

- D1：style.css 的 body／等宽内容统一采用既有字体 token，字号改用基于 14px 的 `--type-*` rem token；App.tsx 使用受控的 90%–125% 设置，显示百分比、保留原存储键，并处理空值、非法值和越界值。导航由固定高度调整为最小高度，可在文字增大时换行。
- D2：新增基础 `--space-1` 至 `--space-8` 及重复控件 padding／表单 gap token，圆角引用既有语义 token 并补充 pill；保留原局部补偿与紧凑页密度。通过展开 token 与本任务开始时 CSS 对照，确认 100% 下原有尺寸数值保持一致；字体入口及导航／标题的适应性调整单独记录，不伪称像素截图一致。
- D3：菜单字符改用既有 IconMenu SVG，增加可访问名称和展开状态。
- D4：useSyncExternalStore 订阅系统减少动态偏好并清理监听；MotionConfig 同步偏好。Tabs 和日志区在减少动态时使用普通 DOM 静态分支，立即显示终态，避免 JS 布局／高度动画；正常模式保留原有动效。

验证：Node.js v24.20.0；`npm test` 退出码 0，`npm run build` 最终退出码 0，`node --check tests/browser.mjs` 最终退出码 0。后续为补充空值处理与屏幕阅读器标签修正，重新执行受影响的 TypeScript/Vite 构建和浏览器脚本语法检查，没有无依据重复协议测试。构建仍有上游模块 use client 提示，未升级依赖。

浏览器回归命令使用 `CHROME_PATH=/root/.cache/puppeteer/chrome-headless-shell/linux-153.0.8010.36/chrome-headless-shell-linux64/chrome-headless-shell npm run test:browser`，退出码 1；Chromium 在启动阶段报 `sandbox_host_linux.cc:41 / shutdown: Operation not permitted`。测试未进入页面，新增字号／布局／菜单／减少动态断言未执行，未截图目检，未做 Windows 原生窗口验收。Playwright 清理了临时 profile；无真实服务器、SSH、YAML 或密钥操作。

日志：`/tmp/logstool-design-implementation/` 下 unit.log、build.log、build-final.log、browser.log、browser-syntax-final.log、style-validation.log。修改沿用现有源文件、浏览器脚本和文档；Vite 已更新 desktop/frontend/dist 的嵌入资源。
