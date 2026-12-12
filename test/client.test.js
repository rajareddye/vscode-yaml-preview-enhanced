const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const E = require('../out/engine');

const SCRIPT = fs.readFileSync(
  path.join(__dirname, '..', 'out', 'webview', 'preview.js'),
  'utf8',
);
const REQ = fs.readFileSync(
  path.join(__dirname, 'fixtures', 'requirements.yaml'),
  'utf8',
);
const UML = '@startuml\nA -> B: hi\n@enduml';
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Render `src` into a page and boot the real client script in jsdom. */
function load({ src, host = false, views, diagrams = {}, render = {} }) {
  const parsed = E.parseYaml(src);
  const r = E.renderPreview(parsed, {
    ...E.DEFAULT_RENDER_OPTIONS,
    views,
    ...render,
  });
  const view = (views && views[0]) || 'document';
  const html = E.buildPage({
    title: 't',
    content: r.content,
    meta: r.meta,
    view,
    client: { host, view, diagrams },
    inlineScript: SCRIPT,
  });
  const posted = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(w) {
      w.__scrolled = [];
      w.Element.prototype.scrollIntoView = function () {
        w.__scrolled.push(this);
      };
      w.scrollTo = () => {};
      w.__opened = [];
      w.open = (...a) => {
        w.__opened.push(a);
      };
      // Normalise messages into this realm: jsdom has its own Object.prototype.
      if (host)
        w.acquireVsCodeApi = () => ({
          postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))),
        });
    },
  });
  const w = dom.window;
  return {
    w,
    d: w.document,
    posted,
    r,
    send: (data) => w.dispatchEvent(new w.MessageEvent('message', { data })),
    click: (el, init = {}) =>
      el.dispatchEvent(
        new w.MouseEvent('click', { bubbles: true, cancelable: true, ...init }),
      ),
    key: (k, init = {}) =>
      w.dispatchEvent(
        new w.KeyboardEvent('keydown', {
          key: k,
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      ),
  };
}
const figInner = (format = 'svg') =>
  E.diagramInnerHtml(
    format === 'png'
      ? { format: 'png', data: PNG_B64 }
      : {
          format: 'svg',
          data: '<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>',
        },
    UML,
  );
const tab = (d, v) => d.querySelector(`button[data-view="${v}"]`);

suite('client: boot & views', () => {
  test('announces itself to the host', () => {
    assert.deepStrictEqual(load({ src: 'a: 1\n', host: true }).posted[0], {
      command: 'ready',
    });
  });

  test('static export: both views present, tabs switch locally with no host traffic', () => {
    const { d, click, posted } = load({ src: 'a: 1\n' });
    assert.strictEqual(d.body.dataset.view, 'document');
    click(tab(d, 'tree'));
    assert.strictEqual(d.body.dataset.view, 'tree');
    assert.strictEqual(tab(d, 'tree').getAttribute('aria-selected'), 'true');
    assert.strictEqual(
      tab(d, 'document').getAttribute('aria-selected'),
      'false',
    );
    assert.strictEqual(posted.length, 0);
  });

  test('live preview: a view that was not rendered is requested from the host', () => {
    const { d, click, posted } = load({
      src: 'a: 1\n',
      host: true,
      views: ['document'],
    });
    click(tab(d, 'tree'));
    assert.deepStrictEqual(posted.at(-1), { command: 'setView', view: 'tree' });
    assert.ok(d.body.classList.contains('loading'));
  });

  test('an update message swaps content, status and view, and clears the loading state', () => {
    const { d, send } = load({
      src: 'a: 1\n',
      host: true,
      views: ['document'],
    });
    d.body.classList.add('loading');
    const next = E.renderPreview(E.parseYaml('b: 2\n'), {
      ...E.DEFAULT_RENDER_OPTIONS,
      views: ['tree'],
    });
    send({
      command: 'update',
      content: next.content,
      status: E.statusHtml(next.meta),
      view: 'tree',
    });
    assert.strictEqual(d.body.dataset.view, 'tree');
    assert.ok(!d.body.classList.contains('loading'));
    assert.ok(
      d.querySelector('.view-tree') && !d.querySelector('.view-document'),
    );
    assert.match(d.querySelector('#status').textContent, /nodes/);
    assert.strictEqual(tab(d, 'tree').getAttribute('aria-selected'), 'true');
  });

  test('multi-document files get tabs that switch the visible document', () => {
    const { d, click } = load({
      src: 'a: 1\n---\nkind: Pod\nmetadata: {name: p}\n',
    });
    const tabs = [...d.querySelectorAll('#doctabs button')];
    assert.deepStrictEqual(
      tabs.map((t) => t.textContent),
      ['Document 1', 'Pod/p'],
    );
    assert.ok(d.querySelectorAll('section.doc')[1].hidden);
    click(tabs[1]);
    assert.ok(
      d.querySelectorAll('section.doc')[0].hidden &&
        !d.querySelectorAll('section.doc')[1].hidden,
    );
  });
});

suite('client: diagrams (SVG and PNG)', () => {
  const src = `d: |\n  ${UML.replace(/\n/g, '\n  ')}\n`;
  const hashOf = () =>
    E.renderPreview(E.parseYaml(src), E.DEFAULT_RENDER_OPTIONS).diagrams[0]
      .hash;

  test('a static export fills placeholders from the embedded results on load', () => {
    const { d } = load({
      src,
      views: ['document'],
      diagrams: { [hashOf()]: figInner() },
    });
    const fig = d.querySelector('figure.uml');
    assert.ok(
      !fig.classList.contains('pending') && fig.querySelector('img.uml-img'),
    );
  });

  for (const format of ['svg', 'png']) {
    test(`a streamed ${format.toUpperCase()} result fills the placeholder and survives later updates`, () => {
      const { d, send, r } = load({ src, host: true, views: ['document'] });
      const fig = () => d.querySelector('figure.uml');
      assert.ok(fig().classList.contains('pending'));
      send({
        command: 'diagram',
        hash: r.diagrams[0].hash,
        html: figInner(format),
      });
      assert.match(
        fig().querySelector('img').getAttribute('src'),
        new RegExp(
          `^data:image/${format === 'png' ? 'png' : 'svg\\+xml'};base64,`,
        ),
      );
      send({
        command: 'update',
        content: r.content,
        status: '',
        view: 'document',
      });
      assert.ok(
        !fig().classList.contains('pending') && fig().querySelector('img'),
        'no "Rendering…" flash after an update',
      );
    });
  }

  test('resetDiagrams makes every diagram pending again; every copy is filled', () => {
    const { d, send, r } = load({ src, host: true });
    assert.strictEqual(d.querySelectorAll('figure.uml').length, 2);
    send({ command: 'diagram', hash: r.diagrams[0].hash, html: figInner() });
    assert.strictEqual(
      d.querySelectorAll('figure.uml img').length,
      2,
      'document and tree copies',
    );
    send({ command: 'resetDiagrams' });
    assert.ok(
      [...d.querySelectorAll('figure.uml')].every((f) =>
        f.classList.contains('pending'),
      ),
    );
  });

  test('Copy source and Save buttons ask the host, with the diagram hash', () => {
    const { d, send, click, posted, r } = load({
      src,
      host: true,
      views: ['document'],
    });
    const hash = r.diagrams[0].hash;
    send({ command: 'diagram', hash, html: figInner('png') });
    click(d.querySelector('[data-act="copy-src"]'));
    assert.deepStrictEqual(posted.at(-1), {
      command: 'copyDiagramSource',
      hash,
    });
    click(d.querySelector('[data-act="save-diagram"]'));
    assert.deepStrictEqual(posted.at(-1), { command: 'saveDiagram', hash });
  });

  test('clicking a diagram opens the lightbox; Escape and click close it', () => {
    const { d, click, key } = load({
      src,
      views: ['document'],
      diagrams: { [hashOf()]: figInner() },
    });
    click(d.querySelector('img.uml-img'));
    assert.ok(d.querySelector('#lightbox img'));
    key('Escape');
    assert.ok(!d.querySelector('#lightbox'));
    click(d.querySelector('img.uml-img'));
    click(d.querySelector('#lightbox'));
    assert.ok(!d.querySelector('#lightbox'));
  });
});

suite('client: inline images', () => {
  test('clicking an inline image (document and tree) opens it in the lightbox', () => {
    const { d, click } = load({
      src: `pic: data:image/png;base64,${PNG_B64}\n`,
    });
    click(d.querySelector('.view-document img.pic'));
    assert.strictEqual(
      d.querySelector('#lightbox img').getAttribute('src'),
      `data:image/png;base64,${PNG_B64}`,
    );
    d.querySelector('#lightbox').remove();
    click(tab(d, 'tree'));
    click(d.querySelector('.view-tree img.thumb'));
    assert.ok(d.querySelector('#lightbox img'));
  });
});

suite('client: expand, collapse, search', () => {
  const src =
    'a:\n  b:\n    c:\n      d: deep\nreplicas: 3\nname: web\nlist:\n  - {id: 1, n: x}\n  - {id: 2, n: y}\n';
  const open = (d) =>
    [...d.querySelectorAll('.view-tree details')].filter((x) => x.open).length;
  const all = (d) => d.querySelectorAll('.view-tree details').length;

  test('collapse keeps the root open; expand opens everything; keyboard e / c work', () => {
    const { d, click, key } = load({
      src,
      views: ['tree'],
      render: { expandDepth: 0 },
    });
    click(d.querySelector('[data-act="expand"]'));
    assert.strictEqual(open(d), all(d));
    click(d.querySelector('[data-act="collapse"]'));
    assert.strictEqual(open(d), 1, 'only the root stays open');
    key('e');
    assert.strictEqual(open(d), all(d));
    key('c');
    assert.strictEqual(open(d), 1);
  });

  test('a node the user collapsed stays collapsed across live updates', () => {
    const { d, w, send, r } = load({
      src,
      host: true,
      views: ['tree'],
      render: { expandDepth: 9 },
    });
    const det = d.querySelector('li[data-ptr="/a"] > details');
    det.open = false;
    det.dispatchEvent(new w.Event('toggle'));
    send({ command: 'update', content: r.content, status: '', view: 'tree' });
    assert.strictEqual(
      d.querySelector('li[data-ptr="/a"] > details').open,
      false,
      'user choice kept',
    );
    assert.ok(
      d.querySelector('li[data-ptr="/list"] > details').open,
      'untouched nodes follow the default',
    );
  });

  async function search(ctx, q) {
    const input = ctx.d.querySelector('#search');
    input.value = q;
    input.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
    await sleep(170);
  }

  test('search hides non-matching nodes, keeps ancestors and opens collapsed parents', async () => {
    const ctx = load({ src, views: ['tree'], render: { expandDepth: 0 } });
    await search(ctx, 'deep');
    assert.deepStrictEqual(
      [...ctx.d.querySelectorAll('li.node:not(.nomatch)')].map(
        (l) => l.dataset.ptr,
      ),
      ['', '/a', '/a/b', '/a/b/c', '/a/b/c/d'],
    );
    assert.ok(ctx.d.querySelector('li[data-ptr="/a/b/c"] > details').open);
    assert.strictEqual(ctx.d.querySelector('#matchcount').textContent, '1/1');
  });

  test('search is case-insensitive, finds table rows, and clearing restores everything', async () => {
    const ctx = load({ src, views: ['tree'] });
    await search(ctx, 'REPLICAS');
    assert.deepStrictEqual(
      [...ctx.d.querySelectorAll('.hit')].map((l) => l.dataset.ptr),
      ['/replicas'],
    );
    await search(ctx, 'y');
    assert.ok(ctx.d.querySelectorAll('tr.hit').length >= 1);
    await search(ctx, 'zzzz');
    assert.strictEqual(ctx.d.querySelector('#matchcount').textContent, 'none');
    await search(ctx, '');
    assert.strictEqual(ctx.d.querySelectorAll('.nomatch').length, 0);
  });

  test('Enter / Shift+Enter cycle through matches; "/" focuses the box; Escape clears', async () => {
    const ctx = load({ src: 'a: x1\nb: x2\nc: x3\n', views: ['tree'] });
    const ev = new ctx.w.KeyboardEvent('keydown', {
      key: '/',
      bubbles: true,
      cancelable: true,
    });
    ctx.w.dispatchEvent(ev);
    assert.ok(ev.defaultPrevented);
    assert.strictEqual(ctx.d.activeElement, ctx.d.querySelector('#search'));
    await search(ctx, 'x');
    const cur = () => ctx.d.querySelector('.cur').dataset.ptr;
    const enter = (shiftKey) =>
      ctx.d.querySelector('#search').dispatchEvent(
        new ctx.w.KeyboardEvent('keydown', {
          key: 'Enter',
          shiftKey,
          bubbles: true,
        }),
      );
    assert.strictEqual(cur(), '/a');
    enter(false);
    assert.strictEqual(cur(), '/b');
    enter(false);
    enter(false);
    assert.strictEqual(cur(), '/a', 'wraps around');
    enter(true);
    assert.strictEqual(cur(), '/c');
    ctx.d.querySelector('#search').blur();
    ctx.key('Escape');
    assert.strictEqual(ctx.d.querySelector('#search').value, '');
    assert.strictEqual(ctx.d.querySelectorAll('.nomatch').length, 0);
  });

  test('shortcuts are ignored while typing in the search box', () => {
    const { d } = load({ src, views: ['tree'], render: { expandDepth: 0 } });
    const before = open(d);
    assert.ok(before < all(d), 'precondition: something is collapsed');
    d.querySelector('#search').focus();
    d.querySelector('#search').dispatchEvent(
      new d.defaultView.KeyboardEvent('keydown', { key: 'e', bubbles: true }),
    );
    assert.strictEqual(open(d), before, 'typing "e" did not expand the tree');
  });

  test('search works in the document view and opens collapsed metadata that holds a hit', async () => {
    const ctx = load({ src: REQ, views: ['document'] });
    await search(ctx, 'update-team');
    assert.ok(ctx.d.querySelector('details.meta-details').open);
    assert.ok(
      ctx.d.querySelectorAll('.hit').length >= 1 &&
        ctx.d.querySelectorAll('.docview .nomatch').length > 0,
    );
  });
});

suite('client: navigation & host actions', () => {
  test('alias chips jump to (and flash) their anchor', () => {
    const { d, w, click } = load({
      src: 'base: &b {x: 1}\nuse: *b\n',
      views: ['tree'],
    });
    click(d.querySelector('a.chip.alias'));
    const target = d.querySelector('li[data-ptr="/base"]');
    assert.ok(
      w.__scrolled.includes(target) && target.classList.contains('flash'),
    );
  });

  test('an alias clicked in the document view switches to the tree (static export)', () => {
    const { d, click } = load({
      src: 'base: &b {x: 1}\nmetadata:\n  use: *b\n',
    });
    click(d.querySelector('.view-document a.chip.alias'));
    assert.strictEqual(d.body.dataset.view, 'tree');
  });

  test('gutter click and double-click ask the host to show the source line', () => {
    const { d, w, click, posted } = load({
      src: 'a: 1\nb:\n  c: 2\n',
      host: true,
      views: ['tree'],
    });
    click(d.querySelector('li[data-ptr="/b/c"] .ln'));
    assert.deepStrictEqual(posted.at(-1), { command: 'revealLine', line: 3 });
    d.querySelector('li[data-ptr="/a"] .row').dispatchEvent(
      new w.MouseEvent('dblclick', { bubbles: true }),
    );
    assert.deepStrictEqual(posted.at(-1), { command: 'revealLine', line: 1 });
  });

  test('document-view blocks can be double-clicked to find their source', () => {
    const { d, w, posted } = load({
      src: REQ,
      host: true,
      views: ['document'],
    });
    d.querySelector('h2.dh').dispatchEvent(
      new w.MouseEvent('dblclick', { bubbles: true }),
    );
    assert.deepStrictEqual(posted.at(-1), { command: 'revealLine', line: 4 });
  });

  test('clicking a problem shows its line and column', () => {
    const { d, click, posted } = load({
      src: 'a: 1\nb: [1, 2\n',
      host: true,
      views: ['tree'],
    });
    click(d.querySelector('li.issue'));
    const m = posted.at(-1);
    assert.strictEqual(m.command, 'revealLine');
    assert.ok(m.line >= 2 && m.col >= 1);
  });

  test('links go through the host (preview) or window.open (export), never navigate', () => {
    const src = 'u: see https://x.example/a\n';
    const h = load({ src, host: true, views: ['tree'] });
    const ev = new h.w.MouseEvent('click', { bubbles: true, cancelable: true });
    h.d.querySelector('a.link').dispatchEvent(ev);
    assert.ok(ev.defaultPrevented);
    assert.deepStrictEqual(h.posted.at(-1), {
      command: 'openLink',
      href: 'https://x.example/a',
    });
    const s = load({ src, views: ['tree'] });
    s.click(s.d.querySelector('a.link'));
    assert.deepStrictEqual(s.w.__opened.at(-1), [
      'https://x.example/a',
      '_blank',
      'noopener',
    ]);
  });

  test('clicks on body-level data attributes are not mistaken for view tabs (regression)', () => {
    const { d, click } = load({ src: 'a: 1\n' });
    click(d.querySelector('#status'));
    click(d.querySelector('main'));
    assert.strictEqual(d.body.dataset.view, 'document');
    click(d.querySelector('[data-act="expand"]'));
  });
});
