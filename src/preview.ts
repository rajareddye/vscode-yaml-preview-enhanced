import * as vscode from 'vscode';
import {
  DiagramRef,
  DiagramResult,
  LINK_PROTOCOLS,
  ParsedYaml,
  RenderOptions,
  RenderResult,
  ViewName,
  buildPage,
  diagramInnerHtml,
  isAllowedUrl,
  parseYaml,
  renderPreview,
  statusHtml,
} from './engine';
import {
  Config,
  SECTION,
  readConfig,
  toPlantUmlSettings,
  toRenderOptions,
} from './config';
import type { PlantUmlSettings } from './plantuml-runner';

export const VIEW_TYPE = 'yaml-preview-enhanced.preview';
/** Files larger than this are not rendered, to keep VS Code responsive. */
export const MAX_FILE_CHARS = 5 * 1024 * 1024;
const DEBOUNCE_MS = 250;

/** What the preview needs from PlantUML: the real runner, or a fake in tests. */
export interface DiagramRunner {
  render(source: string, settings: PlantUmlSettings): Promise<DiagramResult>;
  clear(): void;
  probe(settings: PlantUmlSettings): Promise<{ ok: boolean; message: string }>;
  dispose(): void;
}

const YAML_LANGUAGE_IDS = new Set([
  'yaml',
  'dockercompose',
  'github-actions-workflow',
  'ansible',
  'azure-pipelines',
  'home-assistant',
]);

export function isYamlDocument(doc: vscode.TextDocument): boolean {
  return (
    YAML_LANGUAGE_IDS.has(doc.languageId) || /\.ya?ml$/i.test(doc.fileName)
  );
}

/** A usable 1-based number from an untrusted message value, or undefined. */
function toPosition(n: unknown): number | undefined {
  return typeof n === 'number' && Number.isFinite(n) && n >= 1
    ? Math.floor(n)
    : undefined;
}

const dirOf = (u: vscode.Uri) =>
  u.with({ path: u.path.replace(/\/[^/]*$/, '') || '/' });
const baseName = (u: vscode.Uri) => u.path.split('/').pop() || u.path;

