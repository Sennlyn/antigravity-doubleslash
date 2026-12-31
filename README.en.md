<div align="center">

<img src="docs/assets/hero-banner.svg" alt="DoubleSlash — Inline // Multi-Select Recommender for Google Antigravity Desktop" width="100%" />

<p>
  <a href="README.md">简体中文</a> · <strong><a href="README.en.md">English</a></strong>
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
  A zero-intrusion local companion tool for <strong>Google Antigravity Desktop (Electron)</strong>.<br/>
  Type <code>//</code> in the main chat composer to surface context-aware recommendations across installed <strong>Plugins, Skills, Rules, Agents, and MCP servers</strong>, multi-select across tabs, and insert native Antigravity pills in one step.
</p>

<p>
  <a href="#preview">Preview</a> ·
  <a href="#key-innovations">Key Innovations</a> ·
  <a href="#download-and-quick-start">Download &amp; Start</a> ·
  <a href="#recommended-ai-setup">AI Setup Tips</a> ·
  <a href="#cli-and-environment-variables">CLI Reference</a> ·
  <a href="#security-and-trust-boundaries">Security Boundaries</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

</div>

---

## Preview

> All UI screenshots below are rendered from this repository's real Shadow DOM widget via headless Chrome at `2×` Retina (the final before/after card illustrates the resulting native pills), using 100% synthetic generic demo items. No personal plugins or private configs are shown. (UI copy currently defaults to Chinese with an instant `中 / EN` toggle for descriptions.)

### 1. Light Porcelain Theme · Empty-Draft `//` Frequent Picks

<img src="docs/assets/picker-light.png" alt="DoubleSlash Light Porcelain theme showing empty-draft grouped frequent picks and left-aligned origin attribution" width="100%" />

### 2. Dark Graphite Theme · Draft AI Picks + Frequent Extras

<img src="docs/assets/picker-dark.png" alt="DoubleSlash Dark Graphite theme showing grouped AI picks and frequently used extras" width="100%" />

### 3. Mid-Sentence `//` · Local Intent Recommendations & Cross-Tab Multi-Select

<img src="docs/assets/picker-local-draft.png" alt="DoubleSlash triggered mid-sentence with local intent grouping and 3 items checked across categories" width="100%" />

### 4. Live Query Filter `//test` · Substring Highlighting in `Skills & Rules`

<img src="docs/assets/picker-query-filter.png" alt="DoubleSlash live //test filter with substring highlights across Skills and Rules" width="100%" />

### 5. `EN` Description Toggle · `MCP` Tab Multi-Select & Repo Origins

<img src="docs/assets/picker-en-mcp.png" alt="DoubleSlash switched to EN original descriptions with multi-selected MCP servers" width="100%" />

### 6. Hover Detail Popover · Full Description, Match Basis & GitHub Source URL

<img src="docs/assets/picker-hover-popover.png" alt="DoubleSlash dark theme opaque hover popover displaying full description and GitHub source URL" width="100%" />

### 7. Native Pill Insertion · Cross-Category Selection with `Shift+Enter` Preserved

<img src="docs/assets/picker-pills-inserted.png" alt="DoubleSlash before/after illustration showing native official pills inserted while preserving Shift+Enter linebreaks" width="100%" />

---

## Pain Points Solved

<img src="docs/assets/workflow-comparison.en.svg" alt="Before vs After: Pain Points Solved by DoubleSlash" width="100%" />

| Pain Point | Manual Workflow | With DoubleSlash |
| :--- | :--- | :--- |
| **Scattered capabilities** | Plugins, Skills, Rules, Agents, and MCP servers live across built-in, global, and workspace directories with hard-to-recall names | Unified read-only index mirroring Antigravity's `Installed` taxonomy: only built-ins are marked `Built-in Official` and pinned first, while downloads are labeled `Other` with GitHub repo attribution |
| **Single-item entry & broken format** | One `/skill` typed at a time; MCP routing added manually without native pill metadata | Cross-category multi-select inserted in one action as native `Skill / Plugin / MCP / Rule / Agent` pills |
| **No draft-aware guidance** | Prefix-only search ignores what you are actually asking in the current turn | Extracts existing draft text (excluding `//<query>`), ranks immediately via local BM25, and optionally layers AI semantic reranking with concise reasons |
| **Fragile client patching** | Editing `app.asar` breaks macOS code signatures and stops working on every update | External `--remote-debugging-port` + isolated Shadow DOM injection keeps the app bundle and signature untouched, with one-command live detach |

