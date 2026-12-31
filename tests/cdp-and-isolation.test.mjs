import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { encodeClientFrame, createFrameDecoder, LoopbackWebSocket } from '../src/cdp/ws.mjs';
import {
  redactTargetUrl,
  analyzeBrowserVersion,
  filterCandidateTargets,
} from '../src/cdp/targets.mjs';
import { PickerDaemon, detachFromAntigravity } from '../src/cdp/client.mjs';
import {
  buildInjectedScript,
  HOST_ELEMENT_ID,
  GLOBAL_NAMESPACE,
  RUNTIME_VERSION,
} from '../src/injected/bundle.mjs';
import { PICKER_SHADOW_STYLES } from '../src/injected/ui-styles.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// 1. WebSocket RFC 6455 Framing & Loopback Guard Tests
// ---------------------------------------------------------------------------
test('WebSocket encoder/decoder handles <126B, 16-bit, and >65KB 64-bit payloads & rejects non-loopback', () => {
  const received = [];
  const decode = createFrameDecoder({
    onMessage: (msg) => received.push(msg),
  });

  const small = 'hello // picker';
  const medium = 'M'.repeat(12000);
  const large = 'L'.repeat(92000); // Crosses 65535 64-bit boundary!

  // Feed in arbitrarily sliced chunks to verify streaming reassembly
  const combined = Buffer.concat([
    encodeClientFrame(small),
    encodeClientFrame(medium),
    encodeClientFrame(large),
  ]);
  for (let offset = 0; offset < combined.length; offset += 4097) {
    decode(combined.subarray(offset, offset + 4097));
  }

  assert.equal(received.length, 3);
  assert.equal(received[0], small);
  assert.equal(received[1].length, 12000);
  assert.equal(received[2].length, 92000);

  assert.throws(
    () => new LoopbackWebSocket('ws://0.0.0.0:9223/devtools/page/1'),
    /Security boundary violation/
  );
  assert.throws(
    () => new LoopbackWebSocket('ws://192.168.1.10:9223/devtools/page/1'),
    /Security boundary violation/
  );
});

// ---------------------------------------------------------------------------
// 2. CDP Target Filtering & Bootstrap Token Redaction Tests
// ---------------------------------------------------------------------------
test('Target filter selects only Electron Hub candidates and redacts #t= tokens', () => {
  const rawUrl = 'http://127.0.0.1:5387/index.html?token=my_secret_query#t=bootstrap_secret_abc';
  const redacted = redactTargetUrl(rawUrl);
  assert.ok(!redacted.includes('my_secret_query'));
  assert.ok(!redacted.includes('bootstrap_secret_abc'));
  assert.ok(redacted.startsWith('http://127.0.0.1:5387/index.html'));

  assert.equal(
    analyzeBrowserVersion({ Browser: 'Chrome/144.0.7000.0', 'User-Agent': 'Mozilla/5.0 Chrome/144' })
      .eligible,
    false
  );
  assert.equal(
    analyzeBrowserVersion({ Browser: 'Chrome/132.0 Electron/34.2.0', 'User-Agent': 'Electron/34.2.0' })
      .eligible,
    true
  );

  const { candidates, skipped } = filterCandidateTargets([
    {
      id: 'hub-1',
      type: 'page',
      title: 'Antigravity',
      url: 'http://127.0.0.1:5387/#t=secret_tok',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/page/hub-1',
    },
    {
      id: 'catcher-1',
      type: 'page',
      title: '',
      url: 'data:text/html,<html></html>',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/page/catcher-1',
    },
    {
      id: 'mcp-app-1',
      type: 'page',
      title: 'Viewer',
      url: 'agy-mcp-app://viewer/index.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/page/mcp-app-1',
    },
    {
      id: 'guest-web-1',
      type: 'page',
      title: 'Example External Site',
      url: 'https://example.com/docs',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/page/guest-web-1',
    },
    {
      id: 'sw-1',
      type: 'service_worker',
      title: 'SW',
      url: 'http://127.0.0.1:5387/sw.js',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/worker/sw-1',
    },
  ]);

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].id, 'hub-1');
  assert.ok(!candidates[0].safeUrl.includes('secret_tok'));
  assert.equal(skipped.length, 4);
});

