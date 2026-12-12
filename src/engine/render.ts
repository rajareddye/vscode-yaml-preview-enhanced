import { esc } from './html';
import {
  ImageContext,
  ImageValue,
  classifyImageValue,
  imageSrc,
  imgHtml,
  markdownImage,
} from './images';
import { renderMarkdown } from './markdown';
import {
  diagramPlaceholderHtml,
  ensureStart,
  hashString,
  splitPlantUml,
} from './plantuml';
import { linkify } from './text';
import {
  Issue,
  LINK_PROTOCOLS,
  ParsedYaml,
  RenderOptions,
  ViewName,
  YDoc,
  YNode,
} from './types';

export interface RenderMeta {
  docCount: number;
  errorCount: number;
  warningCount: number;
  nodeCount: number;
  lineCount: number;
  docLabels: string[];
}

export interface RenderResult {
  /** Inner HTML of the main content area (one `<section class="doc">` each). */
  content: string;
  meta: RenderMeta;
  /**
   * Every PlantUML diagram referenced by `content`, as placeholders carrying
   * `data-uml="<hash>"`. The host renders them and streams the results in.
   */
  diagrams: DiagramRef[];
}

export interface DiagramRef {
  hash: string;
  /** Complete `@start… @end…` source. */
  source: string;
}

interface RCtx {
  opts: RenderOptions;
  doc: number;
  /** Element-id prefix, so the tree and document views never share ids. */
  idPrefix: 'n' | 'd';
  diagrams: Map<string, string>;
}

/** Hard cap so a pathological file cannot spawn thousands of JVMs. */
const MAX_DIAGRAMS = 100;
const MAX_TABLE_COLUMNS = 24;

/** Build the preview HTML for every document of a parsed stream. */
export function renderPreview(
  parsed: ParsedYaml,
  options: RenderOptions,
): RenderResult {
  const sections: string[] = [];
  const diagrams = new Map<string, string>();
  let nodeCount = 0;

  parsed.docs.forEach((doc, i) => {
    nodeCount += doc.nodeCount;
    const base = { opts: options, doc: i, diagrams };
    sections.push(
      renderDoc(
        doc,
        parsed,
        { ...base, idPrefix: 'n' },
        { ...base, idPrefix: 'd' },
      ),
    );
  });

  if (parsed.docs.length === 0) {
    sections.push(
      '<section class="doc empty-doc"><div class="empty">This file contains no YAML documents.</div></section>',
    );
  }

  return {
    content: sections.join('\n'),
    meta: {
      docCount: parsed.docs.length,
      errorCount: parsed.errorCount,
      warningCount: parsed.warningCount,
      nodeCount,
      lineCount: parsed.lineCount,
      docLabels: parsed.docs.map((d) => d.label),
    },
    diagrams: [...diagrams].map(([hash, source]) => ({ hash, source })),
  };
}

/* ------------------------------------------------------------------ */
/* Documents                                                           */
/* ------------------------------------------------------------------ */

function isEmptyRoot(root: YNode | null): boolean {
  return (
    root === null ||
    (root.type === 'scalar' &&
      root.scalar?.kind === 'null' &&
      root.scalar.text === '' &&
      !root.tag &&
      !root.anchor)
  );
}

