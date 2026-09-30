const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const SCRIPT_PATH =
  require('node:path').join(__dirname, '..', 'smart-regex-email-finder.user.js');

function loadScript(textValues = [], bodySpec = null) {
  let highlightedMarkCount = 0;
  const textNodes = [];

  function createElementNode(tagName, children = []) {
    const element = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      childNodes: [],
      parentElement: null,
      parentNode: null,
      style: {},
      appendChild(child) {
        child.parentElement = this;
        child.parentNode = this;
        this.childNodes.push(child);
      },
      closest(selector) {
        let current = this;
        while (current) {
          if (selector.startsWith('.') && current.className?.split(/\s+/).includes(selector.slice(1))) {
            return current;
          }
          if (!selector.startsWith('.') && current.tagName?.toLowerCase() === selector.toLowerCase()) {
            return current;
          }
          current = current.parentElement;
        }
        return null;
      },
      replaceChild(fragment) {
        highlightedMarkCount += fragment.children.filter(
          (child) => child.className === 'srfe-highlight-fallback'
        ).length;
      },
    };

    for (const childSpec of children) {
      const child = typeof childSpec === 'string'
        ? { nodeType: 3, nodeValue: childSpec }
        : createElementNode(childSpec.tag, childSpec.children || []);
      if (child.nodeType === 3) textNodes.push(child);
      element.appendChild(child);
    }
    return element;
  }

  const rootChildren = bodySpec || textValues;
  const body = createElementNode('body', rootChildren);

  const document = {
    body,
    documentElement: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return []; },
    createTreeWalker(root, _whatToShow, filter) {
      const candidates = [];
      const visit = (node) => {
        for (const child of node.childNodes || []) {
          if (child.nodeType === 3) candidates.push(child);
          else visit(child);
        }
      };
      visit(root);
      const accepted = filter?.acceptNode
        ? candidates.filter((node) => filter.acceptNode(node) === 1)
        : candidates;
      let index = 0;
      return {
        nextNode() {
          return accepted[index++] || null;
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
      return { tagName: tagName.toUpperCase(), className: '', textContent: '' };
    },
  };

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
    AbortController,
    Blob,
    CSS: { highlights: null },
    GM_registerMenuCommand() {},
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
    URL: {
      createObjectURL() { return 'blob:test'; },
      revokeObjectURL() {},
    },
    Worker: class {},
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
    `globalThis.__srfeTest = { maskToRegex, parseWildcards, processMatches, state };\n})();`
  );
  assert.notEqual(exposed, source, 'test hook injection must find the userscript IIFE ending');
  vm.runInNewContext(exposed, context, { filename: SCRIPT_PATH });

  return {
    api: context.__srfeTest,
    highlightedMarkCount: () => highlightedMarkCount,
    source,
  };
}

function regexMatches(regex, value) {
  regex.lastIndex = 0;
  return regex.test(value);
}

test('exact email search respects text-node boundaries in structured result rows', () => {
  const runtime = loadScript(['Email', 'endless@example.test']);
  const matches = runtime.api.processMatches(runtime.api.maskToRegex('endless@example.test'));

  assert.deepEqual(
    JSON.parse(JSON.stringify(matches)),
    [{ email: 'endless@example.test', count: 1 }]
  );
  assert.equal(runtime.api.state.totalCount, 1);
  assert.equal(runtime.highlightedMarkCount(), 1);
});

test('cross-inline email matching remains supported after restoring node boundaries', () => {
  const runtime = loadScript(['split.address@', 'example.test']);
  const matches = runtime.api.processMatches(runtime.api.maskToRegex('split.address@example.test'));

  assert.deepEqual(
    JSON.parse(JSON.stringify(matches)),
    [{ email: 'split.address@example.test', count: 1 }]
  );
  assert.equal(runtime.highlightedMarkCount(), 2);
});

test('broad masks do not synthesize a structured field label into an email', () => {
  const runtime = loadScript(['Email', 'endless@example.test']);
  const matches = runtime.api.processMatches(runtime.api.maskToRegex('%@example.test'));

  assert.deepEqual(
    JSON.parse(JSON.stringify(matches)),
    [{ email: 'endless@example.test', count: 1 }]
  );
  assert.equal(runtime.api.state.totalCount, 1);
  assert.equal(runtime.highlightedMarkCount(), 1);
});

test('adjacent label and value spans count the value once', () => {
  const runtime = loadScript(['EMAIL:', 'endless@example.test']);
  const matches = runtime.api.processMatches(runtime.api.maskToRegex('endless@example.test'));

  assert.deepEqual(
    JSON.parse(JSON.stringify(matches)),
    [{ email: 'endless@example.test', count: 1 }]
  );
  assert.equal(runtime.api.state.totalCount, 1);
  assert.equal(runtime.highlightedMarkCount(), 1);
});

test('percent remains zero-or-more while a star run sets an exact character count', () => {
  const runtime = loadScript();
  const percent = runtime.api.maskToRegex('end%@example.test');
  const threeStars = runtime.api.maskToRegex('end***@example.test');

  assert.equal(regexMatches(percent, 'end@example.test'), true);
  assert.equal(regexMatches(percent, 'endless@example.test'), true);
  assert.equal(regexMatches(threeStars, 'endabc@example.test'), true);
  assert.equal(regexMatches(threeStars, 'endless@example.test'), false);
  assert.equal(regexMatches(threeStars, 'endlessly@example.test'), false);
  assert.equal(regexMatches(threeStars, 'endab@example.test'), false);
});

