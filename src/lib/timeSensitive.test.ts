import { describe, it, expect } from 'vitest';
import {
  ENHR_SIGNING_DEADLINE,
  ENHR_WINDOW_CLOSES_AT,
  endOfDayInZone,
  formatDeadline,
  isEnhrWindowClosed,
} from '../config/deadlines';
import { ON_ENHR } from './rebateRules';
import { expandTokens, isTimeSensitive, timeSensitivePlugin, toHtml, toText } from './timeSensitive';

describe('the ENHR deadline config', () => {
  it('is the single value the rules engine uses', () => {
    expect(ON_ENHR.WINDOW_CLOSES).toBe(ENHR_SIGNING_DEADLINE);
  });

  it('closes at midnight Toronto time (EDT) on April 1, 2027', () => {
    expect(ENHR_WINDOW_CLOSES_AT.toISOString()).toBe('2027-04-01T04:00:00.000Z');
  });

  it('is still open one second before Toronto midnight, closed at it', () => {
    expect(isEnhrWindowClosed(new Date('2027-04-01T03:59:59Z'))).toBe(false);
    expect(isEnhrWindowClosed(new Date('2027-04-01T04:00:00Z'))).toBe(true);
    // 9pm in Vancouver on March 31 is already April 1 in Toronto.
    expect(isEnhrWindowClosed(new Date('2027-03-31T21:00:00-07:00'))).toBe(true);
  });

  it('handles standard time and DST-change days', () => {
    expect(endOfDayInZone('2027-01-15').toISOString()).toBe('2027-01-16T05:00:00.000Z');
    // Clocks go forward in Toronto on March 14, 2027.
    expect(endOfDayInZone('2027-03-13').toISOString()).toBe('2027-03-14T05:00:00.000Z');
    expect(endOfDayInZone('2027-03-14').toISOString()).toBe('2027-03-15T04:00:00.000Z');
  });

  it('formats the date in house style', () => {
    expect(formatDeadline('2027-03-31')).toBe('March 31, 2027');
  });
});

const OPEN = new Date('2027-03-31T12:00:00-04:00');
const CLOSED = new Date('2027-04-01T00:00:00-04:00');
const SAMPLE =
  'Agreements signed by {{ENHR_DEADLINE}} qualify. [[enhr-open: Sign in time.]][[enhr-closed: That window has closed.]] Ask first.';

describe('text rendering', () => {
  it('expands the deadline token', () => {
    expect(expandTokens('by {{ENHR_DEADLINE}}')).toBe('by March 31, 2027');
  });

  it('rejects unknown tokens', () => {
    expect(() => expandTokens('{{NOPE}}')).toThrow(/Unknown content token/);
  });

  it('keeps the open variant before the deadline', () => {
    expect(toText(SAMPLE, isEnhrWindowClosed(OPEN))).toBe(
      'Agreements signed by March 31, 2027 qualify. Sign in time. Ask first.',
    );
  });

  it('keeps the closed variant from April 1, 2027', () => {
    expect(toText(SAMPLE, isEnhrWindowClosed(CLOSED))).toBe(
      'Agreements signed by March 31, 2027 qualify. That window has closed. Ask first.',
    );
  });

  it('drops a variant cleanly when its counterpart is absent', () => {
    expect(toText('Read this. [[enhr-open: Act now.]] Thanks.', true)).toBe('Read this. Thanks.');
  });

  it('leaves ordinary text alone', () => {
    expect(isTimeSensitive('No markup here.')).toBe(false);
    expect(isTimeSensitive(SAMPLE)).toBe(true);
    expect(toText('No markup here.', true)).toBe('No markup here.');
  });

  it('fails loudly on a broken variant instead of leaking it', () => {
    expect(() => toText('[[enhr-open: no end', false)).toThrow(/Unmatched/);
    expect(() => toHtml('[[enhr-open: no end')).toThrow(/Unmatched/);
  });
});

describe('HTML rendering of frontmatter strings', () => {
  it('emits both variants in switchable spans and escapes text', () => {
    expect(toHtml('A & B. [[enhr-open: <open>]][[enhr-closed: closed]]')).toBe(
      'A &amp; B. <span data-ts="enhr-open">&lt;open&gt;</span><span data-ts="enhr-closed">closed</span>',
    );
  });
});

// The markdown plugin, run through the same processor Astro uses.
const md = async (src: string) => {
  const { markdownToHtml } = await import('satteri');
  const { html } = await markdownToHtml(src, { hastPlugins: [timeSensitivePlugin()] });
  return html.trim();
};

describe('markdown plugin', () => {
  it('expands the token and wraps a variant that spans a link', async () => {
    const html = await md(
      'Signed by **{{ENHR_DEADLINE}}**. [[enhr-open: Act [now](/x).]][[enhr-closed: It has closed.]] End.',
    );
    expect(html).toBe(
      '<p>Signed by <strong>March 31, 2027</strong>. <span data-ts="enhr-open">Act <a href="/x">now</a>.</span>' +
        '<span data-ts="enhr-closed">It has closed.</span> End.</p>',
    );
  });

  it('marks a paragraph or bullet made of a single variant as a whole', async () => {
    expect(await md('[[enhr-open: Open copy.]]')).toBe('<p data-ts="enhr-open">Open copy.</p>');
    expect(await md('- One\n- [[enhr-closed: Gone.]]')).toContain('<li data-ts="enhr-closed">Gone.</li>');
  });

  it('works in table cells', async () => {
    const html = await md('| a | b |\n|---|---|\n| x | [[enhr-open: by {{ENHR_DEADLINE}}]] |');
    expect(html).toContain('<td data-ts="enhr-open">by March 31, 2027</td>');
  });

  it('gives a heading with variants the id of its open wording', async () => {
    const html = await md('## The deadline [[enhr-open: is urgent]][[enhr-closed: has passed]]');
    expect(html).toMatch(/^<h2 id="the-deadline-is-urgent">/);
  });

  it('refuses a variant whose closing brackets are in another element', async () => {
    await expect(md('[[enhr-open: start **end]]**')).rejects.toThrow(/Unclosed/);
  });

  it('does not touch code', async () => {
    expect(await md('`{{ENHR_DEADLINE}}`')).toBe('<p><code>{{ENHR_DEADLINE}}</code></p>');
  });
});
