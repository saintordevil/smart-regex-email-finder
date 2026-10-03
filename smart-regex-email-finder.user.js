// ==UserScript==
// @name         Smart Regex Email Finder & Extractor v2
// @namespace    https://srfe.local
// @version      6.6.0
// @description  High-performance email extraction with wildcard support, full regex mode with ^/$ line anchors, match highlighting, virtualized results, navigation, click-to-copy, and a Discollect-aligned dark/light interface. Optimized for 200k+ line pages.
// @author       System
// @match        *://*/*
// @match        file:///*
// @run-at       document-start
// @grant        GM_setClipboard
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;

  const SCRIPT_VERSION = '6.6.0';
  const LOG_PREFIX = '[SmartRegexEmailFinder]';
  const LS_KEY = 'srfe-settings-v6';
  const THEME_KEY = 'srfe-theme-v1';
  const DEFAULTS = { panelWidth: 480, panelHeight: 340 };
  const MAX_HIGHLIGHTS = 5000;
  const VISIBLE_RESULTS = 200;
  const MIN_PANEL_WIDTH = 280;
  const MIN_PANEL_HEIGHT = 200;
  const REGEX_TIMEOUT_MS = 3000;
  const MAX_REGEX_TEXT_CHARS = 25000000;
  const MAX_REGEX_MATCHES = 250000;
  const RESULT_ROW_HEIGHT = 30;
  const RESULT_WINDOW_STEP = 40;
  const PANEL_MARGIN = 8;

  function logInfo(event, details) {
    if (details === undefined) console.log(LOG_PREFIX, event);
    else console.log(LOG_PREFIX, event, details);
  }

  function logWarn(event, details) {
    if (details === undefined) console.warn(LOG_PREFIX, event);
    else console.warn(LOG_PREFIX, event, details);
  }

  function logError(event, error) {
    const message = error instanceof Error ? error.message : String(error || 'Unknown error');
    console.error(LOG_PREFIX, event, { message });
  }

  function finiteDimension(value, fallback, min, max) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  }

  function computeResultWindow(total, scrollTop) {
    const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
    const firstVisible = Math.max(0, Math.floor((Number(scrollTop) || 0) / RESULT_ROW_HEIGHT));
    const maxStart = Math.max(0, safeTotal - VISIBLE_RESULTS);
    const rawStart = Math.max(0, firstVisible - RESULT_WINDOW_STEP);
    let start = Math.min(maxStart, Math.floor(rawStart / RESULT_WINDOW_STEP) * RESULT_WINDOW_STEP);
    if (firstVisible >= safeTotal - RESULT_WINDOW_STEP) start = maxStart;
    return { start, end: Math.min(safeTotal, start + VISIBLE_RESULTS) };
  }

  function clampPanelSize(width, height, viewportWidth = window.innerWidth, viewportHeight = window.innerHeight) {
    const safeViewportWidth = Number.isFinite(Number(viewportWidth)) && Number(viewportWidth) > 0
      ? Number(viewportWidth)
      : DEFAULTS.panelWidth + PANEL_MARGIN * 2;
    const safeViewportHeight = Number.isFinite(Number(viewportHeight)) && Number(viewportHeight) > 0
      ? Number(viewportHeight)
      : DEFAULTS.panelHeight + PANEL_MARGIN * 2;
    const availableWidth = Math.max(1, safeViewportWidth - PANEL_MARGIN * 2);
    const availableHeight = Math.max(1, safeViewportHeight - PANEL_MARGIN * 2);
    const minimumWidth = Math.min(MIN_PANEL_WIDTH, availableWidth);
    const minimumHeight = Math.min(MIN_PANEL_HEIGHT, availableHeight);
    const desiredWidth = Number.isFinite(Number(width)) ? Number(width) : DEFAULTS.panelWidth;
    const desiredHeight = Number.isFinite(Number(height)) ? Number(height) : DEFAULTS.panelHeight;
    return {
      width: Math.min(availableWidth, Math.max(minimumWidth, desiredWidth)),
      height: Math.min(availableHeight, Math.max(minimumHeight, desiredHeight))
    };
  }

  const state = {
    panel: null,
    settings: loadSettings(),
    lastMatches: [],
    totalCount: 0,
    highlightRanges: [],
    highlightCount: 0,
    highlightsCapped: false,
    currentHighlightIndex: -1,
    lastMask: '',
    mode: 'email',
    theme: loadTheme(),
    panelCleanup: null,
    activeRegexController: null,
    searchSequence: 0
  };

  function saveSettings() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state.settings));
    } catch (error) {
      logWarn('settings save failed', { message: error instanceof Error ? error.message : String(error) });
    }
  }

  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      const settings = Object.assign({}, DEFAULTS, s || {});
      settings.panelWidth = finiteDimension(settings.panelWidth, DEFAULTS.panelWidth, MIN_PANEL_WIDTH, 1600);
      settings.panelHeight = finiteDimension(settings.panelHeight, DEFAULTS.panelHeight, MIN_PANEL_HEIGHT, 1200);
      return settings;
    } catch (error) {
      logWarn('settings load failed; defaults restored', {
        message: error instanceof Error ? error.message : String(error)
      });
      return {...DEFAULTS};
    }
  }

  function loadTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
    } catch (error) {
      logWarn('theme load failed; dark theme restored', {
        message: error instanceof Error ? error.message : String(error)
      });
      return 'dark';
    }
  }

  function saveTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme === 'light' ? 'light' : 'dark');
    } catch (error) {
      logWarn('theme save failed', {
        message: error instanceof Error ? error.message : String(error)
      });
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

  function boundaryWrap(pattern, boundaryChars = 'A-Za-z0-9._+-') {
    try {
      return new RegExp(`(?<![${boundaryChars}])${pattern}(?![${boundaryChars}])`, 'gi');
    } catch (error) {
      logWarn('lookbehind unavailable; using boundary fallback', {
        message: error instanceof Error ? error.message : String(error)
      });
      return new RegExp(`\\b${pattern}\\b`, 'gi');
    }
  }

  function parseWildcards(raw, allowedChars) {
    let pattern = '';
    const charClass = `[${allowedChars}]`;
    for (let i = 0; i < raw.length; ) {
      if (raw[i] === '*' || raw[i] === '%') {
        let minimum = 0;
        let variableLength = false;
        let j = i;
        while (j < raw.length && (raw[j] === '*' || raw[j] === '%')) {
          if (raw[j] === '*') minimum++;
          else variableLength = true;
          j++;
        }
        pattern += variableLength
          ? (minimum > 0 ? `${charClass}{${minimum},}` : `${charClass}*`)
          : `${charClass}{${minimum}}`;
        i = j;
      } else {
        pattern += escapeRegex(raw[i]);
        i++;
      }
    }
    return pattern;
  }

  function maskToRegex(maskRaw) {
    const mask = maskRaw.trim().toLowerCase();
    if (/^\*+$/.test(mask)) {
      const emailChars = 'a-z0-9._+@-';
      const exactLength = `(?=[${emailChars}]{${mask.length}}(?![${emailChars}]))`;
      return boundaryWrap(
        `${exactLength}[a-z0-9._+-]+@[a-z0-9.-]+\\.[a-z]{2,}`,
        emailChars
      );
    }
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
      domainPattern = domainMask === '%'
        ? '[a-z0-9.-]+\\.[a-z]{2,}'
        : `${domainPattern}\\.[a-z]{2,}`;
    }
    return boundaryWrap(`${localPattern}@${domainPattern}`);
  }

  // --- Highlighting ---

  const SKIP_TAGS = new Set(['script','style','noscript','textarea','input']);
  const FLOW_BARRIER_TAGS = new Set([
    'audio','button','canvas','embed','iframe','img','input','math','meter',
    'object','option','progress','select','svg','textarea','video'
  ]);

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
    state.highlightCount = 0;
    state.highlightsCapped = false;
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

  // --- Email mode: boundary-correct text nodes plus cross-inline recovery ---

  function processMatches(regex) {
    clearHighlights();
    const { text, segments } = buildPageTextFast();
    const matchCounts = new Map();
    const nodeMatches = new Map();
    let totalCount = 0;
    const highlights = createHighlightCollector();

    const recordMatch = (value) => {
      const email = value.toLowerCase();
      matchCounts.set(email, (matchCounts.get(email) || 0) + 1);
      totalCount++;
    };

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName && parent.tagName.toLowerCase();
        if (!tag || SKIP_TAGS.has(tag)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let node;
    while ((node = walker.nextNode())) {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(node.nodeValue)) !== null) {
        if (match[0].length === 0) {
          regex.lastIndex++;
          continue;
        }
        const matchEnd = match.index + match[0].length;
        recordMatch(match[0]);
        rememberNodeMatch(nodeMatches, node, match.index, matchEnd);
        collectNodeHighlight(node, match.index, matchEnd, highlights);
      }
    }

    regex.lastIndex = 0;
    let mappedMatch;
    while ((mappedMatch = regex.exec(text)) !== null) {
      if (mappedMatch[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      const matchStart = mappedMatch.index;
      const matchEnd = matchStart + mappedMatch[0].length;
      if (!mappedMatchSpansMultipleNodes(matchStart, matchEnd, segments)) continue;
      if (mappedMatchOverlapsNodeMatch(matchStart, matchEnd, segments, nodeMatches)) continue;
      recordMatch(mappedMatch[0]);
      collectMappedHighlight(matchStart, matchEnd, segments, highlights);
    }

    commitHighlights(highlights, 'email');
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

  function isRegexFieldGroup(node) {
    const children = node.children;
    if (!children || children.length < 2) return false;
    let inlineChild = false;
    for (const child of children) {
      const tag = child.tagName.toLowerCase();
      if (!BLOCK_TAGS.has(tag) && !FLOW_BARRIER_TAGS.has(tag)) inlineChild = true;
    }
    if (!inlineChild) return false;
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE && /\S/.test(child.nodeValue)) return false;
    }
    if (children[0].tagName.toLowerCase() === 'label') return true;
    const display = window.getComputedStyle?.(node).display;
    return display === 'grid' || display === 'inline-grid'
      || display === 'flex' || display === 'inline-flex' || display === 'table-row';
  }

  function buildPageTextFast({ fieldBoundaries = false } = {}) {
    if (!document.body) throw new Error('Page content is not ready yet.');
    const parts = [];
    const segments = [];
    let textLen = 0;

    function trimFlowEnd() {
      while (parts.length && segments.length) {
        const segment = segments[segments.length - 1];
        if (segment.preserveWhitespace || segment.textStart + segment.length !== textLen) break;
        const part = parts[parts.length - 1];
        const trimmed = part.replace(/[ \t\r\n\f]+$/, '');
        if (trimmed.length === part.length) break;
        const removed = part.length - trimmed.length;
        textLen -= removed;
        if (trimmed.length) {
          parts[parts.length - 1] = trimmed;
          segment.length -= removed;
          break;
        }
        parts.pop();
        segments.pop();
      }
    }

    function appendFlowBoundary(preserveWhitespace = false) {
      if (fieldBoundaries && !preserveWhitespace) trimFlowEnd();
      if (textLen === 0) return;
      const lastPart = parts.length > 0 ? parts[parts.length - 1] : '';
      if (lastPart && lastPart[lastPart.length - 1] !== '\n') {
        parts.push('\n');
        textLen += 1;
      }
    }

    function walk(node, preserveWhitespace = false, insideField = false) {
      if (node.nodeType === Node.TEXT_NODE) {
        const parent = node.parentElement;
        if (!parent) return;
        const tag = parent.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag)) return;
        let value = node.nodeValue;
        if (value.length === 0) return;

        const inPre = preserveWhitespace || (!fieldBoundaries && parent.closest('pre'));
        if (inPre) {
          let segStart = 0;
          for (let i = 0; i <= value.length; i++) {
            if (i === value.length || value[i] === '\n') {
              if (i > segStart) {
                segments.push({ node, nodeOffset: segStart, textStart: textLen, length: i - segStart, preserveWhitespace: true });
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
          let nodeOffset = 0;
          const atLineStart = textLen === 0 || parts[parts.length - 1]?.endsWith('\n');
          if (fieldBoundaries && atLineStart) {
            nodeOffset = value.match(/^[ \t\r\n\f]*/)[0].length;
            value = value.slice(nodeOffset);
          }
          if (!value.length) return;
          segments.push({ node, nodeOffset, textStart: textLen, length: value.length });
          parts.push(value);
          textLen += value.length;
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const tag = node.tagName.toLowerCase();
        const inPre = preserveWhitespace || tag === 'pre';
        if (fieldBoundaries && tag === 'br') {
          if (!inPre) trimFlowEnd();
          parts.push('\n');
          textLen += 1;
          return;
        }
        if (FLOW_BARRIER_TAGS.has(tag)) appendFlowBoundary(inPre);
        if (SKIP_TAGS.has(tag)) return;

        const role = fieldBoundaries && !inPre ? node.getAttribute?.('role') : null;
        const semanticField = role === 'cell' || role === 'gridcell' || role === 'rowheader' || role === 'columnheader';
        if ((BLOCK_TAGS.has(tag) || semanticField) && textLen > 0) {
          appendFlowBoundary(preserveWhitespace);
        }
        if (tag === 'br') {
          parts.push('\n');
          textLen += 1;
          return;
        }
        const fieldGroup = fieldBoundaries && !inPre && !insideField && isRegexFieldGroup(node);
        for (const child of node.childNodes) {
          if (fieldGroup && child.nodeType === Node.ELEMENT_NODE) appendFlowBoundary();
          walk(child, inPre, insideField || fieldGroup);
          if (fieldGroup && child.nodeType === Node.ELEMENT_NODE) appendFlowBoundary();
        }
        if (FLOW_BARRIER_TAGS.has(tag)) appendFlowBoundary(inPre);
        if ((BLOCK_TAGS.has(tag) || semanticField) && textLen > 0) {
          appendFlowBoundary(inPre);
        }
      }
    }

    walk(document.body);
    return { text: parts.join(''), segments };
  }

  function findSegment(segments, textIndex, allowNext = false) {
    let lo = 0, hi = segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const seg = segments[mid];
      if (textIndex < seg.textStart) hi = mid - 1;
      else if (textIndex >= seg.textStart + seg.length) lo = mid + 1;
      else return mid;
    }
    return allowNext ? lo : -1;
  }

  function rememberNodeMatch(nodeMatches, node, start, end) {
    if (!nodeMatches.has(node)) nodeMatches.set(node, []);
    nodeMatches.get(node).push({ start, end });
  }

  function mappedMatchSpansMultipleNodes(matchStart, matchEnd, segments) {
    const startSegmentIndex = findSegment(segments, matchStart);
    const endSegmentIndex = findSegment(segments, matchEnd - 1);
    if (startSegmentIndex === -1 || endSegmentIndex === -1) return false;
    return segments[startSegmentIndex].node !== segments[endSegmentIndex].node;
  }

  function mappedMatchOverlapsNodeMatch(matchStart, matchEnd, segments, nodeMatches) {
    const startSegmentIndex = findSegment(segments, matchStart);
    if (startSegmentIndex === -1) return false;

    for (let index = startSegmentIndex; index < segments.length; index++) {
      const segment = segments[index];
      if (segment.textStart >= matchEnd) break;
      const overlapStart = Math.max(matchStart, segment.textStart);
      const overlapEnd = Math.min(matchEnd, segment.textStart + segment.length);
      if (overlapStart >= overlapEnd) continue;

      const nodeStart = segment.nodeOffset + (overlapStart - segment.textStart);
      const nodeEnd = segment.nodeOffset + (overlapEnd - segment.textStart);
      const matches = nodeMatches.get(segment.node) || [];
      if (matches.some((match) => nodeStart < match.end && nodeEnd > match.start)) return true;
    }

    return false;
  }

  function createHighlightCollector() {
    return {
      ranges: [],
      fallbackNodes: new Map(),
      nodeIntervals: new Map(),
      count: 0,
      capped: false,
      rangeFailures: 0
    };
  }

  function collectNodeHighlight(node, start, end, collector) {
    if (collector.capped || start >= end) return;
    const intervals = collector.nodeIntervals.get(node) || [];
    if (intervals.some((interval) => start < interval.end && end > interval.start)) return;
    if (collector.count >= MAX_HIGHLIGHTS) {
      collector.capped = true;
      return;
    }

    if (CSS.highlights) {
      try {
        const range = new Range();
        range.setStart(node, start);
        range.setEnd(node, end);
        collector.ranges.push(range);
      } catch (_) {
        collector.rangeFailures++;
        return;
      }
    } else {
      if (!collector.fallbackNodes.has(node)) collector.fallbackNodes.set(node, []);
      const matches = collector.fallbackNodes.get(node);
      const entry = { index: start, text: node.nodeValue.slice(start, end) };
      const insertAt = matches.findIndex((match) => match.index > start);
      if (insertAt === -1) matches.push(entry);
      else matches.splice(insertAt, 0, entry);
    }

    const interval = { start, end };
    const insertAt = intervals.findIndex((item) => item.start > start);
    if (insertAt === -1) intervals.push(interval);
    else intervals.splice(insertAt, 0, interval);
    collector.nodeIntervals.set(node, intervals);
    collector.count++;
  }

  function collectMappedHighlight(matchStart, matchEnd, segments, collector) {
    if (collector.capped) return;
    const startSegmentIndex = findSegment(segments, matchStart, true);
    if (startSegmentIndex === -1) return;

    for (let index = startSegmentIndex; index < segments.length; index++) {
      const segment = segments[index];
      if (segment.textStart >= matchEnd) break;

      const overlapStart = Math.max(matchStart, segment.textStart);
      const overlapEnd = Math.min(matchEnd, segment.textStart + segment.length);
      if (overlapStart >= overlapEnd) continue;
      const nodeStartOffset = segment.nodeOffset + (overlapStart - segment.textStart);
      const nodeEndOffset = segment.nodeOffset + (overlapEnd - segment.textStart);
      collectNodeHighlight(segment.node, nodeStartOffset, nodeEndOffset, collector);
    }
  }

  function commitHighlights(collector, mode) {
    if (CSS.highlights && collector.ranges.length) {
      collector.ranges.sort((left, right) => {
        try {
          return left.compareBoundaryPoints(0, right);
        } catch (_) {
          return 0;
        }
      });
      const highlight = new Highlight(...collector.ranges);
      CSS.highlights.set('srfe-highlight', highlight);
    } else if (collector.fallbackNodes.size > 0) {
      applyFallbackHighlights(collector.fallbackNodes);
    }

    state.highlightRanges = CSS.highlights ? collector.ranges : [];
    state.highlightCount = CSS.highlights ? collector.ranges.length : collector.count;
    state.highlightsCapped = collector.capped;
    if (collector.rangeFailures) {
      logWarn(`some ${mode} highlight ranges could not be created`, {
        count: collector.rangeFailures
      });
    }
  }

  const REGEX_WORKER_SOURCE = `
    self.onmessage = (event) => {
      const { pattern, text, maxMatches } = event.data;
      try {
        const regex = new RegExp(pattern, 'gmi');
        const occurrences = [];
        let match;
        while ((match = regex.exec(text)) !== null) {
          if (match[0].length === 0) {
            regex.lastIndex++;
            continue;
          }
          occurrences.push([match.index, match[0].length]);
          if (occurrences.length > maxMatches) {
            self.postMessage({ type: 'error', code: 'REGEX_MATCH_LIMIT' });
            return;
          }
        }
        self.postMessage({ type: 'complete', occurrences });
      } catch (error) {
        self.postMessage({
          type: 'error',
          code: 'REGEX_INVALID',
          message: error instanceof Error ? error.message : String(error)
        });
      }
    };
  `;

  function createRegexError(code, message, details = {}) {
    const error = new Error(message);
    error.code = code;
    Object.assign(error, details);
    return error;
  }

  function createRegexWorker() {
    if (typeof Worker !== 'function') {
      throw createRegexError(
        'REGEX_WORKER_UNAVAILABLE',
        'Regex search is unavailable because this browser cannot start a safety worker.'
      );
    }

    let workerUrl = null;
    try {
      const workerBlob = new Blob([REGEX_WORKER_SOURCE], { type: 'text/javascript' });
      workerUrl = URL.createObjectURL(workerBlob);
      return new Worker(workerUrl);
    } catch (error) {
      throw createRegexError(
        'REGEX_WORKER_UNAVAILABLE',
        'Regex search is unavailable because its safety worker could not start.',
        { causeMessage: error instanceof Error ? error.message : String(error) }
      );
    } finally {
      if (workerUrl) URL.revokeObjectURL(workerUrl);
    }
  }

  function parseAnchoredLiteral(pattern) {
    if (!pattern.startsWith('^')) return null;
    let literal = '';
    let exact = false;
    let consumeLine = false;
    const special = '\\^$.*+?()[]{}|';
    for (let i = 1; i < pattern.length; i++) {
      const character = pattern[i];
      if (character === '\\') {
        const next = pattern[++i];
        if (!next || !special.includes(next)) return null;
        literal += next;
      } else if (character === '$' && i === pattern.length - 1) {
        exact = true;
      } else if (character === '.' && (pattern.slice(i) === '.*' || pattern.slice(i) === '.*$')) {
        consumeLine = true;
        break;
      } else if (special.includes(character) || isRegexLineTerminator(character.charCodeAt(0))) {
        return null;
      } else {
        literal += character;
      }
    }
    return { literal, exact, consumeLine };
  }

  async function runAnchoredLiteralSearch(descriptor, text, { signal, timeoutMs, maxMatches }) {
    if (!descriptor.literal.length && !descriptor.consumeLine) return [];
    // Only escaped, fixed text reaches this matcher. User quantifiers and alternatives
    // remain in the terminable worker; this path cannot introduce regex backtracking.
    const matcher = new RegExp(`^${escapeRegex(descriptor.literal)}${descriptor.exact ? '$' : ''}`, 'i');
    const occurrences = [];
    const started = performance.now();
    let sliceStarted = started;
    let lineStart = 0;
    await new Promise(resolve => setTimeout(resolve, 0));
    for (let offset = 0; offset <= text.length; offset++) {
      if (offset % 8192 === 0) {
        if (signal?.aborted) throw createRegexError('REGEX_CANCELLED', 'Regex search cancelled.');
        const now = performance.now();
        if (now - started >= timeoutMs) {
          throw createRegexError('REGEX_TIMEOUT', `Regex search stopped safely after ${timeoutMs.toLocaleString()}ms.`);
        }
        if (now - sliceStarted >= 8) {
          await new Promise(resolve => setTimeout(resolve, 0));
          sliceStarted = performance.now();
        }
      }
      if (offset !== text.length && !isRegexLineTerminator(text.charCodeAt(offset))) continue;
      const length = offset - lineStart;
      if (length > 0 && matcher.test(text.slice(lineStart, offset))) {
        occurrences.push([lineStart, descriptor.consumeLine ? length : descriptor.literal.length]);
        if (occurrences.length > maxMatches) {
          throw createRegexError('REGEX_MATCH_LIMIT', `Regex search stopped safely after exceeding ${maxMatches.toLocaleString()} matches. Narrow the pattern.`);
        }
      }
      lineStart = offset + 1;
    }
    if (signal?.aborted) throw createRegexError('REGEX_CANCELLED', 'Regex search cancelled.');
    return occurrences;
  }

  function runRegexWorker(pattern, text, options = {}) {
    const timeoutMs = Number.isFinite(options.timeoutMs)
      ? Math.max(1, options.timeoutMs)
      : REGEX_TIMEOUT_MS;
    const maxTextChars = Number.isFinite(options.maxTextChars)
      ? Math.max(1, options.maxTextChars)
      : MAX_REGEX_TEXT_CHARS;
    const maxMatches = Number.isFinite(options.maxMatches)
      ? Math.max(1, options.maxMatches)
      : MAX_REGEX_MATCHES;
    const signal = options.signal;

    if (text.length > maxTextChars) {
      return Promise.reject(createRegexError(
        'REGEX_INPUT_LIMIT',
        `Regex search stopped safely because the page text exceeds ${maxTextChars.toLocaleString()} characters.`,
        { textChars: text.length, maxTextChars }
      ));
    }
    try {
      new RegExp(pattern, 'gmi');
    } catch (error) {
      return Promise.reject(createRegexError(
        'REGEX_INVALID',
        `Invalid regex: ${error instanceof Error ? error.message : String(error)}`
      ));
    }
    if (signal?.aborted) {
      return Promise.reject(createRegexError('REGEX_CANCELLED', 'Regex search cancelled.'));
    }

    const anchoredLiteral = parseAnchoredLiteral(pattern);
    if (anchoredLiteral) {
      logInfo('literal anchored search started', { textChars: text.length, timeoutMs });
      return runAnchoredLiteralSearch(anchoredLiteral, text, { signal, timeoutMs, maxMatches });
    }

    let worker;
    try {
      worker = createRegexWorker();
    } catch (error) {
      return Promise.reject(error);
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;

      const cleanup = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        signal?.removeEventListener('abort', onAbort);
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      };
      const settle = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };
      const onAbort = () => settle(
        reject,
        createRegexError('REGEX_CANCELLED', 'Regex search cancelled.')
      );

      worker.onmessage = (event) => {
        const data = event.data || {};
        if (data.type === 'complete' && Array.isArray(data.occurrences)) {
          settle(resolve, data.occurrences);
          return;
        }
        if (data.code === 'REGEX_MATCH_LIMIT') {
          settle(reject, createRegexError(
            'REGEX_MATCH_LIMIT',
            `Regex search stopped safely after exceeding ${maxMatches.toLocaleString()} matches. Narrow the pattern.`,
            { maxMatches }
          ));
          return;
        }
        settle(reject, createRegexError(
          data.code || 'REGEX_WORKER_ERROR',
          data.message ? `Invalid regex: ${data.message}` : 'Regex safety worker returned an invalid response.'
        ));
      };
      worker.onerror = (event) => {
        event?.preventDefault?.();
        settle(
          reject,
          createRegexError('REGEX_WORKER_ERROR', 'The page blocked or could not run the regex safety worker. Simple literal searches such as ^text and ^text$ can run without it.')
        );
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => settle(
        reject,
        createRegexError(
          'REGEX_TIMEOUT',
          `Regex search stopped safely after ${timeoutMs.toLocaleString()}ms. Narrow the pattern and try again.`,
          { timeoutMs }
        )
      ), timeoutMs);

      try {
        worker.postMessage({ pattern, text, maxMatches });
      } catch (error) {
        settle(reject, createRegexError(
          'REGEX_WORKER_ERROR',
          'Regex safety worker could not receive the page text.',
          { causeMessage: error instanceof Error ? error.message : String(error) }
        ));
      }
    });
  }

  function hasStartAnchor(pattern) {
    let escaped = false;
    let inClass = false;
    for (const character of pattern) {
      if (escaped) { escaped = false; continue; }
      if (character === '\\') { escaped = true; continue; }
      if (character === '[' && !inClass) { inClass = true; continue; }
      if (character === ']' && inClass) { inClass = false; continue; }
      if (character === '^' && !inClass) return true;
    }
    return false;
  }

  function isRegexLineTerminator(code) {
    return code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
  }

  async function processRegexMatches(pattern, options = {}) {
    clearHighlights();
    const { text, segments } = buildPageTextFast({ fieldBoundaries: true });
    state.totalCount = 0;
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : REGEX_TIMEOUT_MS;
    logInfo('regex search started', { textChars: text.length, timeoutMs });

    let occurrences;
    try {
      occurrences = await runRegexWorker(pattern, text, options);
    } catch (error) {
      const details = { code: error.code || 'REGEX_ERROR', textChars: text.length };
      if (error.code === 'REGEX_CANCELLED') logInfo('regex worker search cancelled', details);
      else logWarn('regex worker search stopped', details);
      throw error;
    }

    if (typeof options.shouldCommit === 'function' && !options.shouldCommit()) {
      logInfo('regex worker result ignored because its panel is no longer active', {
        textChars: text.length,
        matches: occurrences.length,
      });
      return [];
    }

    const matchCounts = new Map();
    const highlights = createHighlightCollector();
    const wholeLines = hasStartAnchor(pattern);
    let previousStart = -1;
    let previousEnd = -1;
    let totalCount = 0;
    for (const occurrence of occurrences) {
      let matchStart = occurrence[0];
      let matchEnd = matchStart + occurrence[1];
      if (wholeLines) {
        if (previousStart >= 0 && matchStart >= previousStart && matchEnd <= previousEnd) continue;
        let lineEnd = Math.max(matchStart, matchEnd - 1);
        while (matchStart > 0 && !isRegexLineTerminator(text.charCodeAt(matchStart - 1))) matchStart--;
        while (lineEnd < text.length && !isRegexLineTerminator(text.charCodeAt(lineEnd))) lineEnd++;
        matchEnd = lineEnd;
        if (matchStart === previousStart && matchEnd === previousEnd) continue;
        previousStart = matchStart;
        previousEnd = matchEnd;
      }
      const matchText = text.slice(matchStart, matchEnd);
      matchCounts.set(matchText, (matchCounts.get(matchText) || 0) + 1);
      totalCount++;
      collectMappedHighlight(matchStart, matchEnd, segments, highlights);
    }

    commitHighlights(highlights, 'regex');
    state.totalCount = totalCount;
    logInfo('regex search completed', {
      textChars: text.length,
      matches: totalCount,
      highlights: state.highlightCount,
      highlightsCapped: state.highlightsCapped
    });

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

  async function copyToClipboard(text) {
    try {
      if (typeof GM_setClipboard === 'function') {
        const result = GM_setClipboard(text, 'text');
        if (result && typeof result.then === 'function') await result;
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('No clipboard API is available.');
      }
      toast('Copied to clipboard');
      logInfo('clipboard copy completed', { characters: text.length });
    } catch (error) {
      toast('Copy failed');
      logError('clipboard copy failed', error);
    }
  }

  function escapeCsvCell(value) {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function downloadCSV(matches, filename = 'matches.csv') {
    const header = state.mode === 'regex' ? 'Match,Occurrences' : 'Email,Occurrences';
    const rows = matches.map((match) => `${escapeCsvCell(match.email)},${Number(match.count) || 0}`);
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    logInfo('CSV export requested', { records: matches.length, bytes: blob.size, mode: state.mode });
  }

  // --- Styles ---

  function ensureStyles() {
    if (ensureStyles.done) return;
    ensureStyles.done = true;
    if (typeof GM_addStyle === 'function') {
      GM_addStyle(`
        ::highlight(srfe-highlight) { background-color: #7e9dff; color: #10100d; font-weight: 750; }
        mark.srfe-highlight-fallback { background: #7e9dff; color: #10100d; font-weight: 750; padding: 0 3px; border-radius: 3px; box-shadow: inset 0 0 0 1px rgba(16,16,13,.18); }
        .srfe-toast{position:fixed;z-index:2147483647;left:50%;transform:translateX(-50%);top:20px;max-width:min(420px,calc(100vw - 24px));padding:9px 12px;border:1px solid rgba(255,239,213,.13);border-radius:7px;background:linear-gradient(180deg,rgba(255,239,213,.05),rgba(255,255,255,.008)),#201c16;color:#f6efe3;box-shadow:0 10px 28px rgba(0,0,0,.24),inset 0 1px 0 rgba(255,239,213,.05);font:750 12px/1.35 "Geist","Segoe UI Variable","Segoe UI",system-ui,sans-serif;animation:srfe-toast-enter 180ms cubic-bezier(.2,0,0,1) both;}
        .srfe-toast[data-srfe-theme="light"]{border-color:rgba(113,94,65,.18);background:linear-gradient(180deg,rgba(255,255,255,.82),rgba(255,255,255,.15)),#fffdfa;color:#24221f;box-shadow:0 8px 24px rgba(65,49,24,.08),inset 0 1px 0 rgba(255,255,255,.82);}
        .srfe-toast.is-leaving{animation:srfe-toast-exit 130ms cubic-bezier(.2,0,0,1) both;}
        @keyframes srfe-toast-enter{from{opacity:0;transform:translate3d(-50%,-5px,0) scale(.985)}to{opacity:1;transform:translate3d(-50%,0,0) scale(1)}}
        @keyframes srfe-toast-exit{from{opacity:1;transform:translate3d(-50%,0,0) scale(1)}to{opacity:0;transform:translate3d(-50%,-4px,0) scale(.99)}}
        @media (prefers-reduced-motion:reduce){.srfe-toast{animation:none}.srfe-toast.is-leaving{animation:none}}
      `);
    }
  }

  function toast(msg, ms=1800){
    const t = document.createElement('div');
    t.className='srfe-toast';
    t.dataset.srfeTheme = state.theme;
    t.textContent=msg;
    (document.body || document.documentElement).appendChild(t);
    setTimeout(() => {
      t.classList.add('is-leaving');
      setTimeout(() => t.remove(), 140);
    }, ms);
  }

  // --- Panel ---

  // --- Shadow DOM host: isolates panel from page DOM entirely ---
  let shadowHost = null;
  let shadowRoot = null;

  function ensureShadowHost() {
    if (shadowHost?.isConnected && shadowRoot) return;
    shadowHost = null;
    shadowRoot = null;
    shadowHost = document.createElement('srfe-host');
    shadowHost.style.cssText = 'position:fixed;z-index:2147483647;top:0;left:0;width:0;height:0;overflow:visible;pointer-events:none;';
    shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    // Inject styles into shadow DOM
    const style = document.createElement('style');
    style.textContent = `
      :host{all:initial}
      .srfe-panel{
        --bg:#15130f;
        --bg-2:#1b1813;
        --shell:#201c16;
        --surface:rgba(32,28,22,.88);
        --surface-2:#2a241b;
        --field:#241f18;
        --line:rgba(255,239,213,.13);
        --line-soft:rgba(255,239,213,.075);
        --line-hi:rgba(var(--accent-rgb),.52);
        --text:#f6efe3;
        --muted:#bba994;
        --dim:#988976;
        --accent-rgb:126,157,255;
        --accent:#7e9dff;
        --accent-2:#c4d1ff;
        --accent-soft:rgba(var(--accent-rgb),.18);
        --accent-softer:rgba(var(--accent-rgb),.10);
        --accent-text:#10100d;
        --danger:#ff7685;
        --panel-border:rgba(255,239,213,.13);
        --panel-highlight:rgba(255,239,213,.05);
        --button-bg:rgba(34,30,24,.88);
        --button-hover:#2b251d;
        --shadow:0 22px 60px rgba(0,0,0,.34),0 2px 8px rgba(0,0,0,.25);
        --font:"Geist","Segoe UI Variable","Segoe UI",system-ui,sans-serif;
        --font-mono:"JetBrains Mono","Cascadia Mono",Consolas,monospace;
        --radius:7px;
        --control-height:32px;
        --ease:cubic-bezier(.2,0,0,1);
        color-scheme:dark;
        position:fixed;
        z-index:2147483647;
        right:8px;
        bottom:8px;
        width:480px;
        height:340px;
        min-width:min(280px,calc(100vw - 16px));
        min-height:min(200px,calc(100vh - 16px));
        max-width:calc(100vw - 16px);
        max-height:calc(100vh - 16px);
        display:flex;
        flex-direction:column;
        overflow:hidden;
        pointer-events:auto;
        color:var(--text);
        background:linear-gradient(180deg,var(--panel-highlight),rgba(255,255,255,.008)),var(--bg);
        border:1px solid var(--panel-border);
        border-radius:var(--radius);
        box-shadow:var(--shadow),inset 0 1px 0 var(--panel-highlight);
        font:13px/1.35 var(--font);
        animation:srfe-panel-enter 240ms var(--ease) both;
      }
      .srfe-panel[data-srfe-theme="light"]{
        --bg:#f7f3ec;
        --bg-2:#fbf8f1;
        --shell:#fffdfa;
        --surface:rgba(255,252,246,.86);
        --surface-2:#f1e9dc;
        --field:#fffdfa;
        --line:rgba(113,94,65,.18);
        --line-soft:rgba(113,94,65,.10);
        --line-hi:rgba(var(--accent-rgb),.48);
        --text:#24221f;
        --muted:#625a50;
        --dim:#71685d;
        --accent-rgb:43,91,214;
        --accent:#2b5bd6;
        --accent-2:#183f9f;
        --accent-soft:rgba(var(--accent-rgb),.10);
        --accent-softer:rgba(var(--accent-rgb),.055);
        --accent-text:#fffdfa;
        --danger:#b42335;
        --panel-border:rgba(113,94,65,.18);
        --panel-highlight:rgba(255,255,255,.82);
        --button-bg:rgba(255,253,249,.78);
        --button-hover:#fffdfa;
        --shadow:0 22px 60px rgba(65,49,24,.10),0 2px 8px rgba(65,49,24,.06);
        color-scheme:light;
      }
      .srfe-panel::selection{background:var(--accent-soft);color:var(--text)}
      .srfe-panel *{box-sizing:border-box;letter-spacing:0}
      @keyframes srfe-panel-enter{from{opacity:0;transform:translate3d(0,6px,0) scale(.985)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}
      .srfe-resize-handle{position:absolute;top:0;left:0;width:22px;height:22px;padding:0;border:0;background:transparent;color:var(--dim);cursor:nwse-resize;z-index:4;opacity:.78;transition:opacity 150ms var(--ease),color 150ms var(--ease)}
      .srfe-resize-handle::before{content:'';position:absolute;top:3px;left:3px;width:9px;height:9px;border-top:1.5px solid currentColor;border-left:1.5px solid currentColor;border-top-left-radius:5px}
      .srfe-resize-handle:hover{opacity:1;color:var(--accent-2)}
      .srfe-header{flex:0 0 auto;min-height:48px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 10px 7px 20px;background:var(--bg-2);border-bottom:1px solid var(--line)}
      .srfe-header-copy{min-width:0;display:flex;flex-direction:column;gap:4px}
      .srfe-title-row{min-width:0;display:flex;align-items:center;gap:7px}
      .srfe-title{min-width:0;margin:0;color:var(--text);font-size:14px;font-weight:740;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .srfe-kicker{color:var(--muted);font:720 10.5px/1.1 var(--font-mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .srfe-badge{flex:0 0 auto;height:22px;display:inline-flex;align-items:center;padding:0 7px;border:1px solid rgba(var(--accent-rgb),.25);border-radius:999px;background:var(--accent-softer);color:var(--accent-2);font:700 9.5px/1 var(--font-mono)}
      .srfe-header-actions{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px}
      .srfe-theme-button,.srfe-close{height:24px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:999px;background:linear-gradient(180deg,var(--panel-highlight),rgba(255,255,255,.01)),var(--button-bg);color:var(--muted);cursor:pointer;transition:background 150ms var(--ease),border-color 150ms var(--ease),color 150ms var(--ease)}
      .srfe-theme-button{min-width:42px;padding:0 8px;font:800 10px/1 var(--font-mono)}
      .srfe-close{width:28px;padding:0;font:600 16px/1 var(--font)}
      .srfe-theme-button:hover,.srfe-close:hover{color:var(--text);border-color:var(--line-hi);background:linear-gradient(180deg,var(--accent-soft),var(--accent-softer)),var(--button-hover)}
      .srfe-body{min-height:0;flex:1 1 auto;display:flex;flex-direction:column;gap:6px;padding:8px 10px 9px;background:var(--bg);overflow-y:auto;overscroll-behavior:contain}
      .srfe-field{flex:0 0 auto;display:grid;gap:5px;padding:7px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:inset 0 1px 0 var(--panel-highlight)}
      .srfe-label-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
      .srfe-label{color:var(--text);font:760 11px/1 var(--font)}
      .srfe-mode-label{color:var(--dim);font:700 9.5px/1 var(--font-mono);text-align:right;white-space:nowrap}
      .srfe-row{display:flex;align-items:center;min-width:0}
      .srfe-row input[type="text"]{width:100%;height:var(--control-height);min-width:0;padding:0 10px;border:1px solid var(--line);border-radius:6px;background:linear-gradient(180deg,var(--panel-highlight),rgba(255,255,255,0)),var(--field);color:var(--text);font:650 12px/1 var(--font-mono);outline:none;transition:background 150ms var(--ease),border-color 150ms var(--ease),box-shadow 180ms var(--ease)}
      .srfe-row input[type="text"]::placeholder{color:var(--dim);opacity:.92}
      .srfe-row input[type="text"]:focus{border-color:transparent;background:linear-gradient(var(--field),var(--field)) padding-box,linear-gradient(135deg,rgba(var(--accent-rgb),.72),rgba(var(--accent-rgb),.44)) border-box;box-shadow:0 0 0 2px var(--accent-softer)}
      .srfe-sub{margin:0;color:var(--muted);font:10.5px/1.35 var(--font)}
      .srfe-sub code{padding:1px 4px;border:1px solid var(--line-soft);border-radius:4px;background:var(--accent-softer);color:var(--accent-2);font:700 10px/1 var(--font-mono)}
      .srfe-actions{flex:0 0 auto;display:grid;gap:6px}
      .srfe-action-row{display:grid;gap:6px}
      .srfe-action-row-primary{grid-template-columns:repeat(2,minmax(0,1fr))}
      .srfe-action-row-secondary{grid-template-columns:repeat(3,minmax(0,1fr))}
      .srfe-actions button,.srfe-load-more,.srfe-nav button{height:var(--control-height);display:inline-flex;align-items:center;justify-content:center;padding:0 8px;border:1px solid var(--line);border-radius:6px;background:linear-gradient(180deg,var(--panel-highlight),rgba(255,255,255,.01)),var(--button-bg);color:var(--text);font:800 11.5px/1 var(--font);white-space:nowrap;cursor:pointer;box-shadow:inset 0 1px 0 var(--panel-highlight),0 1px 0 rgba(0,0,0,.22);transition:background 150ms var(--ease),border-color 150ms var(--ease),color 150ms var(--ease),box-shadow 180ms var(--ease),opacity 150ms var(--ease),filter 120ms var(--ease)}
      .srfe-actions button:hover,.srfe-load-more:hover,.srfe-nav button:hover{border-color:var(--line-hi);background:linear-gradient(180deg,var(--accent-soft),var(--accent-softer)),var(--button-hover);box-shadow:inset 0 1px 0 var(--panel-highlight),0 0 0 1px rgba(var(--accent-rgb),.07)}
      .srfe-actions button:active,.srfe-load-more:active,.srfe-nav button:active{filter:brightness(.92)}
      .srfe-actions button:disabled{opacity:.62;cursor:progress;filter:none}
      #srfe-find{border-color:rgba(var(--accent-rgb),.42);background:linear-gradient(180deg,var(--accent-2),var(--accent));color:var(--accent-text);box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 1px 0 rgba(0,0,0,.28)}
      #srfe-find:hover:not(:disabled){border-color:rgba(var(--accent-rgb),.64);background:linear-gradient(180deg,color-mix(in srgb,var(--accent-2) 92%,white 8%),var(--accent));color:var(--accent-text)}
      #srfe-find.is-stop{color:#ffe8eb;border-color:rgba(255,118,133,.45);background:linear-gradient(180deg,rgba(255,118,133,.20),rgba(255,118,133,.055)),#231a1d}
      .srfe-panel[data-srfe-theme="light"] #srfe-find.is-stop{color:#8e1828;border-color:rgba(180,35,53,.34);background:linear-gradient(180deg,rgba(180,35,53,.12),rgba(180,35,53,.04)),#fff7f8}
      .srfe-results-shell{min-height:48px;flex:1 1 auto;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);box-shadow:inset 0 1px 0 var(--panel-highlight)}
      .srfe-results-head{flex:0 0 auto;min-height:27px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 8px;border-bottom:1px solid var(--line-soft);color:var(--text);font:760 10.5px/1 var(--font)}
      .srfe-results-note{color:var(--dim);font:700 9.5px/1 var(--font-mono)}
      .srfe-results{min-height:0;flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;scrollbar-color:var(--dim) transparent;scrollbar-width:thin}
      .srfe-results::-webkit-scrollbar,.srfe-body::-webkit-scrollbar{width:8px;height:8px}
      .srfe-results::-webkit-scrollbar-thumb,.srfe-body::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:999px;background:var(--dim);background-clip:padding-box}
      .srfe-results-list{list-style:none;padding:3px;margin:0}
      .srfe-results-list li[data-result-index]{height:30px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 7px;border-radius:5px;color:var(--text);cursor:pointer;font:700 11.5px/1 var(--font-mono);transition:background 140ms var(--ease),color 140ms var(--ease)}
      .srfe-results-list li[data-result-index]:hover{background:var(--accent-softer)}
      .srfe-results-list .srfe-spacer{display:block;padding:0;margin:0;border:0;pointer-events:none}
      .srfe-email{min-width:0;flex:1 1 auto;overflow:hidden;color:var(--accent-2);text-overflow:ellipsis;white-space:nowrap}
      .srfe-count{flex:0 0 auto;margin-left:8px;color:var(--dim);font:700 9.5px/1 var(--font-mono)}
      .srfe-results-empty{display:grid;min-height:24px;place-items:center;padding:8px;color:var(--dim);font:700 10.5px/1.3 var(--font-mono);text-align:center}
      .srfe-results-empty[hidden]{display:none}
      .srfe-load-more{position:sticky;bottom:3px;width:calc(100% - 6px);margin:3px;height:28px;color:var(--accent-2);font-size:10.5px}
      .srfe-load-more[hidden]{display:none}
      .srfe-footer{flex:0 0 auto;min-height:28px;display:flex;align-items:center;justify-content:space-between;gap:8px}
      #srfe-status{min-width:0;overflow:hidden;color:var(--muted);font:700 10.5px/1.25 var(--font-mono);text-overflow:ellipsis;white-space:nowrap}
      .srfe-nav{flex:0 0 auto;display:grid;grid-template-columns:repeat(2,28px);gap:5px}
      .srfe-nav button{width:28px;height:28px;padding:0;color:var(--muted);font:800 11px/1 var(--font-mono)}
      .srfe-panel button:focus-visible,.srfe-panel input:focus-visible,.srfe-results-list li[data-result-index]:focus-visible{outline:2px solid rgba(var(--accent-rgb),.72);outline-offset:2px}
      @media (max-width:360px){.srfe-header{padding-right:7px}.srfe-kicker{display:none}.srfe-title{font-size:13px}.srfe-body{padding:7px}.srfe-actions button{padding:0 5px;font-size:10.5px}}
      @media (prefers-reduced-motion:reduce){.srfe-panel{animation:none}.srfe-panel *{scroll-behavior:auto!important;transition:none!important;animation:none!important}}
    `;
    shadowRoot.appendChild(style);
    // Append host to <html> instead of <body> to avoid body reflow.
    document.documentElement.appendChild(shadowHost);
  }

  function cancelActiveRegex(reason = 'cancelled') {
    const controller = state.activeRegexController;
    if (!controller || controller.signal.aborted) return false;
    controller.abort(reason);
    return true;
  }

  function closePanel() {
    state.searchSequence++;
    cancelActiveRegex('panel closed');
    if (state.panelCleanup) {
      state.panelCleanup();
      state.panelCleanup = null;
    }
    if (state.panel) {
      state.panel.remove();
      state.panel = null;
      logInfo('panel closed');
    }
  }

  function buildPanel() {
    if (state.panel?.isConnected) return state.panel;
    if (state.panel) {
      state.searchSequence++;
      const staleController = state.activeRegexController;
      const activeSearchCancelled = cancelActiveRegex('panel host disconnected');
      if (state.activeRegexController === staleController) {
        state.activeRegexController = null;
      }
      clearHighlights();
      state.lastMatches = [];
      state.totalCount = 0;
      if (state.panelCleanup) state.panelCleanup();
      state.panelCleanup = null;
      state.panel = null;
      logWarn('stale disconnected panel reference discarded', { activeSearchCancelled });
    }
    ensureShadowHost();
    ensureStyles();
    const previouslyFocused = document.activeElement;
    const root = document.createElement('div');
    root.className = 'srfe-panel';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'false');
    root.setAttribute('aria-labelledby', 'srfe-title');
    root.setAttribute('aria-busy', 'false');
    root.setAttribute('data-srfe-version', SCRIPT_VERSION);
    root.setAttribute('data-srfe-theme', state.theme);
    const initialSize = clampPanelSize(state.settings.panelWidth, state.settings.panelHeight);
    root.style.width = `${initialSize.width}px`;
    root.style.height = `${initialSize.height}px`;

    root.innerHTML = `
      <button type="button" class="srfe-resize-handle" title="Drag to resize, or use arrow keys" aria-label="Resize panel. Use arrow keys to adjust size."></button>
      <header class="srfe-header">
        <div class="srfe-header-copy">
          <div class="srfe-title-row">
            <h2 class="srfe-title" id="srfe-title">Smart Regex</h2>
            <span class="srfe-badge">Ctrl+X</span>
          </div>
          <div class="srfe-kicker">Email finder + extractor</div>
        </div>
        <div class="srfe-header-actions">
          <button type="button" class="srfe-theme-button" aria-label="Switch Smart Regex to light theme">Light</button>
          <button type="button" class="srfe-close" title="Close" aria-label="Close Smart Regex">\u00d7</button>
        </div>
      </header>
      <div class="srfe-body">
        <div class="srfe-field">
          <div class="srfe-label-row">
            <label class="srfe-label" for="srfe-mask">Pattern</label>
            <span class="srfe-mode-label" id="srfe-mode-label">Email mask</span>
          </div>
          <div class="srfe-row">
            <input id="srfe-mask" type="text" aria-label="Email mask or regular expression" aria-describedby="srfe-hint" placeholder="test%@gmail.com" autocomplete="off" spellcheck="false" />
          </div>
          <p class="srfe-sub" id="srfe-hint">Each <code>*</code> matches exactly one character; <code>%</code> matches zero or more. Stars alone count the entire email, including <code>@</code> and dots.</p>
        </div>
        <div class="srfe-actions" aria-label="Search and export actions">
          <div class="srfe-action-row srfe-action-row-primary">
            <button type="button" id="srfe-mode">Mode: Email</button>
            <button type="button" id="srfe-find" aria-label="Find matches">Find</button>
          </div>
          <div class="srfe-action-row srfe-action-row-secondary">
            <button type="button" id="srfe-copy">Copy All</button>
            <button type="button" id="srfe-download">CSV</button>
            <button type="button" id="srfe-clear">Clear</button>
          </div>
        </div>
        <section class="srfe-results-shell">
          <div class="srfe-results-head">
            <span>Matches</span>
            <span class="srfe-results-note">Select to copy</span>
          </div>
          <div class="srfe-results" role="region" aria-label="Match results">
            <ul class="srfe-results-list" aria-label="Extracted matches"></ul>
            <div class="srfe-results-empty">No results yet</div>
            <button type="button" class="srfe-load-more" hidden>Show more</button>
          </div>
        </section>
        <div class="srfe-footer">
          <span id="srfe-status" role="status" aria-live="polite" aria-atomic="true">Idle</span>
          <div class="srfe-nav">
            <button type="button" id="srfe-prev" title="Previous match" aria-label="Previous match">\u25b2</button>
            <button type="button" id="srfe-next" title="Next match" aria-label="Next match">\u25bc</button>
          </div>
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
    const themeBtn = root.querySelector('.srfe-theme-button');
    const resizeHandle = root.querySelector('.srfe-resize-handle');
    const findBtn = $('#srfe-find');
    const copyBtn = $('#srfe-copy');
    const downloadBtn = $('#srfe-download');
    const clearBtn = $('#srfe-clear');
    const modeLabelEl = $('#srfe-mode-label');

    maskEl.value = state.lastMask || '';

    function applyPanelTheme(theme, persist = true) {
      state.theme = theme === 'light' ? 'light' : 'dark';
      root.setAttribute('data-srfe-theme', state.theme);
      const isDark = state.theme === 'dark';
      themeBtn.textContent = isDark ? 'Light' : 'Dark';
      themeBtn.removeAttribute('aria-pressed');
      themeBtn.setAttribute(
        'aria-label',
        isDark ? 'Switch Smart Regex to light theme' : 'Switch Smart Regex to dark theme'
      );
      if (persist) saveTheme(state.theme);
      logInfo('theme applied', { theme: state.theme, persisted: persist });
    }

    themeBtn.addEventListener('click', () => {
      applyPanelTheme(state.theme === 'dark' ? 'light' : 'dark', true);
    });
    applyPanelTheme(state.theme, false);

    // --- Resize (throttled) ---
    let isResizing = false;
    let startX, startY, startWidth, startHeight;
    let resizeRAF = null;
    let renderRAF = null;

    function updateResizeLabel(size) {
      resizeHandle.setAttribute(
        'aria-label',
        `Resize panel. Use arrow keys to adjust size. Current size ${Math.round(size.width)} by ${Math.round(size.height)} pixels.`
      );
    }

    function applyPanelSize(width, height, persist = false) {
      const size = clampPanelSize(width, height);
      root.style.width = `${size.width}px`;
      root.style.height = `${size.height}px`;
      if (persist) {
        state.settings.panelWidth = size.width;
        state.settings.panelHeight = size.height;
      }
      updateResizeLabel(size);
      return size;
    }

    function onViewportResize() {
      applyPanelSize(state.settings.panelWidth, state.settings.panelHeight, false);
    }

    updateResizeLabel(initialSize);
    window.addEventListener('resize', onViewportResize);

    function onMouseMove(e) {
      if (!isResizing) return;
      if (resizeRAF) return; // skip if a frame is already pending
      resizeRAF = requestAnimationFrame(() => {
        applyPanelSize(
          startWidth + (startX - e.clientX),
          startHeight + (startY - e.clientY),
          true
        );
        resizeRAF = null;
      });
    }

    function onMouseUp() {
      if (isResizing) {
        isResizing = false;
        saveSettings();
        if (document.body) document.body.style.cursor = '';
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      }
    }

    state.panelCleanup = () => {
      isResizing = false;
      if (resizeRAF) {
        cancelAnimationFrame(resizeRAF);
        resizeRAF = null;
      }
      if (renderRAF) {
        cancelAnimationFrame(renderRAF);
        renderRAF = null;
      }
      if (document.body) document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('resize', onViewportResize);
      if (previouslyFocused?.isConnected && typeof previouslyFocused.focus === 'function') {
        try {
          previouslyFocused.focus({ preventScroll: true });
        } catch (error) {
          logWarn('focus restoration failed', {
            message: error instanceof Error ? error.message : String(error)
          });
        }
      }
    };

    resizeHandle.addEventListener('mousedown', (e) => {
      isResizing = true;
      startX = e.clientX;
      startY = e.clientY;
      startWidth = root.offsetWidth;
      startHeight = root.offsetHeight;
      if (document.body) document.body.style.cursor = 'nwse-resize';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      e.preventDefault();
    });

    resizeHandle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 50 : 20;
      let width = root.offsetWidth;
      let height = root.offsetHeight;
      if (event.key === 'ArrowLeft') width += step;
      else if (event.key === 'ArrowRight') width -= step;
      else if (event.key === 'ArrowUp') height += step;
      else if (event.key === 'ArrowDown') height -= step;
      else if (event.key === 'Home') {
        width = DEFAULTS.panelWidth;
        height = DEFAULTS.panelHeight;
      } else {
        return;
      }
      event.preventDefault();
      const size = applyPanelSize(width, height, true);
      saveSettings();
      statusEl.textContent = `Panel size ${Math.round(size.width)} by ${Math.round(size.height)} pixels`;
    });

    // --- DOM-bounded virtual results rendering ---
    const resultsContainer = root.querySelector('.srfe-results');
    let renderedStart = 0;
    let renderedEnd = 0;

    function createResultSpacer(height) {
      const spacer = document.createElement('li');
      spacer.className = 'srfe-spacer';
      spacer.setAttribute('role', 'presentation');
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.height = `${Math.max(0, height)}px`;
      return spacer;
    }

    function renderResultWindow(matches, scrollTop = resultsContainer.scrollTop) {
      const bounds = computeResultWindow(matches.length, scrollTop);
      if (
        bounds.start === renderedStart &&
        bounds.end === renderedEnd &&
        resultsList.childElementCount > 0
      ) return;

      const fragment = document.createDocumentFragment();
      if (bounds.start > 0) {
        fragment.appendChild(createResultSpacer(bounds.start * RESULT_ROW_HEIGHT));
      }

      for (let index = bounds.start; index < bounds.end; index++) {
        const { email, count } = matches[index];
        const item = document.createElement('li');
        item.dataset.resultIndex = String(index);
        item.setAttribute('role', 'button');
        item.tabIndex = 0;
        item.title = 'Click, Enter, or Space to copy';
        item.setAttribute(
          'aria-label',
          count > 1 ? `Copy ${email}, ${count} occurrences` : `Copy ${email}`
        );

        const emailSpan = document.createElement('span');
        emailSpan.className = 'srfe-email';
        emailSpan.textContent = email;

        const countSpan = document.createElement('span');
        countSpan.className = 'srfe-count';
        countSpan.textContent = count > 1 ? `\u00d7${count}` : '';

        item.appendChild(emailSpan);
        item.appendChild(countSpan);
        fragment.appendChild(item);
      }

      if (bounds.end < matches.length) {
        fragment.appendChild(createResultSpacer((matches.length - bounds.end) * RESULT_ROW_HEIGHT));
      }
      resultsList.replaceChildren(fragment);
      renderedStart = bounds.start;
      renderedEnd = bounds.end;

      loadMoreEl.hidden = renderedEnd >= matches.length;
      loadMoreEl.textContent = `Show more (${renderedEnd} of ${matches.length})`;
      loadMoreEl.setAttribute(
        'aria-label',
        `Show the next results. Currently showing through ${renderedEnd} of ${matches.length}.`
      );
    }

    function renderResults(matches) {
      resultsList.replaceChildren();
      resultsContainer.scrollTop = 0;
      renderedStart = 0;
      renderedEnd = 0;
      loadMoreEl.hidden = true;

      if (!matches.length) {
        resultsEmpty.hidden = false;
        resultsEmpty.textContent = state.lastMask ? 'No matches found' : 'No results yet';
        return;
      }
      resultsEmpty.hidden = true;
      renderResultWindow(matches, 0);
    }

    function activateResult(event) {
      const item = event.target.closest?.('li[data-result-index]');
      if (!item || !resultsList.contains(item)) return;
      const index = Number(item.dataset.resultIndex);
      const result = state.lastMatches[index];
      if (result) void copyToClipboard(result.email);
    }

    resultsList.addEventListener('click', activateResult);
    resultsList.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      activateResult(event);
    });

    loadMoreEl.addEventListener('click', () => {
      if (renderedEnd >= state.lastMatches.length) return;
      resultsContainer.scrollTop = renderedEnd * RESULT_ROW_HEIGHT;
      renderResultWindow(state.lastMatches, resultsContainer.scrollTop);
    });

    resultsContainer.addEventListener('scroll', () => {
      if (renderRAF || !state.lastMatches.length) return;
      renderRAF = requestAnimationFrame(() => {
        renderRAF = null;
        renderResultWindow(state.lastMatches, resultsContainer.scrollTop);
      });
    });

    // --- Mode ---
    const modeBtn = $('#srfe-mode');
    const hintEl = $('#srfe-hint');

    function setRegexBusy(busy) {
      root.setAttribute('aria-busy', String(busy));
      findBtn.textContent = busy ? 'Cancel' : 'Find';
      findBtn.setAttribute('aria-label', busy ? 'Cancel regex search' : 'Find matches');
      findBtn.classList.toggle('is-stop', busy);
      modeBtn.disabled = busy;
      copyBtn.disabled = busy;
      downloadBtn.disabled = busy;
    }

    function updateModeUI() {
      if (state.mode === 'email') {
        modeBtn.textContent = 'Mode: Email';
        modeLabelEl.textContent = 'Email mask';
        maskEl.placeholder = 'test%@gmail.com';
        hintEl.innerHTML = 'Each <code>*</code> matches exactly one character; <code>%</code> matches zero or more. Stars alone count the entire email, including <code>@</code> and dots.';
      } else {
        modeBtn.textContent = 'Mode: Regex';
        modeLabelEl.textContent = 'Full regex';
        maskEl.placeholder = '^te  or  error.*fail  or  \\d{3}-\\d{4}';
        hintEl.innerHTML = 'Use <code>^</code> for line or field start and <code>$</code> for its end. Start-anchored searches list and copy the full matching text.';
      }
    }
    updateModeUI();

    modeBtn.addEventListener('click', () => {
      state.mode = state.mode === 'email' ? 'regex' : 'email';
      updateModeUI();
      logInfo('mode changed', { mode: state.mode });
    });

    // --- Search ---

    function statusForRegexError(error) {
      if (error.code === 'REGEX_TIMEOUT') return 'Regex stopped: time safety limit';
      if (error.code === 'REGEX_INPUT_LIMIT') return 'Regex stopped: page text safety limit';
      if (error.code === 'REGEX_MATCH_LIMIT') return 'Regex stopped: match safety limit';
      if (error.code === 'REGEX_WORKER_UNAVAILABLE') return 'Regex unavailable: safety worker blocked';
      if (error.code === 'REGEX_CANCELLED') return 'Regex search cancelled';
      if (error.code === 'REGEX_INVALID') return 'Invalid regex';
      return 'Regex search failed';
    }

    async function doFind() {
      const searchId = ++state.searchSequence;
      let regexController = null;
      try {
        const maskVal = maskEl.value.trim();
        if (!maskVal) return false;
        state.lastMask = maskVal;
        state.lastMatches = [];
        renderResults([]);

        const t0 = performance.now();
        let matches;
        if (state.mode === 'regex') {
          regexController = new AbortController();
          state.activeRegexController = regexController;
          setRegexBusy(true);
          statusEl.textContent = 'Regex search running safely. Cancel is available.';
          matches = await processRegexMatches(maskVal, {
            signal: regexController.signal,
            shouldCommit: () => searchId === state.searchSequence && root.isConnected,
          });
        } else {
          const regex = maskToRegex(maskVal);
          matches = processMatches(regex);
        }
        if (searchId !== state.searchSequence || !root.isConnected) return false;
        const t1 = performance.now();

        state.lastMatches = matches;
        const unique = matches.length;
        const total = state.totalCount;
        let status = `${unique} unique (${total} total) \u2022 ${(t1 - t0).toFixed(0)}ms`;
        if (state.highlightsCapped) {
          status += ` \u2022 highlights capped`;
        }
        statusEl.textContent = status;
        renderResults(matches);
        logInfo('search completed', {
          mode: state.mode,
          unique,
          total,
          highlights: state.highlightCount,
          highlightsCapped: state.highlightsCapped,
          durationMs: Math.round(t1 - t0)
        });
        if (!matches.length) toast('No matches found.');
        return true;
      } catch (error) {
        if (searchId !== state.searchSequence || !root.isConnected) return false;
        state.lastMatches = [];
        renderResults([]);
        if (error.code === 'REGEX_CANCELLED') {
          statusEl.textContent = statusForRegexError(error);
          logInfo('search cancelled by operator');
        } else if (error.code?.startsWith('REGEX_')) {
          statusEl.textContent = statusForRegexError(error);
          toast(error.message);
          logWarn('search stopped safely', { code: error.code });
        } else {
          statusEl.textContent = 'Error';
          toast(error.message);
          logError('search failed', error);
        }
        return false;
      } finally {
        if (regexController && state.activeRegexController === regexController) {
          state.activeRegexController = null;
          setRegexBusy(false);
        }
      }
    }

    findBtn.addEventListener('click', () => {
      if (state.activeRegexController) {
        statusEl.textContent = 'Cancelling regex search...';
        cancelActiveRegex('operator');
        return;
      }
      void doFind();
    });

    async function autoFind() {
      return doFind();
    }

    copyBtn.addEventListener('click', async () => {
      if (!state.lastMatches.length && maskEl.value.trim()) {
        if (!(await autoFind())) return;
      }
      if (state.lastMatches.length) {
        copyToClipboard(state.lastMatches.map(m => m.email).join('\n'));
      } else {
        toast('No matches available.');
      }
    });

    downloadBtn.addEventListener('click', async () => {
      if (!state.lastMatches.length && maskEl.value.trim()) {
        if (!(await autoFind())) return;
      }
      if (state.lastMatches.length) downloadCSV(state.lastMatches);
      else toast('No matches available.');
    });

    clearBtn.addEventListener('click', () => {
      state.searchSequence++;
      cancelActiveRegex('cleared');
      clearHighlights();
      state.lastMatches = [];
      state.totalCount = 0;
      statusEl.textContent = 'Cleared';
      renderResults([]);
      logInfo('results cleared');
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

    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closePanel();
    });

    maskEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.activeRegexController) cancelActiveRegex('operator');
        else void doFind();
      }
    });

    state.panel = root;
    logInfo('panel opened', {
      width: initialSize.width,
      height: initialSize.height
    });
    requestAnimationFrame(() => {
      if (root.isConnected) maskEl.focus({ preventScroll: true });
    });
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
      const eventPath = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (
        eventPath.some((target) => isEditable(target))
        || isEditable(shadowRoot?.activeElement)
        || isEditable(document.activeElement)
      ) return;
      if (e.repeat) return;

      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();

      if (state.panel?.isConnected) {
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
      openPanel();
    });
  }

  logInfo('script loaded', { version: SCRIPT_VERSION });
})();
