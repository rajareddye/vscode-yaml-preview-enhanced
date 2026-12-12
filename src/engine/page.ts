import { esc } from './html';
import type { RenderMeta } from './render';
import { BASE_CSS } from './styles';
import type { ViewName } from './types';

/** Settings the client script reads from `<script id="yp-config">`. */
export interface ClientConfig {
  /** True inside the VS Code webview (messages go to the extension host). */
  host: boolean;
  view: ViewName;
  /** hash → inner HTML of a finished diagram (standalone export). */
  diagrams: Record<string, string>;
}

export interface PageOptions {
  title: string;
  content: string;
  meta: RenderMeta;
  view: ViewName;
  client: ClientConfig;
  /** Content-Security-Policy parameters (webview only). */
  csp?: { nonce: string; cspSource: string; remoteImages: boolean };
  /** `<script src>` (webview) … */
  scriptSrc?: string;
  /** … or the script's text, inlined (standalone export). */
  inlineScript?: string;
}

/** JSON that is safe inside a `<script>` element. */
export function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function statusHtml(meta: RenderMeta): string {
  const parts: string[] = [];
  if (meta.docCount > 1) {
    parts.push(`<span>${meta.docCount} documents</span>`);
  }
  parts.push(`<span>${meta.nodeCount.toLocaleString('en-US')} nodes</span>`);
  if (meta.errorCount > 0) {
    parts.push(
      `<span class="bad" data-act="issues" title="Jump to the problems">${meta.errorCount} error${meta.errorCount === 1 ? '' : 's'}</span>`,
    );
  }
  if (meta.warningCount > 0) {
    parts.push(
      `<span class="warn" data-act="issues">${meta.warningCount} warning${meta.warningCount === 1 ? '' : 's'}</span>`,
    );
  }
  return parts.join('');
}

function toolbar(o: PageOptions): string {
  const tab = (v: ViewName, label: string, tip: string) =>
    `<button role="tab" data-view="${v}" title="${esc(tip)}" aria-selected="${v === o.view}">${label}</button>`;
  return `<header class="toolbar" id="toolbar">
<div class="group" role="tablist" aria-label="View">${tab('document', 'Document', 'Read the file as a document: headings, Markdown text, images and diagrams')}${tab('tree', 'Tree', 'Collapsible tree of every key and value')}</div>
<div class="group" id="doctabs" role="tablist" aria-label="Documents"></div>
<div class="group">
<button data-act="expand" title="Expand all (E)">Expand</button>
<button data-act="collapse" title="Collapse all (C)">Collapse</button>
</div>
<div class="group">
<input id="search" type="search" placeholder="Search ( / )" aria-label="Search">
<span id="matchcount" aria-live="polite"></span>
<button data-act="prev" title="Previous match (Shift+Enter)">↑</button><button data-act="next" title="Next match (Enter)">↓</button>
</div>
<div class="status" id="status">${statusHtml(o.meta)}</div>
</header>`;
}

/** Complete HTML page for the live preview or a standalone export. */
export function buildPage(o: PageOptions): string {
  const nonce = o.csp ? ` nonce="${esc(o.csp.nonce)}"` : '';
  const csp = o.csp
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${o.csp.cspSource} data:${o.csp.remoteImages ? ' https:' : ''}; style-src 'nonce-${o.csp.nonce}'; script-src 'nonce-${o.csp.nonce}';">`
    : '';
  const script = o.scriptSrc
    ? `<script${nonce} src="${esc(o.scriptSrc)}"></script>`
    : o.inlineScript
      ? `<script${nonce}>${o.inlineScript.replace(/<\/script/gi, '<\\/script')}</script>`
      : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${csp}
<title>${esc(o.title)}</title>
<style${nonce}>${BASE_CSS}</style>
</head>
<body data-view="${o.view}" class="${o.client.host ? 'host' : ''}">
${toolbar(o)}
<main id="content">${o.content}</main>
<script type="application/json" id="yp-config">${safeJson(o.client)}</script>
${script}
</body>
</html>`;
}
