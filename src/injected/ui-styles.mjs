/**
 * Encapsulated Shadow DOM stylesheet for DoubleSlash (`#agy-slash-multi-picker-host`).
 *
 * Visual Direction: Native Apple macOS HIG Monochrome Sheet (zero blur, zero rainbow tint).
 * Neutral system grays with high-contrast opaque layers, sticky/clear group section headers
 * separating Plugins / Skills / MCP Servers / Agents / Rules, subtle hairline dividers,
 * sliding segmented-control thumbs, fixed-height docked selection tray (zero CLS jump),
 * and a single restrained Apple system blue accent reserved strictly for primary confirmation
 * (checked checkbox fill & enabled insert CTA).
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
  /* Light mode: Native Apple macOS Monochrome Sheet */
  --p-surface: #FFFFFF;
  --p-surface-header: #FAFAFA;
  --p-surface-well: #F2F2F4;
  --p-surface-thumb: #FFFFFF;
  --p-surface-hover: rgba(0, 0, 0, 0.036);
  --p-active-bg: rgba(0, 0, 0, 0.062);
  --p-active-ring: rgba(0, 0, 0, 0.09);
  --p-checked-bg: rgba(0, 0, 0, 0.026);
  --p-border: rgba(0, 0, 0, 0.08);
  --p-border-strong: rgba(0, 0, 0, 0.16);
  --p-rim: rgba(255, 255, 255, 0.96);

  --p-ink: #1D1D1F;
  --p-ink-secondary: #48484D;
  --p-ink-tertiary: #66666B;

  /* Single restrained system accent: ONLY checkbox fill & primary action CTA */
  --p-accent: #0071E3;
  --p-accent-ink: #FFFFFF;

  --p-pill-bg: #F2F2F4;
  --p-pill-ink: #48484D;
  --p-pill-ring: rgba(0, 0, 0, 0.07);
  --p-mark-bg: rgba(0, 0, 0, 0.085);

  --p-thumb-shadow: 0 1px 2px rgba(0, 0, 0, 0.09), 0 0 0 0.5px rgba(0, 0, 0, 0.05);
  --p-sheet-shadow:
    0 0 0 0.5px rgba(0, 0, 0, 0.10),
    0 12px 28px -8px rgba(0, 0, 0, 0.11),
    0 28px 64px -16px rgba(0, 0, 0, 0.16);

  --p-kbd-bg: #FFFFFF;
  --p-kbd-border: rgba(0, 0, 0, 0.14);
  --p-kbd-shadow: 0 1px 0 rgba(0, 0, 0, 0.07);
  --p-scroll-thumb: rgba(0, 0, 0, 0.16);

  --p-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --p-spring: cubic-bezier(0.34, 1.32, 0.64, 1);

  --p-cols: 42px minmax(175px, 200px) minmax(0, 1fr) minmax(175px, 208px);

  position: fixed;
  width: min(920px, calc(100vw - 28px));
  max-height: min(560px, calc(100vh - 120px));
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
  color: var(--p-ink);
  border-radius: 14px;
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
  /* Dark mode: Native Apple macOS Monochrome Sheet */
  --p-surface: #1C1C1E;
  --p-surface-header: #222224;
  --p-surface-well: #2C2C2E;
  --p-surface-thumb: #48484A;
  --p-surface-hover: rgba(255, 255, 255, 0.05);
  --p-active-bg: rgba(255, 255, 255, 0.09);
  --p-active-ring: rgba(255, 255, 255, 0.13);
  --p-checked-bg: rgba(255, 255, 255, 0.042);
  --p-border: rgba(255, 255, 255, 0.09);
  --p-border-strong: rgba(255, 255, 255, 0.18);
  --p-rim: rgba(255, 255, 255, 0.08);

  --p-ink: #F5F5F7;
  --p-ink-secondary: #C7C7CC;
  --p-ink-tertiary: #98989D;

  --p-accent: #0A84FF;
  --p-accent-ink: #FFFFFF;

  --p-pill-bg: #2C2C2E;
  --p-pill-ink: #D1D1D6;
  --p-pill-ring: rgba(255, 255, 255, 0.09);
  --p-mark-bg: rgba(255, 255, 255, 0.16);

  --p-thumb-shadow: 0 1px 3px rgba(0, 0, 0, 0.34), 0 0 0 0.5px rgba(255, 255, 255, 0.08);
  --p-sheet-shadow:
    0 0 0 0.5px rgba(255, 255, 255, 0.12),
    0 14px 32px -8px rgba(0, 0, 0, 0.52),
    0 32px 72px -18px rgba(0, 0, 0, 0.66);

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
  border-radius: 6px;
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: -0.04em;
  color: var(--p-ink);
  background: var(--p-surface-well);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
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
  font-size: 10.5px;
  font-weight: 500;
  color: var(--p-ink-secondary);
  background: var(--p-pill-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-pill-ring);
  flex-shrink: 0;
}

