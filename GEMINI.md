# 项目规范：Antigravity 输入框 `//` 多选推荐器（路线 A · 零侵入 CDP）

## 1. 目标与边界

构建一个面向 **Google Antigravity 桌面端（Electron）** 的本地工具：用户在聊天输入框中输入 `//` 时，就地弹出悬浮面板，结合**当前草稿文本**实时推荐 **Skills** 与 **MCP**，支持**一次多选**并一次性插入输入框。

**硬性约束（不可违反）：**

- **严禁修改客户端本身**：保持 Antigravity 安装目录（macOS 默认 `/Applications/Antigravity.app`、`app.asar`、可执行文件及代码签名）原封不动；所有 UI 扩展通过外部启动参数 + 本地 CDP 运行时注入实现，通过独立启动脚本传入 `--remote-debugging-port`（不写入应用包内部）。
- **严禁泄露凭据与改动用户全局配置**：对 `~/.gemini/config/` 与 `~/.gemini/antigravity/mcp/` 一律**只读**扫描（`~` 指运行时解析的用户主目录）；严禁读取或修改 `~/.gemini/config/config.json`，解析 `mcp_config.json` 时必须剥离/脱敏所有 `env`、`headers`、`token`、`key` 字段，只保留服务名、描述与工具元数据。
- **不影响应用其他功能**：注入逻辑严格限定在聊天主输入框及悬浮面板自身范围内，做到样式隔离、事件最小侵入、零全局 API 篡改、故障静默降级，并支持一键彻底卸载。
- **通用与可分发（零硬编码）**：严禁在源码、测试夹具或默认配置中硬编码本机用户名、家目录、私有工作区路径或特定个人已安装的 Skill/MCP 名称；所有路径均通过 `os.homedir()`、环境变量及 CLI 参数动态解析，他人下载仓库后无需改代码即可按文档使用。
- **分发方式说明**：Antigravity 原生插件及 `hooks.json` 无聊天输入框拦截或悬浮弹窗 API，本工具必须作为独立本地伴随工具（启动脚本 + CDP attach 进程）分发，而非纯原生插件即装即用；面向用户的 README 必须如实说明需启用 `--remote-debugging-port` 及其本地安全边界（仅绑定 `127.0.0.1`、本机其他进程理论可连接该调试端口）与关闭方式。
- **受控外部能力与两档推荐模式**：推荐引擎提供两档显式模式：**默认 `local`（不接入 AI，零模型 Token、零草稿外发）**使用增强版中英分词 + 意图同义词扩展 + BM25 排序；**可选 `ai`（接入 AI，需用户主动开启）**先秒出本地结果，再将经 `redactInlineSecrets` 脱敏的当前草稿与精简候选摘要（不含 `env`/`headers`/`token`/`key`/`config.json` 与 `GEMINI.md` 规则正文）发送给用户指定的本机 Ollama 或远程 HTTPS 模型接口做语义重排，API Key 仅通过环境变量 `AGY_AI_API_KEY` 或 macOS Keychain 传入，超时/失败自动回退本地，草稿仅存内存 LRU 不落盘。允许在安全边界内按需使用轻量外部功能（如谷歌翻译将已脱敏的简短英文描述译为中文并缓存至本地、加载 `plugin.json` 声明的官方 `https://` 图标）；所有外部功能必须支持超时、断网静默降级与显式关闭开关（如 `--no-translate` / `AGY_NO_TRANSLATE=1`）。
- **作用域隔离**：本文件仅约束本项目，不继承用户全局 `GEMINI.md` 中的其他角色设定。

## 2. 技术路线与默认选型

- **运行时**：零第三方依赖的 Node.js（≥ 18，ESM），下载/克隆后无需 `npm install` 即可运行；支持作为本地脚本/守护进程运行（核心逻辑保持跨平台，使用 `os.homedir()`、`path.join()`、`process.platform` 处理路径）。
- **CDP 连接**：
  - 仅绑定 `127.0.0.1`（禁止 `0.0.0.0`），调试端口可通过 CLI 参数或环境变量配置，默认避开 `9222`（易与浏览器自动化 Chrome 冲突），默认值为 `9223`。
  - 枚举 `/json/list` 时**严格筛选 Antigravity Desktop 主渲染窗口 target**，排除 Chrome / `--user-data-dir=*antigravity-browser-profile*` 等外部浏览器进程。
  - 使用 `Page.addScriptToEvaluateOnNewDocument` + 幂等挂载守卫（`window.__agySlashMultiPicker`），保证窗口重载、切换会话或重复 attach 时不重复绑定事件监听。
  - 所有注入脚本、选择器探测逻辑集中在单一模块，方便客户端大版本升级时只改一处。
