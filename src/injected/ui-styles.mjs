/**
 * Encapsulated Shadow DOM stylesheet for `#agy-slash-multi-picker-host`.
 * Inherits Antigravity's live CSS custom properties (--card, --foreground, --border, etc.)
 * while adapting cleanly to both dark and light color schemes with zero global leakage.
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
  text-rendering: optimizeLegibility;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.surface {
  --p-bg: rgba(23, 24, 28, 0.94);
  --p-bg-elevated: rgba(33, 35, 41, 0.92);
  --p-border: rgba(255, 255, 255, 0.11);
  --p-border-inner: rgba(255, 255, 255, 0.05);
  --p-fg: #eceef2;
  --p-fg-muted: #9499a6;
  --p-fg-subtle: #686d7a;
  --p-row-hover: rgba(255, 255, 255, 0.045);
  --p-row-active: rgba(59, 130, 246, 0.13);
  --p-row-checked: rgba(59, 130, 246, 0.08);
  --p-skill: #60a5fa;
  --p-skill-bg: rgba(96, 165, 250, 0.14);
  --p-skill-border: rgba(96, 165, 250, 0.28);
  --p-mcp: #f59e0b;
  --p-mcp-bg: rgba(245, 158, 11, 0.14);
  --p-mcp-border: rgba(245, 158, 11, 0.3);
  --p-kbd-bg: rgba(255, 255, 255, 0.06);
  --p-kbd-border: rgba(255, 255, 255, 0.12);
  --p-shadow: 0 22px 52px -12px rgba(0, 0, 0, 0.68), 0 4px 16px -2px rgba(0, 0, 0, 0.42);
  --p-ease: cubic-bezier(0.16, 1, 0.3, 1);
  --p-spring: cubic-bezier(0.34, 1.56, 0.64, 1);

  position: fixed;
  width: min(500px, calc(100vw - 24px));
  max-height: 410px;
  display: flex;
  flex-direction: column;
  background: var(--p-bg);
  backdrop-filter: blur(20px) saturate(160%);
  -webkit-backdrop-filter: blur(20px) saturate(160%);
  color: var(--p-fg);
  border: 1px solid var(--p-border);
  box-shadow: inset 0 1px 0 0 var(--p-border-inner), var(--p-shadow);
  border-radius: 14px;
  overflow: hidden;
  pointer-events: auto;
  user-select: none;
  opacity: 0;
  transform: translate3d(0, 6px, 0) scale(0.975);
  transition: opacity 135ms var(--p-ease), transform 155ms var(--p-ease);
}

.surface[data-placement="below"] {
  transform-origin: top left;
  transform: translate3d(0, -6px, 0) scale(0.975);
}

.surface[data-placement="above"] {
  transform-origin: bottom left;
}

.surface[data-open="true"] {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
}

.surface[data-theme="light"] {
  --p-bg: rgba(252, 252, 254, 0.95);
  --p-bg-elevated: rgba(241, 243, 247, 0.95);
  --p-border: rgba(15, 23, 42, 0.12);
  --p-border-inner: rgba(255, 255, 255, 0.8);
  --p-fg: #14171f;
  --p-fg-muted: #555e70;
  --p-fg-subtle: #858e9e;
  --p-row-hover: rgba(15, 23, 42, 0.04);
  --p-row-active: rgba(37, 99, 235, 0.09);
  --p-row-checked: rgba(37, 99, 235, 0.055);
  --p-skill: #2563eb;
  --p-skill-bg: rgba(37, 99, 235, 0.1);
  --p-skill-border: rgba(37, 99, 235, 0.24);
  --p-mcp: #d97706;
  --p-mcp-bg: rgba(217, 119, 6, 0.1);
  --p-mcp-border: rgba(217, 119, 6, 0.26);
  --p-kbd-bg: rgba(15, 23, 42, 0.05);
  --p-kbd-border: rgba(15, 23, 42, 0.13);
  --p-shadow: 0 20px 44px -12px rgba(15, 23, 42, 0.22), 0 4px 12px -2px rgba(15, 23, 42, 0.08);
}

.surface[hidden] {
  display: none !important;
  pointer-events: none !important;
}

/* Header command rail */
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px 8px;
  border-bottom: 1px solid var(--p-border);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.025), transparent);
}

