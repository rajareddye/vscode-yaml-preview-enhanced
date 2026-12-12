const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  boot,
  tmpDir,
  write,
  dom,
  REQ,
  PNG_B64,
  Uri,
} = require('./host-helpers');

const SIMPLE =
  'name: web\nreplicas: 2\nitems:\n  - {id: 1, n: a}\n  - {id: 2, n: b}\n';
const DIAGRAM = 'd: |\n  @startuml\n  A -> B: hello\n  @enduml\n';
const html = (p) => p.webview.html;

/** Open `text` as a file, run "Show YAML Preview", wait for the first render. */
async function show(x, dir, text = SIMPLE, name = 'a.yaml') {
  const d = x.h.openDoc(write(dir, name, text));
  await x.h.run('show');
  const panel = x.h.panels[0];
  await x.h.until(() => html(panel));
  return { ...d, panel };
}

suite('host: showing the preview', function () {
  this.timeout(30000);
  let dir;
  suiteSetup(() => {
    dir = tmpDir();
  });

  test('opens beside the editor with a strict, nonce-based CSP and the Document view', async () => {
    const x = boot();
    const { panel } = await show(x, dir, REQ, 'req.yaml');
    const d = dom(html(panel));
    assert.strictEqual(panel.title, 'Preview req.yaml');
    assert.strictEqual(panel.viewColumn, -2);
    assert.ok(
      panel.options.enableScripts && panel.options.retainContextWhenHidden,
    );
    const csp = d.querySelector(
      'meta[http-equiv="Content-Security-Policy"]',
    ).content;
    const nonce = /script-src 'nonce-([A-Za-z0-9]{32})'/.exec(csp)[1];
    assert.match(csp, /default-src 'none'/);
    assert.ok(!/unsafe-inline|unsafe-eval|https:/.test(csp), csp);
    assert.match(csp, /img-src vscode-webview-resource: data:;/);
    for (const el of d.querySelectorAll('script[src], style'))
      assert.strictEqual(el.getAttribute('nonce'), nonce);
    assert.match(
      d.querySelector('script[src]').src,
      /out\/webview\/preview\.js$/,
    );
    assert.strictEqual(d.body.dataset.view, 'document');
    assert.match(
      d.querySelector('.docview').textContent,
      /req:lum-package-manifest-path/,
    );
    assert.ok(
      d.querySelector('figure.uml.pending'),
      'diagrams start as placeholders',
    );
    x.dispose();
  });

  test('every page build uses a fresh nonce', async () => {
    const x = boot();
    const { panel } = await show(x, dir);
    const a = /nonce-([A-Za-z0-9]+)/.exec(html(panel))[1];
    const before = html(panel);
    x.h.setConfig('defaultView', 'tree');
    await x.h.until(() => html(panel) !== before);
    assert.notStrictEqual(a, /nonce-([A-Za-z0-9]+)/.exec(html(panel))[1]);
    x.dispose();
  });

  test('there is one panel: showing again reuses it, and it follows the active YAML editor', async () => {
    const x = boot();
    const a = await show(x, dir, 'which: A\n', 'a.yaml');
    await x.h.run('show');
    assert.strictEqual(x.h.panels.length, 1);
    const b = x.h.openDoc(write(dir, 'b.yaml', 'which: B\n'));
    x.h.activate(b.uri);
    await x.h.until(() => a.panel.title === 'Preview b.yaml');
    await x.h.until(() => /\bB\b/.test(html(a.panel)));
    assert.strictEqual(x.h.panels.length, 1);
    x.dispose();
  });

  test('non-YAML editors do not retarget the preview, and cannot be previewed', async () => {
    const x = boot();
    const a = await show(x, dir, 'which: A\n', 'keep.yaml');
    const t = x.h.openDoc(write(dir, 'notes.txt', 'hello'));
    x.h.activate(t.uri);
    await x.h.sleep(80);
    assert.strictEqual(a.panel.title, 'Preview keep.yaml');
    x.h.editors.visible.length = 0;
    x.h.editors.active = undefined;
    await x.h.run('show');
    assert.ok(x.h.log.warn.some((m) => /open a YAML file/.test(m)));
    x.dispose();
  });

  test('the preview can be opened from a file URI argument (explorer menu)', async () => {
    const x = boot();
    const f = write(dir, 'viaexplorer.yaml', 'a: 1\n');
    await x.h.run('show', Uri.file(f));
    await x.h.until(() => x.h.panels[0] && html(x.h.panels[0]));
    assert.strictEqual(x.h.panels[0].title, 'Preview viaexplorer.yaml');
    x.dispose();
  });

  test('typing sends cheap updates (no page rebuild); a burst of edits renders once', async () => {
    const x = boot();
    const { uri, panel } = await show(x, dir, SIMPLE, 'live.yaml');
    const page = html(panel);
    for (let i = 0; i < 6; i++) {
      x.h.edit(uri, SIMPLE + `k${i}: ${i}\n`);
      await x.h.sleep(3);
    }
    await x.h.until(() => panel.messages('update').length >= 1);
    await x.h.sleep(120);
    assert.strictEqual(panel.messages('update').length, 1);
    assert.match(panel.messages('update')[0].content, /k5/);
    assert.strictEqual(html(panel), page);
    assert.strictEqual(panel.messages('update')[0].view, 'document');
    x.dispose();
  });

  test('saving also refreshes the preview', async () => {
    const x = boot();
    const { uri, panel } = await show(x, dir, SIMPLE, 'save.yaml');
    x.h.edit(uri, SIMPLE + 'extra: 1\n');
    x.h.save(uri);
    await x.h.until(() => panel.messages('update').length >= 1);
    x.dispose();
  });

  test('a render that fails shows the (escaped) error instead of a blank panel', async () => {
    const x = boot();
    const { panel } = await show(x, dir, SIMPLE, 'err.yaml');
    x.vscode.workspace.openTextDocument = async () => {
      throw new Error('boom <b>');
    };
    x.h.setConfig('defaultView', 'tree'); // forces a full rebuild
    await x.h.until(() => /Could not render err\.yaml/.test(html(panel)));
    assert.ok(html(panel).includes('boom &#60;b&#62;'));
    x.dispose();
  });

  test('a file over the size limit shows a notice instead of rendering', async () => {
    const x = boot();
    const { panel } = await show(
      x,
      dir,
      'k: ' + 'x'.repeat(5 * 1024 * 1024 + 10) + '\n',
      'big.yaml',
    );
    assert.match(
      dom(html(panel)).querySelector('main .notice').textContent,
      /5 MB limit/,
    );
    assert.strictEqual(
      dom(html(panel)).querySelectorAll('main .view').length,
      0,
    );
    x.dispose();
  });

  test('events after the panel is closed do not throw or render', async () => {
    const x = boot();
    const { uri, panel } = await show(x, dir, SIMPLE, 'closed.yaml');
    panel.dispose();
    assert.doesNotThrow(() => x.h.edit(uri, SIMPLE + 'z: 1\n'));
    await x.h.sleep(80);
    assert.strictEqual(panel.messages('update').length, 0);
    x.dispose();
  });

  test('dispose stops the PlantUML runner', async () => {
    const x = boot();
    await show(x, dir);
    x.dispose();
    assert.ok(x.runner.disposed);
  });
});

