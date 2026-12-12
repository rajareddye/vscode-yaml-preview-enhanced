const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createVscode, withStub } = require('./vscode-stub');
const { FakeRunner } = require('./host-helpers');

const ROOT = path.join(__dirname, '..');
const pkg = require('../package.json');
const nls = require('../package.nls.json');
const P = 'yaml-preview-enhanced';

function loadExtension() {
  const { vscode, helpers } = createVscode();
  const bundle = require.resolve('../out/extension.js');
  delete require.cache[bundle];
  const ext = withStub(vscode, () => require(bundle));
  return { ext, helpers };
}

suite('manifest consistency', () => {
  const { ext } = loadExtension();
  const props = pkg.contributes.configuration.properties;

  test('settings: the code defaults equal the manifest defaults, and the key sets match', () => {
    const manifest = Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k.slice(P.length + 1), v.default]),
    );
    assert.deepStrictEqual(
      Object.keys(ext.DEFAULTS).sort(),
      Object.keys(manifest).sort(),
    );
    for (const [k, v] of Object.entries(manifest)) {
      assert.deepStrictEqual(
        ext.DEFAULTS[k],
        v,
        `default of "${k}" differs between package.json and config.ts`,
      );
    }
  });

  test('settings: enum defaults are members, declared types match the defaults, descriptions exist', () => {
    for (const [k, v] of Object.entries(props)) {
      if (v.enum)
        assert.ok(v.enum.includes(v.default), `${k}: default not in enum`);
      assert.strictEqual(
        v.type,
        Array.isArray(v.default) ? 'array' : typeof v.default,
        k,
      );
      assert.ok(v.markdownDescription, `${k}: missing description`);
    }
  });

  test('the extension stays small: five commands, a dozen settings, two runtime dependencies', () => {
    assert.strictEqual(pkg.contributes.commands.length, 5);
    assert.ok(
      Object.keys(props).length <= 12,
      `${Object.keys(props).length} settings`,
    );
    assert.deepStrictEqual(Object.keys(pkg.dependencies).sort(), [
      'markdown-it',
      'yaml',
    ]);
  });

  test('the document preview with SVG/PNG diagrams is the default experience', () => {
    assert.strictEqual(props[`${P}.defaultView`].default, 'document');
    assert.deepStrictEqual(props[`${P}.plantumlFormat`].enum, ['svg', 'png']);
    assert.strictEqual(
      props[`${P}.plantumlJarPath`].default,
      '/usr/local/bin/plantuml.jar',
    );
    assert.strictEqual(props[`${P}.plantumlEnabled`].default, true);
  });

  test('every %nls% key used in package.json exists in package.nls.json (and none is unused)', () => {
    const used = new Set();
    JSON.stringify(pkg, (k, v) => {
      if (typeof v === 'string')
        for (const m of v.matchAll(/^%(.+)%$/g)) used.add(m[1]);
      return v;
    });
    for (const k of used) assert.ok(k in nls, `missing nls key: ${k}`);
    for (const k of Object.keys(nls))
      assert.ok(used.has(k), `unused nls key: ${k}`);
  });

  test('menus, keybindings and the palette only refer to declared commands', () => {
    const declared = new Set(pkg.contributes.commands.map((c) => c.command));
    const refs = [
      ...pkg.contributes.keybindings.map((k) => k.command),
      ...Object.values(pkg.contributes.menus)
        .flat()
        .map((m) => m.command),
    ];
    for (const r of refs)
      assert.ok(declared.has(r), `undeclared command: ${r}`);
    assert.strictEqual(declared.size, pkg.contributes.commands.length);
  });

  test('untrusted workspaces cannot redirect which program is run or how it is sandboxed', () => {
    const restricted = new Set(
      pkg.capabilities.untrustedWorkspaces.restrictedConfigurations,
    );
    for (const k of [
      'plantumlJarPath',
      'javaPath',
      'plantumlSecurityProfile',
    ]) {
      assert.ok(restricted.has(`${P}.${k}`), `${k} must be restricted`);
      assert.strictEqual(
        props[`${P}.${k}`].scope,
        'machine',
        `${k} should be machine-scoped`,
      );
    }
    for (const k of restricted)
      assert.ok(k in props, `restricted unknown setting ${k}`);
    assert.strictEqual(pkg.capabilities.virtualWorkspaces.supported, false);
  });

  test('the shipped entry points and assets exist after a build; there is no web entry or custom editor', () => {
    for (const f of [pkg.main, 'out/webview/preview.js', pkg.icon])
      assert.ok(fs.existsSync(path.join(ROOT, f)), `missing ${f}`);
    assert.strictEqual(pkg.browser, undefined);
    assert.strictEqual(pkg.contributes.customEditors, undefined);
  });

  test('the bundle carries none of the removed heavy dependencies', () => {
    const src = fs.readFileSync(path.join(ROOT, pkg.main), 'utf8');
    for (const gone of ['puppeteer-core', 'ajv-formats', 'chromium-bidi'])
      assert.ok(!src.includes(gone), `${gone} is still bundled`);
  });
});

suite('activation', () => {
  test('registers exactly the declared commands and disposes cleanly', () => {
    const { ext, helpers } = loadExtension();
    const ctx = helpers.context(path.join(__dirname, '..'));
    ext.activate(ctx, { runner: new FakeRunner() });
    const declared = new Set(pkg.contributes.commands.map((c) => c.command));
    assert.deepStrictEqual(
      [...helpers.commandsMap.keys()].sort(),
      [...declared].sort(),
    );
    assert.doesNotThrow(() =>
      ctx.subscriptions.forEach((s) => s.dispose && s.dispose()),
    );
  });

  test('activating with only a context (as VS Code does) builds the real PlantUML runner', () => {
    const { ext, helpers } = loadExtension();
    const preview = ext.activate(helpers.context(path.join(__dirname, '..')));
    assert.strictEqual(typeof preview.runner.render, 'function');
    preview.dispose();
  });
});