- **启动、自检与卸载**：
  - 提供独立启动脚本（不写入应用包内部），优先提供 macOS `scripts/launch-agy-cdp.sh`（使用 `open -a` 启动，支持通过参数/环境变量覆盖应用路径与端口，并提示需先完全退出已有常驻实例）；脚本结构预留 Windows（`.ps1`/`.cmd`）与 Linux（`.sh`）扩展位。
  - 提供 `doctor` 自检命令（检查 Node 版本、CDP 端口连通性、主渲染窗口识别、输入框探测、Skill/MCP 索引数量与缺失项）与 `detach` / 清理命令（调用页面 `destroy()` 卸载监听与 DOM 节点）。

## 3. 能力数据源（只读扫描）

按以下路径建立本地索引（启动时构建，支持监听变更或手动刷新；`~` 均由运行时 `os.homedir()` 解析，Windows 对应 `%USERPROFILE%`）：

- **官方内置 Skills / Plugins**：`~/.gemini/antigravity/builtin/skills/`、`~/.gemini/antigravity/builtin/plugins/`（以及 CLI 对应 `~/.gemini/antigravity-cli/builtin/` 兜底），**仅此类 Antigravity 自带内置能力标记为 `官方内置`（`officialTier: 1`, `isOfficial: true`）**，并在各自标签页排在前面展示。
- **全局 Skills**：`~/.gemini/config/skills/`、`~/.gemini/skills/`、`~/.gemini/antigravity-cli/skills/`（不要扫已废弃的 `~/.gemini/antigravity/skills/`；`~/.agents/skills/` 仅在所属目录作为工作区打开时才生效）。
- **全局 Plugins**：`~/.gemini/config/plugins/<dir>/`（解析 `plugin.json`、`skills/*/SKILL.md`、`mcp_config.json`；忽略损坏清单）；**从官方市场/官网下载的插件（如 `source: "antigravity-plugins-official"`）不计为官方，一律归为 `其他`（`officialTier: 0`, `isOfficial: false`）**。来源列同时动态提取出处（优先级：可选用户本地 `origins.json` → `plugin.json` 的 `repository`/`homepage`/`url` → `SKILL.md` frontmatter → `.git/config` remote origin → `author`），GitHub 地址自动规范化为 `owner/repo` 并在悬浮卡中展示完整出处 URL。
- **工作区级（可选，若可探测当前活跃工作区）**：`<workspace>/.agents/skills/`、`<workspace>/.agents/plugins/`。
- **Skill Frontmatter 与官方图标解析**：读取 `name`、`description`、`disable-slash-command` 及可选 `logo`。标记了 `disable-slash-command: true` 的 Skill 默认不作为 `/name` 斜杠指令插入。插件 `plugin.json` 或 Skill 声明的 `logo` 若为本地相对路径（`.svg`/`.png`/`.jpg`/`.jpeg`/`.webp`），需校验不越界出所在目录、限制体积并对 SVG 剥离脚本与事件属性后转为 `data:` URI（按 `logoMap` 去重下发）；若为 `https://` 官方地址则直接透传，加载失败时静默回退内置 SVG 图标。
- **可选中文翻译缓存**：可通过 `src/discovery/translator.mjs` 将脱敏后的简短英文说明按批调用谷歌翻译（仅在有缺失项时异步执行），结果以 SHA-256 为键缓存于用户标准数据目录 `translations-zh.json`（权限 `0600`），并纳入本地 BM25 语料支持中文搜索；传 `--no-translate` 可强制保持纯离线模式。
- **MCP 数据**：
  - `~/.gemini/config/mcp_config.json`（只取 server key，绝不输出/索引 `env`、`headers` 等敏感值）。
  - `~/.gemini/antigravity/mcp/<serverName>/` 下的工具 schema `.json` 与 `instructions.md`（提取工具名与简短描述用于推荐匹配）。
  - 可选补充：调用只读 `agy plugin list --json` 核对启用/禁用状态；若环境不可用则静默退回磁盘扫描。
- **缺失与异常容错**：不假设用户已安装任何插件、MCP 或 `agy` CLI；上述任意目录/文件不存在、无读取权限或 JSON/Frontmatter 损坏时，必须静默跳过或降级为空列表，不得导致进程启动失败。

