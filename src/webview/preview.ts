/**
 * Client script for the preview webview and for standalone HTML exports.
 *
 * The same code runs in both places. Inside VS Code it talks to the extension
 * host through `acquireVsCodeApi()`. In an exported file there is no host, so
 * the actions that need one (show line in editor, save diagram) do nothing.
 */

type View = 'document' | 'tree';

interface Cfg {
  host: boolean;
  view: View;
  /** hash → inner HTML of a finished diagram (standalone export). */
  diagrams: Record<string, string>;
}

interface VsApi {
  postMessage(message: unknown): void;
}
declare function acquireVsCodeApi(): VsApi;

const cfg: Cfg = JSON.parse(
  document.getElementById('yp-config')?.textContent || '{}',
);
const api: VsApi | undefined =
  typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : undefined;

const $ = <T extends HTMLElement = HTMLElement>(
  sel: string,
  root: ParentNode = document,
): T | null => root.querySelector<T>(sel);
const $$ = <T extends HTMLElement = HTMLElement>(
  sel: string,
  root: ParentNode = document,
): T[] => Array.from(root.querySelectorAll<T>(sel));

const main = $('#content') as HTMLElement;
const searchInput = $('#search') as HTMLInputElement;
const matchCount = $('#matchcount') as HTMLElement;

const state = {
  view: (document.body.dataset.view as View) || cfg.view || 'document',
  doc: 0,
  /** Expand/collapse choices the user made, kept across live updates. */
  userOpen: new Map<string, boolean>(),
  diagrams: new Map<string, string>(Object.entries(cfg.diagrams ?? {})),
  query: '',
  hits: [] as HTMLElement[],
  cur: -1,
  pendingNav: undefined as string | undefined,
};

const post = (message: Record<string, unknown>) => api?.postMessage(message);

/* ------------------------------------------------------------------ */
/* Views & documents                                                   */
/* ------------------------------------------------------------------ */

function activeDoc(): HTMLElement | null {
  return $('section.doc:not([hidden])') ?? $('section.doc');
}

function activeRoot(): HTMLElement | null {
  return $(`.view-${state.view}`, activeDoc() ?? document);
}

function markTabs() {
  for (const b of $$('button[data-view]')) {
    b.setAttribute('aria-selected', String(b.dataset.view === state.view));
  }
}

function setView(v: View) {
  state.view = v;
  document.body.dataset.view = v;
  markTabs();
  if (!$(`.view-${v}`)) {
    // The live preview renders only the active view: ask the host for this one.
    if (api) {
      document.body.classList.add('loading');
      post({ command: 'setView', view: v });
    }
    return;
  }
  afterContentChange();
}

const docs = () => $$('section.doc');

function setDoc(i: number) {
  state.doc = i;
  docs().forEach((d) => {
    d.hidden = Number(d.dataset.doc) !== i;
  });
  $$('#doctabs button').forEach((b, idx) =>
    b.setAttribute('aria-selected', String(idx === i)),
  );
  afterContentChange();
}

function buildDocTabs() {
  const el = $('#doctabs');
  if (!el) {
    return;
  }
  el.textContent = '';
  const ds = docs();
  if (ds.length < 2) {
    return;
  }
  ds.forEach((d, i) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab');
    b.textContent = d.dataset.label || `Document ${i + 1}`;
    b.title = b.textContent;
    b.setAttribute('aria-selected', String(i === state.doc));
    b.addEventListener('click', () => setDoc(i));
    el.appendChild(b);
  });
}

/* ------------------------------------------------------------------ */
/* Expand / collapse                                                   */
/* ------------------------------------------------------------------ */

function openKey(el: HTMLElement): string | undefined {
  const owner = el.closest<HTMLElement>('[data-ptr]');
  const doc = el.closest<HTMLElement>('section.doc');
  return owner && doc
    ? `${doc.dataset.doc}|${el.classList.contains('meta-details') ? 'm' : 't'}|${owner.dataset.ptr}`
    : undefined;
}

