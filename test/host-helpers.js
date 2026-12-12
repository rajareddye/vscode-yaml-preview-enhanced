const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { JSDOM } = require('jsdom');
const { createVscode, withStub, Uri } = require('./vscode-stub');

const ROOT = path.join(__dirname, '..');
const JAR = process.env.PLANTUML_JAR || '/usr/local/bin/plantuml.jar';
const REQ = fs.readFileSync(
  path.join(__dirname, 'fixtures', 'requirements.yaml'),
  'utf8',
);
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const havePlantUml = (() => {
  try {
    execFileSync('java', ['-version'], { stdio: 'ignore' });
    return fs.existsSync(JAR);
  } catch {
    return false;
  }
})();
if (!havePlantUml) {
  console.log(
    `      (tests that need the real PlantUML jar are skipped: need java and ${JAR})`,
  );
}

/** A stand-in for the PlantUML runner: instant, deterministic, inspectable. */
class FakeRunner {
  constructor() {
    this.calls = [];
    this.cleared = 0;
    this.probes = [];
    this.disposed = false;
    this.fail = undefined; // set to a message to make render() fail
    this.probeResult = { ok: true, message: 'PlantUML version 9.9 (fake)' };
  }
  async render(source, settings) {
    this.calls.push({ source, settings: { ...settings } });
    if (this.fail) return { error: this.fail };
    if (settings.format === 'png') return { format: 'png', data: PNG_B64 };
    return {
      format: 'svg',
      data: `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><!-- ${source.length} --></svg>`,
    };
  }
  clear() {
    this.cleared++;
  }
  async probe(s) {
    this.probes.push(s);
    return this.probeResult;
  }
  dispose() {
    this.disposed = true;
  }
}

/** Boot the built extension against a fresh vscode stub. */
function boot({ config = {}, runner, folders = [] } = {}) {
  const { vscode, helpers: h } = createVscode();
  h.state.workspaceFolders = folders.map((f) => ({
    uri: Uri.file(f),
    name: path.basename(f),
  }));
  for (const [k, v] of Object.entries(config))
    h.state.config[`yaml-preview-enhanced.${k}`] = v;
  const bundle = require.resolve('../out/extension.js');
  delete require.cache[bundle];
  const ext = withStub(vscode, () => require(bundle));
  const fake = runner ?? new FakeRunner();
  const ctx = h.context(ROOT);
  const preview = ext.activate(ctx, { runner: fake, debounceMs: 20 });
  return {
    ext,
    vscode,
    h,
    preview,
    runner: fake,
    ctx,
    dispose: () => preview.dispose(),
  };
}

const tmpDir = (prefix = 'ype-work-') =>
  fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const dom = (html) => new JSDOM(html).window.document;
const write = (dir, name, text) => {
  const f = path.join(dir, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
  return f;
};

module.exports = {
  boot,
  FakeRunner,
  tmpDir,
  write,
  dom,
  havePlantUml,
  ROOT,
  JAR,
  REQ,
  PNG_B64,
  Uri,
};
