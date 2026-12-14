/**
 * Time-sensitive copy: the ENHR deadline token and open/closed variants.
 *
 * Authoring syntax, usable in markdown bodies and in frontmatter strings:
 *
 *   {{ENHR_DEADLINE}}            -> "March 31, 2027", from src/config/deadlines.ts
 *   [[enhr-open: ...]]           -> shown while the ENHR signing window is open
 *   [[enhr-closed: ...]]         -> shown from April 1, 2027 (Toronto time)
 *
 * Put the two variants side by side, open first. Either may be left out (a
 * sentence that should simply disappear needs no closed variant). In markdown
 * the variants may contain **bold** and [links](/x), but both brackets of one
 * variant must sit in the same paragraph, list item or table cell, at the same
 * level of emphasis. A variant that cannot be matched fails the build rather
 * than leaking brackets onto the page.
 *
 * See src/config/deadlines.ts for how the switch survives a static build.
 */
import { slug } from 'github-slugger';
import { ENHR_SIGNING_DEADLINE, formatDeadline, isEnhrWindowClosed } from '../config/deadlines';

/**
 * The moment the build treats as "now". PREVIEW_NOW (an ISO timestamp) lets
 * you build the site as it will look on a later date, e.g.
 *   PREVIEW_NOW=2027-04-01T05:00:00Z npm run build
 */
export function buildNow(): Date {
  const override = typeof process !== 'undefined' ? process.env?.PREVIEW_NOW : undefined;
  if (override) {
    const d = new Date(override);
    if (Number.isNaN(d.getTime())) throw new Error(`PREVIEW_NOW is not a valid date: ${override}`);
    return d;
  }
  return new Date();
}

/** Whether pages are being rendered with the window already closed. */
export function closedAtBuild(): boolean {
  return isEnhrWindowClosed(buildNow());
}

export const TOKENS: Record<string, string> = {
  '{{ENHR_DEADLINE}}': formatDeadline(ENHR_SIGNING_DEADLINE),
  '{{ENHR_DEADLINE_ISO}}': ENHR_SIGNING_DEADLINE,
};

export type Variant = 'enhr-open' | 'enhr-closed';

