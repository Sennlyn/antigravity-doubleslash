/**
 * Encapsulated Shadow DOM stylesheet for DoubleSlash (`#agy-slash-multi-picker-host`).
 *
 * Visual Direction: Apple macOS solid ceramic / graphite sheet (ZERO backdrop-filter blur).
 * High-contrast opaque layers, specular hairline top highlight, multi-layer ambient shadow,
 * multi-column CSS Grid (Checkbox | Name & Kind | Description | Source), unified inline SVGs,
 * sliding segmented-control thumbs, and a fixed-height docked selection tray (zero CLS jump).
 */

export const PICKER_SHADOW_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483640;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.surface {
  /* Light mode: Apple macOS Solid Porcelain */
  --p-surface: #FFFFFF;
  --p-surface-well: #F5F5F7;
  --p-surface-header: #FAFAFC;
  --p-surface-thumb: #FFFFFF;
  --p-surface-hover: #F2F2F5;
  --p-border: rgba(0, 0, 0, 0.08);
  --p-border-strong: rgba(0, 0, 0, 0.14);
  --p-rim: rgba(255, 255, 255, 0.96);

  --p-ink: #1D1D1F;
  --p-ink-secondary: #48484D;
  --p-ink-tertiary: #66666B;

  --p-skill: #0071E3;
  --p-skill-text: #0066CC;
  --p-skill-bg: #EBF4FF;
  --p-skill-ring: rgba(0, 113, 227, 0.24);

  --p-mcp: #C76A00;
  --p-mcp-text: #A35500;
  --p-mcp-bg: #FFF5E6;
  --p-mcp-ring: rgba(199, 106, 0, 0.26);

  --p-plugin: #6842C2;
  --p-plugin-text: #5B38AE;
  --p-plugin-bg: #F3EFFD;
  --p-plugin-ring: rgba(104, 66, 194, 0.24);

  --p-checked-row: #F4F9FF;
  --p-checked-row-mcp: #FFFBF4;
  --p-checked-row-plugin: #FAF8FF;

  --p-thumb-shadow: 0 1px 2px rgba(0, 0, 0, 0.10), 0 0 0 0.5px rgba(0, 0, 0, 0.04);
  --p-sheet-shadow:
    0 0 0 0.5px rgba(0, 0, 0, 0.09),
    0 10px 24px -6px rgba(0, 0, 0, 0.10),
    0 26px 60px -14px rgba(0, 0, 0, 0.16);

  --p-kbd-bg: #FFFFFF;
  --p-kbd-border: rgba(0, 0, 0, 0.14);
  --p-kbd-shadow: 0 1px 0 rgba(0, 0, 0, 0.08);
  --p-scroll-thumb: rgba(0, 0, 0, 0.16);

  --p-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --p-spring: cubic-bezier(0.34, 1.42, 0.64, 1);

  --p-cols: 42px minmax(185px, 214px) minmax(0, 1fr) 152px;

  position: fixed;
  width: min(930px, calc(100vw - 28px));
  max-height: min(520px, calc(100vh - 130px));
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
  color: var(--p-ink);
  border-radius: 16px;
  box-shadow: inset 0 1px 0 0 var(--p-rim), var(--p-sheet-shadow);
  overflow: hidden;
  pointer-events: auto;
  user-select: none;
  opacity: 0;
  transform: translate3d(0, 8px, 0) scale(0.985);
  transition: opacity 150ms var(--p-ease-out), transform 200ms var(--p-ease-out);
  will-change: transform, opacity;
}

.surface[data-placement="below"] {
  transform-origin: top center;
  transform: translate3d(0, -8px, 0) scale(0.985);
}

.surface[data-placement="above"] {
  transform-origin: bottom center;
}

.surface[data-open="true"] {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
}