function renderDoc(
  doc: YDoc,
  parsed: ParsedYaml,
  ctx: RCtx,
  docCtx: RCtx,
): string {
  const parts: string[] = [];

  const chips = [
    `<span class="chip stat">${doc.nodeCount} node${doc.nodeCount === 1 ? '' : 's'}</span>`,
    `<span class="chip stat">line${doc.endLine > doc.startLine ? 's' : ''} ${doc.startLine}${doc.endLine > doc.startLine ? '–' + doc.endLine : ''}</span>`,
    ...doc.directives.map(
      (d) => `<span class="chip directive">${esc(d)}</span>`,
    ),
  ];
  // "Document 1" says nothing for a single-document file; keep real labels.
  const showTitle = parsed.docs.length > 1 || !/^Document \d+$/.test(doc.label);
  parts.push(
    `<header class="doc-head">${showTitle ? `<h2 class="doc-title">${esc(doc.label)}</h2>` : ''}${chips.join('')}</header>`,
  );

  const issues = [...doc.errors, ...doc.warnings];
  if (issues.length > 0) {
    parts.push(renderIssues(issues));
  }

  const want = (v: ViewName) => !ctx.opts.views || ctx.opts.views.includes(v);
  if (want('document')) {
    parts.push(
      `<div class="view view-document">${renderDocView(doc, docCtx)}</div>`,
    );
  }
  if (want('tree')) {
    parts.push(`<div class="view view-tree">${renderTree(doc, ctx)}</div>`);
  }

  return `<section class="doc" id="doc-${doc.index}" data-doc="${doc.index}" data-label="${esc(doc.label)}"${doc.index > 0 ? ' hidden' : ''}>${parts.join('')}</section>`;
}

