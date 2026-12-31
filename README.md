<div align="center">

<img src="docs/assets/hero-banner.svg" alt="DoubleSlash — Google Antigravity 输入框 // 多选推荐器" width="100%" />

<p>
  <strong><a href="README.md">简体中文</a></strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="https://github.com/Sennlyn/antigravity-doubleslash/releases/latest"><img alt="Release" src="https://img.shields.io/badge/release-v0.9.7-0071E3?style=flat-square" /></a>
  <a href="https://github.com/Sennlyn/antigravity-doubleslash/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Sennlyn/antigravity-doubleslash/actions/workflows/ci.yml/badge.svg?style=flat-square" /></a>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-%3E%3D18-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-0-30D158?style=flat-square" />
  <img alt="macOS" src="https://img.shields.io/badge/macOS-13%2B%20(arm64)-1D1D1F?style=flat-square&logo=apple&logoColor=white" />
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-6E6E73?style=flat-square" /></a>
</p>

<p>
  面向 <strong>Google Antigravity 桌面端（Electron）</strong> 的零侵入本地伴随工具。<br/>
  在聊天输入框中输入 <code>//</code>，结合当前草稿实时推荐本机已安装的 <strong>Plugins、Skills、Rules、Agents 与 MCP 服务</strong>，跨分类多选并一键插入官方原生胶囊。
</p>

<p>
  <a href="#效果演示">效果演示</a> ·
  <a href="#核心创新与特性">核心创新</a> ·
  <a href="#下载与快速开始">下载安装</a> ·
  <a href="#ai-推荐配置建议">AI 配置建议</a> ·
  <a href="#cli-命令与环境变量">CLI 参考</a> ·
  <a href="#安全边界与信任说明">安全边界</a> ·
  <a href="CHANGELOG.md">更新日志</a>
</p>

</div>

---

## 效果演示

> 以下界面截图均由本仓库真实的 Shadow DOM 组件通过无头 Chrome 在 `2×` Retina 下渲染（末尾插入前后对比图为原生胶囊示意），全部使用完全合成的通用示例数据，不包含任何个人插件或私有配置。

### 1. 浅色瓷白主题 · 空草稿 `//` 分组常用推荐

<img src="docs/assets/picker-light.png" alt="DoubleSlash 浅色瓷白主题：空草稿 // 分组常用推荐与左对齐来源列" width="100%" />

### 2. 深色石墨主题 · 有草稿 AI 精选 + 常用推荐

<img src="docs/assets/picker-dark.png" alt="DoubleSlash 深色石墨主题：AI 精选分组与常用推荐" width="100%" />

### 3. 句中触发 `//` · 本地意图推荐与跨类多选

<img src="docs/assets/picker-local-draft.png" alt="DoubleSlash 句中输入 // 触发本地意图推荐并跨分类勾选 3 项" width="100%" />

### 4. `//test` 实时过滤高亮 · `Skills & Rules` 分组与规则勾选

<img src="docs/assets/picker-query-filter.png" alt="DoubleSlash //test 实时过滤与关键词高亮（Skills & Rules 标签页）" width="100%" />

### 5. `EN` 原文切换 · `MCP` 标签页多选与仓库出处

<img src="docs/assets/picker-en-mcp.png" alt="DoubleSlash 切换至 EN 原文说明并在 MCP 标签页多选" width="100%" />

### 6. 悬停详情卡 · 完整说明、匹配依据与 GitHub 出处 URL

<img src="docs/assets/picker-hover-popover.png" alt="DoubleSlash 深色主题悬停展开完整说明与 GitHub 出处 URL" width="100%" />

### 7. 插入效果示意 · 跨类多选 → 官方原生胶囊（含 `Shift+Enter` 换行场景）

<img src="docs/assets/picker-pills-inserted.png" alt="DoubleSlash 跨类多选插入原生官方胶囊效果（含 Shift+Enter 换行保留）" width="100%" />

---

## 解决的核心痛点

<img src="docs/assets/workflow-comparison.svg" alt="Before vs After：DoubleSlash 解决的核心痛点" width="100%" />