// ---------------------------------------------------------------------------
// 3. Minimal Mock DOM Environment for Full Bundle Isolation, Keyboard & Teardown Verification
// ---------------------------------------------------------------------------
function createSimulatedDomEnvironment() {
  class MiniEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = init.cancelable !== false;
      this.key = init.key || '';
      this.code = init.code || '';
      this.isComposing = Boolean(init.isComposing);
      this.shiftKey = Boolean(init.shiftKey);
      this.ctrlKey = Boolean(init.ctrlKey);
      this.metaKey = Boolean(init.metaKey);
      this.altKey = Boolean(init.altKey);
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.target = init.target || null;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
    stopPropagation() {
      this.propagationStopped = true;
    }
    stopImmediatePropagation() {
      this.propagationStopped = true;
    }
  }

  class MiniNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
      this._listeners = new Map();
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get firstElementChild() {
      return this.childNodes.find((c) => c.nodeType === 1) || null;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    addEventListener(type, fn, opts = {}) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const signal = typeof opts === 'object' ? opts?.signal : null;
      if (signal?.aborted) return;
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      const entry = { fn, capture };
      this._listeners.get(type).push(entry);
      if (signal) {
        signal.addEventListener('abort', () => {
          const arr = this._listeners.get(type) || [];
          const i = arr.indexOf(entry);
          if (i !== -1) arr.splice(i, 1);
        });
      }
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type) || [];
      const i = arr.findIndex((x) => x.fn === fn);
      if (i !== -1) arr.splice(i, 1);
    }
    dispatchEvent(event) {
      if (!event.target) event.target = this;
      const arr = [...(this._listeners.get(event.type) || [])];
      for (const { fn } of arr) {
        fn(event);
        if (event.propagationStopped) break;
      }
      return !event.defaultPrevented;
    }
    listenerCountTotal() {
      let total = 0;
      for (const arr of this._listeners.values()) total += arr.length;
      return total;
    }
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDoc) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDoc;
      this.id = '';
      this.className = '';
      this.hidden = false;
      this.style = {};
      this.dataset = {};
      this.attributes = new Map();
      this.shadowRoot = null;
      this.value = '';
      this.selectionStart = 0;
      this.selectionEnd = 0;
      this._innerHTML = '';
      this._textContent = '';
      this.classList = {
        _set: new Set(),
        add: (...c) => c.forEach((x) => this.classList._set.add(x)),
        remove: (...c) => c.forEach((x) => this.classList._set.delete(x)),
        contains: (c) => this.classList._set.has(c),
      };
    }
    get isConnected() {
      return this.ownerDocument.body.contains(this) || this === this.ownerDocument.documentElement;
    }
    get textContent() {
      return this._textContent;
    }
    set textContent(v) {
      this._textContent = String(v);
    }
    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(v) {
      this._innerHTML = String(v);
      // Populate minimal interactive child refs used by surface template
      this.childNodes = [];
      if (v.includes('class="query-text')) {
        const mk = (cls, tag = 'div') => {
          const e = new MiniElement(tag, this.ownerDocument);
          e.className = cls;
          this.appendChild(e);
          return e;
        };
        mk('query-text is-placeholder', 'span');
        mk('context-badge', 'span');
        mk('trans-status', 'span');
        mk('col-head-desc', 'span');
        for (const lang of ['zh', 'en']) {
          const lb = mk('lang-btn', 'button');
          lb.dataset.lang = lang;
        }
        for (const mode of ['local', 'ai']) {
          const mb = mk('mode-btn', 'button');
          mb.dataset.mode = mode;
        }
        mk('ai-status', 'span');
        for (const tab of ['recommended', 'plugin', 'skill_rule', 'mcp', 'agent']) {
          const btn = mk('tab-btn', 'button');
          btn.dataset.tab = tab;
          const cnt = new MiniElement('span', this.ownerDocument);
          cnt.className = 'tab-count';
          cnt.setAttribute('data-count', tab);
          btn.appendChild(cnt);
        }
        mk('list', 'ul');
        mk('tray-left', 'div');
        mk('apply-btn', 'button');
        mk('footer-right', 'span');
      }
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'id') this.id = String(v);
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    hasAttribute(k) {
      return this.attributes.has(k);
    }
    attachShadow() {
      const sr = new MiniElement('shadow-root', this.ownerDocument);
      this.shadowRoot = sr;
      return sr;
    }
    focus() {
      this.ownerDocument.activeElement = this;
    }
    setSelectionRange(s, e) {
      this.selectionStart = s;
      this.selectionEnd = e;
    }
    getBoundingClientRect() {
      return { top: 620, bottom: 680, left: 180, right: 860, width: 680, height: 60 };
    }
    matchesSelectorSimple(sel) {
      const parts = sel.split(',').map((s) => s.trim());
      for (const p of parts) {
        if (!p) continue;
        if (p.startsWith('#') && this.id === p.slice(1).replace(/\\./g, '.')) return true;
        if (p.startsWith('.') && (this.className.split(/\s+/).includes(p.slice(1)) || this.classList.contains(p.slice(1)))) return true;
        if (p === 'textarea' && this.tagName === 'TEXTAREA') return true;
        if (p === 'select' && this.tagName === 'SELECT') return true;
        const testIdExact = /^\[data-testid="([^"]+)"\]$/.exec(p);
        if (testIdExact && this.getAttribute('data-testid') === testIdExact[1]) return true;
        const roleExact = /^\[role="([^"]+)"\]$/.exec(p);
        if (roleExact && this.getAttribute('role') === roleExact[1]) return true;
        const countExact = /^\[data-count="([^"]+)"\]$/.exec(p);
        if (countExact && this.getAttribute('data-count') === countExact[1]) return true;
        if (
          p.includes('[data-lexical-editor="true"]') &&
          this.getAttribute('data-lexical-editor') === 'true'
        ) {
          return true;
        }
        if (p.includes('[contenteditable="true"]') && this.getAttribute('contenteditable') === 'true') {
          return true;
        }
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matchesSelectorSimple(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (ch.matchesSelectorSimple(sel)) out.push(ch);
            visit(ch);
          }
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const doc = new MiniNode(9);
  doc.documentElement = new MiniElement('html', doc);
  doc.head = new MiniElement('head', doc);
  doc.body = new MiniElement('body', doc);
  doc.documentElement.append(doc.head, doc.body);
  doc.activeElement = null;
  doc.createElement = (tag) => new MiniElement(tag, doc);
  doc.getElementById = (id) => {
    const all = doc.documentElement.querySelectorAll(`#${id}`);
    return all[0] || null;
  };
  doc.querySelector = (sel) => doc.documentElement.querySelector(sel);
  doc.querySelectorAll = (sel) => doc.documentElement.querySelectorAll(sel);
  doc.getSelection = () => null;

  // Main chat composer box (`[data-testid="agent-input-box"]` > textarea for deterministic value/caret)
  const composerBox = doc.createElement('div');
  composerBox.setAttribute('data-testid', 'agent-input-box');
  const composerInput = doc.createElement('textarea');
  composerInput.setAttribute('role', 'combobox');
  composerBox.appendChild(composerInput);
  doc.body.appendChild(composerBox);

  // Unrelated search input & modal dialog input (must NEVER trigger //)
  const searchInput = doc.createElement('input');
  searchInput.setAttribute('type', 'search');
  doc.body.appendChild(searchInput);

  const dialogBox = doc.createElement('div');
  dialogBox.setAttribute('role', 'dialog');
  const dialogTextarea = doc.createElement('textarea');
  dialogBox.appendChild(dialogTextarea);
  doc.body.appendChild(dialogBox);

  const win = new MiniNode(1);
  win.top = win;
  win.window = win;
  win.document = doc;
  win.Element = MiniElement;
  win.Event = MiniEvent;
  win.InputEvent = MiniEvent;
  win.AbortController = AbortController;
  win.innerWidth = 1280;
  win.innerHeight = 800;
  win.__APP_CONFIG__ = { productName: 'antigravity', appVersion: '2.43.1' };
  win.requestAnimationFrame = (cb) => {
    cb();
    return 1;
  };
  win.matchMedia = () => ({ matches: false });
  win.getComputedStyle = () => ({ backgroundColor: 'rgb(16, 16, 16)' });

  return { win, doc, MiniEvent, composerInput, searchInput, dialogTextarea };
}

