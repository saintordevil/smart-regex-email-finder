// ==UserScript==
// @name         Smart Regex Email Finder & Extractor v2
// @namespace    https://srfe.local
// @version      6.1.0
// @description  High-performance email extraction with wildcard support, full regex mode with ^/$ line anchors, cyan highlights, match results list, navigate between matches, click-to-copy, and Ctrl+X toggle. Optimized for 200k+ line pages.
// @author       System
// @match        *://*/*
// @run-at       document-start
// @grant        GM_setClipboard
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;

  const LS_KEY = 'srfe-settings-v6';
  const DEFAULTS = { panelWidth: 480, panelHeight: 340 };
  const MAX_HIGHLIGHTS = 5000;
  const VISIBLE_RESULTS = 200;

  const state = {
    panel: null,
    settings: loadSettings(),
    lastMatches: [],
    totalCount: 0,
    highlightRanges: [],
    currentHighlightIndex: -1,
    lastMask: '',
    mode: 'email'
  };

  function saveSettings() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state.settings)); } catch (_) {}
  }

  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      return Object.assign({}, DEFAULTS, s || {});
    } catch (_) {
      return {...DEFAULTS};
    }
  }

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function isEditable(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    return el.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select';
  }

  function boundaryWrap(pattern) {
    try {
      return new RegExp(`(?<![A-Za-z0-9._+-])${pattern}(?![A-Za-z0-9._+-])`, 'gi');
    } catch (_) {
      return new RegExp(`\\b${pattern}\\b`, 'gi');
    }
  }

  function parseWildcards(raw, allowedChars) {
    let pattern = '';
    const charClass = `[${allowedChars}]`;
    for (let i = 0; i < raw.length; ) {
      if (raw[i] === '*') {
        let j = i + 1;
        while (j < raw.length && raw[j] === '*') j++;
        pattern += `${charClass}{${j - i}}`;
        i = j;
      } else if (raw[i] === '%') {
        pattern += `${charClass}*`;
        i++;
      } else {
        pattern += escapeRegex(raw[i]);
        i++;
      }
    }
    return pattern;
  }

  function maskToRegex(maskRaw) {
    const mask = maskRaw.trim().toLowerCase();
    let localMask, domainMask;
    if (!mask.includes('@')) {
      localMask = mask;
      domainMask = '%';
    } else {
      const parts = mask.split('@');
      if (parts.length > 2) throw new Error('Syntax error: Mask must contain a maximum of one @ symbol.');
      localMask = parts[0];
      domainMask = parts[1] || '%';
    }
    const localPattern = parseWildcards(localMask, 'a-z0-9._+-');
    let domainPattern = parseWildcards(domainMask, 'a-z0-9.-');
    if (!domainMask.includes('.') && domainMask.includes('%')) {
      domainPattern = '[a-z0-9.-]+\\.[a-z]{2,}';
    }
    return boundaryWrap(`${localPattern}@${domainPattern}`);
  }

  // --- Highlighting ---

  const SKIP_TAGS = new Set(['script','style','noscript','textarea','input']);

  function clearHighlights() {
    if (CSS.highlights) {
      CSS.highlights.delete('srfe-highlight');
    } else {
      const marks = document.querySelectorAll('mark.srfe-highlight-fallback');
      for (let i = marks.length - 1; i >= 0; i--) {
        const mark = marks[i];
        const text = document.createTextNode(mark.textContent);
        mark.replaceWith(text);
      }
    }
    state.highlightRanges = [];
    state.currentHighlightIndex = -1;
  }

  function applyFallbackHighlights(fallbackMap) {
    for (const [node, matches] of fallbackMap.entries()) {
      const text = node.nodeValue;
      let last = 0;
      const frag = document.createDocumentFragment();
      for (const m of matches) {
        const before = text.slice(last, m.index);
        if (before) frag.appendChild(document.createTextNode(before));
        const mark = document.createElement('mark');
        mark.className = 'srfe-highlight-fallback';
        mark.textContent = m.text;
        frag.appendChild(mark);
        last = m.index + m.text.length;
      }
      const after = text.slice(last);
      if (after) frag.appendChild(document.createTextNode(after));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    }
  }

  // --- Email mode: per-node regex (synchronous, fast) ---

  function processMatches(regex) {
    clearHighlights();
    const ranges = [];
    const matchCounts = new Map();
    const fallbackNodes = new Map();
    let totalCount = 0;
    let highlightsCapped = false;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName && p.tagName.toLowerCase();
        if (!tag || SKIP_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue;
      regex.lastIndex = 0;
      let m;
      const nodeMatches = [];

      while ((m = regex.exec(text)) !== null) {
        const email = m[0].toLowerCase();
        matchCounts.set(email, (matchCounts.get(email) || 0) + 1);
        totalCount++;

        if (!highlightsCapped) {
          if (CSS.highlights) {
            try {
              const range = new Range();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              ranges.push(range);
            } catch (_) {}
          } else {
            nodeMatches.push({ index: m.index, text: m[0] });
          }
          if (ranges.length >= MAX_HIGHLIGHTS || nodeMatches.length >= MAX_HIGHLIGHTS) {
            highlightsCapped = true;
          }
        }
      }

      if (!CSS.highlights && nodeMatches.length > 0) {
        fallbackNodes.set(node, nodeMatches);
      }
    }

    if (CSS.highlights && ranges.length) {
      const highlight = new Highlight(...ranges);
      CSS.highlights.set('srfe-highlight', highlight);
    } else if (fallbackNodes.size > 0) {
      applyFallbackHighlights(fallbackNodes);
    }

    state.highlightRanges = CSS.highlights ? ranges : [];
    state.totalCount = totalCount;

    return Array.from(matchCounts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([email, count]) => ({ email, count }));
  }

  // --- Regex mode: segment-based text map (synchronous) ---

  const BLOCK_TAGS = new Set([
    'address','article','aside','blockquote','br','dd','details','dialog',
    'div','dl','dt','fieldset','figcaption','figure','footer','form',
    'h1','h2','h3','h4','h5','h6','header','hr','li','main','nav','ol',
    'p','pre','section','summary','table','tbody','td','tfoot','th','thead','tr','ul'
  ]);

  function buildPageTextFast() {
    const parts = [];
    const segments = [];
    let textLen = 0;

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const parent = node.parentElement;
        if (!parent) return;
        const tag = parent.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag)) return;
        const value = node.nodeValue;
        if (value.length === 0) return;

        const inPre = parent.closest('pre');
        if (inPre) {
          let segStart = 0;
          for (let i = 0; i <= value.length; i++) {
            if (i === value.length || value[i] === '\n') {
              if (i > segStart) {
                segments.push({ node, nodeOffset: segStart, textStart: textLen, length: i - segStart });
                parts.push(value.slice(segStart, i));
                textLen += i - segStart;
              }
              if (i < value.length && value[i] === '\n') {
                parts.push('\n');
                textLen += 1;
              }
              segStart = i + 1;
            }
          }
        } else {
          segments.push({ node, nodeOffset: 0, textStart: textLen, length: value.length });
          parts.push(value);
          textLen += value.length;
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = node.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag)) return;

        if (BLOCK_TAGS.has(tag) && textLen > 0) {
          const lastPart = parts.length > 0 ? parts[parts.length - 1] : '';
          if (lastPart && lastPart[lastPart.length - 1] !== '\n') {
            parts.push('\n');
            textLen += 1;
          }
        }
        if (tag === 'br') {
          parts.push('\n');
          textLen += 1;
          return;
        }
        for (const child of node.childNodes) {
          walk(child);
        }
        if (BLOCK_TAGS.has(tag) && textLen > 0) {
          const lastPart = parts.length > 0 ? parts[parts.length - 1] : '';
          if (lastPart && lastPart[lastPart.length - 1] !== '\n') {
            parts.push('\n');
            textLen += 1;
          }
        }
      }
    }

    walk(document.body);
    return { text: parts.join(''), segments };
  }

  function findSegment(segments, textIndex) {
    let lo = 0, hi = segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const seg = segments[mid];
      if (textIndex < seg.textStart) hi = mid - 1;
      else if (textIndex >= seg.textStart + seg.length) lo = mid + 1;
      else return mid;
    }
    return -1;
  }

  function processRegexMatches(pattern) {
    clearHighlights();
    const { text, segments } = buildPageTextFast();

    let regex;
    try {
      regex = new RegExp(pattern, 'gmi');
    } catch (e) {
      throw new Error('Invalid regex: ' + e.message);
    }

    const ranges = [];
    const matchCounts = new Map();
    const fallbackNodes = new Map();
    let totalCount = 0;
    let highlightsCapped = false;
    let m;

    while ((m = regex.exec(text)) !== null) {
      if (m[0].length === 0) { regex.lastIndex++; continue; }

      const matchText = m[0];
      matchCounts.set(matchText, (matchCounts.get(matchText) || 0) + 1);
      totalCount++;

      if (!highlightsCapped) {
        const matchStart = m.index;
        const matchEnd = m.index + m[0].length;
        const startSegIdx = findSegment(segments, matchStart);

        if (startSegIdx !== -1) {
          for (let si = startSegIdx; si < segments.length; si++) {
            const seg = segments[si];
            if (seg.textStart >= matchEnd) break;

            const overlapStart = Math.max(matchStart, seg.textStart);
            const overlapEnd = Math.min(matchEnd, seg.textStart + seg.length);
            if (overlapStart >= overlapEnd) continue;

            const nodeStartOffset = seg.nodeOffset + (overlapStart - seg.textStart);
            const nodeEndOffset = seg.nodeOffset + (overlapEnd - seg.textStart);

            if (CSS.highlights) {
              try {
                const range = new Range();
                range.setStart(seg.node, nodeStartOffset);
                range.setEnd(seg.node, nodeEndOffset);
                ranges.push(range);
              } catch (_) {}
            } else {
              if (!fallbackNodes.has(seg.node)) fallbackNodes.set(seg.node, []);
              fallbackNodes.get(seg.node).push({
                index: nodeStartOffset,
                text: seg.node.nodeValue.slice(nodeStartOffset, nodeEndOffset)
              });
            }
          }
        }

        if (ranges.length >= MAX_HIGHLIGHTS) highlightsCapped = true;
      }
    }

    if (CSS.highlights && ranges.length) {
      const highlight = new Highlight(...ranges);
      CSS.highlights.set('srfe-highlight', highlight);
    } else if (fallbackNodes.size > 0) {
      applyFallbackHighlights(fallbackNodes);
    }

    state.highlightRanges = CSS.highlights ? ranges : [];
    state.totalCount = totalCount;

    return Array.from(matchCounts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([text, count]) => ({ email: text, count }));
  }

  // --- Navigation ---

  function scrollToRange(index) {
    if (!CSS.highlights || !state.highlightRanges.length) {
      const marks = document.querySelectorAll('mark.srfe-highlight-fallback');
      if (marks.length && index >= 0 && index < marks.length) {
        marks[index].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (index < 0 || index >= state.highlightRanges.length) return;
    const range = state.highlightRanges[index];
    const rect = range.getBoundingClientRect();
    window.scrollBy({ top: rect.top - window.innerHeight / 2, behavior: 'smooth' });
  }

  function copyToClipboard(text) {
    try {
      if (typeof GM_setClipboard === 'function') GM_setClipboard(text, 'text');
      else if (navigator.clipboard) navigator.clipboard.writeText(text);
      toast('Copied to clipboard');
    } catch (e) {
      toast('Copy failed');
      console.error(e);
    }
  }

  function downloadCSV(matches, filename = 'matches.csv') {
    const header = 'Email,Occurrences';
    const rows = matches.map(m => `${m.email},${m.count}`);
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- Styles ---

  function ensureStyles() {
    if (ensureStyles.done) return;
    ensureStyles.done = true;
    if (typeof GM_addStyle === 'function') {
      GM_addStyle(`
        ::highlight(srfe-highlight) { background-color: #00ffff; color: #000; font-weight: 700; }
        mark.srfe-highlight-fallback { background: #00ffff; color: #000; font-weight: 700; padding: 0 3px; border-radius: 3px; box-shadow: 0 0 2px rgba(0,0,0,0.5); }
        .srfe-toast{position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);top:20px;background:#111;border:1px solid #333;color:#fff;padding:8px 12px;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,.4);font:13px system-ui,sans-serif;}
      `);
    }
  }

  function toast(msg, ms=1800){
    const t = document.createElement('div');
    t.className='srfe-toast';
    t.textContent=msg;
    document.body.appendChild(t);
    setTimeout(()=>{ t.remove(); }, ms);
  }

  // --- Panel ---

  // --- Shadow DOM host: isolates panel from page DOM entirely ---
  let shadowHost = null;
  let shadowRoot = null;

  function ensureShadowHost() {
    if (shadowHost) return;
    shadowHost = document.createElement('srfe-host');
    shadowHost.style.cssText = 'position:fixed;z-index:2147483647;top:0;left:0;width:0;height:0;overflow:visible;pointer-events:none;';
    shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    // Inject styles into shadow DOM
    const style = document.createElement('style');
    style.textContent = `
      .srfe-panel{position:fixed;z-index:2147483647;right:16px;bottom:16px;background:#0b0b0b;color:#fff;border:1px solid #333;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,.5);font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;display:flex;flex-direction:column;min-width:320px;min-height:200px;overflow:hidden;pointer-events:auto;}
      .srfe-panel *{box-sizing:border-box}
      .srfe-resize-handle{position:absolute;top:0;left:0;width:24px;height:24px;cursor:nwse-resize;z-index:99;opacity:0.7;transition:opacity 0.2s;}
      .srfe-resize-handle:hover{opacity:1;}
      .srfe-resize-handle::before{content:'';position:absolute;top:1.5px;left:1.5px;width:12px;height:12px;border-top:2px solid #666;border-left:2px solid #666;border-top-left-radius:10.5px;}
      .srfe-row{display:flex;gap:8px;align-items:center;margin:8px 12px;flex-shrink:0;}
      .srfe-row input[type=text]{flex:1;padding:8px;border-radius:8px;border:1px solid #444;background:#121212;color:#fff;min-width:0;}
      .srfe-actions{display:flex;gap:6px;flex-wrap:wrap;margin:4px 12px 8px;flex-shrink:0;}
      .srfe-actions button{padding:7px 10px;border:1px solid #3a3a3a;background:#1a1a1a;color:#fff;border-radius:8px;cursor:pointer;flex:1;white-space:nowrap;font-size:13px;}
      .srfe-actions button:hover{background:#222}
      .srfe-title{margin:10px 12px 4px;font-weight:600;flex-shrink:0;padding-left:16px;}
      .srfe-sub{margin:0 12px 6px;color:#bbb;font-size:12px;flex-shrink:0;padding-left:16px;}
      .srfe-badge{display:inline-block;padding:2px 6px;border:1px solid #3a3a3a;border-radius:6px;margin-left:6px}
      .srfe-results{flex:1;overflow-y:auto;margin:0 12px 8px;min-height:0;}
      .srfe-results-list{list-style:none;padding:0;margin:0;}
      .srfe-results-list li{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:13px;font-family:monospace;transition:background 0.15s;}
      .srfe-results-list li:hover{background:#1e2a3a;}
      .srfe-results-list li .srfe-email{color:#00ffff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;}
      .srfe-results-list li .srfe-count{color:#888;font-size:11px;margin-left:8px;flex-shrink:0;}
      .srfe-results-empty{color:#666;font-size:13px;text-align:center;padding:12px 0;}
      .srfe-load-more{color:#00bcd4;font-size:12px;text-align:center;padding:8px 0;cursor:pointer;}
      .srfe-load-more:hover{text-decoration:underline;}
      .srfe-footer{display:flex;justify-content:space-between;align-items:center;margin:0 12px 10px;color:#aaa;font-size:12px;flex-shrink:0;}
      .srfe-nav{display:flex;gap:4px;}
      .srfe-nav button{padding:4px 10px;border:1px solid #3a3a3a;background:#1a1a1a;color:#fff;border-radius:6px;cursor:pointer;font-size:12px;}
      .srfe-nav button:hover{background:#222}
      .srfe-close{margin-left:auto;cursor:pointer;border:none;background:transparent;color:#aaa;font-size:16px}
    `;
    shadowRoot.appendChild(style);
    // Append host to <html> not <body> — avoids body reflow
    document.documentElement.appendChild(shadowHost);
  }

  function closePanel() {
    if (state.panel) {
      state.panel.remove();
      state.panel = null;
    }
  }

  function buildPanel() {
    if (state.panel) return state.panel;
    ensureShadowHost();
    ensureStyles();
    const root = document.createElement('div');
    root.className = 'srfe-panel';
    root.style.width = `${state.settings.panelWidth}px`;
    root.style.height = `${state.settings.panelHeight}px`;

    root.innerHTML = `
      <div class="srfe-resize-handle" title="Drag top-left to resize"></div>
      <div class="srfe-title">Regex Email Finder <span class="srfe-badge">Ctrl+X</span></div>
      <div class="srfe-sub" id="srfe-hint">Use: <code>%</code> any length, <code>*</code> single char. Click a result to copy it.</div>
      <div class="srfe-row">
        <input id="srfe-mask" type="text" placeholder="test%@gmail.com" autocomplete="off" spellcheck="false" />
        <button class="srfe-close" title="Close">\u00d7</button>
      </div>
      <div class="srfe-actions">
        <button id="srfe-mode">Mode: Email</button>
        <button id="srfe-find">Find</button>
        <button id="srfe-copy">Copy All</button>
        <button id="srfe-download">CSV</button>
        <button id="srfe-clear">Clear</button>
      </div>
      <div class="srfe-results">
        <ul class="srfe-results-list"></ul>
        <div class="srfe-results-empty">No results yet</div>
        <div class="srfe-load-more" style="display:none"></div>
      </div>
      <div class="srfe-footer">
        <span id="srfe-status">Idle</span>
        <div class="srfe-nav">
          <button id="srfe-prev" title="Previous match">\u25b2</button>
          <button id="srfe-next" title="Next match">\u25bc</button>
        </div>
      </div>
    `;
    shadowRoot.appendChild(root);

    const $ = (sel) => root.querySelector(sel);
    const maskEl = $('#srfe-mask');
    const statusEl = $('#srfe-status');
    const resultsList = root.querySelector('.srfe-results-list');
    const resultsEmpty = root.querySelector('.srfe-results-empty');
    const loadMoreEl = root.querySelector('.srfe-load-more');
    const closeBtn = root.querySelector('.srfe-close');
    const resizeHandle = root.querySelector('.srfe-resize-handle');

    maskEl.value = state.lastMask || '';

    // --- Resize (throttled) ---
    let isResizing = false;
    let startX, startY, startWidth, startHeight;
    let resizeRAF = null;

    function onMouseMove(e) {
      if (!isResizing) return;
      if (resizeRAF) return; // skip if a frame is already pending
      resizeRAF = requestAnimationFrame(() => {
        const finalWidth = Math.max(320, startWidth + (startX - e.clientX));
        const finalHeight = Math.max(200, startHeight + (startY - e.clientY));
        root.style.width = `${finalWidth}px`;
        root.style.height = `${finalHeight}px`;
        state.settings.panelWidth = finalWidth;
        state.settings.panelHeight = finalHeight;
        resizeRAF = null;
      });
    }

    function onMouseUp() {
      if (isResizing) {
        isResizing = false;
        saveSettings();
        document.body.style.cursor = '';
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      }
    }

    resizeHandle.addEventListener('mousedown', (e) => {
      isResizing = true;
      startX = e.clientX;
      startY = e.clientY;
      startWidth = root.offsetWidth;
      startHeight = root.offsetHeight;
      document.body.style.cursor = 'nwse-resize';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      e.preventDefault();
    });

    // --- Virtual results rendering ---
    let renderedCount = 0;

    function renderResults(matches) {
      resultsList.innerHTML = '';
      renderedCount = 0;
      loadMoreEl.style.display = 'none';

      if (!matches.length) {
        resultsEmpty.style.display = '';
        resultsEmpty.textContent = state.lastMask ? 'No matches found' : 'No results yet';
        return;
      }
      resultsEmpty.style.display = 'none';
      renderMoreResults(matches);
    }

    function renderMoreResults(matches) {
      const end = Math.min(renderedCount + VISIBLE_RESULTS, matches.length);
      const frag = document.createDocumentFragment();

      for (let i = renderedCount; i < end; i++) {
        const { email, count } = matches[i];
        const li = document.createElement('li');
        li.title = 'Click to copy';

        const emailSpan = document.createElement('span');
        emailSpan.className = 'srfe-email';
        emailSpan.textContent = email;

        const countSpan = document.createElement('span');
        countSpan.className = 'srfe-count';
        countSpan.textContent = count > 1 ? `\u00d7${count}` : '';

        li.appendChild(emailSpan);
        li.appendChild(countSpan);
        li.addEventListener('click', () => copyToClipboard(email));
        frag.appendChild(li);
      }

      resultsList.appendChild(frag);
      renderedCount = end;

      if (renderedCount < matches.length) {
        loadMoreEl.style.display = '';
        loadMoreEl.textContent = `Show more (${renderedCount} of ${matches.length})`;
      } else {
        loadMoreEl.style.display = 'none';
      }
    }

    loadMoreEl.addEventListener('click', () => {
      if (state.lastMatches.length > renderedCount) {
        renderMoreResults(state.lastMatches);
      }
    });

    // Lazy-load on scroll to bottom
    const resultsContainer = root.querySelector('.srfe-results');
    resultsContainer.addEventListener('scroll', () => {
      if (state.lastMatches.length <= renderedCount) return;
      const { scrollTop, scrollHeight, clientHeight } = resultsContainer;
      if (scrollTop + clientHeight >= scrollHeight - 40) {
        renderMoreResults(state.lastMatches);
      }
    });

    // --- Mode ---
    const modeBtn = $('#srfe-mode');
    const hintEl = $('#srfe-hint');

    function updateModeUI() {
      if (state.mode === 'email') {
        modeBtn.textContent = 'Mode: Email';
        maskEl.placeholder = 'test%@gmail.com';
        hintEl.innerHTML = 'Use: <code>%</code> any length, <code>*</code> single char. Click a result to copy it.';
      } else {
        modeBtn.textContent = 'Mode: Regex';
        maskEl.placeholder = '^te  or  error.*fail  or  \\d{3}-\\d{4}';
        hintEl.innerHTML = 'Full regex. <code>^</code> = line start, <code>$</code> = line end (multiline). Click to copy.';
      }
    }
    updateModeUI();

    modeBtn.addEventListener('click', () => {
      state.mode = state.mode === 'email' ? 'regex' : 'email';
      updateModeUI();
    });

    // --- Search ---

    function doFind() {
      try {
        const maskVal = maskEl.value.trim();
        if (!maskVal) return;
        state.lastMask = maskVal;

        const t0 = performance.now();
        let matches;
        if (state.mode === 'regex') {
          matches = processRegexMatches(maskVal);
        } else {
          const regex = maskToRegex(maskVal);
          matches = processMatches(regex);
        }
        const t1 = performance.now();

        state.lastMatches = matches;
        const unique = matches.length;
        const total = state.totalCount;
        let status = `${unique} unique (${total} total) \u2022 ${(t1 - t0).toFixed(0)}ms`;
        if (state.highlightRanges.length >= MAX_HIGHLIGHTS) {
          status += ` \u2022 highlights capped`;
        }
        statusEl.textContent = status;
        renderResults(matches);
        if (!matches.length) toast('No matches found.');
      } catch (e) {
        statusEl.textContent = 'Error';
        toast(e.message);
        console.error(e);
      }
    }

    $('#srfe-find').addEventListener('click', () => doFind());

    function autoFind() {
      state.lastMask = maskEl.value.trim();
      try {
        if (state.mode === 'regex') {
          state.lastMatches = processRegexMatches(state.lastMask);
        } else {
          state.lastMatches = processMatches(maskToRegex(state.lastMask));
        }
        renderResults(state.lastMatches);
      } catch(e) { toast(e.message); return false; }
      return true;
    }

    $('#srfe-copy').addEventListener('click', () => {
      if (!state.lastMatches.length && maskEl.value.trim()) {
        if (!autoFind()) return;
      }
      if (state.lastMatches.length) {
        copyToClipboard(state.lastMatches.map(m => m.email).join('\n'));
      } else {
        toast('No matches available.');
      }
    });

    $('#srfe-download').addEventListener('click', () => {
      if (!state.lastMatches.length && maskEl.value.trim()) {
        if (!autoFind()) return;
      }
      if (state.lastMatches.length) downloadCSV(state.lastMatches);
      else toast('No matches available.');
    });

    $('#srfe-clear').addEventListener('click', () => {
      clearHighlights();
      state.lastMatches = [];
      state.totalCount = 0;
      statusEl.textContent = 'Cleared';
      renderResults([]);
    });

    $('#srfe-prev').addEventListener('click', () => {
      const total = CSS.highlights ? state.highlightRanges.length :
        document.querySelectorAll('mark.srfe-highlight-fallback').length;
      if (!total) return;
      state.currentHighlightIndex = (state.currentHighlightIndex - 1 + total) % total;
      scrollToRange(state.currentHighlightIndex);
      statusEl.textContent = `Match ${state.currentHighlightIndex + 1} of ${total}`;
    });

    $('#srfe-next').addEventListener('click', () => {
      const total = CSS.highlights ? state.highlightRanges.length :
        document.querySelectorAll('mark.srfe-highlight-fallback').length;
      if (!total) return;
      state.currentHighlightIndex = (state.currentHighlightIndex + 1) % total;
      scrollToRange(state.currentHighlightIndex);
      statusEl.textContent = `Match ${state.currentHighlightIndex + 1} of ${total}`;
    });

    closeBtn.addEventListener('click', () => { closePanel(); });

    maskEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doFind(); }
      if (e.key === 'Escape') { closePanel(); }
    });

    state.panel = root;
    return root;
  }

  function openPanel() {
    buildPanel();
  }

  function handleFindHotkey(e){
    const ctrlOrCmd = e.ctrlKey || e.metaKey;
    if (!ctrlOrCmd) return;
    const k = (e.key || '').toLowerCase();

    if (k === 'x' && !e.shiftKey && !e.altKey) {
      if (isEditable(document.activeElement)) return;
      if (e.repeat) return;

      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();

      if (state.panel) {
        closePanel();
      } else {
        openPanel();
      }
    }
  }

  window.addEventListener('keydown', handleFindHotkey, true);
  document.addEventListener('keydown', handleFindHotkey, true);

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('Open Regex Email Finder', () => {
      if (!state.panel) openPanel();
    });
  }
})();