---

## Key Innovations

### 1. Native Antigravity Pill Insertion
Instead of injecting plain text, DoubleSlash reuses the Antigravity composer's (Lexical) native paste parser via `ClipboardEvent('paste')` to generate real `contextScopeItemMention` pills complete with official icons, hover metadata, and navigation links:
- **Skill** → native `slashCommand` pill (linked to its `SKILL.md`)
- **Plugin** → native `plugin` pill referencing the full bundle (Skills / MCP / Rules)
- **Plugin-backed MCP** → native `plugin` pill (adds a disambiguating `MCP: <server>` pill when a plugin exposes multiple servers)
- **Standalone MCP / Rule / Agent** → `textBlock` pill aligned with built-in `MCP App:` styling carrying explicit routing text; pass `--plain-text` or `--mcp-template` anytime to fall back to plain text

### 2. Dual-Mode Recommendation (Local Default · Opt-in AI)
Switch between `Local` and `AI` directly inside the popup header:
- **Local Enhanced Mode (default · zero tokens · zero egress)**: bilingual tokenization (with CJK pronoun/particle stop-char filtering) + BM25 + 17 generic intent concepts (including a dedicated `追问澄清` group that surfaces interactive interview/questioning skills from colloquial phrases) + URL cues + local usage frequency weighting + plugin diversity dampening + rule suppression, with visible match tags.
- **AI Semantic Mode (opt-in)**: renders local results in 0ms first, then asynchronously reranks using your configured **Ollama (free local) / OpenAI-compatible / Google Gemini / Anthropic** endpoint with the redacted draft, workspace signals, soft local intent hints, and attached pills. The `72`-item candidate pool reserves the top `28` cross-type matches plus fair per-kind quotas so large Plugin/MCP counts never starve Skills.
  - **Live model discovery**: the macOS Settings panel places a `Fetch Official Models` button right beside `API Key`, querying the provider's official `/models` endpoint instead of relying on stale hardcoded lists.
  - **Configurable thinking effort**: supports `auto / minimal / low / medium / high / xhigh` (maps Gemini `2.5-*` to `thinkingBudget: 0` and newer families to `thinkingLevel` so reasoning tokens do not exhaust short timeouts), falling back silently to local results on error or timeout.
  - **In-memory LRU & race protection**: drafts are never persisted to disk, and stale requests abort automatically when the draft changes.

### 3. Native Apple Monochrome UI, Grouped Picks & Source Attribution
- Five tabs mirror Antigravity's `Plugins → Installed` page: `Recommended` | `Plugins` | `Skills & Rules` | `MCP` | `Agents` (`Agents` placed last).
- **Three `Recommended` tab states**:
  - **Empty draft (`//`)**: lists **`2–5` frequent items per category independently** (`Plugins` / `Skills` / `MCP Servers` / `Agents` / `Rules`), falling back to built-in/default items up to `min(2, available)` when usage history is sparse.
  - **With draft · AI mode**: shows grouped AI picks with inline reasons above, followed by a separate **`常用推荐` (Frequently Used)** section with up to `4` deduplicated frequent items, plus a collapsed local-expansion toggle.
  - **With draft · Local mode**: groups the draft-matched shortlist and caps it at `<= 9` items (`<= 3` per kind), with an optional expand toggle.
- **Strict built-in-only official tier & origin attribution**: only Antigravity built-ins (`~/.gemini/antigravity/builtin/`) are marked official (`官方内置`, `officialTier: 1`); marketplace or website downloads are classified as `Other` (`其他`, `officialTier: 0`). The left-aligned Source column surfaces GitHub repo origins (`owner/repo`) from `plugin.json`, `SKILL.md`, `.git/config`, or user-local `origins.json`, with the full URL shown inside the hover popover.
- **Restrained Apple monochrome palette**: solid opaque light porcelain / dark graphite sheets with zero `backdrop-filter` blur and no rainbow row washes — system blue is reserved strictly for checked checkboxes and the primary insert button.
- **On-demand real-time translation**: `start` daemon mode lazily translates visible uncached English descriptions via `POST` into a local cache (`0600` permissions) with instant `中 / EN` toggling; local SVG/PNG logos are path-checked, script-sanitized, and deduplicated via `logoMap`.

