const assert = require('assert');
const { JSDOM } = require('jsdom');
const E = require('../out/engine');

const OPTS = { ...E.DEFAULT_RENDER_OPTIONS, views: ['tree'] };
const render = (src, o = {}) => {
  const parsed = E.parseYaml(src);
  const r = E.renderPreview(parsed, { ...OPTS, ...o });
  const doc = new JSDOM(`<body><main>${r.content}</main></body>`).window
    .document;
  return { parsed, r, doc };
};
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>';

suite('render: tree view', () => {
  test('every node gets a row with its source line and JSON pointer', () => {
    const { doc } = render('a: 1\nb:\n  c: [x, y]\n');
    const rows = [...doc.querySelectorAll('.view-tree [data-ptr]')];
    const byPtr = Object.fromEntries(
      rows.map((r) => [r.dataset.ptr, r.dataset.line]),
    );
    assert.deepStrictEqual(byPtr, {
      '': '1',
      '/a': '1',
      '/b': '2',
      '/b/c': '3',
      '/b/c/0': '3',
      '/b/c/1': '3',
    });
  });

  test('containers are <details>, open up to expandDepth', () => {
    const { doc } = render('a:\n  b:\n    c:\n      d: 1\n', {
      expandDepth: 2,
    });
    assert.deepStrictEqual(
      [...doc.querySelectorAll('.view-tree details')].map((d) => d.open),
      [true, true, false, false],
    );
  });

  test('plain strings are unquoted, quoted strings keep their quotes', () => {
    const { doc } = render('a: plain\nb: \'sq\'\nc: "dq"\n');
    const txt = (p) => doc.querySelector(`[data-ptr="${p}"] .val`).textContent;
    assert.deepStrictEqual(['/a', '/b', '/c'].map(txt), [
      'plain',
      "'sq'",
      '"dq"',
    ]);
  });

  test('anchors and aliases render as linked chips', () => {
    const { doc } = render('base: &base\n  x: 1\nuse: *base\n');
    assert.ok(doc.querySelector('[data-ptr="/base"] .chip.anchor'));
    const alias = doc.querySelector('[data-ptr="/use"] a.chip.alias');
    assert.strictEqual(alias.textContent, '*base');
    assert.strictEqual(
      doc.getElementById(alias.dataset.target).dataset.ptr,
      '/base',
    );
  });

  test('an unresolved alias is flagged and listed as a problem', () => {
    const { doc } = render('a: *ghost\n');
    assert.ok(doc.querySelector('.chip.alias.bad'));
    assert.match(doc.querySelector('.issues').textContent, /1 problem/);
    assert.match(
      doc.querySelector('.issue .msg').textContent,
      /Unresolved alias \*ghost/,
    );
  });

  test('lists of flat records become tables; nested or single records do not', () => {
    const t = render(
      'items:\n  - {id: 1, name: a}\n  - {id: 2, name: b}\n',
    ).doc;
    assert.strictEqual(t.querySelectorAll('table.grid tbody tr').length, 2);
    assert.deepStrictEqual(
      [...t.querySelectorAll('thead th')].map((h) => h.textContent),
      ['#', 'id', 'name'],
    );
    assert.deepStrictEqual(
      [...t.querySelectorAll('tbody tr')].map((r) => r.dataset.line),
      ['2', '3'],
    );
    assert.strictEqual(
      render(
        'items:\n  - {id: 1, sub: {x: 1}}\n  - {id: 2, sub: {x: 2}}\n',
      ).doc.querySelectorAll('table').length,
      0,
    );
    assert.strictEqual(
      render('items:\n  - {id: 1}\n').doc.querySelectorAll('table').length,
      0,
    );
  });

  test('comments render above and after rows; the leading comment appears once', () => {
    const { r } = render('# about foo\nfoo: 1 # trailing\n');
    assert.ok(r.content.includes('trailing'));
    assert.strictEqual((r.content.match(/about foo/g) || []).length, 1);
  });

  test('multi-line strings render as blocks', () => {
    const { doc } = render('script: |\n  line one\n  line two\n');
    assert.match(
      doc.querySelector('[data-ptr="/script"] pre.ml').textContent,
      /line one\nline two/,
    );
    assert.strictEqual(
      doc.querySelector('[data-ptr="/script"] .blockstyle').textContent,
      '|',
    );
  });

  test('multi-document files render one section per document, later ones hidden', () => {
    const { doc } = render('a: 1\n---\nkind: Pod\nmetadata: {name: p}\n');
    const secs = [...doc.querySelectorAll('section.doc')];
    assert.strictEqual(secs.length, 2);
    assert.strictEqual(secs[1].dataset.label, 'Pod/p');
    assert.ok(secs[1].hidden && !secs[0].hidden);
  });

  test('empty input renders a friendly notice', () => {
    assert.match(render('').r.content, /no YAML documents/);
    assert.match(render('---\n---\na: 1\n').r.content, /Empty document/);
  });

  test('syntax errors are listed with line and column', () => {
    const { doc, r } = render('a: 1\nb: [1, 2\n');
    assert.ok(r.meta.errorCount > 0);
    const li = doc.querySelector('li.issue.sev-error');
    assert.ok(Number(li.dataset.line) >= 2 && Number(li.dataset.col) >= 1);
  });

  test('the views option renders only the requested views', () => {
    const only = (views) =>
      [...render('a: 1\n', { views }).doc.querySelectorAll('.view')].map((v) =>
        v.className.replace('view view-', ''),
      );
    assert.deepStrictEqual(only(undefined), ['document', 'tree']);
    assert.deepStrictEqual(only(['tree']), ['tree']);
    assert.deepStrictEqual(only(['document']), ['document']);
  });

  test('the tree and document views never share element ids', () => {
    const { doc } = render(
      'a: 1\nb:\n  - {x: 1}\n  - {x: 2}\nmetadata:\n  k: v\n',
      { views: undefined },
    );
    const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id);
    assert.strictEqual(
      new Set(ids).size,
      ids.length,
      'duplicate ids: ' + ids.filter((x, i) => ids.indexOf(x) !== i),
    );
  });

  test('URLs in strings are linkified once-escaped, only for whitelisted protocols', () => {
    const { doc } = render(
      'u: see http://ok.example/a?x=1&y=2. and ftp://nope.example\n',
    );
    const links = doc.querySelectorAll('[data-ptr="/u"] a.link');
    assert.strictEqual(links.length, 1);
    assert.strictEqual(
      links[0].getAttribute('href'),
      'http://ok.example/a?x=1&y=2',
    );
  });
});