test('Injected IIFE bundle is idempotent, isolated in Shadow DOM, ignores non-chat inputs/IME, supports multi-select, and cleanly destroys', async () => {
  const { win, doc, MiniEvent, composerInput, searchInput, dialogTextarea } =
    createSimulatedDomEnvironment();

  const recordedUsages = [];
  win.__agyPickerRecordUsage = (jsonIds) => recordedUsages.push(JSON.parse(jsonIds));

  const payload = {
    items: [
      {
        id: 'skill:alpha-ui',
        kind: 'skill',
        name: 'alpha-ui',
        description: '界面布局与组件视觉精修',
        source: 'global',
        sourceLabel: '全局',
        slashInsertable: true,
        keywords: ['ui', 'layout'],
      },
      {
        id: 'skill:beta-test',
        kind: 'skill',
        name: 'beta-test',
        description: '自动化回归测试套件生成',
        source: 'global',
        sourceLabel: '全局',
        slashInsertable: true,
        keywords: ['test'],
      },
      {
        id: 'mcp:gamma-browser',
        kind: 'mcp',
        name: 'gamma-browser',
        description: '实时浏览器页面控制与截图校验',
        source: 'global',
        sourceLabel: '全局 · 10 工具',
        slashInsertable: true,
        keywords: ['browser', 'screenshot'],
      },
    ],
    workspaceSignals: [],
    usageMap: {},
    config: { mcpTemplate: '[优先使用 MCP: <list>]' },
  };

  const scriptSource = buildInjectedScript(payload);
  const context = vm.createContext(
    Object.assign(win, {
      window: win,
      globalThis: win,
      Set,
      Map,
      RegExp,
      JSON,
      Math,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Error,
      AbortController,
      setTimeout,
      clearTimeout,
    })
  );

  // 1. Double attach idempotency check
  vm.runInContext(scriptSource, context);
  const listenersAfterFirstMount = win.listenerCountTotal() + doc.listenerCountTotal();
  vm.runInContext(scriptSource, context);
  const listenersAfterSecondMount = win.listenerCountTotal() + doc.listenerCountTotal();

  assert.equal(listenersAfterSecondMount, listenersAfterFirstMount, 'Re-attaching must not duplicate listeners');
  assert.equal(doc.head.childNodes.length, 0, 'Zero global <style> tags allowed in document.head');
  const hostEl = doc.getElementById(HOST_ELEMENT_ID);
  assert.ok(hostEl && hostEl.shadowRoot, 'Must mount inside isolated Shadow DOM host');

  const pickerApi = win[GLOBAL_NAMESPACE];
  assert.equal(pickerApi.mounted, true);
  assert.equal(pickerApi.getStatus().composer.found, true);

  // 2. Non-chat inputs (search box & modal dialog) must NOT open popup or preventDefault
  searchInput.focus();
  searchInput.value = '//';
  searchInput.setSelectionRange(2, 2);
  doc.dispatchEvent(new MiniEvent('input', { target: searchInput }));
  assert.equal(pickerApi.getStatus().isOpen, false);

  dialogTextarea.focus();
  dialogTextarea.value = '//';
  dialogTextarea.setSelectionRange(2, 2);
  doc.dispatchEvent(new MiniEvent('input', { target: dialogTextarea }));
  assert.equal(pickerApi.getStatus().isOpen, false);

  const normalEnter = new MiniEvent('keydown', { key: 'Enter', target: composerInput });
  win.dispatchEvent(normalEnter);
  assert.equal(normalEnter.defaultPrevented, false, 'Closed popup must never swallow Enter');

  // 3. IME composition must NOT trigger popup
  composerInput.focus();
  win.dispatchEvent(new MiniEvent('compositionstart', { target: composerInput }));
  composerInput.value = '//';
  composerInput.setSelectionRange(2, 2);
  doc.dispatchEvent(new MiniEvent('input', { target: composerInput, isComposing: true }));
  assert.equal(pickerApi.getStatus().isOpen, false);
  win.dispatchEvent(new MiniEvent('compositionend', { target: composerInput }));

  // 4. Typing mid-sentence // in main chat composer opens popup, Space multi-selects 2 Skills + 1 MCP across tabs, Enter inserts!
  composerInput.value = '帮我设计新首页 // 并截图检查';
  composerInput.setSelectionRange(10, 10); // Right after '//'
  pickerApi.evaluateNow();
  assert.equal(pickerApi.getStatus().isOpen, true);
  assert.equal(hostEl.getAttribute('data-select-popup'), '');

  // Verify Tab is NOT intercepted anymore; ArrowRight / ArrowLeft switch categories instead
  const tabEv = new MiniEvent('keydown', { key: 'Tab', target: composerInput });
  win.dispatchEvent(tabEv);
  assert.equal(tabEv.defaultPrevented, false, 'Tab must not be consumed for category switching');

  // Switch to Skills & Rules tab (recommended -> plugin -> skill_rule) and check both alpha-ui and beta-test
  win.dispatchEvent(new MiniEvent('keydown', { key: 'ArrowRight', target: composerInput }));
  win.dispatchEvent(new MiniEvent('keydown', { key: 'ArrowRight', target: composerInput }));
  const spaceEv1 = new MiniEvent('keydown', { key: ' ', code: 'Space', target: composerInput });
  win.dispatchEvent(spaceEv1);
  assert.equal(spaceEv1.defaultPrevented, true);

  win.dispatchEvent(new MiniEvent('keydown', { key: 'ArrowDown', target: composerInput }));
  win.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: composerInput }));

  // Switch to MCP tab (skill_rule -> mcp) and check gamma-browser
  win.dispatchEvent(new MiniEvent('keydown', { key: 'ArrowRight', target: composerInput }));
  win.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: composerInput }));

  // Confirm with Enter
  const enterEv = new MiniEvent('keydown', { key: 'Enter', target: composerInput });
  win.dispatchEvent(enterEv);
  assert.equal(enterEv.defaultPrevented, true, 'Open popup must consume Enter so incomplete draft is not sent');
  assert.equal(pickerApi.getStatus().isOpen, false);
  assert.equal(hostEl.hasAttribute('data-select-popup'), false);

  assert.equal(
    composerInput.value,
    '/alpha-ui /beta-test 帮我设计新首页 并截图检查 [优先使用 MCP: gamma-browser]'
  );
  await Promise.resolve();
  assert.equal(recordedUsages.length, 1);
  assert.equal(recordedUsages[0].length, 3);

  // 5. One-click destroy() removes host node, global namespace, and every event listener!
  pickerApi.destroy();
  assert.equal(doc.getElementById(HOST_ELEMENT_ID), null);
  assert.equal(win[GLOBAL_NAMESPACE], undefined);
  assert.equal(win.listenerCountTotal(), 0);
  assert.equal(doc.listenerCountTotal(), 0);
});