function nonce(): string {
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export interface Computed {
  parsed: ParsedYaml;
  render: RenderResult;
  cfg: Config;
}

export class YamlPreview implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private uri: vscode.Uri | undefined;
  private view: ViewName = 'document';
  private token = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastDiagrams: DiagramRef[] = [];
  /** Diagram hashes the current page already has (or is getting). */
  private sent = new Set<string>();
  private fingerprint = '';
  /** hash → source/result, for "copy source" and "save diagram" (bounded). */
  private readonly store = new Map<
    string,
    { source: string; result?: DiagramResult }
  >();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly ctx: vscode.ExtensionContext,
    readonly runner: DiagramRunner,
    private readonly debounceMs: number = DEBOUNCE_MS,
  ) {
    const w = vscode.workspace;
    this.disposables.push(
      w.onDidChangeTextDocument((e) => {
        if (this.uri && e.document.uri.toString() === this.uri.toString()) {
          this.schedule();
        }
      }),
      w.onDidSaveTextDocument((d) => {
        if (this.uri && d.uri.toString() === this.uri.toString()) {
          void this.render();
        }
      }),
      w.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(SECTION)) {
          void this.render({ full: true });
        }
      }),
      vscode.window.onDidChangeActiveTextEditor((ed) => {
        // Follow the active YAML editor.
        if (
          this.panel &&
          ed &&
          isYamlDocument(ed.document) &&
          ed.document.uri.toString() !== this.uri?.toString()
        ) {
          void this.retarget(ed.document.uri);
        }
      }),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.panel?.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.runner.dispose();
  }

  get isOpen(): boolean {
    return !!this.panel;
  }

  /** The file being previewed, or the active YAML editor's file. */
  currentUri(): vscode.Uri | undefined {
    if (this.uri) {
      return this.uri;
    }
    const doc = vscode.window.activeTextEditor?.document;
    return doc && isYamlDocument(doc) ? doc.uri : undefined;
  }

  /* ---------------------------------------------------------------- */
  /* Opening                                                          */
  /* ---------------------------------------------------------------- */

  private roots(uri: vscode.Uri): vscode.Uri[] {
    return [
      vscode.Uri.joinPath(this.ctx.extensionUri, 'out'),
      ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri),
      dirOf(uri),
    ];
  }

  async show(uri: vscode.Uri): Promise<void> {
    if (this.panel) {
      this.panel.reveal(undefined, true);
      if (this.uri?.toString() !== uri.toString()) {
        await this.retarget(uri);
      }
      return;
    }
    this.uri = uri;
    this.view = readConfig().defaultView;
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      `Preview ${baseName(uri)}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: this.roots(uri),
      },
    );
    this.panel = panel;
    panel.webview.onDidReceiveMessage(
      (m) => void this.onMessage(m),
      undefined,
      this.disposables,
    );
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.uri = undefined;
        clearTimeout(this.timer);
      }
    });
    await this.render({ full: true });
  }

  private async retarget(uri: vscode.Uri): Promise<void> {
    if (!this.panel) {
      return;
    }
    this.uri = uri;
    this.panel.webview.options = {
      enableScripts: true,
      localResourceRoots: this.roots(uri),
    };
    this.panel.title = `Preview ${baseName(uri)}`;
    await this.render({ full: true });
  }

  async toggleView(): Promise<void> {
    this.view = this.view === 'document' ? 'tree' : 'document';
    await this.render();
  }

  /* ---------------------------------------------------------------- */
  /* Rendering                                                        */
  /* ---------------------------------------------------------------- */

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.render(), this.debounceMs);
  }

  private resolveImage(uri: vscode.Uri, panel: vscode.WebviewPanel) {
    const base = dirOf(uri);
    return (raw: string): string | undefined => {
      try {
        // joinPath normalises `..`; the webview only serves allowed roots.
        return panel.webview
          .asWebviewUri(vscode.Uri.joinPath(base, raw))
          .toString();
      } catch {
        return undefined;
      }
    };
  }

  /** Parse and render a file. Used by the live preview and by exports. */
  async compute(
    uri: vscode.Uri,
    extra: Partial<RenderOptions> = {},
  ): Promise<Computed> {
    const cfg = readConfig();
    const doc = await vscode.workspace.openTextDocument(uri);
    const text = doc.getText();
    if (text.length > MAX_FILE_CHARS) {
      const mb = (text.length / 1048576).toFixed(1);
      return {
        parsed: parseYaml(''),
        cfg,
        render: {
          content: `<section class="doc"><div class="notice sev-warning">This file is ${mb} MB, above the ${MAX_FILE_CHARS / 1048576} MB limit, so it is not rendered.</div></section>`,
          meta: {
            docCount: 0,
            errorCount: 0,
            warningCount: 0,
            nodeCount: 0,
            lineCount: 0,
            docLabels: [],
          },
          diagrams: [],
        },
      };
    }
    const parsed = parseYaml(text);
    return {
      parsed,
      cfg,
      render: renderPreview(parsed, toRenderOptions(cfg, extra)),
    };
  }

  private async render(opts: { full?: boolean } = {}): Promise<void> {
    const panel = this.panel;
    const uri = this.uri;
    if (!panel || !uri) {
      return;
    }
    const token = ++this.token;
    let c: Computed;
    try {
      c = await this.compute(uri, {
        views: [this.view],
        resolveImage: this.resolveImage(uri, panel),
      });
    } catch (e) {
      if (token === this.token && this.panel === panel) {
        panel.webview.html = `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:1em"><p><b>Could not render ${baseName(uri)}</b></p><pre>${String(
          e instanceof Error ? e.message : e,
        ).replace(
          /[&<>]/g,
          (ch) => `&#${ch.charCodeAt(0)};`,
        )}</pre></body></html>`;
      }
      return;
    }
    if (token !== this.token || this.panel !== panel) {
      return; // a newer render is already on its way
    }
    if (opts.full) {
      this.sent.clear();
      panel.webview.html = this.page(panel, uri, c);
    } else {
      void panel.webview.postMessage({
        command: 'update',
        content: c.render.content,
        status: statusHtml(c.render.meta),
        view: this.view,
      });
    }
    this.lastDiagrams = c.render.diagrams;
    this.dispatchDiagrams(c.render.diagrams, c.cfg);
  }

  private page(
    panel: vscode.WebviewPanel,
    uri: vscode.Uri,
    c: Computed,
  ): string {
    const webview = panel.webview;
    return buildPage({
      title: baseName(uri),
      content: c.render.content,
      meta: c.render.meta,
      view: this.view,
      client: { host: true, view: this.view, diagrams: {} },
      csp: {
        nonce: nonce(),
        cspSource: webview.cspSource,
        remoteImages: c.cfg.allowRemoteImages,
      },
      scriptSrc: webview
        .asWebviewUri(
          vscode.Uri.joinPath(
            this.ctx.extensionUri,
            'out',
            'webview',
            'preview.js',
          ),
        )
        .toString(),
    });
  }

  /* ---------------------------------------------------------------- */
  /* Diagrams                                                         */
  /* ---------------------------------------------------------------- */

  private post(message: unknown): void {
    if (this.panel) {
      void this.panel.webview.postMessage(message);
    }
  }

  private remember(hash: string, source: string, result?: DiagramResult): void {
    this.store.delete(hash);
    this.store.set(hash, { source, result });
    while (this.store.size > 300) {
      this.store.delete(this.store.keys().next().value as string);
    }
  }

  /** Render diagrams the page does not have yet and stream them in. */
  private dispatchDiagrams(refs: DiagramRef[], cfg: Config): void {
    if (!cfg.plantumlEnabled || refs.length === 0) {
      return;
    }
    const settings = toPlantUmlSettings(cfg);
    const fingerprint = JSON.stringify(settings);
    if (this.fingerprint !== fingerprint) {
      // Jar, Java or output format changed: what the page holds is stale.
      this.fingerprint = fingerprint;
      this.sent.clear();
      this.post({ command: 'resetDiagrams' });
    }
    for (const ref of refs) {
      if (this.sent.has(ref.hash)) {
        continue;
      }
      this.sent.add(ref.hash);
      this.remember(ref.hash, ref.source);
      void this.runner.render(ref.source, settings).then((result) => {
        this.remember(ref.hash, ref.source, result);
        this.post({
          command: 'diagram',
          hash: ref.hash,
          html: diagramInnerHtml(result, ref.source),
        });
      });
    }
  }

  /** Forget cached results and render every diagram again. */
  async refresh(): Promise<void> {
    this.runner.clear();
    this.sent.clear();
    this.fingerprint = '';
    await this.render({ full: true });
  }

  /** Ask for a file name and save one diagram as SVG or PNG. */
  async saveDiagram(hash: string): Promise<void> {
    const entry = this.store.get(hash);
    if (!entry?.result?.data) {
      void vscode.window.showWarningMessage(
        'YAML Preview: this diagram has not been rendered.',
      );
      return;
    }
    const have = entry.result.format ?? 'svg';
    const dest = await vscode.window.showSaveDialog({
      defaultUri: this.uri
        ? vscode.Uri.joinPath(dirOf(this.uri), `diagram.${have}`)
        : undefined,
      filters:
        have === 'png'
          ? { PNG: ['png'], SVG: ['svg'] }
          : { SVG: ['svg'], PNG: ['png'] },
      saveLabel: 'Save diagram',
    });
    if (!dest) {
      return;
    }
    const want = /\.png$/i.test(dest.path) ? 'png' : 'svg';
    let result = entry.result;
    if (want !== have) {
      // The page shows one format; render the other one on demand.
      result = await this.runner.render(
        entry.source,
        toPlantUmlSettings(readConfig(), want),
      );
    }
    if (!result.data || result.format !== want) {
      void vscode.window.showErrorMessage(
        `YAML Preview: could not render the diagram as ${want.toUpperCase()}: ${result.error ?? 'unknown error'}`,
      );
      return;
    }
    const bytes =
      want === 'png'
        ? Buffer.from(result.data, 'base64')
        : new TextEncoder().encode(result.data);
    await vscode.workspace.fs.writeFile(dest, bytes);
    void vscode.window.showInformationMessage(
      `Diagram saved to ${dest.scheme === 'file' ? dest.fsPath : dest.toString()}`,
    );
  }

  /* ---------------------------------------------------------------- */
  /* Messages from the page                                           */
  /* ---------------------------------------------------------------- */

  private async onMessage(m: Record<string, unknown>): Promise<void> {
    switch (m.command) {
      case 'ready':
        // The page (re)loaded and holds no diagrams yet.
        this.sent.clear();
        this.dispatchDiagrams(this.lastDiagrams, readConfig());
        break;
      case 'setView':
        if (m.view === 'document' || m.view === 'tree') {
          this.view = m.view;
          await this.render();
        }
        break;
      case 'revealLine': {
        const line = toPosition(m.line);
        if (line !== undefined) {
          await this.showSource(line, toPosition(m.col) ?? 1);
        }
        break;
      }
      case 'openLink': {
        const href = String(m.href);
        if (isAllowedUrl(href, LINK_PROTOCOLS)) {
          await vscode.env.openExternal(vscode.Uri.parse(href));
        } else {
          void vscode.window.showWarningMessage(
            `YAML Preview: not opening "${href.slice(0, 80)}": only http(s), mailto and tel links are allowed.`,
          );
        }
        break;
      }
      case 'copyDiagramSource': {
        const d = this.store.get(String(m.hash));
        if (d) {
          await vscode.env.clipboard.writeText(d.source);
          vscode.window.setStatusBarMessage(
            'YAML Preview: PlantUML source copied',
            2000,
          );
        }
        break;
      }
      case 'saveDiagram':
        await this.saveDiagram(String(m.hash));
        break;
    }
  }

  /** Select a source position in the editor (opening it if necessary). */
  private async showSource(line: number, col: number): Promise<void> {
    if (!this.uri) {
      return;
    }
    const doc = await vscode.workspace.openTextDocument(this.uri);
    const editor = await vscode.window.showTextDocument(doc, {
      viewColumn:
        this.panel?.viewColumn === vscode.ViewColumn.One
          ? vscode.ViewColumn.Two
          : vscode.ViewColumn.One,
      preserveFocus: false,
    });
    const pos = new vscode.Position(
      Math.min(line - 1, Math.max(0, doc.lineCount - 1)),
      Math.max(0, col - 1),
    );
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(
      new vscode.Range(pos, pos),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport,
    );
  }
}
