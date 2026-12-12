const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PlantUmlRunner } = require('../out/plantuml-runner');
const {
  boot,
  tmpDir,
  write,
  dom,
  havePlantUml,
  REQ,
  Uri,
} = require('./host-helpers');

/**
 * End to end with the REAL PlantUML jar: YAML file → preview page → diagram
 * drawn by `java -jar` → streamed into the page, saved, or exported.
 * Skipped when Java or the jar is missing.
 */
const realSuite = havePlantUml ? suite : suite.skip;

realSuite('host + real PlantUML (SVG and PNG)', function () {
  this.timeout(90000);
  let dir, out;
  suiteSetup(() => {
    dir = tmpDir();
    out = tmpDir('ype-out-');
  });
  const runner = new PlantUmlRunner();
  suiteTeardown(() => runner.dispose());
  // The extension disposes its runner on shutdown; the shared one must survive tests.
  const shared = () => Object.assign(Object.create(runner), { dispose() {} });

  const open = async (config) => {
    const x = boot({ config, runner: shared() });
    x.h.openDoc(write(dir, 'req.yaml', REQ));
    await x.h.run('show');
    const panel = x.h.panels[0];
    await x.h.until(() => panel.webview.html);
    return { x, panel };
  };

  test('the requirements document shows its sequence diagram inline as SVG', async () => {
    const { x, panel } = await open({});
    const msg = await x.h.until(() => panel.messages('diagram')[0], 60000);
    assert.strictEqual(
      msg.hash,
      dom(panel.webview.html).querySelector('figure.uml').dataset.uml,
    );
    const svg = Buffer.from(
      /base64,([^"]+)"/.exec(msg.html)[1],
      'base64',
    ).toString();
    assert.match(svg, /data-diagram-type="SEQUENCE"/);
    for (const t of [
      'Package Source',
      'Update Service',
      'Local Update Manager',
      'validateUpdateOrderFileSize',
      'K-Matrix',
    ])
      assert.ok(svg.includes(t), t);
    x.dispose();
  });

  test('with plantumlFormat=png the same diagram arrives as a real, full-size PNG', async () => {
    const { x, panel } = await open({ plantumlFormat: 'png' });
    const msg = await x.h.until(() => panel.messages('diagram')[0], 60000);
    const b = Buffer.from(/base64,([^"]+)"/.exec(msg.html)[1], 'base64');
    assert.match(msg.html, /src="data:image\/png;base64,/);
    assert.strictEqual(b.subarray(1, 4).toString(), 'PNG');
    assert.ok(
      b.readUInt32BE(16) > 300 && b.readUInt32BE(20) > 300,
      'a full-size picture, not a placeholder',
    );
    assert.match(msg.html, /Save PNG…/);
    x.dispose();
  });

  test('Save can write the rendered SVG or convert to PNG on demand', async () => {
    const { x, panel } = await open({});
    const msg = await x.h.until(() => panel.messages('diagram')[0], 60000);
    const svgOut = path.join(out, 'd.svg');
    const pngOut = path.join(out, 'd.png');
    x.h.state.nextSave.push(Uri.file(svgOut));
    panel.receive({ command: 'saveDiagram', hash: msg.hash });
    await x.h.until(() => fs.existsSync(svgOut), 30000);
    assert.match(fs.readFileSync(svgOut, 'utf8'), /^(<\?xml[^>]*>\s*)?<svg/);
    x.h.state.nextSave.push(Uri.file(pngOut));
    panel.receive({ command: 'saveDiagram', hash: msg.hash });
    await x.h.until(() => fs.existsSync(pngOut), 60000);
    assert.strictEqual(
      fs.readFileSync(pngOut).subarray(1, 4).toString(),
      'PNG',
    );
    x.dispose();
  });

  test('the exported HTML file contains the real diagram and the document view', async () => {
    const { x } = await open({});
    const f = path.join(out, 'req.html');
    x.h.state.nextSave.push(Uri.file(f));
    x.h.state.nextPick.push((items) => items.find((i) => i.label === 'HTML'));
    await x.h.run('export');
    const d = dom(fs.readFileSync(f, 'utf8'));
    const cfg = JSON.parse(d.getElementById('yp-config').textContent);
    const [inner] = Object.values(cfg.diagrams);
    assert.match(
      Buffer.from(/base64,([^"]+)"/.exec(inner)[1], 'base64').toString(),
      /Local Update Manager/,
    );
    assert.match(
      d.querySelector('.docview').textContent,
      /req:lum-package-manifest-path/,
    );
    x.dispose();
  });

  test('a syntax error in a diagram still shows PlantUML’s picture plus a clear message', async () => {
    const x = boot({ runner: shared() });
    x.h.openDoc(
      write(
        dir,
        'bad.yaml',
        'd: |\n  @startuml\n  Alice -> \n  foo bar baz\n  @enduml\n',
      ),
    );
    await x.h.run('show');
    const panel = x.h.panels[0];
    const msg = await x.h.until(() => panel.messages('diagram')[0], 60000);
    assert.match(msg.html, /uml-note sev-warning/);
    assert.match(msg.html, /error on diagram line 2/i);
    assert.match(msg.html, /<img class="uml-img"/);
    x.dispose();
  });

  test('Test PlantUML Setup works against the installed jar', async () => {
    const x = boot({ runner: shared() });
    await x.h.run('testPlantUml');
    assert.ok(
      x.h.log.info.some((m) => /PlantUML works: PlantUML version/.test(m)),
      JSON.stringify(x.h.log),
    );
    x.dispose();
  });
});
