/**
 * Shared types for the YAML engine.
 *
 * Everything under `src/engine` is pure (no `vscode`, no Node built-ins) so it
 * runs in the extension host, the webview bundle and the unit tests alike.
 */

export type NodeType = 'map' | 'seq' | 'scalar' | 'alias';

export type ScalarKind =
  | 'string'
  | 'int'
  | 'float'
  | 'bool'
  | 'null'
  | 'timestamp'
  | 'binary'
  | 'merge';

export type ScalarStyle = 'plain' | 'single' | 'double' | 'literal' | 'folded';

export type Severity = 'error' | 'warning';

/** A problem found while parsing. Lines and columns are 1-based. */
export interface Issue {
  severity: Severity;
  message: string;
  line: number;
  col: number;
  code?: string;
}

/** How a node is labelled inside its parent mapping. */
export interface KeyInfo {
  text: string;
  /** `complex` = the key itself is a mapping/sequence (`? [a, b]`). */
  kind: ScalarKind | 'complex';
  line: number;
  anchor?: string;
  tag?: string;
  /** `<<` merge key. */
  isMerge?: boolean;
}

export interface ScalarInfo {
  kind: ScalarKind;
  /** Display text (already stringified, not HTML-escaped). */
  text: string;
  style: ScalarStyle;
  multiline: boolean;
}

export interface AliasInfo {
  name: string;
  /** `nid` of the anchored node, when the alias resolves. */
  targetNid?: number;
  unresolved?: boolean;
}

export interface YNode {
  /** Unique within its document, assigned in depth-first order. */
  nid: number;
  /** RFC 6901 JSON pointer (`/spec/containers/0/name`). */
  ptr: string;
  type: NodeType;
  /** Set when this node is a value of a mapping. */
  key?: KeyInfo;
  /** Set when this node is an item of a sequence. */
  index?: number;
  /** 1-based first source line of the row (the key's line for map values). */
  line: number;
  anchor?: string;
  tag?: string;
  flow?: boolean;
  commentBefore?: string;
  comment?: string;
  children?: YNode[];
  scalar?: ScalarInfo;
  alias?: AliasInfo;
}

export interface YDoc {
  index: number;
  /** Human-readable label for the document tabs. */
  label: string;
  root: YNode | null;
  errors: Issue[];
  warnings: Issue[];
  directives: string[];
  /** Comment lines before the first node of the document. */
  commentBefore?: string;
  startLine: number;
  endLine: number;
  /** Fully resolved JS value (anchors/merge keys expanded), if resolvable. */
  json?: unknown;
  /** Why `json` is unavailable (e.g. alias bomb, unresolved alias). */
  resolveError?: string;
  nodeCount: number;
}

export interface ParseOptions {
  version: '1.1' | '1.2';
  maxAliasCount: number;
  uniqueKeys: boolean;
  ignoreUnknownTagWarnings: boolean;
}

export const DEFAULT_PARSE_OPTIONS: ParseOptions = {
  version: '1.2',
  maxAliasCount: 100,
  uniqueKeys: true,
  ignoreUnknownTagWarnings: true,
};

export interface ParsedYaml {
  docs: YDoc[];
  errorCount: number;
  warningCount: number;
  lineCount: number;
  text: string;
}

export type ViewName = 'document' | 'tree';

export interface RenderOptions {
  /**
   * Views to render. Defaults to both (static export). The live preview passes
   * only the active view and re-renders when it changes.
   */
  views?: ViewName[];
  /** Tree view: how many levels start expanded. */
  expandDepth: number;
  /** Render inline PlantUML (`@startuml … @enduml`, ```plantuml fences). */
  plantumlEnabled: boolean;
  /** Keys whose value *is* PlantUML source, even without `@startuml`. */
  plantumlKeys: string[];
  /** Document view: keys that provide a block's heading (first match wins). */
  documentTitleKeys: string[];
  /** Document view: keys rendered as a collapsed "<Kind> metadata" section. */
  documentMetadataKeys: string[];
  /** Document view: keys whose string value is body text, shown without a label. */
  documentTextKeys: string[];
  /** Document view: keys that only contain other blocks (`content:`, `items:`). */
  documentFlattenKeys: string[];
  /** Allow `https://` images (otherwise only local files and data URIs). */
  allowRemoteImages: boolean;
  /** Map a relative image path to something the webview can load. */
  resolveImage?: (raw: string) => string | undefined;
}

export const DEFAULT_RENDER_OPTIONS: RenderOptions = {
  expandDepth: 3,
  plantumlEnabled: true,
  plantumlKeys: ['plantuml', 'puml', 'uml'],
  documentTitleKeys: ['id', 'title', 'name', 'heading', 'label'],
  documentMetadataKeys: [
    'metadata',
    'meta',
    'attributes',
    'properties',
    'info',
  ],
  documentTextKeys: [
    'text',
    'description',
    'content',
    'body',
    'statement',
    'rationale',
    'summary',
    'details',
    'notes',
    'comment',
    'message',
    'requirement',
  ],
  documentFlattenKeys: [
    'content',
    'children',
    'items',
    'sections',
    'blocks',
    'elements',
    'entries',
  ],
  allowRemoteImages: false,
};

/** Protocols that links in the preview may open. */
export const LINK_PROTOCOLS = ['http://', 'https://', 'mailto:', 'tel:'];
