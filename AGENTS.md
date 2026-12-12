# AGENTS.md

Guidance for people and agents working on this repository.

## What this is

A VS Code extension that shows YAML as a document: headings, Markdown text,
images and inline PlantUML diagrams (drawn as SVG or PNG). It also has a tree
view and exports to HTML, Markdown and JSON. It started from the VS Code
extension of Markdown Preview Enhanced (NCSA licence; keep `LICENSE.md`).

## Layout

```
src/engine/            PURE code: no vscode, no Node built-ins. Used by the extension,
                       the webview and the unit tests.
  parse.ts               yaml → YDoc/YNode model (ranges, comments, anchors, aliases)
  render.ts              model → HTML: document view, tree view, tables, problems
  page.ts styles.ts      the page template and stylesheet (also used by exports)
  images.ts              which string values are images, and how they load
  plantuml.ts            finds diagrams in strings, hashes them, builds their HTML
  markdown.ts text.ts    Markdown rendering and link helpers
  export.ts              JSON and Markdown exports
src/webview/preview.ts  client script (bundled to out/webview/preview.js); runs in the
                        webview and inside exported HTML
src/plantuml-runner.ts  runs `java -jar plantuml.jar -pipe -tsvg|-tpng` (no vscode import)
src/preview.ts          the single preview panel: rendering, live update, diagram
                        streaming, messages from the page
src/exporter.ts         HTML, Markdown and JSON export
src/config.ts           settings; DEFAULTS must match package.json
src/extension.ts        activation and the five commands
build.js                esbuild: extension, webview, plantuml-runner, engine (for tests)
test/                   mocha (tdd). See "Testing".
```

## Rules that matter

- **Everything from a YAML file is untrusted.** Escape with `esc()`. No inline
  event handlers. No raw HTML from Markdown. Images only through `<img>`; PlantUML
  output (SVG or PNG) only as `<img src="data:…">`, never inlined.
- **Messages from the webview are untrusted.** Validate them (`toPosition`, the
  link whitelist, the view names). Ignore unknown commands.
- **No shell, ever.** Use `spawn`/`execFile` with an argument array.
- **Keep `src/engine` pure.** If it needs `vscode` or Node, it belongs elsewhere.
- **Settings live in three places that must agree:** `package.json`
  (`contributes.configuration`), `package.nls.json` (descriptions) and `DEFAULTS` in
  `src/config.ts`. `test/manifest.test.js` fails if they drift. Anything that runs a
  program must be `scope: "machine"` and listed in
  `capabilities.untrustedWorkspaces.restrictedConfigurations`.
- **Nothing in the preview makes a network request by itself.** Remote images are opt-in.
- **Only the active view is rendered live** (`RenderOptions.views`). Switching views
  asks the host for the other one. Exports render both.
- **Diagrams:** the engine emits `<figure class="uml pending" data-uml="<hash>">`
  placeholders and returns `RenderResult.diagrams`. The host renders each hash once
  and posts `{command:'diagram', hash, html}`. The client fills every matching figure.

## Gotchas we hit

- `<body>` has `data-view`. Select the tab buttons with `button[data-view]`.
- The `yaml` library is called with `logLevel: 'silent'`, so warnings don't print to
  the extension host's stderr. They are still in `doc.warnings`.
- An unresolved alias (`*nope`) is not a parse error. It only fails when resolving.
- PlantUML exits 200 on a syntax error but still prints an error picture. Its stderr
  can begin with JVM log noise, so search for the `ERROR` line.
- Kill the whole process tree on timeout. A wrapper script can hide the JVM.
- `QuickPickItem.kind` is reserved by VS Code. Use another field name.
- `vscode.Uri` is a class, so `instanceof` works. The test stub uses `vscode-uri`.
- Block scalars must be indented more than their key. When generating YAML with
  code, check the result with `E.parseYaml` and look at `doc.errors`.

## Commands

```sh
pnpm build        # bundles into out/
pnpm test         # build + the whole suite
pnpm check:all    # eslint, prettier, tsc
pnpm package      # .vsix (runs the production build)
```

## Testing

- `parse`, `render`, `plantuml-engine`, `engine-misc`: pure, against `out/engine`.
- `client.test.js`: runs `out/webview/preview.js` in jsdom.
- `host*.test.js`: drive the built extension through `test/vscode-stub.js`, with a
  `FakeRunner` in place of PlantUML. `host-helpers.js` has the shared setup.
- `host-real.test.js` and `plantuml-runner.test.js`: use the real jar when Java and
  `/usr/local/bin/plantuml.jar` (or `PLANTUML_JAR`) exist. They skip otherwise.
- When you fix a bug, add the test that would have caught it, and check that it fails
  without the fix.
