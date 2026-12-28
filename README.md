# DoubleSlash (`antigravity-doubleslash`)

面向 **Google Antigravity 桌面端（Electron）** 的零侵入本地伴随工具：在聊天主输入框中输入 `//` 时就地弹出悬浮面板，结合当前草稿内容实时推荐本机已安装的 **Skills** 与 **MCP 服务**，支持键盘/鼠标多选并一次性同步回输入框。

## 分发形态与安全边界说明

1. **并非 Marketplace 原生插件**：Antigravity 原生插件（`plugin.json`）与 `hooks.json` 生命周期仅在消息发送后执行，不提供聊天主输入框按键拦截或悬浮弹窗接口。本工具作为**独立本地伴随工具（启动脚本 + 本地 CDP 挂载进程）**运行。
2. **零侵入客户端与配置**：
   - 不修改 Antigravity 安装目录（如 macOS `/Applications/Antigravity.app`、`app.asar` 及代码签名）。
   - 对 `~/.gemini/config/` 与 `~/.gemini/antigravity/mcp/` 仅做只读扫描；禁止读取或修改 `~/.gemini/config/config.json`；解析 `mcp_config.json` 时自动剥离 `env`、`headers`、`token`、`key`、`args` 等凭据字段。
   - **受控外部能力（零模型 Token）**：默认启用实时按需谷歌翻译（在 `start` 常驻守护模式下，打开面板或筛选列表时对当前可见的未缓存英文条目通过 `POST` 请求实时补译并流式回填；仅发送已脱敏的英文功能说明，绝不发送 `env`/`headers`/`token`/`config.json` 或聊天草稿），结果永久缓存至 `~/.local/share/agy-slash-multi-picker/translations-zh.json`，断网自动回退原文；列表采用等高紧凑行（`52px`）两行摘要排布，鼠标悬浮在被折叠的说明文字上时自动弹出悬浮卡片展示全文。同时支持在用户本地数据目录放置可选的 `descriptions.json`（键为 `skill:<name>`、`plugin:<name>` 或 `mcp:<server>`）以覆盖官方/自定义中文说明。面板优先展示插件 `plugin.json` / Skill 声明的官方图标（本地 `.svg`/`.png` 经安全校验后转为 `data:` URI 去重下发，`https://` 官方图标加载失败自动回退内置 SVG）。若需严格 100% 离线，可传 `--no-translate`（或设环境变量 `AGY_NO_TRANSLATE=1`），面板内也提供 `中 / EN` 实时切换开关。
3. **`--remote-debugging-port` 本地安全边界**：
   - 本工具通过独立启动脚本传入 `--remote-debugging-port`（默认 `9223`，强制仅绑定回环地址 `127.0.0.1`，拒绝 `0.0.0.0` 或外部地址）。
   - **风险提示**：开启本地调试端口期间，本机当前系统用户权限下的其他本地进程在理论上也可连接 `127.0.0.1:<port>` 访问渲染器调试接口。使用完毕后若无需继续使用，可按下方「卸载与恢复默认状态」退出并正常重开 Antigravity。

## 环境要求

- **Node.js `>= 18.0.0`**（纯原生 ESM 实现，**零第三方依赖**，下载或克隆仓库后无需执行 `npm install` 即可直接运行）。
- **Google Antigravity 桌面端**（支持 macOS；核心 Node 代码跨平台，附带 Windows PowerShell 与 Linux 启动脚本扩展位）。

## macOS 菜单栏应用（`DoubleSlash.app`）

如果你希望以桌面应用形态使用（无需每次开终端敲命令），仓库 `apps/macos/` 提供零第三方依赖的原生 SwiftUI 菜单栏应用（`arm64` · macOS 13+，体积约 `1.6 MB`）：

```bash
# 构建 .app（输出至 apps/macos/dist/DoubleSlash.app）
./apps/macos/build.sh

# 同时生成 DMG 安装包（apps/macos/dist/DoubleSlash-<version>-arm64.dmg）
./apps/macos/build.sh --dmg

# 构建并安装到 /Applications/DoubleSlash.app
./apps/macos/build.sh --install
```

- 应用内置了零依赖的 `src/` 引擎副本，但仍依赖本机已安装 **Node.js `>= 18`**（自动探测 Homebrew / `/usr/local/bin` / nvm / volta / asdf / fnm）。
- 检测到 Antigravity 以普通模式运行时，菜单栏面板会提示并等待你点击**「重启 Antigravity 并启用」**，不会未经确认强行关闭对话窗口；退出 `DoubleSlash` 时自动卸载页面注入并保留 Antigravity 继续运行。
- 当前采用本地 **Ad-hoc 签名**（未走付费 Apple Developer ID 公证）。他人下载 `.dmg` 拖入「应用程序」后，若 macOS 提示无法验证开发者，请在「系统设置 → 隐私与安全性」点击「仍要打开」，或执行：
  ```bash
  xattr -cr /Applications/DoubleSlash.app
  ```