function renderIssues(issues: Issue[]): string {
  const rank = { error: 0, warning: 1 } as const;
  const sorted = issues
    .slice()
    .sort((a, b) => rank[a.severity] - rank[b.severity] || a.line - b.line)
    .slice(0, 100);
  const items = sorted.map(
    (i) =>
      `<li class="issue sev-${i.severity}" data-line="${i.line}" data-col="${i.col}">` +
      `<span class="loc">${i.line}:${i.col}</span>` +
      `<span class="msg">${esc(i.message)}</span>` +
      `<span class="src">${i.code ? esc(i.code) : ''}</span></li>`,
  );
  const more =
    issues.length > sorted.length
      ? `<li class="issue more">… and ${issues.length - sorted.length} more</li>`
      : '';
  return `<details class="issues" open><summary>${issues.length} problem${issues.length === 1 ? '' : 's'}</summary><ul>${items.join('')}${more}</ul></details>`;
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const lower = (s: string) => s.toLowerCase();
const inList = (list: string[], key: string) =>
  list.some((k) => lower(k) === lower(key));
const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function nodeId(ctx: RCtx, n: YNode): string {
  return `${ctx.idPrefix}-${ctx.doc}-${n.nid}`;
}

const START_ANYWHERE = /^[ \t]*@start[a-z]+\b/im;

function isPlantumlKey(n: YNode, ctx: RCtx): boolean {
  return !!n.key && inList(ctx.opts.plantumlKeys, n.key.text);
}

/** Register a diagram and return the placeholder the host will fill in. */
function diagramPlaceholder(ctx: RCtx, source: string): string {
  const src = ensureStart(source);
  const hash = hashString(src);
  if (!ctx.diagrams.has(hash) && ctx.diagrams.size >= MAX_DIAGRAMS) {
    return `<div class="uml-note sev-warning">Diagram limit (${MAX_DIAGRAMS}) reached; further diagrams are not rendered.</div>`;
  }
  ctx.diagrams.set(hash, src);
  return diagramPlaceholderHtml(hash);
}

function imageCtx(ctx: RCtx): ImageContext {
  return {
    allowRemoteImages: ctx.opts.allowRemoteImages,
    resolveImage: ctx.opts.resolveImage,
  };
}

/** The image a string value shows, if it is one that may load. */
function imageOf(
  n: YNode,
  ctx: RCtx,
): { img: ImageValue; src: string } | undefined {
  if (n.type !== 'scalar' || n.scalar?.kind !== 'string') {
    return undefined;
  }
  const img = classifyImageValue(n.scalar.text);
  const src = img ? imageSrc(img, imageCtx(ctx)) : undefined;
  return img && src ? { img, src } : undefined;
}

function markdownHtml(text: string, ctx: RCtx): string {
  const ic = imageCtx(ctx);
  return renderMarkdown(
    text,
    {
      breaks: false,
      typographer: false,
      linkify: true,
      protocols: LINK_PROTOCOLS,
    },
    {
      image: (src, alt) => markdownImage(src, alt, ic),
      ...(ctx.opts.plantumlEnabled
        ? { diagram: (src: string) => diagramPlaceholder(ctx, src) }
        : {}),
    },
  );
}

/* ------------------------------------------------------------------ */
/* Tree view                                                           */
/* ------------------------------------------------------------------ */

function renderTree(doc: YDoc, ctx: RCtx): string {
  if (isEmptyRoot(doc.root)) {
    return '<div class="empty">Empty document</div>';
  }
  const lead = doc.commentBefore
    ? `<pre class="doc-comment">${esc(doc.commentBefore)}</pre>`
    : '';
  return `${lead}<ul class="tree">${renderNode(doc.root as YNode, 0, ctx)}</ul>`;
}

function renderNode(n: YNode, depth: number, ctx: RCtx): string {
  const container =
    (n.type === 'map' || n.type === 'seq') && !!n.children?.length;
  const cls = ['node', `n-${n.type}`, n.alias?.unresolved ? 'bad-alias' : '']
    .filter(Boolean)
    .join(' ');
  const attrs = `id="${nodeId(ctx, n)}" data-line="${n.line}" data-ptr="${esc(n.ptr)}"`;

  if (!container) {
    const v = valueHtml(n, ctx);
    return (
      `<li class="${cls}" ${attrs}><div class="row">${rowHtml(n, v.inline)}</div>` +
      (v.block ?? '') +
      '</li>'
    );
  }

  const cols = n.type === 'seq' ? tableColumns(n) : null;
  const open = depth < ctx.opts.expandDepth ? ' open' : '';
  const body = cols
    ? renderTable(n, cols, ctx)
    : `<ul class="children">${n
        .children!.map((c) => commentBefore(c) + renderNode(c, depth + 1, ctx))
        .join('')}</ul>`;
  return (
    `<li class="${cls}${cols ? ' as-table' : ''}" ${attrs}>` +
    `<details${open}><summary class="row">${rowHtml(n, containerMeta(n, !!cols))}</summary>${body}</details></li>`
  );
}

function commentBefore(n: YNode): string {
  if (!n.commentBefore) {
    return '';
  }
  return `<li class="cmt-line" data-line="${Math.max(1, n.line - n.commentBefore.split('\n').length)}">${esc(
    n.commentBefore,
  )
    .split('\n')
    .map((l) => `<span class="cmt">#${l.startsWith(' ') ? '' : ' '}${l}</span>`)
    .join('<br>')}</li>`;
}

function containerMeta(n: YNode, asTable: boolean): string {
  const count = n.children?.length ?? 0;
  if (n.type === 'map') {
    return `<span class="glyph">{ }</span><span class="meta">${count} key${count === 1 ? '' : 's'}</span>`;
  }
  return `<span class="glyph">[ ]</span><span class="meta">${count} item${count === 1 ? '' : 's'}${asTable ? ' · table' : ''}</span>`;
}

function labelHtml(n: YNode): string {
  if (n.key) {
    const k = n.key;
    const cls = k.isMerge ? 'key merge' : `key k-${k.kind}`;
    const extra =
      (k.anchor
        ? `<span class="chip anchor">&amp;${esc(k.anchor)}</span>`
        : '') + (k.tag ? `<span class="chip tag">${esc(k.tag)}</span>` : '');
    return `<span class="label"><span class="${cls}">${esc(k.text)}</span>${extra}<span class="colon">:</span></span>`;
  }
  if (n.index !== undefined) {
    return `<span class="label"><span class="idx">${n.index}</span></span>`;
  }
  return '<span class="label"><span class="idx root">root</span></span>';
}

function chipsHtml(n: YNode): string {
  let out = '';
  if (n.anchor) {
    out += `<span class="chip anchor">&amp;${esc(n.anchor)}</span>`;
  }
  if (n.tag) {
    out += `<span class="chip tag">${esc(n.tag)}</span>`;
  }
  return out;
}

function rowHtml(n: YNode, value: string): string {
  let out = `<span class="ln" data-line="${n.line}" title="Show line ${n.line} in the editor">${n.line}</span>`;
  out += labelHtml(n) + chipsHtml(n) + value;
  if (n.comment) {
    out += `<span class="cmt trailing">#${n.comment.startsWith(' ') ? '' : ' '}${esc(n.comment.replace(/\n/g, ' '))}</span>`;
  }
  return out;
}

