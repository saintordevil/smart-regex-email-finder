const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const SCRIPT_PATH = path.resolve(
  __dirname, '..', 'smart-regex-email-finder.user.js'
);

function loadScript({ textNodes = [], workerMode = 'inline' } = {}) {
  let highlightedMarkCount = 0;
  let lastBlob = null;
  let workerConstructCount = 0;
  let workerTerminateCount = 0;

  const body = {
    nodeType: 1,
    tagName: 'BODY',
    childNodes: textNodes,
    appendChild() {},
    closest() { return null; },
    style: {},
  };

  const document = {
    body,
    documentElement: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return []; },
    createTreeWalker() {
      let index = 0;
      return {
        nextNode() {
          return textNodes[index++] || null;
        },
      };
    },
    createDocumentFragment() {
      return {
        children: [],
        appendChild(child) { this.children.push(child); },
      };
    },
    createTextNode(textContent) {
      return { nodeType: 3, textContent };
    },
    createElement(tagName) {
      if (tagName === 'a') {
        return {
          click() {},
          remove() {},
          set href(value) { this._href = value; },
          set download(value) { this._download = value; },
        };
      }
      return { tagName: tagName.toUpperCase(), className: '', textContent: '' };
    },
  };

  for (const node of textNodes) {
    node.nodeType = 3;
    node.parentElement = body;
    node.parentNode = {
      replaceChild(fragment) {
        highlightedMarkCount += fragment.children.filter(
          (child) => child.className === 'srfe-highlight-fallback'
        ).length;
      },
    };
  }

  class FakeBlob {
    constructor(parts, options) {
      this.parts = parts;
      this.type = options?.type || '';
      this.size = parts.reduce((total, part) => total + Buffer.byteLength(String(part)), 0);
      lastBlob = this;
    }
  }

  class InlineRegexWorker {
    constructor() {
      workerConstructCount++;
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
    }

    postMessage({ pattern, text, maxMatches }) {
      setImmediate(() => {
        if (this.terminated) return;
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
              this.onmessage?.({ data: { type: 'error', code: 'REGEX_MATCH_LIMIT' } });
              return;
            }
          }
          this.onmessage?.({ data: { type: 'complete', occurrences } });
        } catch (error) {
          this.onmessage?.({
            data: { type: 'error', code: 'REGEX_INVALID', message: error.message },
          });
        }
      });
    }

    terminate() {
      if (this.terminated) return;
      this.terminated = true;
      workerTerminateCount++;
    }
  }

  class NeverRespondRegexWorker extends InlineRegexWorker {
    postMessage() {}
  }

  const window = {
    addEventListener() {},
    removeEventListener() {},
    innerHeight: 900,
    innerWidth: 1440,
    scrollBy() {},
  };
  window.top = window;
  window.self = window;

  const context = {
    Blob: FakeBlob,
    Buffer,
    AbortController,
    CSS: { highlights: null },
    GM_registerMenuCommand() {},
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
    URL: {
      createObjectURL() { return 'blob:test'; },
      revokeObjectURL() {},
    },
    Worker: workerMode === 'never' ? NeverRespondRegexWorker : InlineRegexWorker,
    console,
    document,
    localStorage: {
      getItem() { return null; },
      setItem() {},
    },
    navigator: {},
    performance: { now: () => 0 },
    requestAnimationFrame(callback) { callback(); return 1; },
    cancelAnimationFrame() {},
    queueMicrotask,
    setTimeout,
    clearTimeout,
    window,
  };
  context.globalThis = context;

  const source = fs.readFileSync(SCRIPT_PATH, 'utf8');
  const exposed = source.replace(
    /\}\)\(\);\s*$/,
    `globalThis.__srfeTest = {
      downloadCSV,
      maskToRegex,
      processMatches,
      processRegexMatches,
      computeResultWindow: typeof computeResultWindow === 'function' ? computeResultWindow : null,
      clampPanelSize: typeof clampPanelSize === 'function' ? clampPanelSize : null,
      state
    };\n})();`
  );
  assert.notEqual(exposed, source, 'test hook injection must find the userscript IIFE ending');
  vm.runInNewContext(exposed, context, { filename: SCRIPT_PATH });

  return {
    api: context.__srfeTest,
    getHighlightedMarkCount: () => highlightedMarkCount,
    getLastBlob: () => lastBlob,
    getWorkerConstructCount: () => workerConstructCount,
    getWorkerTerminateCount: () => workerTerminateCount,
    source,
  };
}