- **客观边界**：应用依然通过 `--remote-debugging-port`（仅绑定 `127.0.0.1`）挂载，不修改 `/Applications/Antigravity.app` 或 `~/.gemini/config/config.json`。

## CLI 快速开始

### 0. 获取仓库（零依赖，无需 `npm install`）

```bash
git clone https://github.com/Sennlyn/antigravity-doubleslash.git
cd antigravity-doubleslash
```

### 1. 以本地 CDP 模式启动 Antigravity

> 如果 Antigravity 当前已在运行，请先按 `Cmd + Q`（Windows/Linux 完全退出进程）关闭现有实例，否则 Electron 单实例锁会忽略新启动参数。

**macOS：**

```bash
chmod +x ./scripts/launch-agy-cdp.sh
# 方式 A：若已手动退出 Antigravity，直接启动并同时运行推荐器守护进程
./scripts/launch-agy-cdp.sh --with-daemon

# 方式 B：分步执行（支持 --restart 自动请求优雅退出已有实例并重开）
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

### 2. 环境自检（`doctor`）

随时运行以下命令核对 Node 版本、端口连通性、主窗口识别、输入框 DOM 探测及本地 Skill / MCP 索引数量：

```bash
node ./src/cli.mjs doctor
```

- **两档智能推荐模式（面板内 `本地 / AI` 实时切换）**：
  - **本地增强模式（默认 · 零联网 · 零 Token）**：中英双语 BM25 + 通用领域意图同义词扩展（例如输入“页面样式太丑”也能匹配前端 UI/CSS 类英语技能）+ 网页链接线索 + 插件多样性去重 + 规则降噪，并标注匹配依据。
  - **AI 智能推荐模式（可选 · 主动开启）**：输入 `//` 时先 0ms 秒出本地增强结果，再异步调用你配置的 **Ollama（本机免费）/ OpenAI 兼容（DeepSeek、SiliconFlow、OpenRouter 等）/ Gemini / Anthropic** 接口，结合当前草稿、工作区信号与已附着胶囊生成更贴合本回合的推荐及简短理由；超时或异常自动回退本地，聊天草稿仅存内存 LRU 不落盘。远程接口强制 HTTPS，API Key 仅存 **macOS 钥匙串**（CLI 下通过环境变量 `AGY_AI_API_KEY` 传入），绝不外发 `config.json`、MCP 凭据或私有规则正文。

## 交互与插入规则

在 Antigravity **聊天主输入框**中（搜索框、设置弹窗、代码编辑器等其他输入控件不会触发）：

- **触发**：在**行首**或**空白字符后**输入 `//` 即弹出面板；输入 `https://`、`http://`、`file://`、文件路径中的 `//` 或处于中文输入法拼音候选组合态时均不会误触。
- **实时过滤与推荐**：
  - 仅输入 `//` 时，自动提取输入框内除 `//` 外的已有草稿文本进行中英双语 BM25 相关性推荐；
  - 在 `Skill` / `插件` / `MCP` 各自标签页无关键词筛选时，自动将 Antigravity **官方内置**（`~/.gemini/antigravity/builtin/`）与**官方插件**（`antigravity-plugins-official`）及其所属 Skill/MCP 置顶展示；
  - `//` 后继续输入关键词（如 `//ui`、`//调试`、`//swarm`）实时过滤并高亮匹配项。
- **键盘操作**：
  - `↑` / `↓`：移动当前高亮项
  - `Space`：勾选 / 取消勾选当前项（支持跨分类多选）
  - `Tab` / `Shift + Tab`：对齐 Antigravity 客户端 Installed 页面分类，在 `推荐`、`Plugins`、`Skills & Rules`、`Agents`、`MCP` 五个标签间切换（`推荐` 覆盖含插件内置 Skill 在内的全部可插入项；`Skills & Rules` 展示独立/内置 Skill 与全局/工作区规则；`MCP` 严格对应 `mcp_config.json` 中已配置的 MCP 服务）
  - `Enter`：若已用 `Space` 勾选多项则一次性插入全部已选项；若未勾选则直接插入当前高亮项
  - `Esc` 或再敲一个 `/`（即 `///`）：立即关闭弹窗并保留普通文本