### 4. Zero-Intrusion CDP & Native macOS Menu Bar App
- Zero third-party Node.js dependencies — clone and run with no `npm install`.
- Scoped strictly to the main chat composer (ignores search bars, settings dialogs, Monaco, and terminals), respects `event.isComposing` for CJK IMEs, and ignores `https://`, `http://`, `file://`, file paths, and `///`.
- Native SwiftUI menu bar app in `apps/macos/` (`arm64` · macOS 13+, ~`2.6 MB` `.app` / ~`1.1 MB` `.dmg`) featuring `LSMultipleInstancesProhibited` + POSIX `flock` single-instance locking, `--exit-on-stdin-eof` orphan daemon cleanup, `SMAppService` launch at login, **macOS Keychain** API key storage, and on-demand **Check for Updates** (GitHub Releases API with rate-limit-free web redirect fallback).

---

## Architecture & Security Boundaries

<img src="docs/assets/architecture.en.svg" alt="DoubleSlash Zero-Intrusion Route A CDP Architecture and Security Boundaries" width="100%" />

---

## Download and Quick Start

### Downloads by Platform

| Platform | Package Format | File to Download | How to Run | Status |
| :--- | :--- | :--- | :--- | :--- |
| **macOS** (Apple Silicon `arm64` · 13+) | **Native menu bar app (`.dmg` installer)** | `DoubleSlash-0.9.7-arm64.dmg` + `.sha256` | Drag to Applications and launch (requires Node.js `>= 18`) | Fully supported & verified |
| **macOS** (Intel `x86_64`) | **No prebuilt `.dmg`; CLI script** | `Source code (tar.gz)` / `git clone` | `./scripts/launch-agy-cdp.sh --with-daemon` | Requires Node.js `>= 18` |
| **Windows** (`x64` / `arm64`) | **No `.exe` / `.msi` installer yet; source + PowerShell script** | `Source code (zip)` / `git clone` | Extract and run `.\scripts\launch-agy-cdp.ps1 -WithDaemon` | Zero deps (no `npm install`); starter script, not yet tested on Windows |
| **Linux** (`x64` / `arm64`) | **No `.AppImage` / `.deb` installer yet; source + Shell script** | `Source code (tar.gz)` / `git clone` | Extract and run `./scripts/launch-agy-cdp.linux.sh && node ./src/cli.mjs start` | Zero deps (no `npm install`); starter script, not yet tested on Linux |