/** Set `open` without recording it as a user choice. */
function setOpen(el: HTMLDetailsElement, v: boolean) {
  if (el.open !== v) {
    el.dataset.auto = '1';
    el.open = v;
  }
}

// `toggle` does not bubble, so listen in the capture phase.
main.addEventListener(
  'toggle',
  (e) => {
    const el = e.target as HTMLElement;
    if (el.tagName !== 'DETAILS') {
      return;
    }
    if (el.dataset.auto) {
      delete el.dataset.auto;
      return;
    }
    const key = openKey(el);
    if (key) {
      state.userOpen.set(key, (el as HTMLDetailsElement).open);
    }
  },
  true,
);

function applyUserOpen() {
  for (const d of $$<HTMLDetailsElement>('details', main)) {
    const key = openKey(d);
    if (key && state.userOpen.has(key)) {
      setOpen(d, state.userOpen.get(key)!);
    }
  }
}

function depthOf(el: HTMLElement): number {
  let d = 0;
  for (
    let p = el.parentElement?.closest('details');
    p;
    p = p.parentElement?.closest('details')
  ) {
    d++;
  }
  return d;
}

function setLevel(n: number) {
  state.userOpen.clear();
  const root = activeRoot();
  for (const d of $$<HTMLDetailsElement>(
    'details:not(.issues):not(.uml-src)',
    root ?? main,
  )) {
    setOpen(d, depthOf(d) < n);
  }
}
const expandAll = () => setLevel(99);
const collapseAll = () => setLevel(state.view === 'tree' ? 1 : 0);

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

/** CSS Custom Highlight API; absent in older engines and in jsdom. */
function highlightRegistry(): Map<string, unknown> | undefined {
  return typeof CSS === 'undefined'
    ? undefined
    : (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
}

function clearHits() {
  for (const el of $$('.hit, .cur, .nomatch', main)) {
    el.classList.remove('hit', 'cur', 'nomatch');
  }
  highlightRegistry()?.delete('yp-match');
  state.hits = [];
  state.cur = -1;
}

/** Text that belongs to a unit itself, excluding nested units. */
function ownNodes(unit: HTMLElement): HTMLElement[] {
  return unit.matches('li.node')
    ? $$(':scope > .row, :scope > .block', unit)
    : [unit];
}

function ownText(unit: HTMLElement, tree: boolean): string {
  if (tree) {
    return ownNodes(unit)
      .map((n) => n.textContent ?? '')
      .join(' ');
  }
  // Document view: only leaf units own text; containers match via children.
  return unit.querySelector('[data-ptr]') ? '' : (unit.textContent ?? '');
}

function highlightRanges(roots: HTMLElement[], q: string) {
  const H = (
    window as unknown as { Highlight?: new (...r: Range[]) => unknown }
  ).Highlight;
  const registry = highlightRegistry();
  if (!H || !registry) {
    return;
  }
  const ranges: Range[] = [];
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (
      let n = walker.nextNode();
      n && ranges.length < 2000;
      n = walker.nextNode()
    ) {
      const text = (n.nodeValue ?? '').toLowerCase();
      for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + q.length);
        ranges.push(r);
      }
    }
  }
  registry.set('yp-match', new H(...ranges));
}