.surface[data-theme="dark"] {
  /* Dark mode: Apple macOS Solid Graphite */
  --p-surface: #1C1C1E;
  --p-surface-well: #2C2C2E;
  --p-surface-header: #222225;
  --p-surface-thumb: #48484A;
  --p-surface-hover: #28282B;
  --p-border: rgba(255, 255, 255, 0.09);
  --p-border-strong: rgba(255, 255, 255, 0.16);
  --p-rim: rgba(255, 255, 255, 0.10);

  --p-ink: #F5F5F7;
  --p-ink-secondary: #D1D1D6;
  --p-ink-tertiary: #98989D;

  --p-skill: #0A84FF;
  --p-skill-text: #64B5FF;
  --p-skill-bg: #182C42;
  --p-skill-ring: rgba(10, 132, 255, 0.36);

  --p-mcp: #FF9F0A;
  --p-mcp-text: #FFB84D;
  --p-mcp-bg: #332718;
  --p-mcp-ring: rgba(255, 159, 10, 0.36);

  --p-plugin: #A78BFA;
  --p-plugin-text: #C4B5FD;
  --p-plugin-bg: #29223B;
  --p-plugin-ring: rgba(167, 139, 250, 0.36);

  --p-checked-row: #172433;
  --p-checked-row-mcp: #2A2218;
  --p-checked-row-plugin: #241F32;

  --p-thumb-shadow: 0 1px 3px rgba(0, 0, 0, 0.36), 0 0 0 0.5px rgba(255, 255, 255, 0.08);
  --p-sheet-shadow:
    0 0 0 0.5px rgba(255, 255, 255, 0.12),
    0 12px 28px -6px rgba(0, 0, 0, 0.50),
    0 32px 72px -16px rgba(0, 0, 0, 0.64);

  --p-kbd-bg: #2C2C2E;
  --p-kbd-border: rgba(255, 255, 255, 0.14);
  --p-kbd-shadow: 0 1px 0 rgba(0, 0, 0, 0.35);
  --p-scroll-thumb: rgba(255, 255, 255, 0.22);
}

.surface[hidden] {
  display: none !important;
  pointer-events: none !important;
}

/* Header command bar */
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  background: var(--p-surface-header);
  border-bottom: 1px solid var(--p-border);
  flex-shrink: 0;
}

.query-box {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  flex: 1;
}

.slash-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 8px;
  border-radius: 7px;
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: -0.04em;
  color: var(--p-skill-text);
  background: var(--p-skill-bg);
  box-shadow: inset 0 0 0 1px var(--p-skill-ring);
  flex-shrink: 0;
}

.query-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.query-text {
  font-size: 13px;
  font-weight: 600;
  color: var(--p-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  letter-spacing: -0.01em;
}

.query-text.is-placeholder {
  color: var(--p-ink-secondary);
  font-weight: 500;
  font-size: 12.5px;
}

.context-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--p-skill-text);
  background: var(--p-skill-bg);
  flex-shrink: 0;
}

.context-badge[hidden] {
  display: none !important;
}

.header-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* Apple Segmented Control with sliding solid thumb */
.segmented {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 9px;
  background: var(--p-surface-well);
  box-shadow: inset 0 0 0 0.5px var(--p-border);
}

.seg-thumb {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 0;
  border-radius: 7px;
  background: var(--p-surface-thumb);
  box-shadow: var(--p-thumb-shadow);
  pointer-events: none;
  transform: translate3d(2px, 0, 0);
  width: 0;
  transition: transform 240ms var(--p-ease-out), width 240ms var(--p-ease-out);
  will-change: transform, width;
}

.tab-btn,
.lang-btn,
.mode-btn {
  position: relative;
  z-index: 1;
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--p-ink-secondary);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  padding: 6px 7.5px;
  border-radius: 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transition: color 150ms ease;
}

.tab-btn:hover,
.lang-btn:hover,
.mode-btn:hover {
  color: var(--p-ink);
}

.tab-btn[aria-selected="true"],
.lang-btn[aria-pressed="true"],
.mode-btn[aria-pressed="true"] {
  color: var(--p-ink);
  font-weight: 600;
}

.lang-btn,
.mode-btn {
  padding: 6px 7.5px;
  font-size: 11px;
}

.mode-btn[data-mode="ai"][aria-pressed="true"] {
  color: var(--p-plugin-text);
}

.ai-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  white-space: nowrap;
  color: var(--p-plugin-text);
  background: var(--p-plugin-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-plugin-ring);
}

.ai-status[data-state="warn"] {
  color: var(--p-mcp-text);
  background: var(--p-mcp-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-mcp-ring);
}

.ai-status[hidden] {
  display: none !important;
}

.tab-count {
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 10px;
  font-weight: 600;
  color: var(--p-ink-tertiary);
  background: rgba(0, 0, 0, 0.05);
  padding: 1.5px 5px;
  border-radius: 999px;
}

.surface[data-theme="dark"] .tab-count {
  background: rgba(255, 255, 255, 0.09);
}

.tab-btn[aria-selected="true"] .tab-count {
  color: var(--p-ink-secondary);
}

.trans-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  color: var(--p-ink-tertiary);
  white-space: nowrap;
}

.trans-status[hidden] {
  display: none !important;
}

.trans-spinner {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 1.5px solid var(--p-border-strong);
  border-top-color: var(--p-skill);
  animation: p-spin 0.8s linear infinite;
}

@keyframes p-spin {
  to { transform: rotate(360deg); }
}