suite('render: inline images (PNG, SVG, data URIs)', () => {
  const resolver = (p) => `vscode-resource://x/${p}`;

  test('a path to a local .png/.svg shows a thumbnail in the tree and a full image in the document', () => {
    const { doc } = render('logo: img/a.png\nchart: img/b.svg\n', {
      views: undefined,
      resolveImage: resolver,
    });
    assert.deepStrictEqual(
      [...doc.querySelectorAll('.view-tree img.thumb')].map((i) =>
        i.getAttribute('src'),
      ),
      ['vscode-resource://x/img/a.png', 'vscode-resource://x/img/b.svg'],
    );
    const figs = [...doc.querySelectorAll('.view-document figure.img img.pic')];
    assert.deepStrictEqual(
      figs.map((i) => i.getAttribute('src')),
      ['vscode-resource://x/img/a.png', 'vscode-resource://x/img/b.svg'],
    );
    assert.deepStrictEqual(
      [...doc.querySelectorAll('.view-document figcaption')].map(
        (c) => c.textContent,
      ),
      ['logo', 'chart'],
    );
  });

  test('without a resolver there is nothing to load, so the value stays text', () => {
    const { doc } = render('logo: img/a.png\n', { views: undefined });
    assert.strictEqual(doc.querySelectorAll('img').length, 0);
    assert.match(
      doc.querySelector('.view-tree [data-ptr="/logo"]').textContent,
      /img\/a\.png/,
    );
  });

  test('remote images load only when allowRemoteImages is on; http:// never', () => {
    const src = 'a: https://x.example/a.png\nb: http://x.example/b.png\n';
    assert.strictEqual(
      render(src, { views: undefined }).doc.querySelectorAll('img').length,
      0,
    );
    const on = render(src, { views: undefined, allowRemoteImages: true }).doc;
    assert.deepStrictEqual(
      [...on.querySelectorAll('.view-document img')].map((i) =>
        i.getAttribute('src'),
      ),
      ['https://x.example/a.png'],
    );
  });

  test('a data: URI (PNG) is shown as an image, not as a wall of base64', () => {
    const { doc } = render(`pic: data:image/png;base64,${PNG_B64}\n`, {
      views: undefined,
    });
    assert.strictEqual(
      doc
        .querySelector('.view-tree [data-ptr="/pic"] img.thumb')
        .getAttribute('src'),
      `data:image/png;base64,${PNG_B64}`,
    );
    assert.ok(
      !doc
        .querySelector('.view-tree [data-ptr="/pic"]')
        .textContent.includes(PNG_B64),
      'base64 text is not printed',
    );
    assert.strictEqual(
      doc
        .querySelector('.view-document figure.img img.pic')
        .getAttribute('src'),
      `data:image/png;base64,${PNG_B64}`,
    );
  });

  test('inline <svg> markup (even a block scalar) renders as an image', () => {
    const { doc } = render(`logo: |\n  ${SVG}\n`, { views: undefined });
    const src = doc
      .querySelector('.view-document figure.img img.pic')
      .getAttribute('src');
    assert.match(src, /^data:image\/svg\+xml;base64,/);
    assert.strictEqual(
      Buffer.from(src.split(',')[1], 'base64').toString(),
      SVG,
    );
    assert.ok(doc.querySelector('.view-tree [data-ptr="/logo"] img.thumb'));
  });

  test('a self-closing <svg … /> is a complete image too', () => {
    const { doc } = render(
      'x: <svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>\n',
      { views: ['document'] },
    );
    assert.match(
      doc.querySelector('figure.img img').getAttribute('src'),
      /^data:image\/svg\+xml;base64,/,
    );
  });

  test('hostile SVG is inert: it only ever reaches the page inside an <img> data URI', () => {
    const evil =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><image href="https://evil.example/x"/></svg>';
    const { doc, r } = render(`x: |\n  ${evil}\n`, { views: undefined });
    assert.strictEqual(
      doc.querySelectorAll('script, svg, image').length,
      0,
      'no active markup in the page',
    );
    assert.ok(
      !r.content.includes('evil.example') && !r.content.includes('alert(1)'),
      'only base64 reaches the HTML',
    );
    assert.ok(doc.querySelector('img.pic'));
  });

  test('look-alikes are not treated as images', () => {
    for (const v of [
      'data:text/html;base64,PHNjcmlwdD4=',
      'javascript:alert(1)',
      '<svg>no end',
      '<svg><rect/>',
      '<div><svg></svg></div>',
      'file:///etc/a.png',
      '/etc/a.png',
      'a b.png',
    ]) {
      const { doc } = render(`v: ${JSON.stringify(v)}\n`, {
        views: undefined,
        resolveImage: resolver,
        allowRemoteImages: true,
      });
      assert.strictEqual(doc.querySelectorAll('img').length, 0, v);
    }
  });

  test('Markdown images: local files and data URIs yes; remote and javascript: no', () => {
    const text = `text: |\n  ![local](pics/a.png) ![data](data:image/png;base64,${PNG_B64}) ![remote](https://evil.example/p.png) ![js](javascript:alert(1))\n`;
    const { doc } = render(text, {
      views: ['document'],
      resolveImage: resolver,
    });
    const srcs = [...doc.querySelectorAll('.md img')].map((i) =>
      i.getAttribute('src'),
    );
    assert.deepStrictEqual(srcs, [
      'vscode-resource://x/pics/a.png',
      `data:image/png;base64,${PNG_B64}`,
    ]);
    assert.match(
      doc.querySelector('.md').textContent,
      /remote/,
      'a blocked image degrades to its alt text',
    );
    assert.ok(
      ![...doc.querySelectorAll('.md a, .md img')].some((e) =>
        /javascript:/i.test(e.outerHTML),
      ),
    );
    const allowed = render(text, {
      views: ['document'],
      resolveImage: resolver,
      allowRemoteImages: true,
    }).doc;
    assert.ok(
      [...allowed.querySelectorAll('.md img')].some(
        (i) => i.getAttribute('src') === 'https://evil.example/p.png',
      ),
    );
  });

  test('images inside lists of items are shown too', () => {
    const { doc } = render('shots:\n  - img/a.png\n  - img/b.png\n', {
      views: ['document'],
      resolveImage: resolver,
    });
    assert.strictEqual(doc.querySelectorAll('figure.img img').length, 2);
  });
});

