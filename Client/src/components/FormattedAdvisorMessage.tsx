'use client';

import React from 'react';

/**
 * Renders inline markdown formatting (**bold**, *italic*, `code`) safely as React nodes.
 */
function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(
        <strong key={key++} className="font-semibold text-ink-primary">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(
        <em key={key++} className="italic text-ink-secondary">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(
        <code
          key={key++}
          className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-ink-primary"
        >
          {token.slice(1, -1)}
        </code>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }

  return tokens;
}

/**
 * Normalizes LLM plain-text responses that occasionally place bullet items
 * or "*Note:" inline after punctuation instead of on separate lines.
 */
function normalizeMarkdown(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/([:.!?])\s+-\s+(?=\*\*|[A-Z])/g, '$1\n- ')
    .replace(/([.!?])\s+(\*Note:)/gi, '$1\n\n$2')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function FormattedAdvisorMessage({ content }: { content: string }) {
  const normalized = normalizeMarkdown(content || '');
  const lines = normalized.split('\n');

  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; items: string[] } | null = null;
  let paragraphLines: string[] = [];
  let blockKey = 0;

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join(' ').trim();
    paragraphLines = [];
    if (!text) return;

    const isNote = /^\*?note:/i.test(text);
    if (isNote) {
      blocks.push(
        <div
          key={blockKey++}
          className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs leading-relaxed text-amber-900"
        >
          {renderInline(text)}
        </div>
      );
      return;
    }

    blocks.push(
      <p key={blockKey++} className="text-sm leading-relaxed text-ink-primary">
        {renderInline(text)}
      </p>
    );
  };

  const flushList = () => {
    if (!listItems || listItems.items.length === 0) return;
    const { ordered, items } = listItems;
    listItems = null;

    if (ordered) {
      blocks.push(
        <ol
          key={blockKey++}
          className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink-primary"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul
          key={blockKey++}
          className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink-primary"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1].length;
      const title = headingMatch[2];
      blocks.push(
        <h4
          key={blockKey++}
          className={
            level === 1
              ? 'text-base font-semibold text-ink-primary'
              : 'text-sm font-semibold text-ink-primary'
          }
        >
          {renderInline(title)}
        </h4>
      );
      continue;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      if (!listItems || listItems.ordered) {
        flushList();
        listItems = { ordered: false, items: [] };
      }
      listItems.items.push(bulletMatch[1]);
      continue;
    }

    const orderedMatch = line.match(/^\d+\.\s+(.+)$/);
    if (orderedMatch) {
      flushParagraph();
      if (!listItems || !listItems.ordered) {
        flushList();
        listItems = { ordered: true, items: [] };
      }
      listItems.items.push(orderedMatch[1]);
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  flushParagraph();
  flushList();

  return <div className="space-y-2.5">{blocks}</div>;
}