## 4. `//` 触发、交互与插入语义（核心不变量）

- **触发条件**：
  - 仅在 **行首** 或 **紧邻空白字符后** 连续输入 `//` 时弹出；排除 `http://`、`https://`、`file://` 及路径中的 `//`。
  - 检查 `event.isComposing`，在中文输入法组合态下不触发、不吞键。
  - 再输入一个 `/`（即 `///`）或按 `Esc`，立即关闭弹窗并保留普通文本。
- **纯键盘交互**：
  - `//` 后继续输入文字实时过滤；`↑`/`↓` 移动高亮；`Space` 切换多选勾选；`←`/`→` 切换分类（`推荐` / `Plugins` / `Skills & Rules` / `MCP` / `Agents`；不劫持 `Tab`）；`Enter` 确认插入；点击外部或失焦关闭。
- **写回输入框（框架状态同步）**：
  - 严禁仅修改 `textContent`/`innerText`（可能导致 React/受控编辑器状态不同步、发送时丢失内容）。必须通过 `document.execCommand('insertText')` / `InputEvent`（Lexical 删除分支优先派发 `beforeinput(deleteContentBackward)`，并忽略 `data-lexical-managed-linebreak="true"` 占位换行）/ 原生 value setter 触发编辑器内部状态更新。
- **运行时隔离与零副作用**：
  - **UI/CSS 隔离**：悬浮层挂载到 `document.body` 下的独立宿主节点（如 `#agy-slash-multi-picker-host`），使用 Shadow DOM 封装全部样式；严禁注入全局样式或修改现有 DOM 节点、类名、属性、布局与滚动容器；关闭态必须设置 `pointer-events: none`。
  - **目标限定与事件最小侵入**：仅当当前焦点落在探测到的**聊天主输入框**时响应 `//`（排除搜索框、设置弹窗、代码编辑器等其他输入控件）；弹窗未打开或处于 IME 组合态时，严禁调用 `preventDefault()` 或 `stopPropagation()`；弹窗打开时仅消费 `↑`/`↓`/`←`/`→`/`Space`/`Enter`/`Esc`。
  - **零全局污染与可卸载**：严禁 monkey-patch `fetch`、`XMLHttpRequest`、`history`、原生原型链或全局快捷键；严禁全页高频轮询与高开销 `MutationObserver` 全量重扫；所有状态集中在 `window.__agySlashMultiPicker` 下，并提供 `destroy()` 一键彻底移除监听、定时器与宿主 DOM 节点。
  - **故障静默降级**：注入脚本关键路径均包裹 `try/catch`；出现选择器失配或运行时异常时立即关闭弹窗并放行原生输入，不影响消息发送与客户端正常使用。
- **Skill 与 MCP 的正确插入方式**：
  - **默认官方胶囊格式**：优先通过 Antigravity 输入框内置粘贴解析器（`ClipboardEvent('paste')` 传入官方 `qy()` Markdown 链接）生成原生 `contextScopeItemMention` 胶囊，自动附带官方 Logo、悬浮提示与跳转链接：Skill 插入 `slashCommand` 胶囊，插件托管 MCP 插入 `plugin` 胶囊（同插件多 MCP 额外附 `MCP: <server>` 消歧），独立 MCP 使用与官方 `MCP App:` 同款的 `textBlock` 胶囊（携带显式路由提示文本）。
  - **纯文本回退**：传 `--plain-text`、自定义 `--mcp-template` 或宿主未接管粘贴事件时，自动退回纯文本前置 `/skill-a /skill-b` 与末尾合并 `[优先使用 MCP: <server1>, <server2>]`。
- **交互与视觉规范**：
  - 面板采用无 `backdrop-filter` 的实面高对比度 **Apple 原生单色风格**（浅色瓷白 / 深色石墨，仅保留系统蓝用于复选框与主确认按钮）与多列 CSS Grid（`勾选`｜`名称与类型`｜`功能说明`｜左对齐`来源`），`推荐` 标签页按 `Plugins / Skills / MCP Servers / Agents / Rules` 分组精选展示（空草稿每类独立 `2–5` 个常用项；有草稿 AI 模式展示 AI 精选并附加最多 `4` 个去重常用项；本地模式默认上限 `9` 条 / 每类 `3` 条），左侧优先展示官方图标（无图标或加载失败时回退统一线宽 SVG）；底部已选托盘固定高度避免勾选位移，支持 `中 / EN` 实时切换及滑块分段控件动效。
  - 鼠标单击复选框热区或条目任意位置均为勾选/取消勾选（不关闭弹窗），双击条目正文或点击「插入已选」/ 按 `Enter` 执行插入。