test('five stars after a literal prefix accept only a six-character local part', () => {
  const runtime = loadScript();
  const exact = runtime.api.maskToRegex('c*****@example.com');
  for (const local of ['cedars', 'c12345', 'c.a+_1']) {
    assert.equal(regexMatches(exact, `${local}@example.com`), true, local);
  }
  for (const local of ['c', 'cedar', 'cedarss', 'c123456', 'longcedars', 'ccccccc']) {
    assert.equal(regexMatches(exact, `${local}@example.com`), false, local);
  }
});

test('exact star lengths apply to domain masks and separated wildcard runs', () => {
  const runtime = loadScript();
  const exactDomain = runtime.api.maskToRegex('user@*****.com');
  assert.equal(regexMatches(exactDomain, 'user@alpha.com'), true);
  assert.equal(regexMatches(exactDomain, 'user@alphaa.com'), false);
  assert.equal(regexMatches(exactDomain, 'user@alph.com'), false);
  const separated = runtime.api.maskToRegex('c**.**@example.com');
  assert.equal(regexMatches(separated, 'cab.xy@example.com'), true);
  assert.equal(regexMatches(separated, 'cabc.xy@example.com'), false);
  assert.equal(regexMatches(separated, 'cab.xyz@example.com'), false);
});

test('explicit percent permits longer matches beside exact stars', () => {
  const runtime = loadScript();
  const variable = runtime.api.maskToRegex('c*****%@example.com');
  assert.equal(regexMatches(variable, 'cedars@example.com'), true);
  assert.equal(regexMatches(variable, 'cedarss@example.com'), true);
  assert.equal(regexMatches(variable, 'cedar@example.com'), false);
});

test('adjacent percent and star wildcards collapse to one minimum-length quantifier', () => {
  const runtime = loadScript();
  assert.equal(
    runtime.api.parseWildcards('%***%', 'a-z0-9._+-'),
    '[a-z0-9._+-]{3,}'
  );

  const adjacent = runtime.api.maskToRegex('end%***%@example.test');
  assert.equal(regexMatches(adjacent, 'endabc@example.test'), true);
  assert.equal(regexMatches(adjacent, 'endabcdefgh@example.test'), true);
  assert.equal(regexMatches(adjacent, 'endab@example.test'), false);
});

test('domain wildcards preserve the literal domain prefix', () => {
  const runtime = loadScript();
  const prefixedDomain = runtime.api.maskToRegex('person@example%');
  const minimumDomain = runtime.api.maskToRegex('person@***%');

  assert.equal(regexMatches(prefixedDomain, 'person@example.com'), true);
  assert.equal(regexMatches(prefixedDomain, 'person@other.test'), false);
  assert.equal(regexMatches(prefixedDomain, 'person@example'), false);
  assert.equal(regexMatches(minimumDomain, 'person@abc.test'), true);
  assert.equal(regexMatches(minimumDomain, 'person@a.co'), false);
});

test('cross-node recovery stops at visible control and replaced-element barriers', () => {
  for (const barrierTag of ['input', 'textarea', 'img']) {
    const children = [
      { tag: 'span', children: ['split.address@'] },
      { tag: barrierTag, children: barrierTag === 'textarea' ? ['visible noise'] : [] },
      { tag: 'span', children: ['example.test'] },
    ];
    const runtime = loadScript([], children);
    const matches = runtime.api.processMatches(runtime.api.maskToRegex('split.address@example.test'));

    assert.deepEqual(JSON.parse(JSON.stringify(matches)), [], barrierTag);
    assert.equal(runtime.api.state.totalCount, 0, barrierTag);
    assert.equal(runtime.highlightedMarkCount(), 0, barrierTag);
  }
});

test('cross-node recovery does not synthesize an email from separate select options', () => {
  const runtime = loadScript([], [
    {
      tag: 'select',
      children: [
        { tag: 'option', children: ['split.address@'] },
        { tag: 'option', children: ['example.test'] },
      ],
    },
  ]);
  const matches = runtime.api.processMatches(runtime.api.maskToRegex('split.address@example.test'));

  assert.deepEqual(JSON.parse(JSON.stringify(matches)), []);
  assert.equal(runtime.api.state.totalCount, 0);
  assert.equal(runtime.highlightedMarkCount(), 0);
});

test('adjacent wildcard masks scan 200,000 nonmatching lines within a bounded budget', { timeout: 5000 }, () => {
  const runtime = loadScript();
  const adjacent = runtime.api.maskToRegex('%***%@example.test');
  const input = 'ordinary page text\n'.repeat(200000);
  const startedAt = performance.now();

  assert.equal(regexMatches(adjacent, input), false);
  assert.ok(performance.now() - startedAt < 5000);
});

test('metadata explicitly opts into local file URLs', () => {
  const runtime = loadScript();
  assert.match(runtime.source, /^\/\/ @match\s+file:\/\/\/\*\s*$/m);
});