test('Lexical contenteditable composer triggers on capture-phase input, preserves inline @mention pills without parseEditorState, and upgrades versions cleanly', async () => {
  const { win, doc, MiniEvent } = createSimulatedDomEnvironment();

  // Replace textarea inside agent-input-box with a Lexical contenteditable root containing an @README.md pill
  const box = doc.querySelector('[data-testid="agent-input-box"]');
  box.childNodes = [];
  const lexicalEl = doc.createElement('div');
  lexicalEl.setAttribute('data-lexical-editor', 'true');
  lexicalEl.setAttribute('contenteditable', 'true');
  lexicalEl.setAttribute('role', 'combobox');

  // Simulated DOM: <p>请参考 <span contenteditable="false">@README.md</span> 优化结构 //ui</p>
  const para = doc.createElement('p');
  const t1 = { nodeType: 3, nodeValue: '请参考 ', parentNode: para };
  const pill = doc.createElement('span');
  pill.setAttribute('contenteditable', 'false');
  pill.setAttribute('data-lexical-decorator', 'true');
  pill.textContent = '@README.md';
  const t2 = { nodeType: 3, nodeValue: ' 优化结构 //ui', parentNode: para };
  para.childNodes = [t1, pill, t2];
  pill.parentNode = para;
  lexicalEl.appendChild(para);
  box.appendChild(lexicalEl);

  // Light theme placed on document.body (matching real Antigravity)
  doc.body.classList.add('theme-light');

  // Minimal DOM Selection & Range implementing surgical edits against text nodes (no parseEditorState!)
  let currentRange = null;
  doc.createRange = () => ({
    startContainer: null,
    startOffset: 0,
    endContainer: null,
    endOffset: 0,
    setStart(n, o) {
      this.startContainer = n;
      this.startOffset = o;
    },
    setEnd(n, o) {
      this.endContainer = n;
      this.endOffset = o;
    },
    collapse(toStart) {
      if (toStart) {
        this.endContainer = this.startContainer;
        this.endOffset = this.startOffset;
      } else {
        this.startContainer = this.endContainer;
        this.startOffset = this.endOffset;
      }
    },
  });
  doc.getSelection = () => ({
    focusNode: currentRange ? currentRange.endContainer : t2,
    focusOffset: currentRange ? currentRange.endOffset : t2.nodeValue.length,
    anchorNode: currentRange ? currentRange.startContainer : t2,
    rangeCount: currentRange ? 1 : 0,
    removeAllRanges() {
      currentRange = null;
    },
    addRange(r) {
      currentRange = r;
    },
    getRangeAt() {
      return currentRange;
    },
  });
  doc.execCommand = (cmd, _ui, value = '') => {
    if (!currentRange) return false;
    const text = cmd === 'delete' ? '' : String(value);
    const { startContainer, startOffset, endContainer, endOffset } = currentRange;
    if (startContainer.nodeType === 3 && startContainer === endContainer) {
      const s = startContainer.nodeValue || '';
      startContainer.nodeValue = s.slice(0, startOffset) + text + s.slice(endOffset);
      const nextOff = startOffset + text.length;
      currentRange.setStart(startContainer, nextOff);
      currentRange.setEnd(startContainer, nextOff);
      return true;
    }
    return false;
  };

  // Real Antigravity Lexical 0.x does NOT expose parseEditorState on __lexicalEditor
  lexicalEl.__lexicalEditor = {
    getEditorState: () => ({ toJSON: () => ({ root: { children: [] } }) }),
  };

  // Seed an old v0.1.0 instance to verify version upgrade cleanly replaces it
  let oldDestroyed = false;
  win[GLOBAL_NAMESPACE] = {
    mounted: true,
    version: '0.1.0',
    updatePayload() {
      throw new Error('Should destroy old version instead of reusing stale 0.1.0 listeners');
    },
    destroy() {
      oldDestroyed = true;
    },
  };

  const scriptSource = buildInjectedScript({
    items: [
      {
        id: 'skill:ui-polish',
        kind: 'skill',
        name: 'ui-polish',
        description: 'UI 精修技能',
        slashInsertable: true,
      },
      {
        id: 'mcp:lint-srv',
        kind: 'mcp',
        name: 'lint-srv',
        description: '代码检查服务',
        slashInsertable: true,
      },
    ],
    config: { mcpTemplate: '[优先使用 MCP: <list>]' },
  });

  const context = vm.createContext(
    Object.assign(win, {
      window: win,
      globalThis: win,
      Set,
      Map,
      RegExp,
      JSON,
      Math,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Error,
      AbortController,
      setTimeout,
      clearTimeout,
    })
  );
  vm.runInContext(scriptSource, context);
  assert.equal(oldDestroyed, true, 'Must destroy stale previous version before re-mounting');

  const api = win[GLOBAL_NAMESPACE];
  assert.equal(api.version, RUNTIME_VERSION);
  // Verify NO glass backdrop-filter blur anywhere in the stylesheet (solid Apple ceramic/graphite material)
  assert.equal(/backdrop-filter/i.test(PICKER_SHADOW_STYLES), false, 'Stylesheet must not use backdrop-filter blur');
  assert.match(PICKER_SHADOW_STYLES, /height:\s*52px;/, 'Rows must use uniform fixed height');
  assert.match(PICKER_SHADOW_STYLES, /\.group-header\s*\{/, 'Grouped section header styles must be present');
  assert.match(PICKER_SHADOW_STYLES, /\.desc-popover\s*\{/, 'Floating hover popover styles must be present');
  // Verify monochrome Apple HIG palette (no legacy rainbow tint vars) & left-aligned source column
  assert.equal(/--p-mcp\b|--p-plugin\b|--p-checked-row-mcp\b/.test(PICKER_SHADOW_STYLES), false, 'Stylesheet must use restrained monochrome tokens');
  assert.match(PICKER_SHADOW_STYLES, /\.col-head-source\s*\{[^}]*text-align:\s*left;/, 'Source header must be left-aligned');
  assert.match(PICKER_SHADOW_STYLES, /\.cell-source\s*\{[^}]*align-items:\s*flex-start;/, 'Source column cells must be left-aligned');
  lexicalEl.focus();

  // Verify CAPTURE-phase-only input event triggers popup (bubble listener would miss it!)
  const origDispatch = doc.dispatchEvent.bind(doc);
  doc.dispatchEvent = (ev) => {
    if (ev.type === 'input') {
      const arr = [...(doc._listeners.get('input') || [])].filter((x) => x.capture);
      for (const { fn } of arr) fn(ev);
      return !ev.defaultPrevented;
    }
    return origDispatch(ev);
  };
  doc.dispatchEvent(new MiniEvent('input', { target: lexicalEl }));
  assert.equal(api.getStatus().isOpen, true, 'Capture-phase input event must open popup even when Lexical stops bubbling');

  // Verify theme detected from document.body.classList ('theme-light')
  const surface = doc.getElementById(HOST_ELEMENT_ID).shadowRoot.querySelector('.surface');
  assert.equal(surface.dataset.theme, 'light');

  // Select ui-polish under //ui, then refine query to //lint in the same session to also check lint-srv!
  win.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: lexicalEl }));
  t2.nodeValue = ' 优化结构 //lint';
  api.evaluateNow();
  assert.equal(api.getStatus().isOpen, true);

  win.dispatchEvent(new MiniEvent('keydown', { key: ' ', code: 'Space', target: lexicalEl }));
  win.dispatchEvent(new MiniEvent('keydown', { key: 'Enter', target: lexicalEl }));

  // Allow async surgical edit frames to settle (3 edits x selection/DOM flushes)
  await new Promise((r) => setTimeout(r, 180));

  // Verify @README.md pill object stayed untouched in the DOM paragraph while /ui-polish prepended, //lint stripped, and MCP appended!
  assert.equal(t1.nodeValue, '/ui-polish 请参考 ');
  assert.equal(para.childNodes[1], pill);
  assert.equal(pill.textContent, '@README.md');
  assert.equal(t2.nodeValue, ' 优化结构 [优先使用 MCP: lint-srv]');

  // Simulate selector mismatch / broken activeElement throwing inside closest(): must fail open silently!
  doc.activeElement = {
    nodeType: 1,
    closest() {
      throw new Error('Simulated DOM mutation failure');
    },
  };
  assert.doesNotThrow(() => api.evaluateNow());
  assert.equal(api.getStatus().isOpen, false);

  api.destroy();
  assert.equal(win.listenerCountTotal(), 0);
  assert.equal(doc.listenerCountTotal(), 0);
});

