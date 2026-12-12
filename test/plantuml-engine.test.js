const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const E = require('../out/engine');

const render = (src, o = {}) => {
  const parsed = E.parseYaml(src);
  const r = E.renderPreview(parsed, {
    ...E.DEFAULT_RENDER_OPTIONS,
    views: ['tree'],
    ...o,
  });
  return { r, doc: new JSDOM(`<body>${r.content}</body>`).window.document };
};
const UML = '@startuml\nA -> B: hi\n@enduml';
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>héllo</text></svg>';

suite('plantuml: finding diagrams', () => {
  test('finds blocks and keeps the text around them', () => {
    const segs = E.splitPlantUml(
      `before\n${UML}\nbetween\n@startmindmap\n* r\n@endmindmap\nafter`,
    );
    assert.deepStrictEqual(
      segs.map((s) => (s.type === 'uml' ? `uml:${s.kind}` : `text:${s.text}`)),
      ['text:before', 'uml:uml', 'text:between', 'uml:mindmap', 'text:after'],
    );
    assert.strictEqual(segs[1].source, UML);
  });
  test('an unclosed @startuml stays plain text; start and end must match', () => {
    assert.deepStrictEqual(
      E.splitPlantUml('@startuml\nA -> B\nno end').map((s) => s.type),
      ['text'],
    );
    assert.strictEqual(
      E.containsPlantUml('@startuml\nA->B\n@endmindmap'),
      false,
    );
  });
  test('indentation is removed', () => {
    const [s] = E.splitPlantUml('    @startuml\n      A -> B\n    @enduml');
    assert.strictEqual(s.source, '@startuml\n  A -> B\n@enduml');
  });
  test('ensureStart wraps bare bodies only; hashing is deterministic', () => {
    assert.strictEqual(E.ensureStart('A -> B\n'), '@startuml\nA -> B\n@enduml');
    assert.strictEqual(E.ensureStart(UML), UML);
    assert.strictEqual(E.hashString('abc'), E.hashString('abc'));
    assert.notStrictEqual(E.hashString('abc'), E.hashString('abd'));
  });
});

suite('plantuml: placeholders in the page', () => {
  test('a string with @startuml becomes a placeholder; surrounding text stays', () => {
    const { r, doc } = render(
      `note: |\n  Intro text\n  ${UML.replace(/\n/g, '\n  ')}\n  Outro text\n`,
    );
    assert.strictEqual(doc.querySelectorAll('figure.uml.pending').length, 1);
    assert.deepStrictEqual(
      [...doc.querySelectorAll('pre.ml')].map((p) => p.textContent),
      ['Intro text', 'Outro text'],
    );
    assert.strictEqual(r.diagrams[0].source, UML);
    assert.strictEqual(
      doc.querySelector('figure').dataset.uml,
      r.diagrams[0].hash,
    );
    assert.ok(
      !r.content.includes('A -&gt; B'),
      'the source is not duplicated into the page',
    );
  });
  test('identical diagrams share one hash (one render request)', () => {
    const { r, doc } = render(
      `a: |\n  ${UML.replace(/\n/g, '\n  ')}\nb: |\n  ${UML.replace(/\n/g, '\n  ')}\n`,
    );
    assert.strictEqual(doc.querySelectorAll('figure.uml').length, 2);
    assert.strictEqual(r.diagrams.length, 1);
  });
  test('a key named plantuml/puml/uml is a diagram even without @startuml', () => {
    const { r } = render('plantuml: |\n  A -> B: hi\n  B --> A: ok\n');
    assert.strictEqual(
      r.diagrams[0].source,
      '@startuml\nA -> B: hi\nB --> A: ok\n@enduml',
    );
    assert.strictEqual(render('uml: "A -> B"\n').r.diagrams.length, 1);
    assert.strictEqual(
      render('PlantUML: |\n  A -> B\n').r.diagrams.length,
      1,
      'case-insensitive',
    );
  });
  test('plantumlEnabled=false leaves the text alone', () => {
    const { r, doc } = render(`d: |\n  ${UML.replace(/\n/g, '\n  ')}\n`, {
      plantumlEnabled: false,
    });
    assert.strictEqual(r.diagrams.length, 0);
    assert.match(doc.querySelector('pre.ml').textContent, /@startuml/);
  });
  test('other diagram kinds are detected; the count is capped', () => {
    assert.strictEqual(
      render(
        'd: |\n  @startmindmap\n  * root\n  @endmindmap\n  @startgantt\n  [T] lasts 2 days\n  @endgantt\n',
      ).r.diagrams.length,
      2,
    );
    const many =
      Array.from(
        { length: 130 },
        (_, i) => `k${i}: |\n  @startuml\n  A -> B: ${i}\n  @enduml`,
      ).join('\n') + '\n';
    const { r, doc } = render(many);
    assert.strictEqual(r.diagrams.length, 100);
    assert.match(doc.body.textContent, /Diagram limit \(100\) reached/);
  });
  test('```plantuml fences and bare blocks inside Markdown text become diagrams', () => {
    const md = (body) =>
      render(
        `text: |\n${body
          .split('\n')
          .map((l) => '  ' + l)
          .join('\n')}\n`,
        { views: ['document'] },
      );
    const a = md(
      'Text\n\n```plantuml\nA -> B\n```\n\n```js\nconst x = 1;\n```\n',
    );
    assert.strictEqual(a.r.diagrams.length, 1);
    assert.match(
      a.doc.querySelector('.md pre code').textContent,
      /const x = 1/,
      'other fences stay code',
    );
    assert.strictEqual(md('```puml\nA -> B\n```').r.diagrams.length, 1);
    assert.strictEqual(md('```uml\nA -> B\n```').r.diagrams.length, 1);
    const bare = md(`Paragraph one.\n\n${UML}\n\nParagraph two with \`code\`.`);
    assert.strictEqual(bare.r.diagrams.length, 1);
    assert.ok(bare.doc.querySelector('.md p code'));
    assert.strictEqual(
      md('@startuml\nA -> B\nnever closed').r.diagrams.length,
      0,
    );
    assert.strictEqual(
      md('para\n\n        @startuml\n        A -> B\n        @enduml').r
        .diagrams.length,
      0,
      'indented code is not hijacked',
    );
  });
});

