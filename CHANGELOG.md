# Changelog

All notable changes to **DoubleSlash (`antigravity-doubleslash`)** are documented in this file.

## [0.9.7] - 2026-12-31

- **Official Pill Insertion Fix (`<br>` & Existing Pills)**: Fixed native `contextScopeItemMention` pills silently falling back to plain text in Antigravity `2.43.1` (Chromium `152` + Lexical) when typing `//` right after a `Shift+Enter` line break or an existing decorator pill. Switched Lexical range deletions in `execRangeEdit` to dispatch `InputEvent('beforeinput', { inputType: 'deleteContentBackward' })` first (avoiding Chromium's silent no-op `execCommand('delete')`), added `isDummyLexicalBr()` to ignore `<br data-lexical-managed-linebreak="true">` in snapshot/offset traversal, fixed `confirmSelection` fallback from `DEFAULT_MCP_TEMPLATE` to `DEFAULT_MCP_TPL`, and added a regression test (`42 / 42` passing).
- **In-App Check for Updates (`apps/macos/`)**: Added on-demand update checking in both the menu bar popover footer and *Settings → 关于*, querying GitHub Releases API (`releases/latest`) with a rate-limit-free `HEAD` web redirect fallback (`/releases/tag/<tag>`), semantic version comparison (`aheadOfLatest` / `upToDate` / `available`), strict HTTPS GitHub host validation, release notes preview, and clear Ad-hoc `.dmg` download guidance.
- **macOS Startup & Polling Stability**: Added an `isRefreshingStatus` re-entrancy guard in `RuntimeManager.refreshStatus` to prevent overlapping `doctor --json` subprocesses during polling, and skipped synchronous Keychain reads during `runQuickSync` (Node detection / `detach`) via `enrichedEnvironment(includeApiKey: false)` so startup never blocks on a Keychain prompt.

## [0.9.6] - 2026-12-29

- **Questioning / Interview Intent Recall**: Added a dedicated `追问澄清` intent concept (`问我 / 追问 / 拷问 / 拿不准 / interview / questionnaire / clarify / stress-test`) separated from generic reasoning, plus `CJK_STOP_CHARS` single-character Chinese pronoun filtering (`我 / 你 / 的 / 了 / 个 / 帮`) so interactive interview skills surface at the top instead of unrelated generic tools.
- **Balanced AI Candidate Pool (`48` → `72`) & Prompt Upgrade**: Reserved top cross-type matches (`28`) and fair per-kind quotas (`skill ≤ 20`, `plugin ≤ 14`, `mcp ≤ 14`, `agent ≤ 6`) so large Plugin/MCP counts never starve Skills; upgraded `SYSTEM_PROMPT` with spoken-intent routing, sibling variant retention, calibrated score thresholds, concrete `reason` rules, and `matchedLocalIntents` soft hints.
- **Empty-Draft Frequent Recommendations**: Typing `//` with no draft now picks `2–5` frequent items **per category independently** (capped at `5` used items, padded to `min(2, available)` when usage history is sparse).
- **AI Picks + Frequent Extras**: When a draft is typed in AI mode, `推荐` now shows AI picks grouped by type followed by a dedicated `常用推荐` section containing up to `4` deduplicated frequently used items.
- **Tab Order**: Moved `Agents` to the end (`推荐 / Plugins / Skills & Rules / MCP / Agents`).

## [0.9.5] - 2026-12-29

- **Apple Native Monochrome UI**: Removed rainbow category color washes (blue/orange/purple row tints, icon halos, and chips). Standardized light porcelain and dark graphite surfaces to neutral monochrome hierarchy with system blue reserved strictly for checked checkboxes and the primary insert button.
- **Curated & Grouped `Recommended` Tab**: Grouped items under clean section headers (`Plugins` / `Skills` / `MCP Servers` / `Agents` / `Rules`). AI mode now displays only AI picks (`1–6` items with inline reasons) plus a collapsed local-expansion link; Local mode caps the default shortlist at `<= 9` items (`<= 3` per kind) and drops noisy `文本匹配` tags.
- **Left-Aligned Source Column & Strict Built-in Classification**: Left-aligned the Source column header and cells with room for GitHub repo attribution (`owner/repo`). Redefined official classification strictly to Antigravity built-ins (`~/.gemini/antigravity/builtin/`, `officialTier: 1`); marketplace/website downloads are classified as `其他` (`officialTier: 0`). Added dynamic origin extraction from `plugin.json` (`repository`/`homepage`/`url`), `SKILL.md` frontmatter, `.git/config`, and user-local `origins.json`, displayed in both the row subtitle and hover popover (`出处：https://...`).
- **Keyboard Navigation Change**: Replaced `Tab` / `Shift+Tab` category cycling with `←` / `→` arrow keys so `Tab` is no longer intercepted.
- **AI Cache Fix**: Included `customHint` and `maxItems` in `hashDraftContext` so Settings updates take effect immediately.

## [0.9.4] - 2026-12-28 (`0bf2cb9`)

- **Native macOS Menu Bar App (`apps/macos/`)**: SwiftUI + AppKit (`arm64`, macOS 13.0+), Ad-hoc signed, bundling the zero-dependency Node engine (~`2.4 MB` `.app`, ~`1.0 MB` `.dmg`). Includes `SMAppService` launch at login, grouped Settings (`通用` / `AI 推荐` / `连接与插入` / `诊断` / `关于`), `LSMultipleInstancesProhibited` + POSIX `flock` single-instance lock, and `--exit-on-stdin-eof` daemon lifecycle cleanup.
- **Dual-Mode Recommendation Engine**: Default zero-network **Local Enhanced Mode** (bilingual BM25 + 16 generic intent concepts + URL cue + diversity dampening + rule suppression + match reasons) and opt-in **AI Semantic Mode** (Ollama local free, OpenAI-compatible, Google Gemini, Anthropic; HTTPS-only remote, inline secret redaction, in-memory LRU cache, automatic local fallback, macOS Keychain storage).
- **Live Official Model Discovery**: Added `list-models` CLI command and a `自动拉取官方模型` button beside `API Key` in Settings, replacing static hardcoded cloud model lists.
- **Configurable Thinking Effort**: Added `auto / minimal / low / medium / high / xhigh` selector across Gemini (`thinkingLevel` / `thinkingBudget: 0` for `2.5-*`), OpenAI-compatible, and Anthropic endpoints, plus thought-part filtering and detailed HTTP error diagnostics.
- **CLI & Maintenance**: Added `ai-test`, `ollama-probe`, `list-models`, `prune-cache`, and `--default-lang zh|en`.
- **Fixes**: Fixed `RuntimeManager` delayed `terminationHandler` race, cleaned `apps/macos/build/` staging output after DMG creation so Spotlight does not index stale builds, and refined `SettingsView` row layout with a show/hide API Key toggle.

## [0.7.0] - 2026-12-28 (`b417c55`)

- **Aligned Taxonomy**: Updated popup tabs to mirror Antigravity `Plugins → Installed`: `推荐` / `Plugins` / `Skills & Rules` / `Agents` / `MCP`.
- **Built-in & Official Discovery**: Added discovery for `~/.gemini/antigravity/builtin/` (built-in plugins and skills, tier `2`) and official marketplace plugins (`antigravity-plugins-official`, tier `1`), pinning official items ahead in each tab.
- **Uniform Rows & Hover Popover**: Standardized row height to `52px` with 2-line clamp and an opaque floating `.desc-popover` card on hover for full descriptions and match details.
- **Rules & Agents Support**: Added read-only discovery and insertion handling for `rule` and `agent` entries while skipping `rule` entries in external translation.

## [0.4.0] - 2026-12-28 (`94174a2`)

- **Official Native Pills**: Inserted native `contextScopeItemMention` pills (`slashCommand`, `plugin`, and `textBlock` MCP disambiguation) via Lexical `ClipboardEvent('paste')`, with `--plain-text` fallback.
- **Apple Solid Ceramic / Graphite UI**: Multi-column CSS Grid Shadow DOM sheet with zero `backdrop-filter` blur, sliding segmented controls, fixed-height docked selection tray, and sanitized official logo rendering via `logoMap`.
- **Real-time On-demand Translation**: Switched to batched `POST` Google Translate requests for visible uncached English summaries (`0600` local cache), supporting full untruncated descriptions and optional user-local `descriptions.json` overrides.

## [0.1.2] - 2026-12-28 (`2a28cd4`)

- Initial zero-dependency Node.js (`>= 18`, ESM) companion release with loopback-only CDP client (`127.0.0.1:9223`), read-only Skill/Plugin/MCP discovery with credential stripping, IME-safe `//` trigger detection, bilingual BM25 ranking, Shadow DOM multi-select picker, `doctor` diagnostics, `detach` cleanup, and launch scripts for macOS, Windows, and Linux.