suite('render: document view', () => {
  test('titles become headings; metadata collapses; text is Markdown', () => {
    const { doc } = render(
      '- id: req-1\n  type: requirement\n  metadata: {status: ok}\n  text: |\n    Use `code` and **bold**.\n',
      { views: ['document'] },
    );
    assert.strictEqual(doc.querySelector('h2.dh').textContent, 'req-1');
    const summary = doc.querySelector('details.meta-details > summary');
    assert.strictEqual(summary.textContent, 'Requirement metadata');
    assert.ok(!doc.querySelector('details.meta-details').open);
    assert.strictEqual(doc.querySelector('.md code').textContent, 'code');
    assert.ok(doc.querySelector('.md strong'));
  });

  test('titles and key roles are configurable', () => {
    const d = render('- key: K1\n  body: hello `x`\n', {
      views: ['document'],
      documentTitleKeys: ['key'],
      documentTextKeys: ['body'],
    }).doc;
    assert.strictEqual(d.querySelector('.dh').textContent, 'K1');
    assert.ok(d.querySelector('.blk.text.md code'));
  });

  test('plain data still reads sensibly: fields, sub-sections, tables, lists', () => {
    const d = render(
      'name: svc\nreplicas: 3\nlabels: [a, b]\nports:\n  - {n: http, p: 80}\n  - {n: tls, p: 443}\nspec:\n  image: x\n',
      { views: ['document'] },
    ).doc;
    assert.strictEqual(d.querySelector('.dh').textContent, 'svc');
    assert.ok(
      [...d.querySelectorAll('.fld')].some(
        (f) =>
          f.textContent.includes('replicas') && f.textContent.includes('3'),
      ),
    );
    assert.strictEqual(d.querySelectorAll('.dl-list li').length, 2);
    assert.strictEqual(d.querySelectorAll('table.grid tbody tr').length, 2);
    assert.deepStrictEqual(
      [...d.querySelectorAll('.dh.key')].map((h) => h.textContent),
      ['labels', 'ports', 'spec'],
    );
  });

  test('container keys (content:, items:) get no heading; flatten keys are configurable', () => {
    const src = '- id: a\n  stuff:\n    - {id: b}\n    - {id: c}\n';
    assert.ok(
      ![
        ...render(src, {
          views: ['document'],
          documentFlattenKeys: ['stuff'],
        }).doc.querySelectorAll('.dh.key'),
      ].some((x) => x.textContent === 'stuff'),
    );
    assert.ok(
      [
        ...render(src, {
          views: ['document'],
          documentFlattenKeys: [],
        }).doc.querySelectorAll('.dh.key'),
      ].some((x) => x.textContent === 'stuff'),
    );
  });

  test('prose reflows: hard-wrapped lines are not forced into <br>', () => {
    assert.strictEqual(
      render('text: |\n  one\n  two\n', {
        views: ['document'],
      }).doc.querySelectorAll('.md br').length,
      0,
    );
  });

  test('a single unnamed document has no "Document 1" title; real labels are kept', () => {
    assert.strictEqual(render('a: 1\n').doc.querySelector('.doc-title'), null);
    assert.strictEqual(
      render('kind: Pod\nname: p\n').doc.querySelector('.doc-title')
        .textContent,
      'Pod/p',
    );
    assert.strictEqual(
      render('a: 1\n---\nb: 2\n').doc.querySelectorAll('.doc-title').length,
      2,
    );
  });
});