| 痛点 | 传统操作 | 使用 DoubleSlash 后 |
| :--- | :--- | :--- |
| **能力分散难找** | Plugins、Skills、Rules、Agents 与 MCP 分散在内置目录、全局目录与工作区多个位置，英文名称和作用难以记忆 | 自动聚合只读索引，严格对齐 Antigravity 客户端 `Installed` 分类，仅内置能力标记为 `官方内置` 并置顶，其余统一归为 `其他` 并标注 GitHub 仓库等出处 |
| **单选与格式割裂** | 一次只能手敲一个 `/skill`，MCP 服务需手动拼凑路由说明，无法复现官方胶囊状态 | 跨分类勾选多项后一次性写入，默认通过粘贴解析器生成原生 `Skill / Plugin / MCP / Rule / Agent` 胶囊 |
| **缺乏上下文推荐** | 只按字母或前缀过滤，无法依据当前草稿判断本回合该启用哪些工具 | 自动剥离 `//<query>` 读取现有草稿，本地增强引擎秒级排序，可选 AI 模式输出推荐依据与简短理由 |
| **客户端侵入风险** | 直接修改 `app.asar` 会破坏 macOS 代码签名，每次版本更新后都需要重新修补 | 走外部 `--remote-debugging-port` + Shadow DOM 运行时注入，客户端安装包与代码签名保持原样，支持在线卸载 |

---

## 核心创新与特性

### 1. 官方原生胶囊直插
不依赖纯文本硬拼，而是复用 Antigravity 主输入框（Lexical）内置的粘贴解析器，通过 `ClipboardEvent('paste')` 直接生成原生 `contextScopeItemMention` 胶囊，自动保留官方图标、悬浮提示与跳转链接：
- **Skill** → 官方 `slashCommand` 胶囊（链接至对应 `SKILL.md`）
- **Plugin** → 官方 `plugin` 胶囊（整包引用该插件及其包含的 Skills / MCP / Rules）
- **插件托管 MCP** → 官方 `plugin` 胶囊（若同一插件含多个 MCP 服务，自动附带 `MCP: <server>` 子服务胶囊消歧）
- **独立 MCP / Rule / Agent** → 对齐内置 `MCP App:` 的 `textBlock` 胶囊，显式携带路由说明；也可传 `--plain-text` 或自定义 `--mcp-template` 回退纯文本

### 2. 双档智能推荐（默认零联网 · 可选 AI）
面板顶部支持 `本地 / AI` 实时切换：
- **本地增强模式（默认 · 零 Token · 零外发）**：基于中英双语分词（含中文高频虚词单字过滤）+ BM25 + 17 组通用领域意图同义词扩展（含独立的 `追问澄清` 组，输入“问我”或“理清需求”即可召回访谈/提问类技能）+ 网址线索 + 使用频率加权 + 插件多样性去重 + 规则降噪，并标注匹配依据。
- **AI 智能推荐模式（可选 · 主动开启）**：输入 `//` 后先 0ms 展示本地结果，再异步请求你配置的 **Ollama（本机免费）/ OpenAI 兼容 / Google Gemini / Anthropic** 接口，结合脱敏后的当前草稿、工作区信号、本地意图软提示与已附着胶囊做语义重排并给出推荐理由。候选池采用 `72` 项公平配额（先取全类型本地前 `28` 项，再按类别配额），避免插件和 MCP 数量较多时挤掉高相关 Skill。
  - **动态模型拉取**：设置界面在 `API Key` 右侧提供「自动拉取官方模型」按钮，直接调用对应提供商官方 `/models` 接口获取当前密钥可用模型，避免硬编码清单过时。
  - **思考强度可控**：支持 `auto / minimal / low / medium / high / xhigh` 六档思考强度（Gemini 对 `2.5-*` 自动映射 `thinkingBudget: 0`、新系列使用 `thinkingLevel`，避免推理 token 占满超时窗口），响应异常或超时自动静默回退本地结果。
  - **内存缓存与竞态保护**：草稿仅存进程内存 LRU，不写入磁盘；草稿变更时立即中断过期请求。

