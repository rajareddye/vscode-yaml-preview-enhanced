/**
 * The stylesheet shared by the live preview and the standalone HTML export.
 *
 * In VS Code the colours come from the editor theme (`--vscode-*` variables),
 * so the preview always matches the editor. An exported file has no editor,
 * so it falls back to light or dark colours that follow the viewer's system
 * setting.
 */

export const BASE_CSS = String.raw`
:root{
  --bg:var(--vscode-editor-background,#ffffff);
  --fg:var(--vscode-editor-foreground,#1f2328);
  --muted:var(--vscode-descriptionForeground,#656d76);
  --border:var(--vscode-panel-border,#d0d7de);
  --elev:var(--vscode-sideBar-background,#f6f8fa);
  --hover:var(--vscode-list-hoverBackground,#eaeef2);
  --accent:var(--vscode-textLink-foreground,#0969da);
  --code:var(--vscode-textCodeBlock-background,#f0f2f5);
  --err:var(--vscode-errorForeground,#cf222e);
  --warn:var(--vscode-editorWarning-foreground,#9a6700);
  --key:#116329;--str:#0a3069;--num:#0550ae;--bool:#cf222e;--null:#6e7781;
  --date:#8250df;--anchor:#bc4c00;--alias:#8250df;--tag:#953800;--cmt:#6e7781;
}
@media (prefers-color-scheme: dark){
  :root{
    --bg:var(--vscode-editor-background,#0d1117);
    --fg:var(--vscode-editor-foreground,#e6edf3);
    --muted:var(--vscode-descriptionForeground,#8b949e);
    --border:var(--vscode-panel-border,#30363d);
    --elev:var(--vscode-sideBar-background,#161b22);
    --hover:var(--vscode-list-hoverBackground,#1f2630);
    --accent:var(--vscode-textLink-foreground,#2f81f7);
    --code:var(--vscode-textCodeBlock-background,#161b22);
    --err:var(--vscode-errorForeground,#ff7b72);
    --warn:var(--vscode-editorWarning-foreground,#d29922);
    --key:#7ee787;--str:#a5d6ff;--num:#79c0ff;--bool:#ff7b72;--null:#8b949e;
    --date:#d2a8ff;--anchor:#ffa657;--alias:#d2a8ff;--tag:#ffa657;--cmt:#8b949e;
  }
}
body.vscode-dark,body.vscode-high-contrast{
  --key:#7ee787;--str:#a5d6ff;--num:#79c0ff;--bool:#ff7b72;--null:#8b949e;
  --date:#d2a8ff;--anchor:#ffa657;--alias:#d2a8ff;--tag:#ffa657;--cmt:#8b949e;
}
body.vscode-light{
  --key:#116329;--str:#0a3069;--num:#0550ae;--bool:#cf222e;--null:#6e7781;
  --date:#8250df;--anchor:#bc4c00;--alias:#8250df;--tag:#953800;--cmt:#6e7781;
}

*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
code,pre,.row,.tree{font-family:ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace}
a{color:var(--accent)}
button,input{font:inherit;color:inherit}
[hidden]{display:none!important}

/* ---- toolbar ---- */
.toolbar{position:sticky;top:0;z-index:20;display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:6px 10px;background:var(--elev);border-bottom:1px solid var(--border)}
.group{display:flex;align-items:center;gap:4px}
.toolbar button{background:transparent;border:1px solid transparent;border-radius:6px;padding:3px 9px;cursor:pointer;font-size:12.5px}
.toolbar button:hover{background:var(--hover);border-color:var(--border)}
.toolbar button[aria-selected=true]{background:var(--accent);color:var(--bg);border-color:var(--accent)}
#search{width:200px;padding:3px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg);font-size:12.5px}
#search:focus{outline:2px solid var(--accent);outline-offset:-1px}
#matchcount{font-size:12px;color:var(--muted);min-width:4ch}
.status{margin-left:auto;display:flex;flex-wrap:wrap;gap:10px;font-size:12px;color:var(--muted)}
.status .bad{color:var(--err);cursor:pointer;font-weight:600}
.status .warn{color:var(--warn);cursor:pointer}
body.loading main{opacity:.55}

/* ---- layout ---- */
main{padding:14px 26px 120px;max-width:980px;margin:0 auto}
@media (max-width:600px){main{padding:10px 12px 80px}}
.doc[hidden]{display:none}
.view{display:none}
body[data-view=document] .view-document,body[data-view=tree] .view-tree{display:block}

.doc-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin:2px 0 10px}
.doc-title{margin:0 8px 0 0;font-size:16px}
.doc-comment{margin:0 0 10px;padding:6px 10px;border-left:3px solid var(--border);color:var(--cmt);font-style:italic;white-space:pre-wrap}
.empty{color:var(--muted);padding:18px 4px;font-style:italic}
.notice{margin:8px 0;padding:8px 12px;border-radius:6px;border:1px solid var(--border);background:var(--elev)}
.notice.sev-error{border-color:var(--err)}
.notice.sev-warning{border-color:var(--warn)}
.sev-error{color:var(--err)}
.sev-warning{color:var(--warn)}

/* ---- chips ---- */
.chip{display:inline-block;font-size:11px;line-height:1.5;padding:0 7px;border-radius:10px;border:1px solid var(--border);background:var(--elev);color:var(--muted);white-space:nowrap}
.chip.anchor{color:var(--anchor);border-color:currentColor;background:transparent}
.chip.alias{color:var(--alias);border-color:currentColor;background:transparent;text-decoration:none;cursor:pointer}
.chip.alias.bad{color:var(--err)}
.chip.tag{color:var(--tag);background:transparent}
.chip.directive,.chip.blockstyle{color:var(--tag)}

/* ---- problems ---- */
details.issues{margin:0 0 10px;border:1px solid var(--border);border-radius:8px;background:var(--elev)}
details.issues>summary{cursor:pointer;padding:5px 12px;font-weight:600;color:var(--err)}
details.issues ul{list-style:none;margin:0;padding:0 0 4px}
li.issue{display:flex;gap:10px;padding:3px 12px;cursor:pointer;font-size:12.5px}
li.issue:hover{background:var(--hover)}
li.issue .loc{font-family:ui-monospace,Menlo,Consolas,monospace;color:var(--muted);min-width:7ch}
li.issue .msg{flex:1}
li.issue.sev-error .msg{color:var(--err)}
li.issue.sev-warning .msg{color:var(--warn)}
li.issue .src{color:var(--muted);font-size:11.5px}

/* ---- tree view ---- */
ul.tree,ul.children{list-style:none;margin:0;padding:0}
ul.children{margin-left:15px;padding-left:12px;border-left:1px solid var(--border)}
.row{display:flex;flex-wrap:wrap;align-items:baseline;gap:1px 7px;padding:1px 6px;border-radius:4px;font-size:12.5px;line-height:1.6}
.row:hover{background:var(--hover)}
summary.row{cursor:pointer;list-style:none}
summary.row::-webkit-details-marker{display:none}
summary.row::before{content:"▸";width:11px;flex:none;color:var(--muted);font-size:11px}
details[open]>summary.row::before{content:"▾"}
li.node>div.row{padding-left:23px}
.ln{min-width:3.2ch;text-align:right;color:var(--muted);opacity:.65;cursor:pointer;user-select:none;font-size:11.5px}
.ln:hover{opacity:1;color:var(--accent)}
.label{display:inline-flex;align-items:baseline;gap:5px}
.key{color:var(--key);font-weight:600}
.key.merge{color:var(--alias)}
.key.k-int,.key.k-float{color:var(--num)}
.key.k-bool{color:var(--bool)}
.key.k-complex{color:var(--tag)}
.idx{color:var(--muted)}
.idx.root{font-style:italic}
.colon,.glyph,.meta{color:var(--muted)}
.val{overflow-wrap:anywhere}
.val.str{color:var(--str)}
.val.int,.val.float{color:var(--num)}
.val.bool{color:var(--bool)}
.val.null{color:var(--null);font-style:italic}
.val.timestamp{color:var(--date)}
.val.binary,.val.merge{color:var(--tag)}
.val.empty{color:var(--muted)}
.cmt{color:var(--cmt);font-style:italic}
.cmt.trailing{margin-left:4px}
li.cmt-line{padding:1px 6px 1px 25px;font-size:12px;line-height:1.5}
.block{margin:2px 0 6px 56px}
pre.ml{margin:0;padding:7px 11px;background:var(--code);border:1px solid var(--border);border-radius:6px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px;line-height:1.5}
a.link{color:var(--accent);text-decoration:underline;text-underline-offset:2px}
.table-wrap{overflow-x:auto;margin:3px 0 8px 23px;max-width:100%}
table.grid{border-collapse:collapse;font-size:12.5px}
table.grid th,table.grid td{padding:3px 11px;border:1px solid var(--border);text-align:left;vertical-align:top}
table.grid th{background:var(--elev)}
table.grid tbody tr:nth-child(even){background:color-mix(in srgb,var(--elev) 55%,transparent)}
table.grid td.idx,table.grid th.idx{color:var(--muted);text-align:right;width:1%}
table.grid td.absent{background:repeating-linear-gradient(135deg,transparent 0 5px,var(--hover) 5px 6px)}

/* ---- document view ---- */
.docview{font-size:15px;line-height:1.65}
.dh{margin:1.25em 0 .35em;font-weight:700;line-height:1.3;overflow-wrap:anywhere}
.docview h2.dh{font-size:1.2em}
.docview h3.dh{font-size:1.1em}
.docview h4.dh,.docview h5.dh,.docview h6.dh{font-size:1em}
.dh.key{color:var(--muted);font-weight:600}
.docview>.blk.sec>.dh:first-child{margin-top:.4em}
.dh .chip{margin-left:8px;vertical-align:middle;font-weight:400}
.docview .fld{display:flex;flex-wrap:wrap;gap:0 .7em;align-items:baseline;margin:.15em 0;font-size:.95em}
.docview .fk{color:var(--muted);font-size:.85em;min-width:7ch}
.docview .fk.cap{display:block;margin:.6em 0 .1em}
.docview .fv{overflow-wrap:anywhere}
.docview .val.str{color:var(--fg)}
.docview .blk.text{margin:.35em 0}
.md p{margin:.5em 0}
.md ul,.md ol{margin:.4em 0;padding-left:1.6em}
.md code{background:var(--code);border:1px solid var(--border);padding:.05em .4em;border-radius:5px;font-size:.86em}
.md pre{background:var(--code);border:1px solid var(--border);border-radius:6px;padding:8px 12px;overflow:auto}
.md pre code{border:0;padding:0;background:transparent}
.md blockquote{margin:.5em 0;padding:0 1em;border-left:3px solid var(--border);color:var(--muted)}
.md table{border-collapse:collapse}
.md th,.md td{border:1px solid var(--border);padding:3px 10px}
details.meta-details{margin:.25em 0 .7em}
details.meta-details>summary{cursor:pointer;color:var(--muted);font-size:.95em;list-style:none;display:inline-block;user-select:none}
details.meta-details>summary::-webkit-details-marker{display:none}
details.meta-details>summary::before{content:"▶";display:inline-block;width:1.5em;font-size:.7em;vertical-align:.12em}
details.meta-details[open]>summary::before{content:"▼"}
details.meta-details>summary:hover{color:var(--fg)}
details.meta-details>ul.tree{margin:.3em 0 0 1.1em;padding:.2em .4em;border-left:2px solid var(--border)}
hr.sep{border:0;border-top:1px solid var(--border);margin:1.6em 0}
.item-no{color:var(--muted);font-size:.8em;margin-top:1em}
ul.dl-list{margin:.3em 0;padding-left:1.4em}
.docview .tbl .table-wrap{margin-left:0}

/* ---- images ---- */
img.pic{max-width:100%;height:auto;cursor:zoom-in}
img.thumb{max-height:34px;max-width:90px;margin-left:6px;vertical-align:middle;border:1px solid var(--border);border-radius:4px;background:#ffffff}
figure.img{margin:.8em 0}
figure.img img{display:block;max-width:100%;border:1px solid var(--border);border-radius:6px;background:#ffffff;padding:4px;cursor:zoom-in}
figure.img figcaption{font-size:.85em;color:var(--muted);margin-top:.25em}
.md img{max-width:100%;height:auto;cursor:zoom-in}

/* ---- PlantUML diagrams ---- */
figure.uml{margin:.9em 0;max-width:100%}
.uml-paper{display:inline-block;max-width:100%;overflow:auto;background:#ffffff;border:1px solid var(--border);border-radius:6px;padding:8px}
img.uml-img{display:block;max-width:100%;height:auto;cursor:zoom-in}
.uml-note{font-size:12.5px;color:var(--muted);padding:3px 0}
.uml-note.sev-error{color:var(--err)}
.uml-note.sev-warning{color:var(--warn)}
figure.uml.pending .uml-note{animation:pulse 1.2s ease-in-out infinite}
@keyframes pulse{50%{opacity:.4}}
.uml-tools{display:flex;gap:6px;margin-top:4px;opacity:0;transition:opacity .15s}
figure.uml:hover .uml-tools,figure.uml:focus-within .uml-tools{opacity:1}
.uml-tools button{background:transparent;border:1px solid var(--border);border-radius:5px;padding:1px 9px;font-size:11.5px;color:var(--muted);cursor:pointer}
.uml-tools button:hover{background:var(--hover);color:var(--fg)}
body:not(.host) .uml-tools{display:none}
.uml-src{margin-top:3px}
.uml-src>summary{cursor:pointer;font-size:11.5px;color:var(--muted);user-select:none}
.uml-src pre{margin:4px 0 0;padding:8px 12px;background:var(--code);border:1px solid var(--border);border-radius:6px;font-size:12px;overflow:auto}

/* ---- search ---- */
.hit>.row,.hit>details>summary.row,tr.hit,.blk.hit{background:color-mix(in srgb,var(--warn) 18%,transparent)}
.hit.cur>.row,.hit.cur>details>summary.row,tr.hit.cur,.blk.hit.cur{outline:2px solid var(--accent);outline-offset:-2px}
.nomatch{display:none!important}
::highlight(yp-match){background:color-mix(in srgb,var(--warn) 45%,transparent);color:inherit}
.flash{animation:flash 1.3s ease-out}
@keyframes flash{from{background:color-mix(in srgb,var(--accent) 35%,transparent)}to{background:transparent}}

/* ---- lightbox ---- */
#lightbox{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.78);cursor:zoom-out}
#lightbox .paper{max-width:94vw;max-height:92vh;overflow:auto;background:#ffffff;border-radius:8px;padding:12px}
#lightbox img{display:block;max-width:none}

@media print{
  .toolbar,#lightbox{display:none!important}
  main{padding:0;max-width:none}
  .uml-paper,figure.img img{border-color:#cccccc}
}
`;