function runSearch() {
  const q = searchInput.value.trim().toLowerCase();
  state.query = q;
  clearHits();
  matchCount.textContent = '';
  const root = activeRoot();
  if (!root || !q) {
    return;
  }
  const tree = state.view === 'tree';
  const units = $$(tree ? 'li.node, tr[data-ptr]' : '[data-ptr]', root);
  const keep = new Set<HTMLElement>();
  const hits: HTMLElement[] = [];
  for (const u of units) {
    if (ownText(u, tree).toLowerCase().includes(q)) {
      hits.push(u);
      for (
        let a: HTMLElement | null = u;
        a;
        a = a.parentElement?.closest<HTMLElement>('[data-ptr]') ?? null
      ) {
        keep.add(a);
      }
    }
  }
  for (const u of units) {
    if (!keep.has(u)) {
      u.classList.add('nomatch');
    }
  }
  for (const c of $$('li.cmt-line', root)) {
    c.classList.add('nomatch');
  }
  for (const h of hits) {
    h.classList.add('hit');
    for (
      let d = h.closest('details');
      d;
      d = d.parentElement?.closest('details') ?? null
    ) {
      setOpen(d as HTMLDetailsElement, true);
    }
  }
  state.hits = hits;
  matchCount.textContent = hits.length
    ? `${hits.length} match${hits.length === 1 ? '' : 'es'}`
    : 'none';
  highlightRanges(
    hits.flatMap((h) => (tree ? ownNodes(h) : [h])),
    q,
  );
  if (hits.length) {
    stepHit(0, true);
  }
}

function stepHit(dir: number, first = false) {
  if (!state.hits.length) {
    return;
  }
  state.hits[state.cur]?.classList.remove('cur');
  state.cur = first
    ? 0
    : (state.cur + dir + state.hits.length) % state.hits.length;
  const el = state.hits[state.cur];
  el.classList.add('cur');
  el.scrollIntoView({ block: 'center' });
  matchCount.textContent = `${state.cur + 1}/${state.hits.length}`;
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

function reveal(el: HTMLElement) {
  for (
    let d = el.closest('details');
    d;
    d = d.parentElement?.closest('details') ?? null
  ) {
    setOpen(d as HTMLDetailsElement, true);
  }
  el.scrollIntoView({ block: 'center' });
  el.classList.remove('flash');
  void el.offsetWidth; // restart the animation
  el.classList.add('flash');
}

/** Jump to a tree node by element id (alias targets always live in the tree). */
function go(id: string) {
  let el = document.getElementById(id);
  if (!el) {
    state.pendingNav = id;
    setView('tree');
    return;
  }
  if (!el.offsetParent && state.view !== 'tree') {
    setView('tree');
    el = document.getElementById(id);
  }
  if (el) {
    reveal(el);
  }
}

function afterContentChange() {
  if (state.query) {
    runSearch();
  }
  if (state.pendingNav) {
    const el = document.getElementById(state.pendingNav);
    state.pendingNav = undefined;
    if (el) {
      reveal(el);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Diagrams & lightbox                                                 */
/* ------------------------------------------------------------------ */

function fillDiagrams() {
  for (const fig of $$('figure.uml.pending[data-uml]')) {
    const html = state.diagrams.get(fig.dataset.uml ?? '');
    if (html !== undefined) {
      fig.classList.remove('pending');
      fig.innerHTML = html;
    }
  }
}

function markAllPending() {
  for (const fig of $$('figure.uml[data-uml]')) {
    fig.classList.add('pending');
    fig.innerHTML = '<div class="uml-note">Rendering diagram…</div>';
  }
}

function closeLightbox() {
  $('#lightbox')?.remove();
}

function openLightbox(src: string) {
  closeLightbox();
  const box = document.createElement('div');
  box.id = 'lightbox';
  const paper = document.createElement('div');
  paper.className = 'paper';
  const img = document.createElement('img');
  img.src = src;
  paper.appendChild(img);
  box.appendChild(paper);
  box.addEventListener('click', closeLightbox);
  document.body.appendChild(box);
}

/* ------------------------------------------------------------------ */
/* Clicks & keys                                                       */
/* ------------------------------------------------------------------ */

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;

  // Note: <body> has a data-view attribute too, so match the tab buttons only.
  const view = t.closest<HTMLElement>('button[data-view]');
  if (view) {
    setView(view.dataset.view as View);
    return;
  }
  const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
  switch (act) {
    case 'expand':
      return expandAll();
    case 'collapse':
      return collapseAll();
    case 'next':
    case 'prev':
      return stepHit(act === 'next' ? 1 : -1);
    case 'issues':
      return $('details.issues', activeDoc() ?? document)?.scrollIntoView({
        block: 'start',
      });
    case 'copy-src':
    case 'save-diagram': {
      const hash = t.closest<HTMLElement>('figure.uml')?.dataset.uml;
      post({
        command: act === 'copy-src' ? 'copyDiagramSource' : 'saveDiagram',
        hash,
      });
      return;
    }
  }

  const issue = t.closest<HTMLElement>('li.issue[data-line]');
  if (issue) {
    post({
      command: 'revealLine',
      line: Number(issue.dataset.line),
      col: Number(issue.dataset.col),
    });
    return;
  }
  const ln = t.closest<HTMLElement>('.ln[data-line]');
  if (ln) {
    post({ command: 'revealLine', line: Number(ln.dataset.line) });
    return;
  }

  const a = t.closest<HTMLAnchorElement>('a');
  if (a) {
    if (a.classList.contains('alias') && a.dataset.target) {
      e.preventDefault();
      go(a.dataset.target);
      return;
    }
    const href = a.dataset.href ?? a.getAttribute('href');
    if (href) {
      e.preventDefault();
      if (href.startsWith('#')) {
        go(href.slice(1));
      } else if (api) {
        post({ command: 'openLink', href });
      } else {
        window.open(href, '_blank', 'noopener');
      }
    }
    return;
  }

  if (t instanceof HTMLImageElement && /\b(pic|uml-img)\b/.test(t.className)) {
    openLightbox(t.src);
  }
});

document.addEventListener('dblclick', (e) => {
  const t = e.target as HTMLElement;
  const el = t.closest<HTMLElement>('[data-line]');
  if (el && !t.closest('a, input, button, #toolbar, li.issue')) {
    post({ command: 'revealLine', line: Number(el.dataset.line) });
  }
});

let searchTimer: ReturnType<typeof setTimeout> | undefined;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 120);
});

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }
  if (e.key === 'Escape') {
    closeLightbox();
    if (document.activeElement === searchInput) {
      searchInput.blur();
    } else if (state.query) {
      searchInput.value = '';
      runSearch();
    }
    return;
  }
  const target = e.target as HTMLElement;
  if (target === searchInput) {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepHit(e.shiftKey ? -1 : 1);
    }
    return;
  }
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) {
    return;
  }
  switch (e.key) {
    case '/':
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      break;
    case 'e':
      expandAll();
      break;
    case 'c':
      collapseAll();
      break;
    case 'n':
      stepHit(1);
      break;
    case 'N':
      stepHit(-1);
      break;
  }
});