suite('host: views', function () {
  this.timeout(30000);
  let dir;
  suiteSetup(() => {
    dir = tmpDir();
  });

  test('only the active view is rendered; the toolbar tab requests the other', async () => {
    const x = boot();
    const { panel } = await show(x, dir);
    const views = () =>
      [...dom(html(panel)).querySelectorAll('main .view')].map(
        (v) => v.className,
      );
    assert.deepStrictEqual(views(), ['view view-document']);
    panel.receive({ command: 'setView', view: 'tree' });
    const upd = await x.h.until(() => panel.messages('update').at(-1));
    assert.strictEqual(upd.view, 'tree');
    assert.ok(
      /class="view view-tree"/.test(upd.content) &&
        !/class="view view-document"/.test(upd.content),
    );
    x.dispose();
  });

  test('"Toggle Document / Tree View" flips between the two', async () => {
    const x = boot();
    const { panel } = await show(x, dir);
    await x.h.run('toggleView');
    assert.strictEqual(
      (await x.h.until(() => panel.messages('update').at(-1))).view,
      'tree',
    );
    await x.h.run('toggleView');
    await x.h.until(() => panel.messages('update').at(-1).view === 'document');
    x.dispose();
  });

  test('toggling with no preview open says so', async () => {
    const x = boot();
    await x.h.run('toggleView');
    assert.ok(x.h.log.info.some((m) => /open a preview first/.test(m)));
    x.dispose();
  });

  test('defaultView=tree opens the tree; unknown views from the page are ignored', async () => {
    const x = boot({ config: { defaultView: 'tree' } });
    const { panel } = await show(x, dir);
    assert.strictEqual(dom(html(panel)).body.dataset.view, 'tree');
    panel.receive({ command: 'setView', view: 'json' });
    panel.receive({ command: 'setView', view: { evil: true } });
    await x.h.sleep(60);
    assert.strictEqual(panel.messages('update').length, 0);
    x.dispose();
  });

  test('changing a setting rebuilds the page', async () => {
    const x = boot();
    const { panel } = await show(x, dir);
    const before = html(panel);
    x.h.setConfig('plantumlFormat', 'png');
    await x.h.until(() => html(panel) !== before);
    x.dispose();
  });
});