## 5. 本地推荐引擎

- **分词与检索**：本地 BM25（零外部依赖），同时支持英文词边界/前缀匹配与中文二元切分/子串匹配。
- **输入特征**：优先用输入框中除 `//<query>` 外的**已有草稿文本**生成推荐；`//` 后输入的 `<query>` 用于实时过滤。
- **排序信号**：相关性分数 + 本地使用频率加权（数据仅存用户级标准数据目录，优先 `$XDG_DATA_HOME/agy-slash-multi-picker/`，否则按平台回退至 `~/.local/share/agy-slash-multi-picker/` 或 `%LOCALAPPDATA%\agy-slash-multi-picker\`，不写入本项目源码目录或客户端目录）+ 可选工作区文件信号（如 `tsconfig.json`、`pyproject.toml`、`Cargo.toml`）。
- **展示克制**：每条候选项清晰标注类型（`Skill` / `MCP`）、来源（全局/插件/工作区）和一句话摘要；无匹配时明确显示空状态。

## 6. 实现与验证规范

- **分阶段推进**：先用最小原型跑通「CDP 目标识别 + 真实 DOM 探测（确认主编辑器类型、状态同步方式与多 Skill 连续解析行为）+ `//` 检测 + 插入 + 单元测试」，再接入完整索引、BM25 推荐和多选悬浮 UI，每步跑通再进入下一步。
- **验收标准（全部通过才算完成）**：
  1. 自动化单元测试覆盖：`//` 触发与 `https://`/路径/IME 误触排除、Skill/MCP 扫描与敏感字段脱敏、空目录/损坏 JSON 降级、中英 BM25 排序、插入位置拼接（前置 `/skill-a /skill-b` + 清除 `//<query>` + MCP 提示合并）。
  2. 实机 CDP 回归检查：
     - 重复 attach 两次不会重复弹出或重复绑定监听；
     - 句子中间输入 `//` 勾选多个 Skill + MCP，按 `Enter` 后内容正确落入输入框且**直接发送不会丢失**；
     - 输入 `https://example.com`、`///`、中文拼音候选态均不误弹出。
  3. 运行时隔离与卸载校验：
     - Shadow DOM 样式无外泄；非主聊天输入框（如搜索框/设置输入框）与未弹窗时的普通输入、快捷键不受影响；
     - 执行卸载/`destroy()` 后页面无残留宿主节点与事件监听；模拟选择器失配或异常时静默降级、不阻塞发送。
  4. 通用性与可移植校验：
     - 源码、测试与文档无硬编码本机用户名、家目录、私有工作区或个人插件名；
     - 模拟缺失 `plugins/`、`mcp_config.json`、`~/.gemini/antigravity/mcp/` 及无 `agy` CLI 环境时可正常启动并降级为空索引；
     - README 写明安装/依赖（Node ≥ 18）、启动步骤、安全边界（`--remote-debugging-port` 风险）与卸载方式。
  5. 零修改校验：确认未写入客户端安装目录（macOS 下为 `/Applications/Antigravity.app` 且 `codesign --verify --deep --strict /Applications/Antigravity.app` 通过）与 `~/.gemini/config/config.json`。
- **代码与排查**：模块职责单一（`discovery/`、`ranker/`、`cdp/`、`injected/`、`launcher/`）；涉及前端选择器不确定时，先通过 CDP 只读探测真实 DOM，不要盲猜类名，探测失败时安静降级并在 `doctor` 中提示。

## 7. 默认参数（均可配置覆盖）

- **默认 CDP 端口**：`9223`（可通过 CLI 参数或环境变量覆盖；若已有常驻调试端口则复用）
- **默认 MCP 路由提示模板**：`[优先使用 MCP: <list>]`（可通过配置/参数修改为其他格式或自然语言句式）
- **默认翻译开关**：默认启用异步谷歌翻译并本地缓存（可通过 `--no-translate` 或 `AGY_NO_TRANSLATE=1` 关闭以强制纯离线模式）
- **默认插入模式**：默认插入官方胶囊格式（可通过 `--plain-text` 或自定义 `--mcp-template` 回退纯文本）