test('Realtime translation binding requests each visible uncached English item once across re-renders', async () => {
  const { win, doc, composerInput } = createSimulatedDomEnvironment();
  const requests = [];
  win.__agyPickerRequestTranslate = (jsonIds) => requests.push(JSON.parse(jsonIds));

  const scriptSource = buildInjectedScript({
    items: [
      {
        id: 'skill:english-one',
        kind: 'skill',
        name: 'english-one',
        description: 'Inspect structured documents and extract verifiable metrics cleanly.',
        slashInsertable: true,
      },
    ],
    config: { translateEnabled: true, translationState: 'idle' },
  });

  const context = vm.createContext(
    Object.assign(win, {
      window: win,
      globalThis: win,
      Set,
      Map,
      RegExp,
      JSON,
      Math,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Error,
      AbortController,
      setTimeout,
      clearTimeout,
    })
  );
  vm.runInContext(scriptSource, context);

  const api = win[GLOBAL_NAMESPACE];
  composerInput.focus();
  composerInput.value = '//';
  composerInput.setSelectionRange(2, 2);
  api.evaluateNow();
  await new Promise((r) => setTimeout(r, 170));
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], ['skill:english-one']);

  // Triggering another re-render must NOT duplicate the request for the same ID
  api.evaluateNow();
  await new Promise((r) => setTimeout(r, 170));
  assert.equal(requests.length, 1);

  api.applyTranslations({
    translations: { 'skill:english-one': '检查结构化文档并提取可验证指标。' },
    translationState: 'ready',
  });
  api.destroy();
});

test('AI recommendation mode ignores stale draftKey responses and keeps local fallback ready', () => {
  const { win, composerInput } = createSimulatedDomEnvironment();
  const aiCalls = [];
  const modeCalls = [];
  win.__agyPickerRequestAiRecommend = (json) => aiCalls.push(JSON.parse(json));
  win.__agyPickerSetRecommendMode = (json) => modeCalls.push(JSON.parse(json));

  const scriptSource = buildInjectedScript({
    items: [
      { id: 'skill:a', kind: 'skill', name: 'skill-a', description: 'Alpha skill', slashInsertable: true },
      { id: 'skill:b', kind: 'skill', name: 'skill-b', description: 'Beta skill', slashInsertable: true },
    ],
    config: { recommendMode: 'ai', aiConfigured: true, aiProvider: 'ollama', aiModel: 'qwen2.5:7b' },
  });

  const context = vm.createContext(
    Object.assign(win, {
      window: win,
      globalThis: win,
      Set, Map, RegExp, JSON, Math, Date, Number, String, Boolean, Array, Object, Error,
      AbortController, setTimeout, clearTimeout,
    })
  );
  vm.runInContext(scriptSource, context);

  const api = win[GLOBAL_NAMESPACE];
  composerInput.focus();
  composerInput.value = '优化当前界面样式 //';
  composerInput.setSelectionRange(composerInput.value.length, composerInput.value.length);
  api.evaluateNow();

  // Stale response for a different draft must be silently discarded
  api.applyAiRecommendations({
    draftKey: 'totally-different-draft',
    ok: true,
    picks: [{ id: 'skill:b', score: 0.99, reason: 'stale' }],
  });

  // Matching draftKey applies cleanly
  api.applyAiRecommendations({
    draftKey: '优化当前界面样式',
    ok: true,
    summary: '推荐 UI 技能',
    picks: [{ id: 'skill:b', score: 0.95, reason: '界面美化' }],
    latencyMs: 650,
  });

  assert.equal(api.getStatus().isOpen, true);
  api.destroy();
});