test('email mode detects a visible address spanning inline text nodes', () => {
  const runtime = loadScript({
    textNodes: [
      { nodeValue: 'split.address@' },
      { nodeValue: 'example.com' },
    ],
  });

  const matches = runtime.api.processMatches(/[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);

  assert.deepEqual(
    JSON.parse(JSON.stringify(matches)),
    [{ email: 'split.address@example.com', count: 1 }]
  );
  assert.equal(runtime.getHighlightedMarkCount(), 2);
});

test('regex mode terminates a non-responsive worker at the safety budget', async () => {
  const runtime = loadScript({
    textNodes: [{ nodeValue: 'safe input' }],
    workerMode: 'never',
  });

  const pending = runtime.api.processRegexMatches('safe', { timeoutMs: 5 });
  assert.equal(typeof pending?.then, 'function', 'regex search must be asynchronous');
  await assert.rejects(pending, (error) => error?.code === 'REGEX_TIMEOUT');
  assert.equal(runtime.getWorkerConstructCount(), 1);
  assert.equal(runtime.getWorkerTerminateCount(), 1);
});

test('regex mode cancellation terminates its active worker', async () => {
  const runtime = loadScript({
    textNodes: [{ nodeValue: 'safe input' }],
    workerMode: 'never',
  });
  const controller = new AbortController();

  const pending = runtime.api.processRegexMatches('safe', {
    signal: controller.signal,
    timeoutMs: 100,
  });
  controller.abort('test cancellation');

  await assert.rejects(pending, (error) => error?.code === 'REGEX_CANCELLED');
  assert.equal(runtime.getWorkerTerminateCount(), 1);
});

test('regex mode rejects page text beyond its configured input budget', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: '0123456789' }] });

  await assert.rejects(
    runtime.api.processRegexMatches('.', { maxTextChars: 5 }),
    (error) => error?.code === 'REGEX_INPUT_LIMIT'
  );
  assert.equal(runtime.getWorkerConstructCount(), 0);
  assert.equal(runtime.api.state.totalCount, 0);
});

test('regex mode rejects excess matches instead of returning partial data', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: 'a a a' }] });

  await assert.rejects(
    runtime.api.processRegexMatches('a', { maxMatches: 2 }),
    (error) => error?.code === 'REGEX_MATCH_LIMIT'
  );
  assert.equal(runtime.getWorkerConstructCount(), 1);
  assert.equal(runtime.getWorkerTerminateCount(), 1);
  assert.equal(runtime.api.state.totalCount, 0);
});

test('result window remains bounded across repeated virtual scroll positions', () => {
  const runtime = loadScript();
  assert.equal(typeof runtime.api.computeResultWindow, 'function');

  for (let scrollTop = 0; scrollTop <= 180000; scrollTop += 1379) {
    const window = runtime.api.computeResultWindow(6005, scrollTop);
    assert.ok(window.start >= 0);
    assert.ok(window.end <= 6005);
    assert.ok(window.end - window.start <= 200);
  }
});

test('panel sizing fits viewports narrower and shorter than desktop minimums', () => {
  const runtime = loadScript();
  assert.equal(typeof runtime.api.clampPanelSize, 'function');
  assert.deepEqual(
    JSON.parse(JSON.stringify(runtime.api.clampPanelSize(480, 340, 240, 180))),
    { width: 224, height: 164 }
  );
});

test('fallback highlighting caps DOM marks without truncating extracted results', () => {
  const nodes = Array.from({ length: 6000 }, (_, index) => ({
    nodeValue: `person${index}@example.com`,
  }));
  const runtime = loadScript({ textNodes: nodes });

  const matches = runtime.api.processMatches(/[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi);

  assert.equal(matches.length, 6000);
  assert.equal(runtime.api.state.totalCount, 6000);
  assert.equal(runtime.getHighlightedMarkCount(), 5000);
  assert.equal(runtime.api.state.highlightCount, 5000);
  assert.equal(runtime.api.state.highlightsCapped, true);
});

test('regex-mode fallback highlighting uses the same global DOM cap', async () => {
  const nodes = Array.from({ length: 6000 }, (_, index) => ({
    nodeValue: `person${index}@example.com\n`,
  }));
  const runtime = loadScript({ textNodes: nodes });

  const matches = await runtime.api.processRegexMatches('person\\d+@example\\.com');

  assert.equal(matches.length, 6000);
  assert.equal(runtime.api.state.totalCount, 6000);
  assert.equal(runtime.getHighlightedMarkCount(), 5000);
  assert.equal(runtime.api.state.highlightCount, 5000);
  assert.equal(runtime.api.state.highlightsCapped, true);
});

test('email masks preserve percent and exact-length wildcard behavior', () => {
  const runtime = loadScript();
  const variable = runtime.api.maskToRegex('team%@example.com');
  const fixed = runtime.api.maskToRegex('user**@example.com');

  assert.equal(variable.test('team.ops@example.com'), true);
  variable.lastIndex = 0;
  assert.equal(variable.test('other@example.com'), false);
  assert.equal(fixed.test('user42@example.com'), true);
  fixed.lastIndex = 0;
  assert.equal(fixed.test('user7@example.com'), false);
  fixed.lastIndex = 0;
  assert.equal(fixed.test('user123@example.com'), false);
});

test('CSV export quotes commas, quotes, and embedded newlines losslessly', () => {
  const runtime = loadScript();
  runtime.api.downloadCSV([
    { email: 'alpha,"quoted"\nsecond-line@example.com', count: 2 },
  ], 'test.csv');

  const csv = runtime.getLastBlob().parts.join('');
  assert.equal(
    csv,
    'Email,Occurrences\n"alpha,""quoted""\nsecond-line@example.com",2'
  );
});

test('CSV export neutralizes spreadsheet formula prefixes', () => {
  const runtime = loadScript();
  runtime.api.downloadCSV([{ email: '=2+2', count: 1 }], 'test.csv');

  assert.equal(runtime.getLastBlob().parts.join(''), 'Email,Occurrences\n"\'=2+2",1');
});

test('start-anchored searches return complete lines for display and exports', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: 'parker@example.com\nparker@example.com\nPineapple\nindigo\np\n' }] });
  const matches = await runtime.api.processRegexMatches('^p');
  assert.deepEqual(JSON.parse(JSON.stringify(matches)), [
    { email: 'p', count: 1 },
    { email: 'parker@example.com', count: 2 },
    { email: 'Pineapple', count: 1 },
  ]);
  assert.equal(runtime.api.state.totalCount, 4);
  runtime.api.state.mode = 'regex';
  runtime.api.downloadCSV(matches);
  assert.ok(runtime.getLastBlob().parts.join('').includes('"parker@example.com",2'));
});