> All files are published on [GitHub Releases](https://github.com/Sennlyn/antigravity-doubleslash/releases/latest). The Node engine has **zero third-party dependencies** — no `npm install` needed on any OS.

### macOS Installer (Apple Silicon)

- **Installer**: `DoubleSlash-0.9.7-arm64.dmg` (`arm64` · macOS 13+, ~`1.1 MB`)
- **Checksum**: `DoubleSlash-0.9.7-arm64.dmg.sha256` (`shasum -a 256 -c DoubleSlash-0.9.7-arm64.dmg.sha256`)
- **Runtime prerequisite**: **Node.js `>= 18`** installed on your machine (auto-detected from Homebrew, `/usr/local/bin`, nvm, volta, asdf, or fnm).

> Release builds are **Ad-hoc signed** (no paid Apple Developer ID notarization). If Gatekeeper blocks first launch, allow it under *System Settings → Privacy & Security*, or run `xattr -cr /Applications/DoubleSlash.app`.

### Requirements
- **Node.js `>= 18.0.0`** (pure native ESM, **zero third-party dependencies** — no `npm install`).
- **Google Antigravity Desktop** (full native app + CLI on macOS `arm64`; Windows and Linux currently ship as source + launcher scripts only).

### Option 1: Build the macOS Menu Bar App from Source

`apps/macos/` builds the native SwiftUI menu bar app bundling the zero-dependency `src/` engine:

```bash
git clone https://github.com/Sennlyn/antigravity-doubleslash.git
cd antigravity-doubleslash

# Build .app (outputs apps/macos/dist/DoubleSlash.app)
./apps/macos/build.sh

# Build .app and DMG (apps/macos/dist/DoubleSlash-0.9.7-arm64.dmg)
./apps/macos/build.sh --dmg

# Build and install to /Applications/DoubleSlash.app
./apps/macos/build.sh --install
```

- When Antigravity is running without CDP enabled, the menu bar popover prompts you to click **Restart Antigravity & Enable** rather than force-closing open chats. Quitting `DoubleSlash` detaches the injected UI while leaving Antigravity running. See [macOS Installer](#macos-installer-apple-silicon) above for the Ad-hoc signing note.

### Option 2: Cross-Platform CLI

> Quit any running Antigravity instance first (`Cmd + Q` on macOS, full exit on Windows/Linux), otherwise Electron's single-instance lock ignores the new debugging flag.

**macOS:**
```bash
chmod +x ./scripts/launch-agy-cdp.sh
# Option A: launch Antigravity with CDP and start the daemon together
./scripts/launch-agy-cdp.sh --with-daemon

# Option B: gracefully restart Antigravity, then start the daemon
./scripts/launch-agy-cdp.sh --restart
node ./src/cli.mjs start
```

**Windows (PowerShell):**
```powershell
.\scripts\launch-agy-cdp.ps1 -WithDaemon
```

**Linux:**
```bash
chmod +x ./scripts/launch-agy-cdp.linux.sh
./scripts/launch-agy-cdp.linux.sh
node ./src/cli.mjs start
```

**Run diagnostics:**
```bash
node ./src/cli.mjs doctor
```

---

## Recommended AI Setup

| Goal | Recommended Setup | Notes |
| :--- | :--- | :--- |
| **Strict offline / zero egress** | Default **Local mode** + `--no-translate` | Zero tokens, zero network traffic; bilingual intent expansion handles common dev prompts |
| **Free local semantic ranking** | **Ollama** (`http://127.0.0.1:11434/v1`) | Drafts never leave your machine; fast multilingual instruct models (e.g. `qwen2.5:7b`) work well |
| **Low-latency cloud ranking** | **Gemini / OpenAI-compatible / Anthropic** | Use *Fetch Official Models* to select a lightweight Flash / Mini / Haiku tier model and set thinking effort to `minimal` or `auto` so reasoning tokens do not trigger timeouts |

> In CLI mode, API keys are passed solely through `AGY_AI_API_KEY`. The macOS app stores API keys in macOS Keychain — never in config files or CLI arguments.

---

## Keyboard & Mouse Controls

| Action | Behavior |
| :--- | :--- |
| Type `//` at line start or after whitespace | Open the popup (`https://`, paths, `///`, and IME composition are ignored) |
| Type after `//` | Filter names, Chinese translations, and English descriptions live |
| `↑` / `↓` | Move highlighted row |
| `Space` | Toggle checkbox selection (multi-select across tabs) |
| `←` / `→` | Cycle `Recommended` / `Plugins` / `Skills & Rules` / `MCP` / `Agents` (`Tab` is left untouched) |
| `Enter` | Insert all checked items, or insert the highlighted row if none are checked |
| `Esc` or third `/` (`///`) | Close popup and keep plain text |
| Single-click checkbox or row | Toggle selection without closing the popup |
| Double-click row / click `Insert (N) ↵` | Insert selection and close |
| Hover truncated description | Open floating popover with full description and match/AI reason |

---

## CLI and Environment Variables

```text
node ./src/cli.mjs [command] [options]

Commands:
  start         Watch daemon: auto-attach Hub windows and hot-reload index changes (default)
  attach        One-shot inject/update into currently open windows (cache-only translation)
  doctor        Run diagnostics for Node version, CDP safety, composer probe, and index counts
  detach        Live uninstall: remove Shadow DOM host and listeners across all Hub windows
  index         Read-only dump of discovered Skills and sanitized MCP summaries
  translate     Warm/refresh the Google Translate Chinese description cache
  prune-cache   Remove stale hashes from translations-zh.json
  ai-test       Test AI endpoint connectivity using a synthetic draft (never reads chats)
  list-models   Fetch available models from the selected AI provider using your API key
  ollama-probe  Check local Ollama availability and list installed models
```

| Flag / Env Var | Default | Description |
| :--- | :--- | :--- |
| `-p, --port` / `AGY_CDP_PORT` | `9223` | Loopback CDP port (non-loopback hosts rejected) |
| `--mcp-template` / `AGY_MCP_TEMPLATE` | `[优先使用 MCP: <list>]` | MCP routing hint template for plain-text fallback |
| `-w, --workspace` / `AGY_PICKER_WORKSPACE` | empty | Optional workspace path to scan `.agents/` and project signals |
| `--plain-text` / `AGY_PLAIN_TEXT` | off | Insert plain `/skill` text instead of native pills |
| `--default-lang` / `AGY_DEFAULT_LANG` | `zh` | Default description language (`zh` / `en`) |
| `--no-translate` / `AGY_NO_TRANSLATE` | enabled | Disable Google Translate requests for strict offline mode |
| `--recommend-mode` / `AGY_RECOMMEND_MODE` | `local` | Default recommendation mode (`local` / `ai`) |
| `--ai-provider` / `AGY_AI_PROVIDER` | `ollama` | `ollama` / `openai-compatible` / `gemini` / `anthropic` |
| `--ai-base-url` / `AGY_AI_BASE_URL` | provider default | Custom endpoint URL (remote requires `https://`) |
| `--ai-model` / `AGY_AI_MODEL` | provider default | Model identifier |
| `--ai-timeout` / `AGY_AI_TIMEOUT_MS` | `6000` | Timeout in ms (`1500`–`20000`) |
| `--ai-max-items` / `AGY_AI_MAX_ITEMS` | `6` | Max AI picks (`3`–`12`) |
| `--ai-thinking-level` / `AGY_AI_THINKING_LEVEL` | `auto` | `auto` / `minimal` / `low` / `medium` / `high` / `xhigh` |
| `--ai-custom-hint` / `AGY_AI_CUSTOM_HINT` | empty | Optional recommendation preference hint |
| `--include-auto-skills` | off | Include skills marked `disable-slash-command: true` |
| `--json` | off | Structured JSON output (`attach` / `doctor` / `index` / `detach` / `prune-cache` / `ai-test` / `list-models` / `ollama-probe`) |

User-local caches live in the OS standard data directory (`$XDG_DATA_HOME/agy-slash-multi-picker/`, falling back to `~/.local/share/agy-slash-multi-picker/` on macOS/Linux or `%LOCALAPPDATA%\agy-slash-multi-picker\` on Windows): `usage.json`, `translations-zh.json` (`0600`), optional `descriptions.json` overrides, and optional `origins.json` source URL overrides (`plugin:<name>`, `skill:<name>`, or `mcp:<server>`). Nothing is written inside the repo or Antigravity installation directory.

---

## Security and Trust Boundaries

1. **Distribution model**: Antigravity's native plugin format and `hooks.json` expose no chat-composer key interception or floating popup API. DoubleSlash operates as a **standalone local companion tool**, not a native Marketplace plugin.
2. **`--remote-debugging-port` disclosure**: While running in CDP mode (default `127.0.0.1:9223`, refusing `0.0.0.0`), other local processes running under the same OS user can theoretically connect to the loopback renderer debugger. Quit and relaunch Antigravity normally to close the port.
3. **Read-only discovery & secret isolation**:
   - Never modifies `/Applications/Antigravity.app`, `app.asar`, or its code signature.
   - Never reads or modifies `~/.gemini/config/config.json`.
   - Strips `env`, `headers`, `token`, `key`, and `args` when reading `mcp_config.json`.
   - Translation sends only sanitized short English descriptions (skips `rule` items); disable completely with `--no-translate`.
   - Opt-in AI mode sends only the inline-secret-redacted draft and concise candidate summaries — never `GEMINI.md` rule bodies, credentials, or `config.json`.

---

## Uninstall and Restore Defaults

1. **Live detach** (no restart required): press `Ctrl + C` in the `start` terminal, quit `DoubleSlash.app`, or run:
   ```bash
   node ./src/cli.mjs detach
   ```
2. **Close the CDP port**: quit Antigravity completely and relaunch it normally from its app icon.
3. **Remove files & caches**: delete `/Applications/DoubleSlash.app` or this repository directory; optionally delete `~/.local/share/agy-slash-multi-picker/` (or your platform's equivalent data directory).

---

## Development and Tests

```bash
npm test
# or:
node --test ./tests/*.test.mjs
```

The suite covers `//` trigger and false-positive guards, read-only discovery and secret redaction, GitHub origin parsing and strict built-in classification, bilingual BM25 and intent expansion, AI error fallback and model discovery, translation caching, RFC 6455 WebSocket framing and CDP target filtering, Shadow DOM isolation and teardown, Lexical managed-linebreak and `beforeinput` deletion regression, and a repo-wide audit preventing hardcoded local usernames or paths (`42 / 42` passing).

---

## License

Licensed under the [MIT License](LICENSE). See [CHANGELOG.md](CHANGELOG.md) for release history.
