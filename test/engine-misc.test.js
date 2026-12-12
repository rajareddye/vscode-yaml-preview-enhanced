const assert = require('assert');
const E = require('../out/engine');

suite('text helpers', () => {
  test('linkify handles trailing punctuation and balanced parentheses', () => {
    const P = ['http://', 'https://'];
    const a = (s) => [...s.matchAll(/data-href="([^"]*)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(a(E.linkify('see https://x.example/a.', P)), [
      'https://x.example/a',
    ]);
    assert.deepStrictEqual(a(E.linkify('(see https://x.example/a)', P)), [
      'https://x.example/a',
    ]);
    assert.deepStrictEqual(
      a(E.linkify('https://en.wikipedia.org/wiki/Foo_(bar)', P)),
      ['https://en.wikipedia.org/wiki/Foo_(bar)'],
    );
    assert.deepStrictEqual(a(E.linkify('https:// alone', P)), []);
    assert.strictEqual(E.linkify('no links <b>', P), 'no links &lt;b&gt;');
  });

  test('protocol whitelist', () => {
    const p = E.parseProtocols('http://, HTTPS://,mailto: ');
    assert.ok(
      E.isAllowedUrl('https://x', p) && E.isAllowedUrl('MAILTO:a@b', p),
    );
    for (const bad of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'relative/path',
      '  javascript:x',
    ]) {
      assert.ok(!E.isAllowedUrl(bad, p), bad);
    }
  });

  test('classifyImageRef: local relative and https only', () => {
    assert.deepStrictEqual(E.classifyImageRef('img/a.PNG'), {
      kind: 'local',
      path: 'img/a.PNG',
    });
    assert.deepStrictEqual(E.classifyImageRef('https://x/a.svg?v=1'), {
      kind: 'remote',
      url: 'https://x/a.svg?v=1',
    });
    for (const bad of [
      'http://x/a.png',
      'data:image/png;base64,AA.png',
      '/etc/a.png',
      '//x/a.png',
      'file:///a.png',
      'a b.png',
      'notimage.txt',
      'javascript:a.png',
    ]) {
      assert.strictEqual(E.classifyImageRef(bad), undefined, bad);
    }
  });
});

suite('exports', () => {
  const src =
    'title: Demo\nbase: &b {a: 1}\nchild:\n  <<: *b\n  b: 2\nitems:\n  - {id: 1, name: x|y}\n  - {id: 2, name: z}\ntags: [a, b]\nnotes: |\n  line1\n  line2\ndiagram: |\n  @startuml\n  A -> B\n  @enduml\n';

  test('JSON export resolves anchors and merge keys; multiple documents become an array', () => {
    const j = JSON.parse(E.exportJson(E.parseYaml(src)));
    assert.deepStrictEqual(j.child, { a: 1, b: 2 });
    assert.deepStrictEqual(
      JSON.parse(E.exportJson(E.parseYaml('a: 1\n---\nb: 2\n'))),
      [{ a: 1 }, { b: 2 }],
    );
  });

  test('exports throw a readable error when nothing resolves', () => {
    assert.throws(() => E.exportJson(E.parseYaml('a: *missing\n')), /alias/i);
    assert.throws(() => E.exportJson(E.parseYaml('')), /nothing to export/i);
  });

  test('Markdown export: headings, bullets, tables, text and ```plantuml fences', () => {
    const md = E.exportMarkdown(E.parseYaml(src), 'demo.yaml');
    assert.match(md, /^# demo\.yaml\n/);
    assert.match(md, /- \*\*title\*\*: Demo/);
    assert.match(md, /## child\n\n- \*\*a\*\*: 1\n- \*\*b\*\*: 2/);
    assert.match(
      md,
      /\| id \| name \|\n\| --- \| --- \|\n\| 1 \| x\\\|y \|\n\| 2 \| z \|/,
    );
    assert.match(md, /## tags\n\n- a\n- b/);
    assert.match(
      md,
      /## diagram\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```/,
    );
    assert.match(md, /## notes\n\nline1\nline2/);
  });

  test('Markdown export labels multi-document streams', () => {
    const md = E.exportMarkdown(
      E.parseYaml('kind: A\nname: one\n---\nkind: B\nname: two\n'),
      't',
    );
    assert.match(md, /## A\/one/);
    assert.match(md, /## B\/two/);
  });

  test('a fenced block cannot be broken out of by its content', () => {
    const md = E.exportMarkdown(
      E.parseYaml('x: |\n  @startuml\n  ```\n  @enduml\n'),
      't',
    );
    assert.match(md, /````plantuml\n@startuml\n```\n@enduml\n````/);
  });
});