/* Multi-column table header */
.col-head {
  display: grid;
  grid-template-columns: var(--p-cols);
  align-items: center;
  padding: 6px 14px 6px 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--p-ink-tertiary);
  background: var(--p-surface);
  border-bottom: 1px solid var(--p-border);
  flex-shrink: 0;
  letter-spacing: 0.01em;
}

.col-head-check {
  text-align: center;
}

.col-head-source {
  text-align: right;
  padding-right: 4px;
}

.col-head-name {
  padding-left: 2px;
}

.col-head-desc {
  padding-left: 8px;
}

/* Candidate list */
.list {
  margin: 0;
  padding: 6px;
  list-style: none;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 180px;
  max-height: min(370px, calc(100vh - 280px));
  background: var(--p-surface);
  scrollbar-width: thin;
  scrollbar-color: var(--p-scroll-thumb) transparent;
}

.list::-webkit-scrollbar {
  width: 7px;
}

.list::-webkit-scrollbar-thumb {
  background: var(--p-scroll-thumb);
  border: 2px solid transparent;
  background-clip: padding-box;
  border-radius: 999px;
}

.row {
  display: grid;
  grid-template-columns: var(--p-cols);
  align-items: center;
  height: 52px;
  padding: 0 8px 0 0;
  border-radius: 10px;
  overflow: hidden;
  cursor: pointer;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}

.row + .row {
  margin-top: 2px;
}

.row:hover {
  background: var(--p-surface-hover);
}

.row[data-checked="true"] {
  background: var(--p-checked-row);
}

.row[data-kind="mcp"][data-checked="true"] {
  background: var(--p-checked-row-mcp);
}

.row[data-badge-tone="plugin"][data-checked="true"] {
  background: var(--p-checked-row-plugin);
}

/* Full rounded selection ring — zero one-sided accent bars */
.row[data-active="true"] {
  background: var(--p-skill-bg);
  box-shadow: inset 0 0 0 1px var(--p-skill-ring);
}

.row[data-kind="mcp"][data-active="true"] {
  background: var(--p-mcp-bg);
  box-shadow: inset 0 0 0 1px var(--p-mcp-ring);
}

.row[data-badge-tone="plugin"][data-active="true"] {
  background: var(--p-plugin-bg);
  box-shadow: inset 0 0 0 1px var(--p-plugin-ring);
}

/* Column 1: Generous full-row-height checkbox hit zone */
.check-hit {
  appearance: none;
  border: 0;
  background: transparent;
  width: 100%;
  height: 100%;
  padding: 0;
  margin: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.check {
  width: 17px;
  height: 17px;
  border-radius: 5.5px;
  border: 1.5px solid var(--p-border-strong);
  background: var(--p-surface);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  transition: transform 190ms var(--p-spring), background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}

.check-hit:hover .check,
.row:hover .check {
  border-color: var(--p-ink-tertiary);
}

.check-hit:hover .check {
  box-shadow: 0 0 0 3px var(--p-skill-bg);
}

.row[data-kind="mcp"] .check-hit:hover .check {
  box-shadow: 0 0 0 3px var(--p-mcp-bg);
}

.row[data-badge-tone="plugin"] .check-hit:hover .check {
  box-shadow: 0 0 0 3px var(--p-plugin-bg);
}

.row[data-checked="true"] .check {
  background: var(--p-skill);
  border-color: var(--p-skill);
  transform: scale(1.05);
}

.row[data-kind="mcp"][data-checked="true"] .check {
  background: var(--p-mcp);
  border-color: var(--p-mcp);
}

.row[data-badge-tone="plugin"][data-checked="true"] .check {
  background: var(--p-plugin);
  border-color: var(--p-plugin);
}

.check svg {
  width: 11px;
  height: 11px;
  stroke: #FFFFFF;
  stroke-width: 2.3;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 16;
  stroke-dashoffset: 16;
  opacity: 0;
  pointer-events: none;
  transition: stroke-dashoffset 190ms var(--p-ease-out), opacity 100ms ease;
}

.row[data-checked="true"] .check svg {
  stroke-dashoffset: 0;
  opacity: 1;
}

/* Column 2: Name + Icon + Type sub-label */
.cell-name {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  height: 100%;
  padding: 0 6px 0 2px;
}

.kind-icon {
  width: 26px;
  height: 26px;
  border-radius: 7.5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--p-skill-text);
  background: var(--p-skill-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-skill-ring);
}

.row[data-kind="mcp"] .kind-icon {
  color: var(--p-mcp-text);
  background: var(--p-mcp-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-mcp-ring);
}