suite('host: inline images', function () {
  this.timeout(30000);
  let dir;
  suiteSetup(() => {
    dir = tmpDir();
  });

  test('relative PNG/SVG paths resolve through the webview, relative to the YAML file', async () => {
    write(dir, 'pics/logo.png', 'x');
    write(dir, 'pics/chart.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const x = boot();
    const { panel } = await show(
      x,
      dir,
      'logo: pics/logo.png\nchart: pics/chart.svg\n',
      'img.yaml',
    );
    const srcs = [
      ...dom(html(panel)).querySelectorAll('.view-document figure.img img'),
    ].map((i) => i.src);
    assert.strictEqual(srcs.length, 2);
    assert.match(
      srcs[0],
      /^vscode-webview-resource:\/\/x\/.*\/pics\/logo\.png$/,
    );
    assert.match(srcs[1], /\/pics\/chart\.svg$/);
    x.dispose();
  });

  test('data: URIs and inline <svg> render without any file', async () => {
    const x = boot();
    const text = `png: data:image/png;base64,${PNG_B64}\nsvg: |\n  <svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>\n`;
    const { panel } = await show(x, dir, text, 'inline.yaml');
    const imgs = [
      ...dom(html(panel)).querySelectorAll('.view-document figure.img img'),
    ];
    assert.strictEqual(imgs.length, 2);
    assert.match(imgs[0].src, /^data:image\/png;base64,/);
    assert.match(imgs[1].src, /^data:image\/svg\+xml;base64,/);
    x.dispose();
  });

  test('remote images stay off, and the CSP stays closed, unless allowRemoteImages is set', async () => {
    const text = 'a: https://x.example/a.png\n';
    const off = boot();
    const p1 = (await show(off, dir, text, 'r1.yaml')).panel;
    assert.strictEqual(dom(html(p1)).querySelectorAll('img').length, 0);
    assert.ok(!/img-src[^;]*https:/.test(html(p1)));
    off.dispose();
    const on = boot({ config: { allowRemoteImages: true } });
    const p2 = (await show(on, dir, text, 'r2.yaml')).panel;
    assert.strictEqual(
      dom(html(p2)).querySelector('img').getAttribute('src'),
      'https://x.example/a.png',
    );
    assert.match(html(p2), /img-src vscode-webview-resource: data: https:;/);
    on.dispose();
  });
});

suite('host: PlantUML diagrams (fake runner)', function () {
  this.timeout(30000);
  let dir;
  suiteSetup(() => {
    dir = tmpDir();
  });

  test('diagrams stream into the page, keyed by the placeholder hash', async () => {
    const x = boot();
    const { panel } = await show(x, dir, DIAGRAM, 'u.yaml');
    const msg = await x.h.until(() => panel.messages('diagram')[0]);
    assert.strictEqual(
      msg.hash,
      dom(html(panel)).querySelector('figure.uml').dataset.uml,
    );
    assert.match(
      msg.html,
      /<img class="uml-img"[^>]*src="data:image\/svg\+xml;base64,/,
    );
    assert.match(msg.html, /data-act="copy-src"/);
    assert.strictEqual(
      x.runner.calls[0].source,
      '@startuml\nA -> B: hello\n@enduml',
    );
    assert.strictEqual(x.runner.calls[0].settings.format, 'svg');
    assert.strictEqual(x.runner.calls[0].settings.securityProfile, 'SANDBOX');
    assert.strictEqual(
      x.runner.calls[0].settings.jarPath,
      '/usr/local/bin/plantuml.jar',
    );
    x.dispose();
  });

  test('plantumlFormat=png renders PNG diagrams', async () => {
    const x = boot({ config: { plantumlFormat: 'png' } });
    const { panel } = await show(x, dir, DIAGRAM, 'png.yaml');
    const msg = await x.h.until(() => panel.messages('diagram')[0]);
    assert.strictEqual(x.runner.calls[0].settings.format, 'png');
    assert.match(msg.html, /src="data:image\/png;base64,iVBOR/);
    assert.match(msg.html, /Save PNG…/);
    x.dispose();
  });

  test('a page reload ("ready") re-sends diagrams; typing elsewhere does not re-render them', async () => {
    const x = boot();
    const { uri, panel } = await show(x, dir, DIAGRAM, 'again.yaml');
    await x.h.until(() => panel.messages('diagram').length === 1);
    panel.receive({ command: 'ready' });
    await x.h.until(() => panel.messages('diagram').length === 2);
    const callsBefore = x.runner.calls.length;
    x.h.edit(uri, DIAGRAM + 'other: 1\n');
    await x.h.until(() => panel.messages('update').length === 1);
    await x.h.sleep(80);
    assert.strictEqual(
      panel.messages('diagram').length,
      2,
      'unchanged diagram is not re-sent',
    );
    assert.strictEqual(
      x.runner.calls.length,
      callsBefore,
      'and not re-rendered',
    );
    x.h.edit(uri, DIAGRAM.replace('hello', 'bye'));
    await x.h.until(() => panel.messages('diagram').length === 3);
    x.dispose();
  });

  test('changing the format or jar invalidates diagrams the page already holds', async () => {
    const x = boot();
    const { panel } = await show(x, dir, DIAGRAM, 'swap.yaml');
    await x.h.until(() => panel.messages('diagram').length === 1);
    x.h.setConfig('plantumlFormat', 'png');
    await x.h.until(() => panel.messages('diagram').length === 2);
    assert.strictEqual(x.runner.calls.at(-1).settings.format, 'png');
    x.h.setConfig('plantumlJarPath', '/opt/other/plantuml.jar');
    await x.h.until(() => panel.messages('diagram').length === 3);
    assert.strictEqual(
      x.runner.calls.at(-1).settings.jarPath,
      '/opt/other/plantuml.jar',
    );
    x.dispose();
  });

  test('plantumlEnabled=false leaves the text alone and never calls the runner', async () => {
    const x = boot({ config: { plantumlEnabled: false } });
    const { panel } = await show(x, dir, DIAGRAM, 'off.yaml');
    await x.h.sleep(100);
    assert.strictEqual(x.runner.calls.length, 0);
    assert.strictEqual(dom(html(panel)).querySelectorAll('figure').length, 0);
    x.dispose();
  });

  test('a failing runner shows its message inside the preview (not an endless spinner)', async () => {
    const x = boot();
    x.runner.fail =
      'PlantUML jar not found at "/x.jar". Set "yaml-preview-enhanced.plantumlJarPath".';
    const { panel } = await show(x, dir, DIAGRAM, 'fail.yaml');
    const msg = await x.h.until(() => panel.messages('diagram')[0]);
    assert.match(msg.html, /uml-note sev-error/);
    assert.match(msg.html, /plantumlJarPath/);
    assert.ok(
      msg.html.includes('<details class="uml-src">'),
      'the source stays reachable',
    );
    x.dispose();
  });

  test('"Refresh" clears the runner cache and renders every diagram again', async () => {
    const x = boot();
    const { panel } = await show(x, dir, DIAGRAM, 'refresh.yaml');
    await x.h.until(() => panel.messages('diagram').length === 1);
    await x.h.run('refresh');
    await x.h.until(() => panel.messages('diagram').length === 2);
    assert.strictEqual(x.runner.cleared, 1);
    x.dispose();
  });

  test('Copy source puts the diagram text on the clipboard', async () => {
    const x = boot();
    const { panel } = await show(x, dir, DIAGRAM, 'copy.yaml');
    const msg = await x.h.until(() => panel.messages('diagram')[0]);
    panel.receive({ command: 'copyDiagramSource', hash: msg.hash });
    await x.h.until(() => x.h.log.clipboard.includes('A -> B: hello'));
    assert.strictEqual(x.h.log.clipboard, '@startuml\nA -> B: hello\n@enduml');
    x.dispose();
  });

  test('Save writes the diagram as SVG, or as PNG (re-rendered on demand)', async () => {
    const x = boot();
    const { panel } = await show(x, dir, DIAGRAM, 'save.yaml');
    const msg = await x.h.until(() => panel.messages('diagram')[0]);
    const svgOut = path.join(dir, 'out.svg');
    x.h.state.nextSave.push(Uri.file(svgOut));
    panel.receive({ command: 'saveDiagram', hash: msg.hash });
    await x.h.until(() => fs.existsSync(svgOut));
    assert.match(fs.readFileSync(svgOut, 'utf8'), /^<svg/);
    const callsBefore = x.runner.calls.length;
    const pngOut = path.join(dir, 'out.png');
    x.h.state.nextSave.push(Uri.file(pngOut));
    panel.receive({ command: 'saveDiagram', hash: msg.hash });
    await x.h.until(() => fs.existsSync(pngOut));
    assert.strictEqual(x.runner.calls.length, callsBefore + 1);
    assert.strictEqual(
      x.runner.calls.at(-1).settings.format,
      'png',
      'the other format was rendered on demand',
    );
    assert.strictEqual(
      fs.readFileSync(pngOut).subarray(1, 4).toString(),
      'PNG',
    );
    x.dispose();
  });

  test('Save: cancelling writes nothing; a failed re-render is reported; unknown diagrams are refused', async () => {
    const x = boot();
    const { panel } = await show(x, dir, DIAGRAM, 'save2.yaml');
    const msg = await x.h.until(() => panel.messages('diagram')[0]);
    panel.receive({ command: 'saveDiagram', hash: msg.hash });
    await x.h.sleep(40);
    assert.deepStrictEqual(x.h.log.error, []);
    x.runner.fail = 'java exploded';
    const png = path.join(dir, 'nope.png');
    x.h.state.nextSave.push(Uri.file(png));
    panel.receive({ command: 'saveDiagram', hash: msg.hash });
    await x.h.until(() =>
      x.h.log.error.some((m) => /as PNG: java exploded/.test(m)),
    );
    assert.ok(!fs.existsSync(png));
    panel.receive({ command: 'saveDiagram', hash: 'unknown' });
    await x.h.until(() =>
      x.h.log.warn.some((m) => /not been rendered/.test(m)),
    );
    x.dispose();
  });
});

suite('host: messages from the page', function () {
  this.timeout(30000);
  let dir;
  suiteSetup(() => {
    dir = tmpDir();
  });

  test('revealLine selects the source position (1-based → 0-based)', async () => {
    const x = boot();
    const { panel, editor } = await show(x, dir, SIMPLE, 'rl.yaml');
    panel.receive({ command: 'revealLine', line: 4, col: 3 });
    await x.h.until(() => editor.revealed.length > 0);
    assert.strictEqual(editor.selection.active.line, 3);
    assert.strictEqual(editor.selection.active.character, 2);
    x.dispose();
  });

  test('revealLine is clamped to the document and opens the source when it is not visible', async () => {
    const x = boot();
    const { uri, panel } = await show(x, dir, SIMPLE, 'rl2.yaml');
    panel.receive({ command: 'revealLine', line: 9999 });
    await x.h.until(() => x.h.editors.active.selection.active.line > 0);
    assert.ok(x.h.editors.active.selection.active.line <= 5);
    x.h.editors.visible.length = 0;
    x.h.editors.active = undefined;
    panel.receive({ command: 'revealLine', line: 2 });
    await x.h.until(() => x.h.editors.visible.length === 1);
    assert.strictEqual(
      x.h.editors.visible[0].document.uri.toString(),
      uri.toString(),
    );
    x.dispose();
  });

  test('malformed line numbers are ignored', async () => {
    const x = boot();
    const { panel, editor } = await show(x, dir, SIMPLE, 'rl3.yaml');
    for (const line of [0, -3, NaN, Infinity, '7', null, undefined, {}])
      panel.receive({ command: 'revealLine', line });
    await x.h.sleep(50);
    assert.strictEqual(editor.revealed.length, 0);
    x.dispose();
  });

  test('openLink only opens http(s), mailto and tel links', async () => {
    const x = boot();
    const { panel } = await show(x, dir, SIMPLE, 'link.yaml');
    const opened = () => x.h.log.opened.map((u) => u.toString(true));
    for (const ok of [
      'https://example.com/a?b=1',
      'http://example.com',
      'mailto:a@b.c',
      'tel:+123',
    ])
      panel.receive({ command: 'openLink', href: ok });
    for (const bad of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'vscode://settings',
      'data:text/html,x',
      'ftp://x/y',
      'relative/path',
    ])
      panel.receive({ command: 'openLink', href: bad });
    await x.h.until(() => opened().length >= 4);
    await x.h.sleep(40);
    assert.deepStrictEqual(opened(), [
      'https://example.com/a?b=1',
      'http://example.com/',
      'mailto:a@b.c',
      'tel:+123',
    ]);
    assert.strictEqual(
      x.h.log.warn.filter((m) => /not opening/.test(m)).length,
      6,
    );
    x.dispose();
  });

  test('unknown or malformed messages are ignored', async () => {
    const x = boot();
    const { panel } = await show(x, dir, SIMPLE, 'junk.yaml');
    for (const m of [
      { command: 'nope' },
      {},
      { command: 'copyDiagramSource', hash: 'x' },
      { command: '__proto__' },
    ])
      assert.doesNotThrow(() => panel.receive(m));
    await x.h.sleep(40);
    assert.deepStrictEqual(x.h.log.error, []);
    x.dispose();
  });
});

suite('host: export', function () {
  this.timeout(30000);
  let dir, out;
  suiteSetup(() => {
    dir = tmpDir();
    out = tmpDir('ype-out-');
  });
  const saveTo = (x, name) => {
    const f = path.join(out, name);
    x.h.state.nextSave.push(Uri.file(f));
    return f;
  };
  const pick = (x, label) =>
    x.h.state.nextPick.push((items) => items.find((i) => i.label === label));
  const TINY_PNG = Buffer.from(PNG_B64, 'base64');

  test('the picker offers HTML, Markdown and JSON', async () => {
    const x = boot();
    x.h.openDoc(write(dir, 'p.yaml', 'a: 1\n'));
    await x.h.run('export');
    assert.deepStrictEqual(
      x.h.log.quickPicks[0].map((i) => i.label),
      ['HTML', 'Markdown', 'JSON'],
    );
    assert.deepStrictEqual(x.h.log.error, []);
    x.dispose();
  });

  test('HTML: one self-contained file — diagrams, local images and the script embedded, both views', async () => {
    write(dir, 'img/x.png', TINY_PNG);
    const x = boot();
    x.h.openDoc(
      write(
        dir,
        'full.yaml',
        'title: top\nlogo: img/x.png\nplantuml: |\n  A -> B: exported\n',
      ),
    );
    const f = saveTo(x, 'full.html');
    pick(x, 'HTML');
    await x.h.run('export');
    const raw = fs.readFileSync(f, 'utf8');
    const d = dom(raw);
    assert.strictEqual(
      d.querySelector('meta[http-equiv="Content-Security-Policy"]'),
      null,
    );
    assert.strictEqual(d.querySelectorAll('main .view').length, 2);
    assert.ok(!raw.includes('yp-img:'), 'no leftover image markers');
    assert.match(
      d.querySelector('.view-document figure.img img').src,
      /^data:image\/png;base64,/,
    );
    const cfg = JSON.parse(d.getElementById('yp-config').textContent);
    assert.strictEqual(cfg.host, false);
    assert.match(
      Object.values(cfg.diagrams)[0],
      /data:image\/svg\+xml;base64,/,
    );
    assert.ok(
      d.querySelector('script:not([type]):not([src])').textContent.length >
        3000,
      'client script inlined',
    );
    assert.ok(!/src="vscode-/.test(raw));
    assert.ok(x.h.log.info.some((m) => m.includes('Exported to')));
    x.dispose();
  });

  test('HTML export embeds PNG diagrams when plantumlFormat is png', async () => {
    const x = boot({ config: { plantumlFormat: 'png' } });
    x.h.openDoc(write(dir, 'pngexp.yaml', DIAGRAM));
    const f = saveTo(x, 'pngexp.html');
    pick(x, 'HTML');
    await x.h.run('export');
    const cfg = JSON.parse(
      dom(fs.readFileSync(f, 'utf8')).getElementById('yp-config').textContent,
    );
    assert.match(Object.values(cfg.diagrams)[0], /data:image\/png;base64,/);
    x.dispose();
  });

  test('Markdown and JSON exports', async () => {
    const x = boot();
    x.h.openDoc(
      write(
        dir,
        'data.yaml',
        'z: 1\nbase: &b {k: v}\nchild: {<<: *b, n: 2}\nrows:\n  - {a: 1, b: x}\n  - {a: 2, b: y}\ndiagram: |\n  @startuml\n  A -> B\n  @enduml\n',
      ),
    );
    let f = saveTo(x, 'data.json');
    pick(x, 'JSON');
    await x.h.run('export');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(f, 'utf8')).child, {
      k: 'v',
      n: 2,
    });
    f = saveTo(x, 'data.md');
    pick(x, 'Markdown');
    await x.h.run('export');
    const md = fs.readFileSync(f, 'utf8');
    assert.match(md, /^# data\.yaml\n/);
    assert.match(md, /\| a \| b \|\n\| --- \| --- \|\n\| 1 \| x \|/);
    assert.match(md, /```plantuml\n@startuml\nA -> B\n@enduml\n```/);
    x.dispose();
  });

  test('cancelling the save dialog writes nothing; an unresolvable file fails readably', async () => {
    const x = boot();
    x.h.openDoc(write(dir, 'cancel.yaml', 'a: 1\n'));
    pick(x, 'JSON');
    await x.h.run('export');
    assert.deepStrictEqual(x.h.log.error, []);
    x.h.openDoc(write(dir, 'bad.yaml', 'a: *missing\n'));
    saveTo(x, 'bad.json');
    pick(x, 'JSON');
    await x.h.run('export');
    assert.ok(
      x.h.log.error.some((m) => /alias/i.test(m)),
      JSON.stringify(x.h.log.error),
    );
    x.dispose();
  });

  test('without a YAML file open, export says so', async () => {
    const x = boot();
    pick(x, 'JSON');
    await x.h.run('export');
    assert.ok(x.h.log.warn.some((m) => /open a YAML file/.test(m)));
    x.dispose();
  });
});

suite('host: Test PlantUML Setup', function () {
  this.timeout(30000);

  test('reports success with the effective settings', async () => {
    const x = boot({ config: { plantumlFormat: 'png' } });
    await x.h.run('testPlantUml');
    assert.ok(
      x.h.log.info.some((m) =>
        /PlantUML works: PlantUML version 9\.9 \(fake\)\. PNG output, jar \/usr\/local\/bin\/plantuml\.jar, security profile SANDBOX/.test(
          m,
        ),
      ),
      JSON.stringify(x.h.log.info),
    );
    assert.strictEqual(x.runner.probes[0].format, 'png');
    x.dispose();
  });

  test('explains a probe failure and a failing diagram', async () => {
    const bad = boot();
    bad.runner.probeResult = { ok: false, message: 'Java not found ("java").' };
    await bad.h.run('testPlantUml');
    assert.ok(
      bad.h.log.error.some((m) => /not set up: Java not found/.test(m)),
    );
    bad.dispose();
    const x = boot();
    x.runner.fail = 'no image';
    await x.h.run('testPlantUml');
    assert.ok(
      x.h.log.error.some((m) => /could not draw a diagram: no image/.test(m)),
    );
    x.dispose();
  });
});