test('both anchors still require the complete line and ordinary regex returns exact matches', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: 'j\njudge\nj@example.com\n^p literal\n' }] });
  assert.deepEqual(JSON.parse(JSON.stringify(await runtime.api.processRegexMatches('^j$'))), [{ email: 'j', count: 1 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(await runtime.api.processRegexMatches('ju'))), [{ email: 'ju', count: 1 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(await runtime.api.processRegexMatches('\\^p'))), [{ email: '^p', count: 1 }]);
});

test('anchor context expands each selected line once even with many alternative hits', async () => {
  const line = 'p' + 'x'.repeat(30000);
  const runtime = loadScript({ textNodes: [{ nodeValue: line + '\nstrawberry\n' }] });
  const started = performance.now();
  const matches = await runtime.api.processRegexMatches('^p|x|berry');
  assert.deepEqual(JSON.parse(JSON.stringify(matches)), [{ email: line, count: 1 }, { email: 'strawberry', count: 1 }]);
  assert.equal(runtime.api.state.totalCount, 2);
  assert.ok(performance.now() - started < 2000, 'line expansion must not rescan one long line for every hit');
});

test('full anchored results respect every JavaScript multiline separator', async () => {
  for (const separator of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    const runtime = loadScript({ textNodes: [{ nodeValue: `j${separator}judge` }] });
    const matches = await runtime.api.processRegexMatches('^j$');
    assert.deepEqual(JSON.parse(JSON.stringify(matches)), [{ email: 'j', count: 1 }]);
  }
});

test('literal anchored searches work without starting a worker and preserve exact semantics', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: 'j\njudge\nJasper\nparker@example.com\np.any\n' }], workerMode: 'never' });
  assert.equal((await runtime.api.processRegexMatches('^j')).length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(await runtime.api.processRegexMatches('^j$'))), [{ email: 'j', count: 1 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(await runtime.api.processRegexMatches('^p\\.'))), [{ email: 'p.any', count: 1 }]);
  assert.equal((await runtime.api.processRegexMatches('^p.*$')).length, 2);
  assert.equal(runtime.getWorkerConstructCount(), 0);
});

test('complex anchored patterns retain the worker requirement', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: 'aaaa!' }], workerMode: 'never' });
  await assert.rejects(runtime.api.processRegexMatches('^(a+)+$', { timeoutMs: 5 }), error => error.code === 'REGEX_TIMEOUT');
  assert.equal(runtime.getWorkerConstructCount(), 1);
  assert.equal(runtime.getWorkerTerminateCount(), 1);
});

test('literal anchored searches obey cancellation and match limits', async () => {
  const runtime = loadScript({ textNodes: [{ nodeValue: 'parker\npine\nplum\n' }], workerMode: 'never' });
  await assert.rejects(runtime.api.processRegexMatches('^p', { maxMatches: 2 }), error => error.code === 'REGEX_MATCH_LIMIT');
  const controller = new AbortController();
  const pending = runtime.api.processRegexMatches('^p', { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, error => error.code === 'REGEX_CANCELLED');
  assert.equal(runtime.getWorkerConstructCount(), 0);
});
