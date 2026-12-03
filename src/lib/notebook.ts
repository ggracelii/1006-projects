// Read-only Jupyter notebook model. Nothing here ever executes code.

export type Output =
  | { kind: 'text'; text: string; stream?: 'stdout' | 'stderr' }
  | { kind: 'image'; mime: string; data: string }
  | { kind: 'html'; html: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'error'; name: string; message: string; traceback: string };

export interface Cell {
  type: 'markdown' | 'code' | 'raw';
  source: string;
  execution_count?: number | null;
  outputs: Output[];
}

export interface Notebook {
  language: string;
  cells: Cell[];
}

const join = (v: unknown): string => (Array.isArray(v) ? v.join('') : typeof v === 'string' ? v : '');

// Strip ANSI colour codes from tracebacks.
export const stripAnsi = (s: string) => s.replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*[A-Za-z]', 'g'), '');

function parseOutput(o: Record<string, unknown>): Output[] {
  const type = o.output_type;
  if (type === 'stream') {
    return [{ kind: 'text', text: join(o.text), stream: o.name === 'stderr' ? 'stderr' : 'stdout' }];
  }
  if (type === 'error') {
    return [
      {
        kind: 'error',
        name: String(o.ename ?? 'Error'),
        message: String(o.evalue ?? ''),
        traceback: stripAnsi(Array.isArray(o.traceback) ? o.traceback.join('\n') : ''),
      },
    ];
  }
  if (type === 'execute_result' || type === 'display_data' || type === 'pyout') {
    const data = (o.data ?? {}) as Record<string, unknown>;
    for (const mime of ['image/png', 'image/jpeg', 'image/gif']) {
      if (data[mime]) return [{ kind: 'image', mime, data: join(data[mime]).replace(/\s/g, '') }];
    }
    if (data['image/svg+xml']) {
      return [{ kind: 'image', mime: 'image/svg+xml', data: btoa(unescape(encodeURIComponent(join(data['image/svg+xml'])))) }];
    }
    if (data['text/html']) return [{ kind: 'html', html: join(data['text/html']) }];
    if (data['text/markdown']) return [{ kind: 'markdown', text: join(data['text/markdown']) }];
    if (data['text/plain']) return [{ kind: 'text', text: join(data['text/plain']) }];
  }
  return [];
}

export function parseNotebook(json: string): Notebook {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid notebook JSON.');
  }
  const meta = (raw.metadata ?? {}) as Record<string, Record<string, unknown>>;
  const language = String(meta.language_info?.name ?? meta.kernelspec?.language ?? 'python');
  // nbformat 3 kept cells under worksheets[0].cells
  const rawCells = (raw.cells ?? (Array.isArray(raw.worksheets) ? (raw.worksheets[0] as Record<string, unknown>)?.cells : [])) as Record<
    string,
    unknown
  >[];
  if (!Array.isArray(rawCells)) throw new Error('This notebook has no cells.');
  const cells: Cell[] = rawCells.map((c) => {
    const type = c.cell_type === 'markdown' || c.cell_type === 'code' ? c.cell_type : 'raw';
    return {
      type,
      source: join(c.source ?? c.input),
      execution_count: (c.execution_count ?? c.prompt_number ?? null) as number | null,
      outputs: type === 'code' && Array.isArray(c.outputs) ? c.outputs.flatMap((o) => parseOutput(o as Record<string, unknown>)) : [],
    };
  });
  return { language, cells };
}