.context-badge[hidden] {
  display: none !important;
}

.header-controls {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}

/* Apple Segmented Control with sliding solid thumb */
.segmented {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 8px;
  background: var(--p-surface-well);
  box-shadow: inset 0 0 0 0.5px var(--p-border);
}

.seg-thumb {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 0;
  border-radius: 6px;
  background: var(--p-surface-thumb);
  box-shadow: var(--p-thumb-shadow);
  pointer-events: none;
  transform: translate3d(2px, 0, 0);
  width: 0;
  transition: transform 220ms var(--p-ease-out), width 220ms var(--p-ease-out);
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
  padding: 5.5px 7.5px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  transition: color 140ms ease;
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

.ai-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  padding: 2.5px 7px;
  border-radius: 999px;
  white-space: nowrap;
  color: var(--p-ink-secondary);
  background: var(--p-pill-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-pill-ring);
}

.ai-status[data-state="ready"] {
  color: var(--p-ink);
  font-weight: 600;
}

.ai-status[data-state="warn"] {
  color: var(--p-ink-secondary);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
}

.ai-status[hidden] {
  display: none !important;
}

.tab-count {
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 10px;
  font-weight: 500;
  color: var(--p-ink-tertiary);
  padding: 1px 4px;
  border-radius: 999px;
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
  border-top-color: var(--p-ink-secondary);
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
  font-weight: 500;
  color: var(--p-ink-tertiary);
  background: var(--p-surface);
  border-bottom: 1px solid var(--p-border);
  flex-shrink: 0;
}

.col-head-check {
  text-align: center;
}

.col-head-source {
  text-align: left;
  padding-left: 8px;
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
  padding: 6px 8px 8px;
  list-style: none;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 160px;
  max-height: min(410px, calc(100vh - 260px));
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

/* Grouped section header (Apple macOS Spotlight / Settings style) */
.group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 10px 4px 12px;
  margin: 2px 0 3px;
  font-size: 11px;
  font-weight: 600;
  color: var(--p-ink-tertiary);
  letter-spacing: 0.01em;
  border-bottom: 0.5px solid var(--p-border);
  pointer-events: none;
}

.group-header.is-spaced {
  margin-top: 12px;
}

.group-header-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.group-header-sub {
  font-weight: 400;
  color: var(--p-ink-tertiary);
}

.group-header-count {
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--p-ink-tertiary);
}

/* Subtle bottom disclosure row to expand more local candidates */
.expand-row {
  margin-top: 8px;
  padding-top: 6px;
  border-top: 0.5px solid var(--p-border);
  display: flex;
  justify-content: center;
}

.expand-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--p-ink-secondary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  padding: 5px 12px;
  border-radius: 7px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.expand-btn:hover {
  background: var(--p-surface-hover);
  color: var(--p-ink);
}

.row {
  display: grid;
  grid-template-columns: var(--p-cols);
  align-items: center;
  height: 52px;
  padding: 0 8px 0 0;
  border-radius: 9px;
  overflow: hidden;
  cursor: pointer;
  transition: background-color 110ms ease, box-shadow 110ms ease;
}

.row + .row {
  margin-top: 1px;
}

.row:hover {
  background: var(--p-surface-hover);
}

.row[data-checked="true"] {
  background: var(--p-checked-bg);
}

/* Monochrome Apple focus ring — zero rainbow row washes */
.row[data-active="true"] {
  background: var(--p-active-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-active-ring);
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
  border-radius: 5px;
  border: 1.5px solid var(--p-border-strong);
  background: var(--p-surface);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  transition: transform 180ms var(--p-spring), background-color 130ms ease, border-color 130ms ease;
}

.check-hit:hover .check,
.row:hover .check {
  border-color: var(--p-ink-tertiary);
}