suite('plantuml: results (SVG and PNG)', () => {
  const html = (r, src = UML) =>
    new JSDOM(`<figure>${E.diagramInnerHtml(r, src)}</figure>`).window.document;

  test('an SVG result is an <img> data URI that round-trips, with Copy/Save buttons', () => {
    const d = html({ format: 'svg', data: SVG });
    const src = d.querySelector('img.uml-img').getAttribute('src');
    assert.match(src, /^data:image\/svg\+xml;base64,/);
    assert.strictEqual(
      Buffer.from(src.split(',')[1], 'base64').toString('utf8'),
      SVG,
    );
    assert.ok(
      !d.querySelector('svg'),
      'the SVG is never inlined into the page',
    );
    assert.deepStrictEqual(
      [...d.querySelectorAll('.uml-tools button')].map((b) => [
        b.dataset.act,
        b.textContent,
      ]),
      [
        ['copy-src', 'Copy source'],
        ['save-diagram', 'Save SVG…'],
      ],
    );
    assert.match(d.querySelector('.uml-src pre').textContent, /A -> B/);
  });
  test('a PNG result is shown as image/png and offers Save PNG', () => {
    const d = html({ format: 'png', data: PNG_B64 });
    assert.strictEqual(
      d.querySelector('img.uml-img').getAttribute('src'),
      `data:image/png;base64,${PNG_B64}`,
    );
    assert.strictEqual(
      d.querySelector('[data-act="save-diagram"]').textContent,
      'Save PNG…',
    );
  });
  test('bad image data is rejected rather than embedded', () => {
    for (const r of [
      { format: 'png', data: 'AAAA' },
      { format: 'svg', data: '<html><script>alert(1)</script></html>' },
      { format: 'svg' },
      {},
    ]) {
      const d = html(r);
      assert.strictEqual(d.querySelectorAll('img, script').length, 0);
      assert.ok(d.querySelector('.uml-note.sev-error'));
    }
    assert.strictEqual(
      E.diagramDataUri({ format: 'png', data: 'AAAA' }),
      undefined,
    );
    assert.ok(
      E.looksLikePngBase64(PNG_B64) &&
        E.looksLikeSvg('<?xml version="1.0"?>\n<svg width="1"/>') &&
        !E.looksLikeSvg('<div><svg/></div>'),
    );
  });
  test('errors and warnings are escaped', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const e = html({ error: evil }, evil);
    assert.strictEqual(e.querySelectorAll('img').length, 0);
    assert.strictEqual(
      e.querySelector('.uml-note.sev-error').textContent,
      evil,
    );
    const w = html({ format: 'svg', data: SVG, warning: evil });
    assert.strictEqual(w.querySelectorAll('img').length, 1);
    assert.strictEqual(
      w.querySelector('.uml-note.sev-warning').textContent,
      evil,
    );
  });
  test('PlantUML stderr is summarised and JVM log noise is skipped', () => {
    assert.match(
      E.describePlantUmlStderr(
        'ERROR\n2\nSyntax Error? (Assumed diagram type: sequence)\n',
      ),
      /line 2: Syntax Error/,
    );
    assert.strictEqual(E.describePlantUmlStderr(''), undefined);
    const noise =
      "Nov 07, 2026 5:13:17 PM java.util.prefs.FileSystemPreferences$1 run\nWARNING: Couldn't create user preferences directory.\n";
    assert.match(
      E.describePlantUmlStderr(noise + 'ERROR\n7\nSyntax Error?\n'),
      /line 7: Syntax Error/,
    );
    assert.strictEqual(E.describePlantUmlStderr(noise), undefined);
    assert.strictEqual(
      E.describePlantUmlStderr(
        'Picked up JAVA_TOOL_OPTIONS: -Xmx1g\nError: Unable to access jarfile x.jar',
      ),
      'Error: Unable to access jarfile x.jar',
    );
  });
});