// ---------------------------------------------------------------------------
// 4. End-to-End Local Mock CDP Server Test (Attach + Guest Tab Exclusion + Detach)
// ---------------------------------------------------------------------------
test('PickerDaemon attaches only to verified Hub target over real loopback WebSocket and detaches cleanly', async (t) => {
  const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
  const targetStates = {
    hub: { isHub: true, mounted: false, destroyed: false, addedScripts: 0 },
    guestLocalhostApp: { isHub: false, mounted: false, destroyed: false, addedScripts: 0 },
  };

  function encodeServerTextFrame(str) {
    const payload = Buffer.from(str, 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x81, len]);
    } else if (len <= 65535) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
  }

  const server = http.createServer((req, res) => {
    const addr = server.address();
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Browser: 'Chrome/132.0.0.0 Electron/34.2.0',
          'User-Agent': 'Mozilla/5.0 Antigravity/2.43.1 Electron/34.2.0',
        })
      );
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'hub',
            type: 'page',
            title: 'Antigravity',
            url: 'http://127.0.0.1:5387/#t=secret_token_xyz',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/hub`,
          },
          {
            id: 'guestLocalhostApp',
            type: 'page',
            title: 'User Local React Dev Server',
            url: 'http://127.0.0.1:3000/',
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/guestLocalhostApp`,
          },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const sockets = new Set();
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });

  server.on('upgrade', (req, socket) => {
    const targetId = req.url.split('/').pop();
    const st = targetStates[targetId];
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    const decode = createFrameDecoder({
      onMessage: (raw) => {
        const msg = JSON.parse(raw);
        let result = {};
        if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
          st.addedScripts += 1;
          result = { identifier: `script-${st.addedScripts}` };
        } else if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression || '');
          if (expr.includes('not-antigravity-hub')) {
            result = {
              result: {
                value: st.isHub
                  ? {
                      isHub: true,
                      appVersion: '2.43.1',
                      hasPreloadGlobals: true,
                      composerFound: true,
                      pickerMounted: st.mounted,
                    }
                  : { isHub: false, reason: 'not-antigravity-hub' },
              },
            };
          } else if (expr.startsWith('Boolean(') && expr.includes('.destroy()')) {
            const was = st.mounted;
            st.mounted = false;
            st.destroyed = true;
            result = { result: { value: was } };
          } else {
            st.mounted = true;
            result = {
              result: { value: { mounted: true, itemCount: 2, composer: { found: true } } },
            };
          }
        }
        socket.write(encodeServerTextFrame(JSON.stringify({ id: msg.id, result })));
      },
      onClose: () => socket.end(),
    });

    socket.on('data', (chunk) => decode(chunk));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  t.after(async () => {
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-picker-daemon-'));
  t.after(() => fs.rmSync(tempDataDir, { recursive: true, force: true }));
  process.env.AGY_PICKER_DATA_DIR = tempDataDir;

  const daemon = new PickerDaemon({
    host: '127.0.0.1',
    port,
    mcpTemplate: '[优先使用 MCP: <list>]',
    workspace: '',
  });
  // Seed small synthetic catalog so test does not depend on host machine capabilities
  daemon.catalog = {
    items: [{ id: 'skill:demo', kind: 'skill', name: 'demo', description: 'Demo', slashInsertable: true }],
    workspaceSignals: [],
    stats: { totalSkills: 1, slashSkills: 1, autoOnlySkills: 0, totalMcps: 0 },
  };

  const syncRes = await daemon.syncTargetsOnce({ keepAlive: true, quiet: true });
  assert.equal(syncRes.attached.length, 1);
  assert.equal(targetStates.hub.mounted, true);
  assert.equal(targetStates.hub.addedScripts, 1);
  assert.equal(
    targetStates.guestLocalhostApp.mounted,
    false,
    'Must NEVER inject into a localhost web app tab running inside the built-in browser'
  );
  assert.equal(targetStates.guestLocalhostApp.addedScripts, 0);

  await daemon.stop({ detachFromPages: false });

  const detachRes = await detachFromAntigravity({ host: '127.0.0.1', port });
  assert.equal(detachRes.detachedCount, 1);
  assert.equal(targetStates.hub.destroyed, true);
  delete process.env.AGY_PICKER_DATA_DIR;
});