### 3. Apple 原生单色界面、分组精选与精准出处标注
- 五个标签对齐 Antigravity `Plugins → Installed` 页面：`推荐` | `Plugins` | `Skills & Rules` | `MCP` | `Agents`（`Agents` 置于最后）。
- **`推荐` 标签页三种状态**：
  - **直接输入 `//`（空草稿）**：按 `Plugins / Skills / MCP Servers / Agents / Rules` 独立挑选 **`2–5` 个常用项**（已用不足 `2` 项时以内置或默认顺序补齐至 `min(2, 该类总数)`），分组标题标注 `· 常用`。
  - **输入草稿 · AI 模式**：上半区按类型分组展示 AI 精选（理由前置显示），下方以单色分割线隔开并附加独立的 **`常用推荐`** 分组（最多 `4` 条去重高频已用项），底部保留按需展开入口。
  - **输入草稿 · 本地模式**：按类型分组并精简至 `<= 9` 条（每类 `<= 3` 条），底部保留按需展开入口。
- **严格区分「官方内置」与「其他」并标注出处**：仅 Antigravity 自带内置目录（`~/.gemini/antigravity/builtin/`）标记为 `官方内置` 并排在前面；从市场/官网下载的插件一律归为 `其他`（`officialTier: 0`）。来源列改为**左对齐**，自动提取 `plugin.json`、`SKILL.md`、`.git/config` 或本地 `origins.json` 中的 GitHub 仓库出处（如 `owner/repo`），悬停卡片展示完整地址。
- **原生 Apple 单色视觉**：无 `backdrop-filter` 模糊的实面浅色瓷白 / 深色石墨面板，去除彩色底纹和杂色标签，仅保留系统蓝用于已勾选复选框和底部主确认按钮；等高 `52px` 行、滑块分段控件动效与固定高度底部已选托盘。
- **实时按需中文翻译**：`start` 常驻模式下对当前可见的未缓存英文说明通过 `POST` 请求异步补译并写入本地缓存（`0600` 权限），支持 `中 / EN` 实时切换；本地 SVG/PNG 图标经过目录越界与脚本消毒后按 `logoMap` 去重下发。

### 4. 零侵入 CDP 架构与原生 macOS 菜单栏应用
- 零第三方 Node.js 依赖，克隆即用，无需 `npm install`。
- 严格限定在主聊天输入框内响应（排除搜索框、设置弹窗、Monaco/终端编辑器），检查 `event.isComposing` 避免中文输入法误触，排除 `https://`、`http://`、`file://`、文件路径和 `///`。
- 内置 `apps/macos/` 原生 SwiftUI 菜单栏应用（`arm64` · macOS 13+，`.app` 约 `2.6 MB` / `.dmg` 约 `1.1 MB`），提供 `LSMultipleInstancesProhibited` + POSIX `flock` 单实例锁、`--exit-on-stdin-eof` 子进程联动回收、开机自启（`SMAppService`）、**macOS 钥匙串（Keychain）** 密钥存储与按需 **检查更新**（支持 GitHub Releases API 与无配额限制的网页重定向回退）。

---

## 零侵入架构与安全边界

<img src="docs/assets/architecture.svg" alt="DoubleSlash 零侵入架构与安全边界" width="100%" />

---

## 下载与快速开始

### 各平台交付形式（先选对你的平台）

| 平台 | 交付形式 | 下载哪个文件 | 启动方式 | 状态说明 |
| :--- | :--- | :--- | :--- | :--- |
| **macOS**（Apple Silicon `arm64` · 13+） | **原生菜单栏应用 `.dmg` 安装包** | `DoubleSlash-0.9.7-arm64.dmg` + `.sha256` | 拖入「应用程序」打开即可（需本机 Node.js `>= 18`） | 完整支持并已实机验证 |
| **macOS**（Intel `x86_64`） | **无预编译 `.dmg`，使用 CLI 脚本** | `Source code (tar.gz)` / `git clone` | `./scripts/launch-agy-cdp.sh --with-daemon` | 依赖本机 Node.js `>= 18` |
| **Windows**（`x64` / `arm64`） | **暂无 `.exe` / `.msi` 安装包，使用源码 + PowerShell 脚本** | `Source code (zip)` / `git clone` | 解压后运行 `.\scripts\launch-agy-cdp.ps1 -WithDaemon` | 零依赖免 `npm install`；脚本为扩展位，暂未在 Windows 实机回归 |
| **Linux**（`x64` / `arm64`） | **暂无 `.AppImage` / `.deb` 安装包，使用源码 + Shell 脚本** | `Source code (tar.gz)` / `git clone` | 解压后运行 `./scripts/launch-agy-cdp.linux.sh && node ./src/cli.mjs start` | 零依赖免 `npm install`；脚本为扩展位，暂未在 Linux 实机回归 |