- **鼠标操作**：
  - 单击左侧复选框区域或条目任意位置：勾选 / 取消勾选（保持弹窗打开，可连续多选）
  - 点击底部 `插入已选 (N) ↵` 按钮（或按 `Enter`）：一次性插入全部已选项
  - 双击任意条目：直接插入该项并关闭弹窗
- **插入位置与编辑器同步（默认官方胶囊格式）**：
  - 默认通过 Antigravity 内置粘贴解析器直接生成原生 `contextScopeItemMention` 胶囊，自动附带官方图标、悬浮提示与跳转链接：
    - **Skill**（全局/工作区/插件技能）：插入官方 `skill-scope-item-pill`（链接至对应 `SKILL.md`）。
    - **插件**（整套扩展包）：插入官方 `plugin` 胶囊（整包引用该插件及其 Skills/MCP/Rules，带官方图标）。
    - **插件托管的 MCP**：插入官方 `plugin` 胶囊（使用插件自身 Logo）；同一插件含多个不同 MCP 服务时额外附带子服务 `textBlock` 胶囊消歧。
    - **独立 MCP 服务**：官方没有独立的 `mcpServer` 胶囊类型，采用与客户端内置 `MCP App:` 一致的 `textBlock` 胶囊（展示为 `MCP: <server>`，内部携带 `优先使用 MCP 服务 <server>` 提示文本）。
  - 自动清除触发位置的 `//<query>`，多选胶囊前置排列并自动去重；若需退回纯文本 `/skill-a` 与 `[优先使用 MCP: ...]`，传 `--plain-text` 或自定义 `--mcp-template` 即可。

## CLI 命令与参数

```text
node ./src/cli.mjs [command] [options]

命令:
  start      常驻守护模式：自动连接多窗口并监听本地 Skill/MCP 变更热更新 (默认)
  attach     单次挂载模式：向当前已打开的主窗口注入/更新后立即退出
  doctor     运行完整自检报告
  detach     在线一键卸载：移除所有主窗口内的 Shadow DOM 宿主节点与事件监听
  index      只读打印当前扫描到的 Skills 与脱敏后的 MCP 服务列表
  translate  预热/刷新 Skill 与 MCP 说明的谷歌中文翻译缓存

常用参数 / 环境变量:
  -p, --port <port>          本地 CDP 端口 (默认 9223，环境变量 AGY_CDP_PORT)
      --mcp-template <tpl>   自定义 MCP 路由提示模板，使用 <list> 占位
                             (默认 "[优先使用 MCP: <list>]"，环境变量 AGY_MCP_TEMPLATE)
  -w, --workspace <path>     可选：附加扫描指定工作区下的 .agents/skills 与工程特征
      --include-auto-skills  包含标记了 disable-slash-command: true 的技能
      --plain-text           插入纯文本 /skill 与 MCP 提示（关闭默认官方胶囊格式）
      --no-translate         禁用谷歌翻译联网请求（严格保持 100% 本地离线）
      --json                 输出结构化 JSON（适用于 doctor / index / detach）
```

本地使用频率统计、翻译缓存与可选说明覆盖默认保存在操作系统用户标准数据目录（优先 `$XDG_DATA_HOME/agy-slash-multi-picker/`，macOS/Linux 默认回退 `~/.local/share/agy-slash-multi-picker/`，Windows 回退 `%LOCALAPPDATA%\agy-slash-multi-picker\`，包含 `usage.json`、`translations-zh.json` 与可选 `descriptions.json`），不写入项目目录或客户端安装目录。注：实时按需翻译依赖 `start` 常驻守护模式保持 CDP 绑定存活；单次 `attach` 模式仅加载已有本地缓存。

## 卸载与恢复默认状态

1. **在线即时卸载页面注入**（无需重启客户端）：
   - 在运行 `start` 的终端按 `Ctrl + C`（退出时会自动调用页面 `destroy()` 清理）；或单独执行：
     ```bash
     node ./src/cli.mjs detach
     ```
   - 卸载后 `#agy-slash-multi-picker-host` Shadow DOM 宿主节点与全部事件监听器即刻移除，页面无任何残留。
2. **关闭本地 CDP 调试端口**：
   - 完全退出 Antigravity 后，按日常方式从应用程序图标启动，即恢复无调试端口的默认运行状态。
3. **彻底移除本工具**：
   - 删除本仓库文件夹；如需清除使用频率缓存，一并删除 `~/.local/share/agy-slash-multi-picker`（或对应平台的 `agy-slash-multi-picker` 数据目录）即可。

## 运行测试

```bash
npm test
# 或直接执行：
node --test ./tests/*.test.mjs
```