interface ValueHtml {
  inline: string;
  block?: string;
}

function valueHtml(n: YNode, ctx: RCtx): ValueHtml {
  if (n.type === 'alias') {
    const a = n.alias!;
    if (a.unresolved || a.targetNid === undefined) {
      return {
        inline: `<span class="chip alias bad" title="No matching anchor">*${esc(a.name)}</span>`,
      };
    }
    return {
      inline: `<a class="chip alias" href="#n-${ctx.doc}-${a.targetNid}" data-target="n-${ctx.doc}-${a.targetNid}" title="Jump to &amp;${esc(a.name)}">*${esc(a.name)}</a>`,
    };
  }
  if (n.type === 'map') {
    return { inline: '<span class="val empty">{}</span>' };
  }
  if (n.type === 'seq') {
    return { inline: '<span class="val empty">[]</span>' };
  }
  return scalarHtml(n, ctx);
}

function scalarHtml(n: YNode, ctx: RCtx): ValueHtml {
  const s = n.scalar!;
  switch (s.kind) {
    case 'null':
      return {
        inline: `<span class="val null"${s.text === '' ? ' title="empty value"' : ''}>${esc(s.text || 'null')}</span>`,
      };
    case 'bool':
    case 'int':
    case 'float':
    case 'timestamp':
    case 'binary':
    case 'merge':
      return { inline: `<span class="val ${s.kind}">${esc(s.text)}</span>` };
    default:
      break;
  }

  // Inline images: a data URI or <svg> markup is shown as a thumbnail instead
  // of a wall of text; a path/URL keeps its text and gets a thumbnail.
  const image = imageOf(n, ctx);
  if (image?.img.kind === 'uri') {
    return {
      inline: `<span class="chip">image</span>${imgHtml(image.src, n.key?.text ?? 'image', true)}`,
    };
  }

  if (
    s.multiline ||
    (ctx.opts.plantumlEnabled && isPlantumlKey(n, ctx) && s.text.trim() !== '')
  ) {
    const marker =
      s.style === 'literal' ? '|' : s.style === 'folded' ? '>' : '';
    const markerHtml = marker
      ? `<span class="chip blockstyle" title="${s.style} block scalar">${marker}</span>`
      : '';
    return {
      inline: markerHtml,
      block: `<div class="block">${multilineBody(n, ctx)}</div>`,
    };
  }

  const q = s.style === 'double' ? '"' : s.style === 'single' ? "'" : '';
  const thumb = image ? imgHtml(image.src, s.text, true) : '';
  return {
    inline: `<span class="val str">${q}${linkify(s.text, LINK_PROTOCOLS)}${q}</span>${thumb}`,
  };
}

function preBlock(text: string): string {
  return `<pre class="val str ml">${linkify(text.replace(/\n$/, ''), LINK_PROTOCOLS)}</pre>`;
}

/** Body of a multi-line string in the tree: text blocks plus diagrams. */
function multilineBody(n: YNode, ctx: RCtx): string {
  const text = n.scalar!.text;
  const uml = ctx.opts.plantumlEnabled;
  // `plantuml: |` whose value is only the diagram body, no @startuml.
  if (uml && isPlantumlKey(n, ctx) && !START_ANYWHERE.test(text)) {
    return diagramPlaceholder(ctx, text);
  }
  if (uml) {
    const segs = splitPlantUml(text);
    if (segs.some((sg) => sg.type === 'uml')) {
      return segs
        .map((sg) =>
          sg.type === 'uml'
            ? diagramPlaceholder(ctx, sg.source)
            : sg.text.trim() === ''
              ? ''
              : preBlock(sg.text),
        )
        .join('');
    }
  }
  return preBlock(text);
}

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