.query-box {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.slash-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 6px;
  border-radius: 6px;
  font-family: "JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: -0.04em;
  color: var(--p-skill);
  background: var(--p-skill-bg);
  border: 1px solid var(--p-skill-border);
  flex-shrink: 0;
}

.query-text {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--p-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.query-text.is-placeholder {
  color: var(--p-fg-muted);
  font-weight: 400;
  font-size: 12px;
}

.context-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--p-skill);
  box-shadow: 0 0 8px var(--p-skill);
  flex-shrink: 0;
  opacity: 0.85;
}

/* Gliding segmented tabs */
.tabs {
  position: relative;
  display: inline-grid;
  grid-template-columns: repeat(3, auto);
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--p-bg-elevated);
  border: 1px solid var(--p-border);
  flex-shrink: 0;
}

.tab-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--p-fg-muted);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background-color 140ms var(--p-ease), color 140ms var(--p-ease);
}

.tab-btn:hover {
  color: var(--p-fg);
}

.tab-btn[aria-selected="true"] {
  background: var(--p-row-active);
  color: var(--p-fg);
  box-shadow: inset 0 0 0 1px var(--p-skill-border);
}

.tab-btn[data-tab="mcp"][aria-selected="true"] {
  background: var(--p-mcp-bg);
  box-shadow: inset 0 0 0 1px var(--p-mcp-border);
}

.tab-count {
  font-family: "JetBrains Mono", "SF Mono", ui-monospace, monospace;
  font-size: 10px;
  opacity: 0.72;
}

/* Candidate list */
.list {
  margin: 0;
  padding: 5px;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  max-height: 266px;
  scrollbar-width: thin;
  scrollbar-color: var(--p-border) transparent;
}

.list::-webkit-scrollbar {
  width: 6px;
}

.list::-webkit-scrollbar-thumb {
  background: var(--p-border);
  border-radius: 999px;
}

.row {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 10px 7px 11px;
  border-radius: 9px;
  cursor: pointer;
  transition: background-color 110ms ease;
}

.row + .row {
  margin-top: 1px;
}

.row:hover {
  background: var(--p-row-hover);
}

.row[data-checked="true"] {
  background: var(--p-row-checked);
}

.row[data-active="true"] {
  background: var(--p-row-active);
}

.row[data-kind="mcp"][data-active="true"] {
  background: var(--p-mcp-bg);
}

/* Left active indicator rail */
.row::before {
  content: "";
  position: absolute;
  left: 3px;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 999px;
  background: var(--p-skill);
  opacity: 0;
  transform: scaleY(0.45);
  transition: opacity 130ms var(--p-ease), transform 150ms var(--p-spring);
}

.row[data-kind="mcp"]::before {
  background: var(--p-mcp);
}

.row[data-active="true"]::before {
  opacity: 1;
  transform: scaleY(1);
}

/* Tactile checkbox */
.check {
  width: 16px;
  height: 16px;
  margin-top: 2px;
  border-radius: 5px;
  border: 1.5px solid var(--p-fg-subtle);
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: transform 150ms var(--p-spring), background-color 120ms ease, border-color 120ms ease;
}

.row:hover .check {
  border-color: var(--p-fg-muted);
}

.row[data-checked="true"] .check {
  background: var(--p-skill);
  border-color: var(--p-skill);
  transform: scale(1.04);
}

.row[data-kind="mcp"][data-checked="true"] .check {
  background: var(--p-mcp);
  border-color: var(--p-mcp);
}

