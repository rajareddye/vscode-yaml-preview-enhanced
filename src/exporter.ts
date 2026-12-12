import * as vscode from 'vscode';
import {
  buildPage,
  diagramInnerHtml,
  esc,
  exportJson,
  exportMarkdown,
} from './engine';
import { toPlantUmlSettings } from './config';
import type { YamlPreview } from './preview';

export type ExportKind = 'html' | 'markdown' | 'json';

const dirOf = (u: vscode.Uri) =>
  u.with({ path: u.path.replace(/\/[^/]*$/, '') || '/' });
const baseName = (u: vscode.Uri) => u.path.split('/').pop() || 'document';
const stem = (u: vscode.Uri) =>
  baseName(u).replace(/\.[^.]*$/, '') || 'document';

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
};
const MAX_INLINE_IMAGE = 2 * 1024 * 1024;

export const EXPORT_CHOICES: Array<{
  label: string;
  kind: ExportKind;
  description: string;
}> = [
  {
    label: 'HTML',
    kind: 'html',
    description: 'One self-contained page: diagrams and images embedded',
  },
  {
    label: 'Markdown',
    kind: 'markdown',
    description: 'Headings, lists and tables; diagrams as ```plantuml',
  },
  {
    label: 'JSON',
    kind: 'json',
    description: 'Anchors and merge keys resolved',
  },
];

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Replace `yp-img:<path>` markers with data URIs read from disk. */
async function inlineImages(
  html: string,
  docUri: vscode.Uri,
  raws: Set<string>,
): Promise<string> {
  let out = html;
  for (const raw of raws) {
    let replacement = '';
    try {
      const uri = vscode.Uri.joinPath(dirOf(docUri), raw);
      const ext = raw.split('.').pop()?.toLowerCase().split(/[?#]/)[0] ?? '';
      const st = await vscode.workspace.fs.stat(uri);
      if (MIME[ext] && st.size <= MAX_INLINE_IMAGE) {
        const bytes = await vscode.workspace.fs.readFile(uri);
        replacement = `data:${MIME[ext]};base64,${bytesToBase64(bytes)}`;
      }
    } catch {
      /* unreadable: the image is left empty */
    }
    out = out.split(`yp-img:${esc(raw)}`).join(replacement);
  }
  return out;
}

/** A complete, self-contained page: both views, diagrams and images embedded. */
export async function buildStandaloneHtml(
  ctx: vscode.ExtensionContext,
  preview: YamlPreview,
  uri: vscode.Uri,
): Promise<string> {
  const raws = new Set<string>();
  const c = await preview.compute(uri, {
    resolveImage: (raw) => {
      raws.add(raw);
      return `yp-img:${raw}`;
    },
  });
  const diagrams: Record<string, string> = {};
  if (c.cfg.plantumlEnabled) {
    const settings = toPlantUmlSettings(c.cfg);
    await Promise.all(
      c.render.diagrams.map(async (d) => {
        diagrams[d.hash] = diagramInnerHtml(
          await preview.runner.render(d.source, settings),
          d.source,
        );
      }),
    );
  }
  const script = new TextDecoder().decode(
    await vscode.workspace.fs.readFile(
      vscode.Uri.joinPath(ctx.extensionUri, 'out', 'webview', 'preview.js'),
    ),
  );
  const view = c.cfg.defaultView;
  const html = buildPage({
    title: baseName(uri),
    content: c.render.content,
    meta: c.render.meta,
    view,
    client: { host: false, view, diagrams },
    inlineScript: script,
  });
  return inlineImages(html, uri, raws);
}

export async function runExport(
  ctx: vscode.ExtensionContext,
  preview: YamlPreview,
  kind: ExportKind,
): Promise<void> {
  const uri = preview.currentUri();
  if (!uri) {
    void vscode.window.showWarningMessage(
      'YAML Preview: open a YAML file first.',
    );
    return;
  }
  const ext = kind === 'markdown' ? 'md' : kind;
  const dest = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.joinPath(dirOf(uri), `${stem(uri)}.${ext}`),
    filters: { [kind.toUpperCase()]: [ext] },
    saveLabel: 'Export',
  });
  if (!dest) {
    return;
  }
  let text: string;
  if (kind === 'html') {
    text = await buildStandaloneHtml(ctx, preview, uri);
  } else {
    const { parsed } = await preview.compute(uri);
    text =
      kind === 'json'
        ? exportJson(parsed)
        : exportMarkdown(parsed, baseName(uri));
  }
  await vscode.workspace.fs.writeFile(dest, new TextEncoder().encode(text));
  const open = 'Open';
  const choice = await vscode.window.showInformationMessage(
    `Exported to ${dest.scheme === 'file' ? dest.fsPath : dest.toString()}`,
    open,
  );
  if (choice === open) {
    await vscode.commands.executeCommand('vscode.open', dest);
  }
}