test('Empty draft // lists 2-5 frequent items per category independently', () => {
  const { win, doc, composerInput } = createSimulatedDomEnvironment();
  const makeItems = (kind, count) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${kind}:${kind}-${i}`,
      kind,
      name: `${kind}-${i}`,
      description: `Demo ${kind} item ${i}`,
      slashInsertable: true,
      officialTier: i === 0 ? 1 : 0,
    }));
  const items = [...makeItems('plugin', 6), ...makeItems('skill', 8), ...makeItems('mcp', 4)];
  const now = Date.now();
  const usageMap = {
    'plugin:plugin-1': { count: 9, updatedAt: now },
    'plugin:plugin-2': { count: 7, updatedAt: now },
    'plugin:plugin-3': { count: 5, updatedAt: now },
    'skill:skill-1': { count: 12, updatedAt: now },
    'skill:skill-2': { count: 11, updatedAt: now },
    'skill:skill-3': { count: 10, updatedAt: now },
    'skill:skill-4': { count: 9, updatedAt: now },
    'skill:skill-5': { count: 8, updatedAt: now },
    'skill:skill-6': { count: 2, updatedAt: now },
    'skill:skill-7': { count: 1, updatedAt: now },
    'mcp:mcp-2': { count: 6, updatedAt: now },
  };
  const scriptSource = buildInjectedScript({ items, usageMap, config: { defaultLang: 'zh', recommendMode: 'local' } });
  vm.runInContext(scriptSource, vm.createContext(Object.assign(win, { AbortController, setTimeout, clearTimeout })));

  composerInput.value = '//';
  composerInput.setSelectionRange(2, 2);
  composerInput.focus();
  win[GLOBAL_NAMESPACE].evaluateNow();

  const sr = doc.getElementById(HOST_ELEMENT_ID).shadowRoot;
  const listHtml = sr.querySelector('.list').innerHTML;
  const recCount = Number(sr.querySelector('[data-count="recommended"]').textContent);
  // plugins: 3 used (2-5), skills: 5 top used (capped at 5 from 7 used), mcps: 2 (1 used + 1 fallback) => 10 total
  assert.equal(recCount, 10);
  assert.ok(listHtml.includes('plugin-1') && listHtml.includes('plugin-2') && listHtml.includes('plugin-3'));
  assert.ok(!listHtml.includes('plugin-4'));
  assert.ok(listHtml.includes('skill-1') && listHtml.includes('skill-5'));
  assert.ok(!listHtml.includes('skill-6') && !listHtml.includes('skill-7'));
  assert.ok(listHtml.includes('mcp-2') && listHtml.includes('mcp-0'));
  assert.ok(listHtml.includes('常用'));
  win[GLOBAL_NAMESPACE].destroy();
});

test('AI mode appends 2-4 deduplicated frequent items after AI picks and places Agents tab last', () => {
  const { win, doc, composerInput } = createSimulatedDomEnvironment();
  const items = [
    { id: 'skill:ai-pick-1', kind: 'skill', name: 'ai-pick-1', description: 'AI UI pick', slashInsertable: true },
    { id: 'mcp:freq-1', kind: 'mcp', name: 'freq-1', description: 'Frequent MCP 1', slashInsertable: true },
    { id: 'skill:freq-2', kind: 'skill', name: 'freq-2', description: 'Frequent Skill 2', slashInsertable: true },
    { id: 'plugin:freq-3', kind: 'plugin', name: 'freq-3', description: 'Frequent Plugin 3', slashInsertable: true },
    { id: 'skill:freq-4', kind: 'skill', name: 'freq-4', description: 'Frequent Skill 4', slashInsertable: true },
    { id: 'skill:freq-5', kind: 'skill', name: 'freq-5', description: 'Frequent Skill 5', slashInsertable: true },
    { id: 'agent:a1', kind: 'agent', name: 'a1', description: 'Agent 1', slashInsertable: true },
  ];
  const now = Date.now();
  const usageMap = {
    'skill:ai-pick-1': { count: 99, updatedAt: now },
    'mcp:freq-1': { count: 15, updatedAt: now },
    'skill:freq-2': { count: 12, updatedAt: now },
    'plugin:freq-3': { count: 10, updatedAt: now },
    'skill:freq-4': { count: 8, updatedAt: now },
    'skill:freq-5': { count: 3, updatedAt: now },
  };
  const scriptSource = buildInjectedScript({
    items,
    usageMap,
    config: { defaultLang: 'zh', recommendMode: 'ai', aiConfigured: true },
  });
  vm.runInContext(scriptSource, vm.createContext(Object.assign(win, { AbortController, setTimeout, clearTimeout })));

  composerInput.value = '帮我优化首页样式 //';
  composerInput.setSelectionRange(11, 11);
  composerInput.focus();
  const api = win[GLOBAL_NAMESPACE];
  api.evaluateNow();
  api.applyAiRecommendations({
    ok: true,
    fallback: false,
    latencyMs: 520,
    summary: '首页样式优化',
    picks: [{ id: 'skill:ai-pick-1', score: 0.95, reason: '优化布局配色' }],
  });

  const sr = doc.getElementById(HOST_ELEMENT_ID).shadowRoot;
  const listHtml = sr.querySelector('.list').innerHTML;
  const recCount = Number(sr.querySelector('[data-count="recommended"]').textContent);
  // 1 AI pick + 4 deduplicated frequent items (freq-5 dropped, ai-pick-1 not duplicated)
  assert.equal(recCount, 5);
  assert.ok(listHtml.includes('常用推荐'));
  assert.ok(listHtml.includes('freq-1') && listHtml.includes('freq-4'));
  assert.ok(!listHtml.includes('freq-5'));
  assert.equal(listHtml.match(/data-id="skill:ai-pick-1"/g)?.length, 1);

  const bundleSource = fs.readFileSync(path.join(REPO_ROOT, 'src', 'injected', 'bundle.mjs'), 'utf8');
  const tabOrderMatch = [...bundleSource.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabOrderMatch, ['recommended', 'plugin', 'skill_rule', 'mcp', 'agent']);
  assert.match(bundleSource, /const CATEGORIES = \['recommended', 'plugin', 'skill_rule', 'mcp', 'agent'\];/);
  api.destroy();
});

// ---------------------------------------------------------------------------
// 5. Portability Audit: Zero Hardcoded Usernames or Home Paths in Repo
// ---------------------------------------------------------------------------
test('Official pill insertion recovers via beforeinput delete when execCommand("delete") is a silent no-op after <br> or decorator pill', async () => {
  const { win, doc, MiniEvent } = createSimulatedDomEnvironment();

  const box = doc.querySelector('[data-testid="agent-input-box"]');
  box.childNodes = [];
  const lexicalEl = doc.createElement('div');
  lexicalEl.setAttribute('data-lexical-editor', 'true');
  lexicalEl.setAttribute('contenteditable', 'true');
  lexicalEl.setAttribute('role', 'combobox');
  lexicalEl.__lexicalEditor = {};

  // Simulated DOM: <p><span data-lexical-decorator="true">alpha-skill</span><br><span>//</span></p>
  const para = doc.createElement('p');
  const existingPill = doc.createElement('span');
  existingPill.setAttribute('contenteditable', 'false');
  existingPill.setAttribute('data-lexical-decorator', 'true');
  const pillInner = doc.createElement('span');
  pillInner.setAttribute('data-testid', 'skill-scope-item-pill');
  pillInner.setAttribute('data-uri', 'file:///skills/alpha-skill/SKILL.md');
  existingPill.appendChild(pillInner);
  existingPill.textContent = 'alpha-skill';
  existingPill.parentNode = para;
  const br = doc.createElement('br');
  br.parentNode = para;
  const slashText = { nodeType: 3, nodeValue: '//', parentNode: para };
  para.childNodes = [existingPill, br, slashText];
  lexicalEl.appendChild(para);
  box.appendChild(lexicalEl);

  let currentRange = null;
  doc.createRange = () => ({
    startContainer: null,
    startOffset: 0,
    endContainer: null,
    endOffset: 0,
    setStart(n, o) {
      this.startContainer = n;
      this.startOffset = o;
    },
    setEnd(n, o) {
      this.endContainer = n;
      this.endOffset = o;
    },
    collapse(toStart) {
      if (toStart) {
        this.endContainer = this.startContainer;
        this.endOffset = this.startOffset;
      } else {
        this.startContainer = this.endContainer;
        this.startOffset = this.endOffset;
      }
    },
  });
  doc.getSelection = () => ({
    focusNode: currentRange ? currentRange.endContainer : slashText,
    focusOffset: currentRange ? currentRange.endOffset : slashText.nodeValue.length,
    anchorNode: currentRange ? currentRange.startContainer : slashText,
    rangeCount: currentRange ? 1 : 0,
    removeAllRanges() {
      currentRange = null;
    },
    addRange(r) {
      currentRange = r;
    },
    getRangeAt() {
      return currentRange;
    },
  });

  // Simulate Chromium 152 + Lexical bug: execCommand('delete') returns true without mutating!
  let execDeleteCalls = 0;
  doc.execCommand = (cmd) => {
    if (cmd === 'delete') {
      execDeleteCalls += 1;
      return true;
    }
    return false;
  };

  class MockDataTransfer {
    constructor() {
      this.store = new Map();
    }
    setData(k, v) {
      this.store.set(k, String(v));
    }
    getData(k) {
      return this.store.get(k) || '';
    }
  }
  class MockClipboardEvent extends MiniEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.clipboardData = init.clipboardData || null;
    }
  }
  class MockInputEvent extends MiniEvent {
    constructor(type, init = {}) {
      super(type, init);
      this.inputType = init.inputType || '';
      this.data = init.data ?? null;
    }
  }
  win.DataTransfer = MockDataTransfer;
  win.ClipboardEvent = MockClipboardEvent;
  win.InputEvent = MockInputEvent;

  let beforeInputDeleteCount = 0;
  lexicalEl.addEventListener('beforeinput', (ev) => {
    if (ev.inputType === 'deleteContentBackward' && currentRange) {
      beforeInputDeleteCount += 1;
      const { startContainer, startOffset, endContainer, endOffset } = currentRange;
      if (startContainer.nodeType === 3 && startContainer === endContainer) {
        const s = startContainer.nodeValue || '';
        startContainer.nodeValue = s.slice(0, startOffset) + s.slice(endOffset);
        // Simulate Lexical appending `<br data-lexical-managed-linebreak="true">` after `<br>`
        if (startContainer.nodeValue === '') {
          const managedBr = doc.createElement('br');
          managedBr.setAttribute('data-lexical-managed-linebreak', 'true');
          para.appendChild(managedBr);
        }
        ev.preventDefault();
      }
    }
  });

  const pastedMarkdowns = [];
  lexicalEl.addEventListener('paste', (ev) => {
    const md = ev.clipboardData?.getData('text/plain') || '';
    if (md.includes('](')) {
      pastedMarkdowns.push(md);
      ev.preventDefault();
    }
  });

  const scriptSource = buildInjectedScript({
    items: [
      {
        id: 'plugin:demo-plugin',
        kind: 'plugin',
        name: 'demo-plugin',
        displayName: 'Demo Plugin',
        pluginDisplayName: 'Demo Plugin',
        pluginPath: '/opt/demo/plugins/demo-plugin',
        description: 'Demo plugin',
        slashInsertable: true,
      },
    ],
    config: { plainTextInsert: false, mcpTemplate: '[优先使用 MCP: <list>]' },
  });

  vm.runInContext(
    scriptSource,
    vm.createContext(
      Object.assign(win, {
        window: win,
        globalThis: win,
        Set,
        Map,
        RegExp,
        JSON,
        Math,
        Date,
        Number,
        String,
        Boolean,
        Array,
        Object,
        Error,
        AbortController,
        setTimeout,
        clearTimeout,
      })
    )
  );

  const api = win[GLOBAL_NAMESPACE];
  lexicalEl.focus();
  api.evaluateNow();
  assert.equal(api.getStatus().isOpen, true);

  win.dispatchEvent(new MiniEvent('keydown', { key: 'Enter', target: lexicalEl }));
  await new Promise((r) => setTimeout(r, 220));

  assert.equal(beforeInputDeleteCount, 1, 'Should delete via beforeinput deleteContentBackward first on Lexical');
  assert.equal(execDeleteCalls, 0, 'Should not invoke execCommand("delete") once beforeinput succeeds');
  assert.equal(slashText.nodeValue, '', 'Should remove // trigger text cleanly');
  assert.equal(para.childNodes[0], existingPill, 'Must preserve existing official decorator pill');
  assert.equal(para.childNodes[1], br, 'Must preserve <br> line break');
  assert.deepEqual(pastedMarkdowns, [' [Demo Plugin](plugin;/opt/demo/plugins/demo-plugin)']);

  api.destroy();
});

test('Repository source, scripts, tests, and docs contain zero hardcoded local user paths', () => {
  const currentUsername = os.userInfo().username;
  const escapedUser = currentUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const forbiddenRegex = new RegExp(`(/Users/${escapedUser}|/home/${escapedUser}|\\\\Users\\\\${escapedUser})`, 'i');

  function walkRepo(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkRepo(full));
      else if (/\.(mjs|js|json|md|sh|ps1)$/i.test(entry.name)) out.push(full);
    }
    return out;
  }

  const allFiles = walkRepo(REPO_ROOT);
  assert.ok(allFiles.length >= 12);

  for (const filePath of allFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    const rel = path.relative(REPO_ROOT, filePath);
    assert.equal(
      forbiddenRegex.test(content),
      false,
      `Found hardcoded local user path in ${rel}`
    );
  }
});