suite('render: security', () => {
  const evil = '<script>alert(1)</script>';
  const src =
    [
      `# ${evil}`,
      `"${evil}": "${evil}" # ${evil}`,
      `tagged: !<${evil}> v`,
      'anchor: &an v',
      'link: "javascript:alert(1) http://ok.example/a?x=1&y=2"',
      'md: |',
      '  [click](javascript:alert(1)) <b onclick=alert(1)>hi</b> ![i](https://evil.example/p.png)',
    ].join('\n') + '\n';

  test('no raw markup from the file survives in any view', () => {
    const { r, doc } = render(src, {
      views: undefined,
      allowRemoteImages: false,
    });
    assert.ok(!/<script/i.test(r.content), 'script tag leaked');
    assert.ok(
      !/<b onclick/i.test(r.content),
      'raw html inside markdown leaked',
    );
    assert.ok(!/href="javascript:/i.test(r.content), 'javascript: link leaked');
    assert.ok(
      r.content.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
      'payload must reach the renderer as escaped text',
    );
    assert.strictEqual(doc.querySelectorAll('script').length, 0);
    for (const el of doc.querySelectorAll('*')) {
      for (const a of el.attributes)
        assert.ok(
          !/^on/i.test(a.name),
          `inline handler ${a.name} on <${el.tagName}>`,
        );
    }
  });

  test('markdown links outside the whitelist are not linked', () => {
    const { doc } = render(
      'md: |\n  [a](ftp://x.example) [b](https://ok.example)\n',
      { views: ['document'] },
    );
    assert.deepStrictEqual(
      [...doc.querySelectorAll('.md a')].map((a) => a.getAttribute('href')),
      ['https://ok.example'],
    );
  });

  test('error text is escaped', () => {
    const { r } = render(`a: ${evil}\nb: *x<y\n`);
    assert.ok(!/<script/i.test(r.content));
  });
});