> 全部文件均在 [GitHub Releases](https://github.com/Sennlyn/antigravity-doubleslash/releases/latest) 下载；**Node.js 零第三方依赖**，无论哪个平台都无需执行 `npm install`。

### macOS 安装包（Apple Silicon）

- **安装包**：`DoubleSlash-0.9.7-arm64.dmg`（`arm64` · macOS 13+，约 `1.1 MB`）
- **校验文件**：`DoubleSlash-0.9.7-arm64.dmg.sha256`（`shasum -a 256 -c DoubleSlash-0.9.7-arm64.dmg.sha256`）
- **运行依赖**：本机仍需安装 **Node.js `>= 18`**（应用自动探测 Homebrew / `/usr/local/bin` / nvm / volta / asdf / fnm）。

> 当前 Release 安装包采用本地 **Ad-hoc 签名**（未通过 Apple Developer ID 公证）。拖入「应用程序」后若 macOS 提示无法验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」，或执行 `xattr -cr /Applications/DoubleSlash.app`。

### 通用环境要求
- **Node.js `>= 18.0.0`**（纯原生 ESM，**零第三方依赖**，无需执行 `npm install`）。
- **Google Antigravity 桌面端**（macOS `arm64` 完整支持桌面应用与 CLI；Windows 与 Linux 目前仅提供源码 + 启动脚本形态）。

### 方式一：从源码构建 macOS 菜单栏应用

仓库 `apps/macos/` 提供原生 SwiftUI 菜单栏应用（内置 `src/` 引擎）：

```bash
git clone https://github.com/Sennlyn/antigravity-doubleslash.git
cd antigravity-doubleslash

# 仅构建 .app（输出至 apps/macos/dist/DoubleSlash.app）
./apps/macos/build.sh

# 同时生成 DMG 安装包（apps/macos/dist/DoubleSlash-0.9.7-arm64.dmg）
./apps/macos/build.sh --dmg

# 构建并安装到 /Applications/DoubleSlash.app
./apps/macos/build.sh --install
```

- 若 Antigravity 当前以普通模式运行，菜单栏面板会提示并等待你点击 **「重启 Antigravity 并启用」**，不会未经确认关闭窗口；退出 `DoubleSlash` 时自动卸载页面注入并保留 Antigravity 继续运行。首次打开的 Ad-hoc 签名放行说明见上方 [macOS 安装包](#macos-安装包apple-silicon)。

### 方式二：跨平台 CLI

> 若 Antigravity 已在运行，请先按 `Cmd + Q`（Windows / Linux 完全退出进程），否则 Electron 单实例锁会忽略新的启动参数。

**macOS：**
```bash
chmod +x ./scripts/launch-agy-cdp.sh
# 方式 A：先退出已有客户端后启动并挂载守护进程
./scripts/launch-agy-cdp.sh --with-daemon

# 方式 B：优雅重启客户端后再运行守护进程
./scripts/launch-agy-cdp.sh --restart
node ./src/cli.mjs start
```

**Windows (PowerShell)：**
```powershell
.\scripts\launch-agy-cdp.ps1 -WithDaemon
```

**Linux：**
```bash
chmod +x ./scripts/launch-agy-cdp.linux.sh
./scripts/launch-agy-cdp.linux.sh
node ./src/cli.mjs start
```

**自检状态：**
```bash
node ./src/cli.mjs doctor
```

---

## AI 推荐配置建议

| 使用场景 | 推荐方案 | 说明 |
| :--- | :--- | :--- |
| **零外发、纯离线** | 保持默认 **本地增强模式**（`--no-translate`） | 零 Token 消耗、零网络请求，中英双语意图词已覆盖常见开发场景 |
| **免费本机语义推荐** | **Ollama**（`http://127.0.0.1:11434/v1`） | 数据不出本机，推荐选用响应较快的轻量中文/多语言指令模型（如 `qwen2.5:7b`） |
| **低延迟云端推荐** | **Gemini / OpenAI 兼容 / Anthropic** | 点击「自动拉取官方模型」选用轻量 Flash / Mini / Haiku 级模型，并将「思考强度」设为 `minimal` 或 `auto`，避免推理 token 拖慢弹出响应 |

> CLI 下使用 AI 模式时，API Key 仅通过环境变量 `AGY_AI_API_KEY` 传入；macOS 菜单栏应用会将 API Key 存入系统钥匙串（Keychain），不写入任何配置文件或命令行参数。

---

## 键盘与鼠标操作

| 操作 | 作用 |
| :--- | :--- |
| 在行首或空白字符后输入 `//` | 打开悬浮面板（`https://`、路径、`///` 及中文输入法组合态不触发） |
| `//` 后继续输入文字 | 实时过滤名称、中文译文与英文说明 |
| `↑` / `↓` | 移动当前高亮行 |
| `Space` | 勾选 / 取消勾选当前项（支持跨分类多选） |
| `←` / `→` | 在 `推荐` / `Plugins` / `Skills & Rules` / `MCP` / `Agents` 间切换（不劫持 `Tab` 键） |
| `Enter` | 插入全部已选项；若尚未勾选，直接插入当前高亮项 |
| `Esc` 或再输入一个 `/`（`///`） | 立即关闭弹窗并保留普通文本 |
| 单击复选框或条目任意位置 | 勾选 / 取消勾选并保持弹窗打开 |
| 双击条目 / 点击「插入已选 (N) ↵」 | 执行插入并关闭弹窗 |
| 鼠标悬停被折叠的说明文字 | 弹出悬浮卡片查看完整说明及匹配/AI 理由 |

---

## CLI 命令与环境变量

```text
node ./src/cli.mjs [command] [options]

命令:
  start         常驻守护模式：自动连接主窗口并监听能力变更热更新（默认）
  attach        单次挂载模式：向当前主窗口注入/更新后退出（仅使用已有翻译缓存）
  doctor        运行完整环境与安全边界自检报告
  detach        在线一键卸载：移除所有主窗口内的 Shadow DOM 与事件监听
  index         只读打印当前扫描到的本地能力与脱敏 MCP 摘要
  translate     预热/刷新中文翻译缓存
  prune-cache   清理 translations-zh.json 中已失效的旧条目
  ai-test       使用合成草稿测试 AI 接口连通性（不读取聊天记录）
  list-models   从所选 AI 提供商实时拉取当前 API Key 可用的模型列表
  ollama-probe  检测本机 Ollama 状态并列出已安装模型
```

| 参数 / 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `-p, --port` / `AGY_CDP_PORT` | `9223` | 本地回环 CDP 端口（禁止 `0.0.0.0` 或远程地址） |
| `--mcp-template` / `AGY_MCP_TEMPLATE` | `[优先使用 MCP: <list>]` | 纯文本回退时的 MCP 路由提示模板 |
| `-w, --workspace` / `AGY_PICKER_WORKSPACE` | 空 | 附加扫描指定工作区下的 `.agents/` 与工程特征 |
| `--plain-text` / `AGY_PLAIN_TEXT` | 关闭 | 关闭官方原生胶囊，改用纯文本插入 |
| `--default-lang` / `AGY_DEFAULT_LANG` | `zh` | 面板默认说明语言（`zh` / `en`） |
| `--no-translate` / `AGY_NO_TRANSLATE` | 启用翻译 | 禁用谷歌翻译联网请求，严格保持纯离线 |
| `--recommend-mode` / `AGY_RECOMMEND_MODE` | `local` | 默认推荐模式（`local` / `ai`） |
| `--ai-provider` / `AGY_AI_PROVIDER` | `ollama` | `ollama` / `openai-compatible` / `gemini` / `anthropic` |
| `--ai-base-url` / `AGY_AI_BASE_URL` | 提供商默认 | 自定义接口地址（远程强制 `https://`） |
| `--ai-model` / `AGY_AI_MODEL` | 提供商默认 | 模型名称 |
| `--ai-timeout` / `AGY_AI_TIMEOUT_MS` | `6000` | 超时毫秒数（`1500`–`20000`） |
| `--ai-max-items` / `AGY_AI_MAX_ITEMS` | `6` | AI 返回推荐数量上限（`3`–`12`） |
| `--ai-thinking-level` / `AGY_AI_THINKING_LEVEL` | `auto` | `auto` / `minimal` / `low` / `medium` / `high` / `xhigh` |
| `--ai-custom-hint` / `AGY_AI_CUSTOM_HINT` | 空 | 可选推荐偏好提示 |
| `--include-auto-skills` | 关闭 | 包含标记了 `disable-slash-command: true` 的技能 |
| `--json` | 关闭 | 结构化 JSON 输出（适用于 `attach` / `doctor` / `index` / `detach` / `prune-cache` / `ai-test` / `list-models` / `ollama-probe`） |

数据目录默认位于操作系统用户标准目录（`$XDG_DATA_HOME/agy-slash-multi-picker/`，macOS/Linux 回退 `~/.local/share/agy-slash-multi-picker/`，Windows 回退 `%LOCALAPPDATA%\agy-slash-multi-picker\`），包含 `usage.json`、`translations-zh.json`（权限 `0600`）、可选自定义说明覆盖文件 `descriptions.json` 与可选出处覆盖文件 `origins.json`（键为 `plugin:<name>`、`skill:<name>` 或 `mcp:<server>`）。不会向项目目录或 Antigravity 安装目录写入任何数据。

---

## 安全边界与信任说明

1. **分发形态**：Antigravity 原生插件与 `hooks.json` 不提供输入框按键拦截和悬浮弹窗接口，因此本工具是**独立本地伴随工具**，不是 Marketplace 原生插件。
2. **`--remote-debugging-port` 风险披露**：启用 CDP 端口期间（默认 `127.0.0.1:9223`，拒绝绑定 `0.0.0.0`），本机当前用户权限下的其他本地进程理论上也可连接该回环端口访问渲染器调试接口。不用时退出并按常规方式重开 Antigravity 即可关闭调试端口。
3. **只读扫描与凭据隔离**：
   - 不修改 `/Applications/Antigravity.app`、`app.asar` 或客户端代码签名。
   - 严禁读取或修改 `~/.gemini/config/config.json`。
   - 解析 `mcp_config.json` 时自动剥离 `env`、`headers`、`token`、`key`、`args` 字段。
   - 外部翻译仅发送脱敏后的简短英文说明（跳过 `rule` 类型），可通过 `--no-translate` 关闭。
   - 开启 AI 模式后仅发送经 `redactInlineSecrets` 脱敏的当前草稿与精简候选摘要，绝不发送 `GEMINI.md` 规则正文、凭据或 `config.json`。

---

## 卸载与恢复默认状态

1. **在线即时卸载注入**（无需重启 Antigravity）：
   - 在运行 `start` 的终端按 `Ctrl + C`（或直接退出菜单栏应用 `DoubleSlash`），或手动执行：
     ```bash
     node ./src/cli.mjs detach
     ```
2. **关闭本地 CDP 端口**：完全退出 Antigravity 后，从应用程序图标正常启动即可恢复默认状态。
3. **清理文件与缓存**：删除 `/Applications/DoubleSlash.app` 或本仓库目录；如需清除本地统计与翻译缓存，一并删除 `~/.local/share/agy-slash-multi-picker/`（或对应平台的数据目录）。

---

## 开发与测试

```bash
npm test
# 或：
node --test ./tests/*.test.mjs
```

测试套件覆盖 `//` 触发与误触排除、只读扫描与敏感字段脱敏、GitHub 出处解析与严格官方分类、中英 BM25 与意图推荐、AI 推荐容错与模型拉取、翻译缓存管理、WebSocket 分帧与 CDP 目标过滤、Shadow DOM 隔离与卸载、Lexical 占位换行与 `beforeinput` 删除回归，以及全仓库零硬编码本地路径的可移植性审计（`42 / 42` 通过）。

---

## 许可证

本项目基于 [MIT License](LICENSE) 开源发布，版本变更详见 [CHANGELOG.md](CHANGELOG.md)。