const TOKEN_RE = /\{\{[A-Z_]+\}\}/g;
const VARIANT_RE = /\[\[(enhr-open|enhr-closed):[ \t\n]?([\s\S]*?)\]\]/g;
const OPEN_MARKER_RE = /\[\[(enhr-open|enhr-closed):[ \t\n]?/;

export function expandTokens(s: string, tokens: Record<string, string> = TOKENS): string {
  return s.replace(TOKEN_RE, (t) => {
    if (!(t in tokens)) throw new Error(`Unknown content token ${t}`);
    return tokens[t];
  });
}

/** True if the string carries any time-sensitive markup or tokens. */
export function isTimeSensitive(s: string | undefined | null): boolean {
  if (!s) return false;
  TOKEN_RE.lastIndex = 0;
  VARIANT_RE.lastIndex = 0;
  return TOKEN_RE.test(s) || VARIANT_RE.test(s);
}

function assertNoStrayMarkers(s: string, where: string) {
  if (s.includes('[[enhr-') || s.includes('{{')) {
    throw new Error(`Unmatched time-sensitive markup in ${where}: ${s.slice(0, 160)}`);
  }
}

function tidy(s: string): string {
  return s
    .replace(/(\S)[ \t]{2,}/g, '$1 ')
    .replace(/ +([,.;:])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

/**
 * Plain text for one state of the window: meta descriptions, JSON-LD, RSS,
 * llms.txt. Defaults to the state at build time.
 */
export function toText(s: string, closed: boolean = closedAtBuild()): string {
  const keep: Variant = closed ? 'enhr-closed' : 'enhr-open';
  const out = expandTokens(s).replace(VARIANT_RE, (_m, v: Variant, body: string) => (v === keep ? body : ''));
  assertNoStrayMarkers(out, 'text');
  return tidy(out);
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * HTML carrying both variants, each in a span the stylesheet shows or hides
 * from the <html data-enhr> attribute. For frontmatter strings rendered as
 * visible text. Input is treated as plain text and escaped.
 */
export function toHtml(s: string): string {
  let out = '';
  let last = 0;
  const src = expandTokens(s);
  for (const m of src.matchAll(VARIANT_RE)) {
    out += escapeHtml(src.slice(last, m.index));
    out += `<span data-ts="${m[1]}">${escapeHtml(m[2])}</span>`;
    last = m.index! + m[0].length;
  }
  const rest = src.slice(last);
  assertNoStrayMarkers(rest, 'text');
  return out + escapeHtml(rest);
}

// ---------------------------------------------------------------------------
// markdown plugin for bodies
// ---------------------------------------------------------------------------

interface HText {
  type: 'text';
  value: string;
}
interface HElement {
  type: 'element';
  tagName: string;
  properties: Record<string, unknown>;
  children: HNode[];
}
type HNode = HText | HElement | { type: string; children?: HNode[]; value?: string };

const SKIP = new Set(['code', 'pre', 'script', 'style']);

function span(variant: Variant): HElement {
  return { type: 'element', tagName: 'span', properties: { dataTs: variant }, children: [] };
}

/** Wrap [[enhr-…: …]] ranges among one parent's children in spans. */
function wrapVariants(children: HNode[], where: string, tokens: Record<string, string>): HNode[] {
  const out: HNode[] = [];
  let current: HElement | null = null;
  const push = (n: HNode) => (current ? current.children.push(n) : out.push(n));

  for (const child of children) {
    if (child.type !== 'text') {
      push(child);
      continue;
    }
    let rest = expandTokens((child as HText).value, tokens);
    while (rest.length) {
      if (!current) {
        const m = OPEN_MARKER_RE.exec(rest);
        if (!m) {
          push({ type: 'text', value: rest });
          break;
        }
        if (m.index > 0) push({ type: 'text', value: rest.slice(0, m.index) });
        current = span(m[1] as Variant);
        out.push(current);
        rest = rest.slice(m.index + m[0].length);
      } else {
        const close = rest.indexOf(']]');
        const nested = OPEN_MARKER_RE.exec(rest);
        if (nested && (close === -1 || nested.index < close)) {
          throw new Error(`Nested [[enhr-…]] markup in ${where}`);
        }
        if (close === -1) {
          push({ type: 'text', value: rest });
          break;
        }
        if (close > 0) push({ type: 'text', value: rest.slice(0, close) });
        current = null;
        rest = rest.slice(close + 2);
      }
    }
  }
  if (current) throw new Error(`Unclosed [[enhr-…]] markup in ${where}: the closing ]] must be in the same paragraph and emphasis level`);
  return out;
}

const isBlank = (n: HNode) => n.type === 'text' && !(n as HText).value.trim();
const isVariantSpan = (n: HNode): n is HElement =>
  n.type === 'element' && (n as HElement).tagName === 'span' && typeof (n as HElement).properties?.dataTs === 'string';

/** Block elements whose inline content the markdown plugin rewrites. */
export const TEXT_BLOCKS = ['p', 'li', 'td', 'th', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
const BLOCK_CHILDREN = new Set(['p', 'ul', 'ol', 'li', 'blockquote', 'table', 'div', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr']);

/** Recursively wrap variants in a node's inline content. */
function transformInline(node: HNode, where: string, tokens: Record<string, string>): HNode {
  if (node.type === 'element' && SKIP.has((node as HElement).tagName)) return node;
  const kids = (node as { children?: HNode[] }).children;
  if (!kids) return node;
  (node as { children: HNode[] }).children = wrapVariants(kids, where, tokens).map((c) =>
    transformInline(c, where, tokens),
  );
  return node;
}

/**
 * Rewrite one text block (a paragraph, list item or table cell) and return
 * it. A block made only of one variant takes the variant's attribute itself,
 * so hiding the variant hides the whole block and its spacing rather than
 * leaving an empty paragraph or bullet behind.
 */
export function transformBlock(block: HElement, where: string, tokens: Record<string, string> = TOKENS): HElement {
  for (const c of block.children) {
    if (c.type === 'element' && BLOCK_CHILDREN.has((c as HElement).tagName)) {
      // Loose list items hold paragraphs, which are rewritten on their own.
      // Markup sitting directly beside a nested block is not supported.
      const direct = block.children
        .filter((n) => !(n.type === 'element' && BLOCK_CHILDREN.has((n as HElement).tagName)))
        .map((n) => textOf(n))
        .join('');
      if (direct.includes('[[enhr-') || direct.includes('{{')) {
        throw new Error(`Time-sensitive markup beside a nested block in ${where}: put it in its own paragraph`);
      }
      return block;
    }
  }
  transformInline(block, where, tokens);
  // A heading keeps the id its open wording gives it, so links to it survive
  // the switch and do not change when variants are added.
  if (/^h[1-6]$/.test(block.tagName) && block.properties.id === undefined && hasVariant(block)) {
    block.properties = { ...block.properties, id: slug(textOf(block, 'enhr-closed')) };
  }
  const meaningful = block.children.filter((c) => !isBlank(c));
  if (meaningful.length === 1 && isVariantSpan(meaningful[0])) {
    const only = meaningful[0];
    block.properties = { ...block.properties, dataTs: only.properties.dataTs };
    block.children = only.children;
  }
  return block;
}

function textOf(n: HNode, skip?: Variant): string {
  if (n.type === 'text') return (n as HText).value;
  if (skip && isVariantSpan(n) && n.properties.dataTs === skip) return '';
  return ((n as { children?: HNode[] }).children ?? []).map((c) => textOf(c, skip)).join('');
}

function hasVariant(n: HNode): boolean {
  return isVariantSpan(n) || ((n as { children?: HNode[] }).children ?? []).some(hasVariant);
}

/** A plain, mutable copy of a node handed over by the markdown processor. */
function copyNode(n: any): HNode {
  if (n.type === 'text') return { type: 'text', value: n.value };
  if (n.type === 'element') {
    return {
      type: 'element',
      tagName: n.tagName,
      properties: { ...(n.properties ?? {}) },
      children: (n.children ?? []).map(copyNode),
    };
  }
  const out: any = { ...n };
  if (n.children) out.children = n.children.map(copyNode);
  return out;
}

const MARKUP_RE = /\[\[enhr-|\{\{/;

/**
 * Markdown plugin for Astro's default processor (Satteri), registered in
 * astro.config.mjs for every markdown body. The token values are passed in
 * from the config on purpose: Astro caches rendered markdown between builds
 * and clears that cache when the config changes, so a new deadline date
 * always reaches the bodies.
 */
export function timeSensitivePlugin(tokens: Record<string, string> = TOKENS) {
  return {
    name: 'time-sensitive',
    // Not read by the processor; here so the values are part of the hashed config.
    tokens,
    element: {
      filter: TEXT_BLOCKS,
      visit(node: any, ctx: { textContent(n: any): string; fileURL?: URL }) {
        if (!MARKUP_RE.test(ctx.textContent(node))) return;
        const where = ctx.fileURL?.pathname ?? 'markdown';
        return transformBlock(copyNode(node) as HElement, where, tokens) as any;
      },
    },
  };
}