suite('document view (requirements fixture)', () => {
  const src = fs.readFileSync(
    path.join(__dirname, 'fixtures', 'requirements.yaml'),
    'utf8',
  );
  const { r, doc } = render(src, { views: ['document'] });
  const dv = doc.querySelector('.docview');

  test('titles become headings, in document order', () => {
    assert.deepStrictEqual(
      [...dv.querySelectorAll('.dh:not(.key)')].map((h) => h.textContent),
      [
        'req:lum-package-manifest-path',
        '6.2.3.1 23-Selection phase - Download metadata',
        'LUM 23-Selection phase - Download metadata',
      ],
    );
  });
  test('metadata is a collapsed disclosure labelled by the node type; "type" is not repeated', () => {
    assert.deepStrictEqual(
      [...dv.querySelectorAll('details.meta-details > summary')].map(
        (s) => s.textContent,
      ),
      ['Requirement metadata', 'Section metadata', 'Diagram metadata'],
    );
    assert.ok(
      [...dv.querySelectorAll('details.meta-details')].every((d) => !d.open),
    );
    assert.ok(
      ![...dv.querySelectorAll('.fld .fk')].some(
        (k) => k.textContent === 'type',
      ),
    );
  });
  test('body text is Markdown with inline code and no label; prose reflows', () => {
    assert.deepStrictEqual(
      [...dv.querySelectorAll('.blk.text.md code')].map((c) => c.textContent),
      [
        'ModuleDescription.packageManifestURL',
        'DiagLocalUpdateManagerClient.createDeviceUpdateSession',
      ],
    );
    assert.strictEqual(dv.querySelector('.blk.text.md .fk'), null);
    assert.strictEqual(dv.querySelectorAll('.blk.text.md br').length, 0);
  });
  test('the diagram sits inline right after its metadata; container keys add no heading', () => {
    assert.strictEqual(r.diagrams.length, 1);
    assert.match(r.diagrams[0].source, /^@startuml\ntitle 23-Selection Phase/);
    assert.ok(
      [
        ...dv.querySelectorAll('details.meta-details'),
      ][2].nextElementSibling.querySelector('figure.uml'),
    );
    assert.ok(
      ![...dv.querySelectorAll('.dh.key')].some(
        (h) => h.textContent === 'content',
      ),
    );
    const h = (el) => Number(el.tagName[1]);
    assert.ok(
      h(dv.querySelector('h3[data-ptr="/1/content/0/title"]')) >
        h(dv.querySelector('h2[data-ptr="/1/title"]')),
    );
  });
  test("the file's leading comment is rendered once in the tree", () => {
    const t = render(src, { views: ['tree'] });
    assert.strictEqual(
      (t.r.content.match(/Requirements document with inline PlantUML/g) || [])
        .length,
      1,
    );
  });
});