.row[data-checked="true"] .check {
  background: var(--p-accent);
  border-color: var(--p-accent);
  transform: scale(1.04);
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
  transition: stroke-dashoffset 180ms var(--p-ease-out), opacity 100ms ease;
}

.row[data-checked="true"] .check svg {
  stroke-dashoffset: 0;
  opacity: 1;
}

/* Column 2: Name + Monochrome Icon + quiet sub-label */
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
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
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
  stroke-width: 1.65;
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

.item-name mark,
.desc-clamp mark {
  background: var(--p-mark-bg);
  color: var(--p-ink);
  font-weight: 600;
  border-radius: 3px;
  padding: 0 1px;
}

.item-kind-sub {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 400;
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
  background: var(--p-pill-bg);
  box-shadow: inset 0 0 0 0.5px var(--p-pill-ring);
  flex-shrink: 0;
}

.reason-tag.is-ai {
  color: var(--p-ink);
}

/* Column 3: Concise Description (or AI reason lead + description) */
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

.ai-reason-inline {
  color: var(--p-ink);
  font-weight: 500;
}

.desc-sep {
  color: var(--p-ink-tertiary);
}

.cell-desc-mobile-source {
  display: none;
}

/* Column 4: Source & Origin attribution (left-aligned) */
.cell-source {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  height: 100%;
  padding: 0 6px 0 8px;
  overflow: hidden;
}

.source-pill {
  max-width: 100%;
  display: inline-block;
  padding: 2.5px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.15;
  color: var(--p-pill-ink);
  background: var(--p-pill-bg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.source-pill[data-official="builtin"] {
  color: var(--p-ink);
  font-weight: 600;
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
}

.row[data-active="true"] .source-pill,
.row[data-checked="true"] .source-pill {
  background: var(--p-surface);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
}

.source-sub {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 10px;
  line-height: 1.2;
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

/* Docked fixed-height selection tray */
.tray {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 46px;
  padding: 0 12px 0 14px;
  background: var(--p-surface-header);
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
  font-weight: 500;
  color: var(--p-ink);
  background: var(--p-surface);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong), 0 1px 1px rgba(0, 0, 0, 0.04);
  white-space: nowrap;
  cursor: pointer;
  flex-shrink: 0;
  animation: p-chip-in 170ms var(--p-spring);
  transition: background-color 120ms ease;
}

.chip:hover {
  background: var(--p-surface-well);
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
  stroke: var(--p-ink-tertiary);
  stroke-width: 2;
  fill: none;
  stroke-linecap: round;
}

.chip:hover svg {
  stroke: var(--p-ink);
}

@keyframes p-chip-in {
  from {
    opacity: 0;
    transform: scale(0.92);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.apply-btn {
  appearance: none;
  border: 0;
  background: var(--p-accent);
  color: var(--p-accent-ink);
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
  transition: transform 120ms var(--p-ease-out), filter 120ms ease;
}

.apply-btn:hover:not(:disabled) {
  filter: brightness(1.06);
}

.apply-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.apply-btn:disabled {
  background: var(--p-surface-well);
  color: var(--p-ink-tertiary);
  box-shadow: inset 0 0 0 0.5px var(--p-border-strong);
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

/* Floating detail popover (opaque monochrome Apple card, zero blur) */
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
    0 12px 28px -8px rgba(0, 0, 0, 0.16),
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
    0 14px 32px -8px rgba(0, 0, 0, 0.62),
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
  font-weight: 500;
  line-height: 1.35;
  color: #1D1D1F;
  background: #F2F2F4;
  border: 0.5px solid rgba(0, 0, 0, 0.07);
  padding: 4px 8px;
  border-radius: 6px;
}

.desc-popover[data-theme="dark"] .popover-reason {
  color: #F5F5F7;
  background: #323236;
  border-color: rgba(255, 255, 255, 0.10);
}

.popover-reason[hidden] {
  display: none !important;
}

.desc-popover[data-theme="dark"] .popover-body {
  color: #E5E5EA;
}

.popover-origin {
  font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 10.5px;
  line-height: 1.35;
  color: #66666B;
  padding-top: 5px;
  border-top: 0.5px solid rgba(0, 0, 0, 0.08);
  word-break: break-all;
}

.desc-popover[data-theme="dark"] .popover-origin {
  color: #98989D;
  border-top-color: rgba(255, 255, 255, 0.09);
}

.popover-origin[hidden] {
  display: none !important;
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
