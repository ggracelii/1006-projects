import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { highlightPython } from '../lib/highlight';
import type { Cell, Notebook, Output } from '../lib/notebook';

// Sanitise everything rendered as HTML. No scripts, no event handlers, no forms/iframes.
const sanitize = (html: string) =>
  DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['style'],
  });

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => sanitize(marked.parse(text, { async: false, gfm: true }) as string), [text]);
  return <div className="nb-md" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Code({ source, language }: { source: string; language: string }) {
  const tokens = useMemo(
    () => (language === 'python' ? highlightPython(source) : [{ kind: 'plain' as const, text: source }]),
    [source, language],
  );
  return (
    <pre className="nb-code">
      <code>
        {tokens.map((t, i) =>
          t.kind === 'plain' ? (
            t.text
          ) : (
            <span key={i} className={`tok-${t.kind}`}>
              {t.text}
            </span>
          ),
        )}
      </code>
    </pre>
  );
}

function OutputView({ o }: { o: Output }) {
  switch (o.kind) {
    case 'text':
      return <pre className={`nb-out${o.stream === 'stderr' ? ' stderr' : ''}`}>{o.text}</pre>;
    case 'image':
      return (
        <div className="nb-out">
          <img src={`data:${o.mime};base64,${o.data}`} alt="Notebook output" />
        </div>
      );
    case 'html':
      return <div className="nb-out nb-html" dangerouslySetInnerHTML={{ __html: sanitize(o.html) }} />;
    case 'markdown':
      return <Markdown text={o.text} />;
    case 'error':
      return <pre className="nb-out stderr">{o.traceback || `${o.name}: ${o.message}`}</pre>;
  }
}

function CellView({ cell, language }: { cell: Cell; language: string }) {
  if (cell.type === 'markdown') {
    return (
      <div className="nb-cell">
        <div />
        <Markdown text={cell.source} />
      </div>
    );
  }
  if (cell.type === 'raw') {
    return (
      <div className="nb-cell">
        <div />
        <pre className="nb-out">{cell.source}</pre>
      </div>
    );
  }
  return (
    <div className="nb-cell">
      <div className="nb-prompt">[{cell.execution_count ?? ' '}]:</div>
      <div>
        <Code source={cell.source} language={language} />
        {cell.outputs.map((o, i) => (
          <OutputView key={i} o={o} />
        ))}
      </div>
    </div>
  );
}

/** Read-only notebook. Code is displayed, never executed. */
export function NotebookView({ nb }: { nb: Notebook }) {
  return (
    <div className="nb">
      {nb.cells.map((c, i) => (
        <CellView key={i} cell={c} language={nb.language} />
      ))}
    </div>
  );
}
