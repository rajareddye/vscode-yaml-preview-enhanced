import { esc } from './html';
import { looksLikeSvg, svgToDataUri } from './plantuml';
import { classifyImageRef, ImageRef } from './text';

/**
 * Inline images in YAML values.
 *
 * A string value counts as an image when it is
 *   - a `data:image/…` URI (png, jpeg, gif, webp, svg),
 *   - inline `<svg …>…</svg>` markup, or
 *   - a path/URL ending in .png/.jpg/.svg/…
 *
 * Everything is shown through an `<img>` element. An SVG loaded as an image
 * cannot run scripts or fetch resources, so even hostile SVG text is harmless.
 */

const DATA_URI =
  /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml)(?:;[a-z0-9=_.+-]+)*,/i;

/** Hard caps so a huge value cannot freeze the preview. */
const MAX_DATA_URI = 8 * 1024 * 1024;
const MAX_INLINE_SVG = 2 * 1024 * 1024;

export type ImageValue =
  { kind: 'uri'; src: string } | { kind: 'file'; ref: ImageRef };

/** `<svg …>…</svg>` or a single self-closing `<svg … />`; not unclosed markup. */
function isCompleteSvg(v: string): boolean {
  return (
    looksLikeSvg(v) &&
    (/<\/svg>\s*$/i.test(v) ||
      /^(?:<\?xml[^>]*\?>\s*)?<svg\b[^<>]*\/>\s*$/i.test(v))
  );
}

/** What (if anything) a string value renders as an image. */
export function classifyImageValue(value: string): ImageValue | undefined {
  const v = value.trim();
  if (v === '') {
    return undefined;
  }
  if (v.startsWith('data:')) {
    const compact = v.replace(/\s+/g, '');
    if (compact.length <= MAX_DATA_URI && DATA_URI.test(compact)) {
      return { kind: 'uri', src: compact };
    }
    return undefined;
  }
  if (v.startsWith('<') && v.length <= MAX_INLINE_SVG && isCompleteSvg(v)) {
    return { kind: 'uri', src: svgToDataUri(v) };
  }
  const ref = classifyImageRef(v);
  return ref ? { kind: 'file', ref } : undefined;
}

export interface ImageContext {
  allowRemoteImages: boolean;
  resolveImage?: (raw: string) => string | undefined;
}

/** A displayable `src` for an image value, or undefined if it may not load. */
export function imageSrc(
  img: ImageValue,
  ctx: ImageContext,
): string | undefined {
  if (img.kind === 'uri') {
    return img.src;
  }
  if (img.ref.kind === 'remote') {
    return ctx.allowRemoteImages ? img.ref.url : undefined;
  }
  return ctx.resolveImage?.(img.ref.path);
}

/** `<img>` markup (escaped). `thumb` makes a small clickable preview. */
export function imgHtml(src: string, alt: string, thumb: boolean): string {
  const cls = thumb ? 'pic thumb' : 'pic';
  return `<img class="${cls}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy">`;
}

/**
 * Markdown `![alt](src)`: allow data URIs, local files (via `resolveImage`)
 * and — only if enabled — https. Anything else shows its alt text.
 */
export function markdownImage(
  src: string,
  alt: string,
  ctx: ImageContext,
): string {
  const s = src.trim();
  const value = classifyImageValue(s) ?? classifyAnyImagePath(s);
  const resolved = value ? imageSrc(value, ctx) : undefined;
  return resolved
    ? `<figure class="img">${imgHtml(resolved, alt, false)}</figure>`
    : esc(alt);
}

/** Markdown images need not have an image extension (`![x](diagram)`). */
function classifyAnyImagePath(s: string): ImageValue | undefined {
  if (/^https:\/\//i.test(s)) {
    return { kind: 'file', ref: { kind: 'remote', url: s } };
  }
  if (
    !s ||
    /^[a-z][a-z0-9+.-]*:/i.test(s) ||
    s.startsWith('//') ||
    s.startsWith('/')
  ) {
    return undefined;
  }
  return { kind: 'file', ref: { kind: 'local', path: s } };
}