.row[data-badge-tone="plugin"] .kind-icon {
  color: var(--p-plugin-text);
  background: var(--p-plugin-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-plugin-ring);
}

.row[data-badge-tone="rule"] .kind-icon,
.row[data-badge-tone="agent"] .kind-icon {
  color: var(--p-ink-secondary);
  background: var(--p-surface-well);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
}

.kind-icon.has-logo {
  background: var(--p-surface);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
  padding: 3px;
}

.kind-icon.has-logo img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  border-radius: 4px;
}

.kind-icon svg {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  stroke-width: 1.75;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.name-stack {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.item-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
  color: var(--p-ink);
  letter-spacing: -0.012em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-name mark {
  background: var(--p-skill-bg);
  color: var(--p-skill-text);
  border-radius: 3px;
  padding: 0 1px;
}

.row[data-kind="mcp"] .item-name mark {
  background: var(--p-mcp-bg);
  color: var(--p-mcp-text);
}

.row[data-badge-tone="plugin"] .item-name mark {
  background: var(--p-plugin-bg);
  color: var(--p-plugin-text);
}

.item-kind-sub {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.2;
  color: var(--p-ink-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.reason-tag {
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.1;
  padding: 1.5px 4.5px;
  border-radius: 4px;
  color: var(--p-ink-secondary);
  background: var(--p-surface-well);
  flex-shrink: 0;
}

.reason-tag.is-ai {
  color: var(--p-plugin-text);
  background: var(--p-plugin-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-plugin-ring);
}

/* Column 3: Dedicated Chinese / Original Description column — clamped to 2 lines for uniform row height; full text expands in hover popover */
.cell-desc {
  min-width: 0;
  height: 100%;
  display: flex;
  align-items: center;
  padding: 0 10px 0 8px;
  overflow: hidden;
}

.desc-clamp {
  font-size: 12px;
  line-height: 1.38;
  max-height: 2.76em;
  color: var(--p-ink-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
  word-break: break-word;
  padding: 0;
}

.desc-clamp mark {
  background: var(--p-skill-bg);
  color: var(--p-skill-text);
  border-radius: 3px;
  padding: 0 1px;
}

.cell-desc-mobile-source {
  display: none;
}

/* Column 4: Source & Tool Count badge */
.cell-source {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  height: 100%;
  padding: 0 4px 0 6px;
}

.source-pill {
  max-width: 100%;
  display: inline-block;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.15;
  color: var(--p-ink-secondary);
  background: var(--p-surface-well);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background-color 120ms ease, box-shadow 120ms ease;
}

.source-pill[data-official="builtin"] {
  color: var(--p-skill-text);
  background: var(--p-skill-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-skill-ring);
  font-weight: 600;
}

.source-pill[data-official="official"] {
  color: var(--p-skill-text);
  background: var(--p-surface-well);
  box-shadow: inset 0 0 0 0.5px var(--p-skill-ring);
}

.row[data-active="true"] .source-pill,
.row[data-checked="true"] .source-pill {
  background: var(--p-surface);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
}

.source-sub {
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--p-ink-tertiary);
  white-space: nowrap;
}

/* Empty state */
.empty {
  padding: 34px 20px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.empty-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--p-ink);
}

.empty-sub {
  font-size: 12px;
  color: var(--p-ink-tertiary);
}

/* Docked fixed-height selection tray — eliminates vertical layout jump on 0 -> 1 check */
.tray {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 46px;
  padding: 0 12px 0 14px;
  background: var(--p-surface-well);
  border-top: 1px solid var(--p-border);
  flex-shrink: 0;
}

.tray-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
}

.tray-left::-webkit-scrollbar {
  display: none;
}

.tray-idle-text {
  font-size: 12px;
  color: var(--p-ink-tertiary);
  white-space: nowrap;
}

.chip {
  appearance: none;
  border: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 8px 0 9px;
  border-radius: 999px;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--p-skill-text);
  background: var(--p-skill-bg);
  box-shadow: inset 0 0 0 1px var(--p-skill-ring);
  white-space: nowrap;
  cursor: pointer;
  flex-shrink: 0;
  animation: p-chip-in 180ms var(--p-spring);
  transition: filter 120ms ease, transform 120ms ease;
}

.chip:hover {
  filter: brightness(0.96);
}

.surface[data-theme="dark"] .chip:hover {
  filter: brightness(1.12);
}

.chip[data-kind="mcp"] {
  color: var(--p-mcp-text);
  background: var(--p-mcp-bg);
  box-shadow: inset 0 0 0 1px var(--p-mcp-ring);
}

.chip[data-badge-tone="plugin"] {
  color: var(--p-plugin-text);
  background: var(--p-plugin-bg);
  box-shadow: inset 0 0 0 1px var(--p-plugin-ring);
}

.chip-logo {
  width: 13px;
  height: 13px;
  object-fit: contain;
  border-radius: 3px;
  flex-shrink: 0;
}

.chip svg {
  width: 11px;
  height: 11px;
  stroke: currentColor;
  stroke-width: 2;
  fill: none;
  stroke-linecap: round;
  opacity: 0.72;
}

.chip:hover svg {
  opacity: 1;
}

@keyframes p-chip-in {
  from {
    opacity: 0;
    transform: scale(0.88);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.apply-btn {
  appearance: none;
  border: 0;
  background: var(--p-skill);
  color: #FFFFFF;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  height: 30px;
  padding: 0 14px;
  border-radius: 999px;
  cursor: pointer;
  flex-shrink: 0;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
  transition: transform 120ms var(--p-ease-out), filter 120ms ease, opacity 120ms ease;
}

.apply-btn:hover:not(:disabled) {
  filter: brightness(1.06);
}

.apply-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.apply-btn:disabled {
  background: var(--p-surface);
  color: var(--p-ink-secondary);
  box-shadow: inset 0 0 0 1px var(--p-border-strong);
  cursor: default;
}

/* Footer keybinding rail */
.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 14px;
  background: var(--p-surface-header);
  border-top: 1px solid var(--p-border);
  font-size: 11px;
  color: var(--p-ink-tertiary);
  flex-shrink: 0;
}

.hints {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 19px;
  height: 18px;
  padding: 0 5px;
  border-radius: 5px;
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 10px;
  font-weight: 500;
  color: var(--p-ink-secondary);
  background: var(--p-kbd-bg);
  border: 1px solid var(--p-kbd-border);
  box-shadow: var(--p-kbd-shadow);
}

.footer-right {
  color: var(--p-ink-tertiary);
  font-weight: 500;
  white-space: nowrap;
}

/* Compact viewport adaptation (< 660px) */
@media (max-width: 660px) {
  .surface {
    --p-cols: 40px minmax(145px, 175px) minmax(0, 1fr);
  }
  .col-head-source,
  .cell-source {
    display: none;
  }
  .cell-desc-mobile-source {
    display: inline;
    color: var(--p-ink-tertiary);
    margin-left: 6px;
    font-size: 11px;
  }
  .trans-status {
    display: none;
  }
}

/* Floating detail popover on description hover (opaque Apple card, zero blur) */
.desc-popover {
  position: fixed;
  z-index: 2;
  max-width: min(460px, calc(100vw - 32px));
  max-height: min(320px, calc(100vh - 48px));
  padding: 11px 13px;
  border-radius: 12px;
  background: #FFFFFF;
  color: #1D1D1F;
  border: 0.5px solid rgba(0, 0, 0, 0.12);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    0 10px 26px -6px rgba(0, 0, 0, 0.16),
    0 2px 6px rgba(0, 0, 0, 0.08);
  pointer-events: none;
  opacity: 0;
  transform: translate3d(0, 4px, 0) scale(0.985);
  transition: opacity 120ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.desc-popover[data-theme="dark"] {
  background: #252528;
  color: #F5F5F7;
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 14px 32px -6px rgba(0, 0, 0, 0.62),
    0 2px 8px rgba(0, 0, 0, 0.36);
}

.desc-popover[data-open="true"] {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
}

.desc-popover[hidden] {
  display: none !important;
}

.popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.popover-title {
  font-size: 12.5px;
  font-weight: 600;
  color: inherit;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.popover-meta {
  font-size: 10.5px;
  font-weight: 500;
  color: #66666B;
  white-space: nowrap;
  flex-shrink: 0;
}

.desc-popover[data-theme="dark"] .popover-meta {
  color: #AEAEB2;
}

.popover-body {
  font-size: 12.5px;
  line-height: 1.5;
  color: #3A3A3F;
  white-space: normal;
  word-break: break-word;
}

.popover-reason {
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  color: #5B38AE;
  background: #F3EFFD;
  padding: 3px 8px;
  border-radius: 6px;
}

.desc-popover[data-theme="dark"] .popover-reason {
  color: #C4B5FD;
  background: #29223B;
}

.popover-reason[hidden] {
  display: none !important;
}

.desc-popover[data-theme="dark"] .popover-body {
  color: #E5E5EA;
}

@media (prefers-reduced-motion: reduce) {
  .surface,
  .desc-popover,
  .seg-thumb,
  .check,
  .check svg,
  .chip,
  .apply-btn,
  .trans-spinner {
    transition: none !important;
    animation: none !important;
  }
}
`;