/**
 * A sequence renders as a table when it is a list of ≥2 similar flat records.
 * Returns the column keys, or `null` when a table would not read well.
 */
function tableColumns(seq: YNode): string[] | null {
  const rows = seq.children ?? [];
  if (rows.length < 2) {
    return null;
  }
  const cols: string[] = [];
  const seen = new Set<string>();
  let cells = 0;
  for (const row of rows) {
    if (row.type !== 'map' || !row.children?.length) {
      return null;
    }
    const rowKeys = new Set<string>();
    for (const c of row.children) {
      const k = c.key!;
      if (k.kind === 'complex' || k.isMerge || rowKeys.has(k.text)) {
        return null;
      }
      if (c.children?.length || c.scalar?.multiline) {
        return null;
      }
      rowKeys.add(k.text);
      if (!seen.has(k.text)) {
        seen.add(k.text);
        cols.push(k.text);
      }
    }
    if (cols.length > MAX_TABLE_COLUMNS) {
      return null;
    }
    cells += rowKeys.size;
  }
  return cells / (rows.length * cols.length) < 0.5 ? null : cols;
}

function renderTable(seq: YNode, cols: string[], ctx: RCtx): string {
  const head = cols.map((c) => `<th>${esc(c)}</th>`).join('');
  const body = (seq.children ?? [])
    .map((row) => {
      const byKey = new Map(row.children!.map((c) => [c.key!.text, c]));
      const cells = cols
        .map((c) => {
          const cell = byKey.get(c);
          if (!cell) {
            return '<td class="absent"></td>';
          }
          return `<td class="cell" data-ptr="${esc(cell.ptr)}" data-line="${cell.line}">${valueHtml(cell, ctx).inline}</td>`;
        })
        .join('');
      const idx = `<td class="idx">${row.index}${row.anchor ? `<span class="chip anchor">&amp;${esc(row.anchor)}</span>` : ''}</td>`;
      return `<tr id="${nodeId(ctx, row)}" data-line="${row.line}" data-ptr="${esc(row.ptr)}">${idx}${cells}</tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table class="grid"><thead><tr><th class="idx">#</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/* ------------------------------------------------------------------ */
/* Document view                                                       */
/* ------------------------------------------------------------------ */
/*
 * Reads a YAML file as a *document* instead of a data tree:
 *
 *   id / title / name ...        → the block's heading
 *   metadata / meta / ...        → collapsed "<Kind> metadata" disclosure
 *   text / description / ...     → Markdown prose (inline code, lists, links,
 *                                  images, ```plantuml fences, @startuml blocks)
 *   image values                 → shown inline (png, svg, data URIs, <svg>)
 *   everything else              → "key  value" lines, sub-headings, tables
 *
 * Which keys play which role is configurable (documentTitleKeys, …).
 */

function renderDocView(doc: YDoc, ctx: RCtx): string {
  if (isEmptyRoot(doc.root)) {
    return '<div class="empty">Empty document</div>';
  }
  return `<article class="docview">${docBlock(doc.root as YNode, 2, ctx)}</article>`;
}

function blkAttrs(n: YNode, ctx: RCtx): string {
  return `id="${nodeId(ctx, n)}" data-line="${n.line}" data-ptr="${esc(n.ptr)}"`;
}

function pickTitle(kids: YNode[], ctx: RCtx): YNode | undefined {
  for (const k of ctx.opts.documentTitleKeys) {
    const hit = kids.find(
      (c) =>
        c.key &&
        lower(c.key.text) === lower(k) &&
        c.type === 'scalar' &&
        c.scalar?.kind !== 'null' &&
        !c.scalar?.multiline,
    );
    if (hit) {
      return hit;
    }
  }
  return undefined;
}

function docBlock(n: YNode, level: number, ctx: RCtx): string {
  switch (n.type) {
    case 'map':
      return docMap(n, level, ctx);
    case 'seq':
      return docSeq(n, level, ctx);
    default:
      if (imageOf(n, ctx)) {
        return docImage(n, ctx);
      }
      return n.scalar?.kind === 'string' && n.scalar.text.trim() !== ''
        ? docText(n, ctx)
        : docField(n, ctx);
  }
}

/** `key  value` line for short scalars, aliases and empty containers. */
function docField(n: YNode, ctx: RCtx): string {
  const v = valueHtml(n, ctx);
  const label = n.key
    ? `<span class="fk">${esc(n.key.text)}</span>`
    : n.index !== undefined
      ? `<span class="fk idx">${n.index}</span>`
      : '';
  return `<div class="blk fld" ${blkAttrs(n, ctx)}>${label}<span class="fv">${v.inline}</span>${v.block ?? ''}</div>`;
}

/** A string that is an image (path, data URI or inline <svg>), shown in full. */
function docImage(n: YNode, ctx: RCtx, caption?: string): string {
  const image = imageOf(n, ctx)!;
  const cap = caption ? `<figcaption>${esc(caption)}</figcaption>` : '';
  return `<figure class="blk img" ${blkAttrs(n, ctx)}>${imgHtml(image.src, caption ?? n.key?.text ?? 'image', false)}${cap}</figure>`;
}

/** A string rendered as Markdown prose; PlantUML inside becomes diagrams. */
function docText(n: YNode, ctx: RCtx, caption?: string): string {
  const text = n.scalar!.text;
  const cap = caption ? `<div class="fk cap">${esc(caption)}</div>` : '';
  if (
    ctx.opts.plantumlEnabled &&
    isPlantumlKey(n, ctx) &&
    !START_ANYWHERE.test(text)
  ) {
    return `<div class="blk text diagram-only" ${blkAttrs(n, ctx)}>${cap}${diagramPlaceholder(ctx, text)}</div>`;
  }
  return `<div class="blk text md" ${blkAttrs(n, ctx)}>${cap}${markdownHtml(text, ctx)}</div>`;
}

function docHeading(title: YNode, level: number, ctx: RCtx): string {
  const lvl = Math.min(Math.max(level, 2), 6);
  const anchor = title.anchor
    ? `<span class="chip anchor">&amp;${esc(title.anchor)}</span>`
    : '';
  return `<h${lvl} class="dh" ${blkAttrs(title, ctx)}>${esc(title.scalar?.text ?? '')}${anchor}</h${lvl}>`;
}

function keyHeading(n: YNode, level: number): string {
  const lvl = Math.min(Math.max(level, 2), 6);
  const text = n.key
    ? n.key.text
    : n.index !== undefined
      ? `#${n.index + 1}`
      : '';
  return `<h${lvl} class="dh key">${esc(text)}</h${lvl}>`;
}

function metaDetails(m: YNode, kind: string, ctx: RCtx): string {
  const key = m.key?.text ?? 'metadata';
  const label = kind ? `${capitalize(kind)} ${lower(key)}` : capitalize(key);
  const rows = (m.children ?? [])
    .map((c) => commentBefore(c) + renderNode(c, 1, ctx))
    .join('');
  return `<details class="meta-details" ${blkAttrs(m, ctx)}><summary>${esc(label)}</summary><ul class="tree">${rows}</ul></details>`;
}

/**
 * `wrap=false` returns just the children: the caller already emitted a
 * wrapper carrying this node's id, and ids must stay unique.
 */
function docMap(n: YNode, level: number, ctx: RCtx, wrap = true): string {
  const kids = n.children ?? [];
  if (kids.length === 0) {
    return docField(n, ctx);
  }
  const o = ctx.opts;
  const title = pickTitle(kids, ctx);
  const metas = kids.filter(
    (c) =>
      c !== title &&
      !!c.key &&
      inList(o.documentMetadataKeys, c.key.text) &&
      (c.type === 'map' || c.type === 'seq') &&
      !!c.children?.length,
  );
  // "type: requirement" names the metadata section ("Requirement metadata").
  const kindNode = kids.find(
    (c) =>
      !!c.key &&
      (lower(c.key.text) === 'type' || lower(c.key.text) === 'kind') &&
      c.scalar?.kind === 'string' &&
      !c.scalar.multiline,
  );
  const kind = metas.length > 0 && kindNode ? kindNode.scalar!.text : '';
  const parts: string[] = [];
  if (title) {
    parts.push(docHeading(title, level, ctx));
  }
  for (const m of metas) {
    parts.push(metaDetails(m, kind, ctx));
  }
  for (const c of kids) {
    if (c === title || metas.includes(c) || (kind && c === kindNode)) {
      continue;
    }
    parts.push(docChild(c, level + 1, ctx));
  }
  return wrap
    ? `<section class="blk sec" ${blkAttrs(n, ctx)}>${parts.join('')}</section>`
    : parts.join('');
}

/** A value of a mapping: prose, an image, a field line, or a titled sub-section. */
function docChild(c: YNode, level: number, ctx: RCtx): string {
  if (c.type === 'scalar' && c.scalar?.kind === 'string') {
    if (imageOf(c, ctx)) {
      return docImage(c, ctx, c.key?.text);
    }
    const text = c.scalar.text;
    const body = !!c.key && inList(ctx.opts.documentTextKeys, c.key.text);
    const diagram = ctx.opts.plantumlEnabled && isPlantumlKey(c, ctx);
    if (text.trim() !== '' && (c.scalar.multiline || body || diagram)) {
      // Body-text keys read as plain prose; other keys keep their label.
      return docText(c, ctx, body || diagram ? undefined : c.key?.text);
    }
  }
  if ((c.type === 'map' || c.type === 'seq') && c.children?.length) {
    if (c.type === 'map' && pickTitle(c.children, ctx)) {
      return docMap(c, level, ctx); // its own title is the heading
    }
    if (c.key && inList(ctx.opts.documentFlattenKeys, c.key.text)) {
      // A pure container (`content:`, `items:` …): show what is inside, at the
      // same level, without a heading for the key itself.
      return `<section class="blk sec" ${blkAttrs(c, ctx)}>${
        c.type === 'map'
          ? docMap(c, level, ctx, false)
          : docSeq(c, level, ctx, false)
      }</section>`;
    }
    return `<section class="blk sec" ${blkAttrs(c, ctx)}>${keyHeading(c, level)}${
      c.type === 'map'
        ? docMap(c, level + 1, ctx, false)
        : docSeq(c, level + 1, ctx, false)
    }</section>`;
  }
  return docField(c, ctx);
}

function docSeq(n: YNode, level: number, ctx: RCtx, wrap = true): string {
  const kids = n.children ?? [];
  if (kids.length === 0) {
    return docField(n, ctx);
  }
  const a = wrap ? ` ${blkAttrs(n, ctx)}` : '';
  const cols = tableColumns(n);
  if (cols) {
    return `<div class="blk tbl"${a}>${renderTable(n, cols, ctx)}</div>`;
  }
  const flat = kids.every(
    (c) =>
      (c.type === 'scalar' && !c.scalar?.multiline && !imageOf(c, ctx)) ||
      c.type === 'alias' ||
      ((c.type === 'map' || c.type === 'seq') && !c.children?.length),
  );
  if (flat) {
    const items = kids
      .map(
        (c) =>
          `<li data-line="${c.line}" data-ptr="${esc(c.ptr)}">${valueHtml(c, ctx).inline}</li>`,
      )
      .join('');
    return `<ul class="blk dl-list"${a}>${items}</ul>`;
  }
  return `<div class="blk items"${a}>${kids
    .map((c) => docItem(c, level, ctx))
    .join('<hr class="sep">')}</div>`;
}

function docItem(c: YNode, level: number, ctx: RCtx): string {
  if (c.type === 'map' && c.children?.length) {
    // Untitled records get a small "#n" caption so items stay distinguishable.
    const cap = pickTitle(c.children, ctx)
      ? ''
      : `<div class="item-no">#${(c.index ?? 0) + 1}</div>`;
    return cap + docMap(c, level, ctx);
  }
  return docBlock(c, level, ctx);
}
