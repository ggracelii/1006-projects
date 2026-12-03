// Tiny Python syntax highlighter producing tokens (rendered as React spans, never as HTML).

export type TokenKind = 'kw' | 'str' | 'com' | 'num' | 'fn' | 'builtin' | 'plain';
export interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'.split(
    ' ',
  ),
);
const BUILTINS = new Set(
  'print len range int float str list dict set tuple bool open enumerate zip map filter sorted sum min max abs round input type isinstance super self'.split(
    ' ',
  ),
);

const RE = new RegExp(
  [
    /(?<com>#[^\n]*)/.source,
    /(?<str>(?:[rRbBuUfF]{0,2})(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))/.source,
    /(?<num>\b(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d*)?(?:e[+-]?\d+)?j?)\b)/.source,
    /(?<word>[A-Za-z_]\w*)/.source,
  ].join('|'),
  'gi',
);

export function highlightPython(src: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of src.matchAll(RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ kind: 'plain', text: src.slice(last, i) });
    const g = m.groups ?? {};
    let kind: TokenKind = 'plain';
    if (g.com) kind = 'com';
    else if (g.str) kind = 'str';
    else if (g.num) kind = 'num';
    else if (g.word) {
      if (KEYWORDS.has(g.word)) kind = 'kw';
      else if (BUILTINS.has(g.word)) kind = 'builtin';
      else if (src[i + g.word.length] === '(') kind = 'fn';
    }
    out.push({ kind, text: m[0] });
    last = i + m[0].length;
  }
  if (last < src.length) out.push({ kind: 'plain', text: src.slice(last) });
  return out;
}