/* ------------------------------------------------------------------ */
/* Messages from the extension host                                    */
/* ------------------------------------------------------------------ */

interface UpdateMessage {
  command: 'update';
  content: string;
  status: string;
  view?: View;
}

function applyUpdate(m: UpdateMessage) {
  const keepY = window.scrollY;
  main.innerHTML = m.content;
  const status = $('#status');
  if (status) {
    status.innerHTML = m.status;
  }
  if (m.view) {
    state.view = m.view;
    document.body.dataset.view = m.view;
    markTabs();
  }
  buildDocTabs();
  setDoc(Math.min(state.doc, Math.max(0, docs().length - 1)));
  applyUserOpen();
  fillDiagrams();
  document.body.classList.remove('loading');
  afterContentChange();
  window.scrollTo(0, keepY);
}

window.addEventListener('message', (ev: MessageEvent) => {
  const m = ev.data as { command?: string } & Record<string, unknown>;
  switch (m.command) {
    case 'update':
      applyUpdate(m as unknown as UpdateMessage);
      break;
    case 'diagram':
      state.diagrams.set(String(m.hash), String(m.html));
      fillDiagrams();
      break;
    case 'resetDiagrams':
      state.diagrams.clear();
      markAllPending();
      break;
    case 'setView':
      setView(m.view as View);
      break;
  }
});

/* ------------------------------------------------------------------ */
/* Start-up                                                            */
/* ------------------------------------------------------------------ */

(function init() {
  buildDocTabs();
  setDoc(0);
  fillDiagrams();
  post({ command: 'ready' });
})();