.check svg {
  width: 10px;
  height: 10px;
  stroke: #ffffff;
  stroke-width: 2.5;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0;
  transform: scale(0.5);
  transition: opacity 110ms ease, transform 150ms var(--p-spring);
}

.row[data-checked="true"] .check svg {
  opacity: 1;
  transform: scale(1);
}

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.item-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-family: "JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--p-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kind-prefix {
  font-weight: 700;
  color: var(--p-skill);
  flex-shrink: 0;
}

.row[data-kind="mcp"] .kind-prefix {
  color: var(--p-mcp);
  font-size: 11px;
}

.item-title mark {
  background: transparent;
  color: var(--p-skill);
  text-decoration: underline;
  text-decoration-thickness: 1.5px;
  text-underline-offset: 2px;
}

.row[data-kind="mcp"] .item-title mark {
  color: var(--p-mcp);
}

.badges {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.badge-kind {
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  padding: 3px 5.5px;
  border-radius: 5px;
  color: var(--p-skill);
  background: var(--p-skill-bg);
  border: 1px solid var(--p-skill-border);
}

.row[data-kind="mcp"] .badge-kind {
  color: var(--p-mcp);
  background: var(--p-mcp-bg);
  border-color: var(--p-mcp-border);
}

.badge-source {
  font-size: 10.5px;
  color: var(--p-fg-subtle);
  max-width: 145px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-desc {
  font-size: 11.5px;
  line-height: 1.38;
  color: var(--p-fg-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Empty state */
.empty {
  padding: 24px 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
}

.empty-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--p-fg);
}

.empty-sub {
  font-size: 11.5px;
  color: var(--p-fg-subtle);
}

/* Selected tray */
.selected-tray {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-top: 1px solid var(--p-border);
  background: var(--p-bg-elevated);
}

.selected-tray[hidden] {
  display: none !important;
}

.chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: nowrap;
  overflow-x: auto;
  min-width: 0;
  flex: 1;
  scrollbar-width: none;
}

.chips::-webkit-scrollbar {
  display: none;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  font-family: "JetBrains Mono", "SF Mono", ui-monospace, monospace;
  font-size: 11px;
  font-weight: 500;
  color: var(--p-skill);
  background: var(--p-skill-bg);
  border: 1px solid var(--p-skill-border);
  white-space: nowrap;
  cursor: pointer;
}

.chip[data-kind="mcp"] {
  color: var(--p-mcp);
  background: var(--p-mcp-bg);
  border-color: var(--p-mcp-border);
}

.chip-x {
  opacity: 0.7;
  font-size: 12px;
  line-height: 1;
}

.chip:hover .chip-x {
  opacity: 1;
}

.apply-btn {
  appearance: none;
  border: 1px solid var(--p-skill-border);
  background: var(--p-skill);
  color: #ffffff;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 7px;
  cursor: pointer;
  flex-shrink: 0;
  transition: filter 120ms ease, transform 100ms ease;
}

.apply-btn:hover {
  filter: brightness(1.08);
}

.apply-btn:active {
  transform: scale(0.97);
}

/* Footer keybinding bar */
.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 11px;
  border-top: 1px solid var(--p-border);
  font-size: 11px;
  color: var(--p-fg-subtle);
}

.hints {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
}

.hint {
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
}

kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 16px;
  padding: 0 4px;
  border-radius: 4px;
  font-family: "JetBrains Mono", "SF Mono", ui-monospace, monospace;
  font-size: 10px;
  font-weight: 500;
  color: var(--p-fg-muted);
  background: var(--p-kbd-bg);
  border: 1px solid var(--p-kbd-border);
  box-shadow: 0 1px 0 var(--p-kbd-border);
}

.enter-action {
  color: var(--p-fg-muted);
  font-weight: 500;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .surface,
  .row,
  .row::before,
  .check,
  .check svg,
  .tab-btn,
  .apply-btn {
    transition: none !important;
  }
}
`;
