// ============================================================================
// 수식 단답 자동 채점 — 「꼴이 달라도 값이 같으면 정답」
// ----------------------------------------------------------------------------
// 2026-12-06 대표 「매쓰홀릭처럼 분수·루트 등 여러 형식을 다 받아라」
//                 「선생님 확인으로 넘어가면 안 된다」
//   → 학생 답·정답(LaTeX 또는 평문)을 같은 식 트리로 읽어 값으로 비교한다.
//   · 숫자식: 2/4 = 1/2 = 0.5, √3/3 = 1/√3, 2√2 = √8, 12π, 3^2
//   · 문자식: x^2-1 = (x+1)(x-1)  (임의의 값 여러 개를 넣어 비교)
//   · 여러 개: 「7, 5」 = 「5, 7」(순서 무관), ㄱ·ㄴ·ㄷ 고르기도 같은 규칙
//   · 좌표: (1, 2) 는 순서대로
//   · 등식: x=3 ↔ 3 (한 문자 = 값이면 값만 써도 정답), y=-2x+5 ↔ 2x+y=5 (같은 식)
//   · 부등식: x>3 ↔ 3<x, -2≤x<5, k>133/12 (여러 점에서 참·거짓을 맞춰 봄)
//   · ±: x=1±√2 ↔ 「1+√2, 1-√2」
//   · (1)(2) 소문항: 각각 비교
// ★ 결과는 언제나 정답/오답 둘 중 하나. 정답을 못 읽으면 글자 비교로 판정한다.
// ============================================================================

// ── 정리 ──────────────────────────────────────────────────────────────────

const UNIT_RE = /(개|명|번째|번|가지|cm\^?2?|cm²|cm³|m\^?2?|km|kg|g|원|점|일|시간|분|초|쌍|장|회|권|마리|대|살|도|개월|년|주|배|%|°|\^\{?\\circ\}?)$/;

/** LaTeX·유니코드·평문을 한 가지 평문 수식 표기로 맞춘다 (파서 입력용). */
export function cleanMath(raw: string): string {
  let s = String(raw ?? '');
  s = s.replace(/\$+/g, ' ');
  s = s.replace(/\\(?:displaystyle|left|right|big|Big|bigg|Bigg|limits)\b/g, '');
  s = s.replace(/\\(?:text|textrm|mathrm|mathbf|operatorname|rm|it)\s*\{([^{}]*)\}/g, '$1');
  s = s.replace(/\\rm\b/g, '');
  s = s.replace(/\\[,;:! ]/g, ' ').replace(/~/g, ' ');
  s = s.replace(/\\[dt]frac/g, '\\frac');
  s = s.replace(/\\(?:leqq|leqslant|leq)\b/g, '\\le').replace(/\\(?:geqq|geqslant|geq)\b/g, '\\ge');
  s = s.replace(/\\neq\b/g, '\\ne').replace(/\\lt\b/g, '<').replace(/\\gt\b/g, '>');
  s = s.replace(/\\(?:times|cdot|ast)\b/g, '*').replace(/\\div\b/g, '/');
  s = s.replace(/\\lbrace|\\\{/g, '{').replace(/\\rbrace|\\\}/g, '}');
  s = s.replace(/\\mid\b|\\vert\b|\\lvert\b|\\rvert\b/g, '|');
  s = s.replace(/[−–—]/g, '-').replace(/[×·∙]/g, '*').replace(/÷/g, '/');
  s = s.replace(/≤|⩽/g, '\\le').replace(/≥|⩾/g, '\\ge').replace(/≠/g, '\\ne');
  s = s.replace(/π/g, '\\pi').replace(/√/g, '\\sqrt').replace(/±/g, '\\pm').replace(/∞/g, '\\infty');
  s = s.replace(/（/g, '(').replace(/）/g, ')').replace(/，/g, ',');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function stripUnits(s: string): string {
  let t = s.trim();
  for (let i = 0; i < 3; i++) {
    const n = t.replace(UNIT_RE, '').trim();
    if (n === t || !n) break;
    t = n;
  }
  return t;
}

// ── 토큰 ──────────────────────────────────────────────────────────────────

type Tok =
  | { k: 'num'; v: number }
  | { k: 'id'; v: string }
  | { k: 'cmd'; v: string }
  | { k: 'op'; v: string };

const GREEK = new Set(['alpha', 'beta', 'gamma', 'delta', 'theta', 'lambda', 'mu', 'omega', 'phi', 'sigma', 'tau', 'rho', 'epsilon', 'varepsilon', 'varphi']);
const FUNCS = new Set(['sin', 'cos', 'tan', 'log', 'ln', 'exp', 'sec', 'csc', 'cot']);

function tokenize(s: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ') { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const txt = s.slice(i, j);
      if ((txt.match(/\./g) || []).length > 1) return null;
      const v = Number(txt === '.' ? 'x' : txt);
      if (!Number.isFinite(v)) return null;
      out.push({ k: 'num', v });
      i = j;
      continue;
    }
    if (c === '\\') {
      let j = i + 1;
      while (j < s.length && /[a-zA-Z]/.test(s[j])) j++;
      const name = s.slice(i + 1, j);
      if (!name) { i = j + 1; continue; }
      i = j;
      if (name === 'pi') out.push({ k: 'id', v: 'π' });
      else if (name === 'infty') out.push({ k: 'id', v: '∞' });
      else if (GREEK.has(name)) out.push({ k: 'id', v: name });
      else if (name === 'le' || name === 'ge' || name === 'ne' || name === 'pm' || name === 'mp') out.push({ k: 'op', v: name });
      else if (name === 'frac' || name === 'sqrt' || FUNCS.has(name)) out.push({ k: 'cmd', v: name });
      else if (name === 'quad' || name === 'qquad') continue;
      else if (name === 'circ') out.push({ k: 'id', v: '°' });
      else if (name === 'overline' || name === 'angle' || name === 'triangle') out.push({ k: 'cmd', v: name });
      else return null;
      continue;
    }
    if (/[a-zA-Z]/.test(c)) {
      // 함수 이름을 글자로 썼을 때 (sin x, log2)
      const m = s.slice(i).match(/^(sin|cos|tan|log|ln|sqrt)/);
      if (m) { out.push({ k: 'cmd', v: m[1] }); i += m[1].length; continue; }
      out.push({ k: 'id', v: c });
      i++;
      continue;
    }
    if (/[ㄱ-ㅎ가-힣]/.test(c)) { out.push({ k: 'id', v: c }); i++; continue; }
    if (c === '<' || c === '>') {
      if (s[i + 1] === '=') { out.push({ k: 'op', v: c === '<' ? 'le' : 'ge' }); i += 2; continue; }
      out.push({ k: 'op', v: c === '<' ? 'lt' : 'gt' }); i++; continue;
    }
    if (c === '!' && s[i + 1] === '=') { out.push({ k: 'op', v: 'ne' }); i += 2; continue; }
    if ('+-*/^_(){}[]|,=!\''.includes(c)) { out.push({ k: 'op', v: c }); i++; continue; }
    return null;
  }
  return out;
}

// ── 식 트리 ───────────────────────────────────────────────────────────────

export type Node =
  | { t: 'num'; v: number }
  | { t: 'var'; v: string }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
  | { t: 'fn'; f: string; a: Node; base?: Node }
  | { t: 'tuple'; items: Node[] }
  | { t: 'pm'; a: Node; b: Node };

class Parser {
  i = 0;
  constructor(private toks: Tok[]) {}
  peek(): Tok | undefined { return this.toks[this.i]; }
  isOp(v: string): boolean { const t = this.peek(); return !!t && t.k === 'op' && t.v === v; }
  eat(v: string): boolean { if (this.isOp(v)) { this.i++; return true; } return false; }
  need(v: string): void { if (!this.eat(v)) throw new Error('need ' + v); }
  done(): boolean { return this.i >= this.toks.length; }

  expr(): Node {
    let n: Node;
    if (this.eat('-')) n = { t: 'neg', a: this.term() };
    else { this.eat('+'); n = this.term(); }
    for (;;) {
      if (this.eat('+')) n = { t: 'bin', op: '+', a: n, b: this.term() };
      else if (this.eat('-')) n = { t: 'bin', op: '-', a: n, b: this.term() };
      else if (this.isOp('pm') || this.isOp('mp')) {
        const mp = (this.peek() as Tok).v === 'mp';
        this.i++;
        const b = this.term();
        n = { t: 'pm', a: n, b: mp ? { t: 'neg', a: b } : b };
      } else return n;
    }
  }

  term(): Node {
    let n = this.unary();
    for (;;) {
      if (this.eat('*')) n = { t: 'bin', op: '*', a: n, b: this.unary() };
      else if (this.eat('/')) n = { t: 'bin', op: '/', a: n, b: this.unary() };
      else if (this.startsFactor()) n = { t: 'bin', op: '*', a: n, b: this.power() };
      else return n;
    }
  }

  unary(): Node {
    if (this.eat('-')) return { t: 'neg', a: this.unary() };
    if (this.isOp('pm')) { this.i++; return { t: 'pm', a: { t: 'num', v: 0 }, b: this.unary() }; }
    this.eat('+');
    return this.power();
  }

  startsFactor(): boolean {
    const t = this.peek();
    if (!t) return false;
    if (t.k === 'num' || t.k === 'id' || t.k === 'cmd') return true;
    return t.k === 'op' && (t.v === '(' || t.v === '{' || t.v === '[' || (t.v === '|' && !this.absOpen));
  }

  absOpen = false;

  power(): Node {
    let base = this.postfix(this.atom());
    if (this.eat('^')) {
      const ex = this.isOp('-') ? (this.i++, { t: 'neg', a: this.atomArg() } as Node) : this.atomArg();
      base = { t: 'bin', op: '^', a: base, b: ex };
    }
    return base;
  }

  postfix(n: Node): Node {
    for (;;) {
      if (this.isOp('!') ) { this.i++; n = { t: 'fn', f: 'fact', a: n }; continue; }
      if (this.isOp('\'')) { this.i++; n = { t: 'fn', f: 'prime', a: n }; continue; }
      return n;
    }
  }

  /** ^, \sqrt, \frac 의 인수: {…} 또는 한 글자(숫자는 한 자리) */
  atomArg(): Node {
    if (this.eat('{')) { const e = this.expr(); this.need('}'); return e; }
    const t = this.peek();
    if (t && t.k === 'num') {
      this.i++;
      return { t: 'num', v: t.v };
    }
    return this.atom();
  }

  /** \sqrt2, \frac12 — 숫자 한 자리만 인수 */
  digitArg(): Node {
    if (this.eat('{')) { const e = this.expr(); this.need('}'); return e; }
    const t = this.peek();
    if (t && t.k === 'num') {
      const txt = String(t.v);
      if (/^\d+$/.test(txt) && txt.length > 1) {
        // \frac12 → 1, 2 / \sqrt23 은 실제로는 √2·3 이지만 MathLive 는 항상 {} 를 쓴다
        this.toks.splice(this.i, 1, { k: 'num', v: Number(txt[0]) }, { k: 'num', v: Number(txt.slice(1)) });
      }
      const u = this.toks[this.i];
      this.i++;
      return { t: 'num', v: (u as { v: number }).v };
    }
    return this.atom();
  }

  atom(): Node {
    const t = this.peek();
    if (!t) throw new Error('eof');
    if (t.k === 'num') { this.i++; return { t: 'num', v: t.v }; }
    if (t.k === 'id') {
      this.i++;
      let name = t.v;
      if (this.eat('_')) {
        const sub = this.atomArg();
        name += '_' + (sub.t === 'num' ? sub.v : sub.t === 'var' ? sub.v : 'x');
      }
      return { t: 'var', v: name };
    }
    if (t.k === 'cmd') {
      this.i++;
      if (t.v === 'frac') { const a = this.digitArg(); const b = this.digitArg(); return { t: 'bin', op: '/', a, b }; }
      if (t.v === 'sqrt') {
        if (this.eat('[')) {
          const idx = this.expr(); this.need(']');
          const a = this.digitArg();
          return { t: 'bin', op: '^', a, b: { t: 'bin', op: '/', a: { t: 'num', v: 1 }, b: idx } };
        }
        return { t: 'fn', f: 'sqrt', a: this.digitArg() };
      }
      if (t.v === 'overline' || t.v === 'angle' || t.v === 'triangle') {
        // 선분·각 이름 — 글자 묶음을 하나의 이름으로
        const a = this.atomArg();
        return { t: 'var', v: t.v + ':' + JSON.stringify(a) };
      }
      // 삼각·로그
      let base: Node | undefined;
      if (t.v === 'log' && this.eat('_')) base = this.atomArg();
      let ex: Node | undefined;
      if (this.eat('^')) ex = this.atomArg();
      const arg = this.isOp('(') || this.isOp('{') ? this.atom() : this.power();
      let n: Node = { t: 'fn', f: t.v, a: arg, base };
      if (ex) n = { t: 'bin', op: '^', a: n, b: ex };
      return n;
    }
    if (t.k === 'op') {
      if (t.v === '(' || t.v === '[') {
        this.i++;
        const close = t.v === '(' ? ')' : ']';
        const first = this.expr();
        if (this.eat(',')) {
          const items = [first, this.expr()];
          while (this.eat(',')) items.push(this.expr());
          if (!this.eat(close)) this.need(close === ')' ? ']' : ')');
          return { t: 'tuple', items };
        }
        if (!this.eat(close)) this.need(close === ')' ? ']' : ')');
        return first;
      }
      if (t.v === '{') { this.i++; const e = this.expr(); this.need('}'); return e; }
      if (t.v === '|' && !this.absOpen) {
        this.i++;
        this.absOpen = true;
        const e = this.expr();
        this.absOpen = false;
        this.need('|');
        return { t: 'fn', f: 'abs', a: e };
      }
    }
    throw new Error('bad atom');
  }
}

function parseExpr(s: string): Node | null {
  const toks = tokenize(s);
  if (!toks || !toks.length) return null;
  try {
    const p = new Parser(toks);
    const n = p.expr();
    if (!p.done()) return null;
    return n;
  } catch {
    return null;
  }
}

// ── 값 계산 ───────────────────────────────────────────────────────────────

function fact(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

/** ± 가 있으면 값이 여러 개 — 모든 갈래를 돌려준다 */
function evalAll(n: Node, env: Record<string, number>): number[] {
  switch (n.t) {
    case 'num': return [n.v];
    case 'var': {
      if (n.v === 'π') return [Math.PI];
      if (n.v === '∞') return [Infinity];
      const v = env[n.v];
      return [v === undefined ? NaN : v];
    }
    case 'neg': return evalAll(n.a, env).map((x) => -x);
    case 'pm': {
      const a = evalAll(n.a, env); const b = evalAll(n.b, env);
      const out: number[] = [];
      for (const x of a) for (const y of b) { out.push(x + y, x - y); }
      return out;
    }
    case 'tuple': return [NaN];
    case 'fn': {
      const a = evalAll(n.a, env);
      const base = n.base ? evalAll(n.base, env)[0] : undefined;
      return a.map((x) => {
        switch (n.f) {
          case 'sqrt': return Math.sqrt(x);
          case 'abs': return Math.abs(x);
          case 'fact': return fact(x);
          case 'sin': return Math.sin(x);
          case 'cos': return Math.cos(x);
          case 'tan': return Math.tan(x);
          case 'sec': return 1 / Math.cos(x);
          case 'csc': return 1 / Math.sin(x);
          case 'cot': return 1 / Math.tan(x);
          case 'ln': return Math.log(x);
          case 'exp': return Math.exp(x);
          case 'log': return base === undefined ? Math.log10(x) : Math.log(x) / Math.log(base);
          default: return NaN;
        }
      });
    }
    case 'bin': {
      const a = evalAll(n.a, env); const b = evalAll(n.b, env);
      const out: number[] = [];
      for (const x of a) for (const y of b) {
        switch (n.op) {
          case '+': out.push(x + y); break;
          case '-': out.push(x - y); break;
          case '*': out.push(x * y); break;
          case '/': out.push(x / y); break;
          case '^': {
            // 음수의 홀수 제곱근 (∛-8)
            if (x < 0 && !Number.isInteger(y)) {
              const inv = 1 / y;
              if (Number.isInteger(Math.round(inv)) && Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2 !== 0) {
                out.push(-Math.pow(-x, y)); break;
              }
            }
            out.push(Math.pow(x, y));
            break;
          }
        }
      }
      return out;
    }
  }
}

function collectVars(n: Node, set: Set<string>): Set<string> {
  switch (n.t) {
    case 'var': if (n.v !== 'π' && n.v !== '∞') set.add(n.v); break;
    case 'neg': collectVars(n.a, set); break;
    case 'pm': case 'bin': collectVars(n.a, set); collectVars(n.b, set); break;
    case 'fn': collectVars(n.a, set); if (n.base) collectVars(n.base, set); break;
    case 'tuple': n.items.forEach((x) => collectVars(x, set)); break;
  }
  return set;
}

function close(a: number, b: number): boolean {
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
  const d = Math.abs(a - b);
  return d <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** 정해진 시험값 — 매번 같은 결과가 나오게 고정 */
const SAMPLES = [0.7312, 1.4142, 2.3719, 0.5371, 3.1173, 1.8899];
function envFor(vars: string[], k: number): Record<string, number> {
  const env: Record<string, number> = {};
  vars.forEach((v, j) => { env[v] = SAMPLES[(k + j * 2) % SAMPLES.length] + j * 0.173; });
  return env;
}

function sameMultiset(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const used = new Array(b.length).fill(false);
  for (const x of a) {
    const j = b.findIndex((y, idx) => !used[idx] && close(x, y));
    if (j < 0) return false;
    used[j] = true;
  }
  return true;
}

/** 두 식이 같은 값인가 (문자가 있으면 여러 값을 넣어 본다) */
function sameExpr(a: Node, b: Node): boolean {
  if (a.t === 'tuple' || b.t === 'tuple') {
    if (a.t !== 'tuple' || b.t !== 'tuple' || a.items.length !== b.items.length) return false;
    return a.items.every((x, i) => sameExpr(x, (b as { items: Node[] }).items[i]));
  }
  const vars = Array.from(new Set([...collectVars(a, new Set()), ...collectVars(b, new Set())])).sort();
  const rounds = vars.length ? 5 : 1;
  for (let k = 0; k < rounds; k++) {
    const env = envFor(vars, k);
    const va = uniq(evalAll(a, env));
    const vb = uniq(evalAll(b, env));
    if (va.some((x) => Number.isNaN(x)) || vb.some((x) => Number.isNaN(x))) {
      // 이 값에서 정의가 안 되면(√음수 등) 다음 값으로 — 다만 한쪽만 안 되면 다른 식
      if (va.every((x) => Number.isNaN(x)) && vb.every((x) => Number.isNaN(x))) continue;
      return false;
    }
    if (!sameMultiset(va, vb)) return false;
  }
  return true;
}

function uniq(xs: number[]): number[] {
  const out: number[] = [];
  for (const x of xs) if (!out.some((y) => close(x, y))) out.push(x);
  return out;
}

// ── 답 한 덩어리: 식 / 등식 / 부등식 ───────────────────────────────────────

type Rel = 'eq' | 'lt' | 'le' | 'gt' | 'ge' | 'ne';
type Piece =
  | { kind: 'expr'; e: Node }
  | { kind: 'rel'; sides: Node[]; ops: Rel[] }
  | { kind: 'text'; s: string };

const REL_OPS: Record<string, Rel> = { '=': 'eq', lt: 'lt', le: 'le', gt: 'gt', ge: 'ge', ne: 'ne' };

function splitTop(s: string, seps: string[]): string[] {
  const out: string[] = [];
  let depth = 0; let abs = false; let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
    else if (c === '|') abs = !abs;
    if (depth === 0 && !abs) {
      const sep = seps.find((x) => s.startsWith(x, i));
      if (sep) { out.push(cur); cur = ''; i += sep.length - 1; continue; }
    }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x.length > 0);
}

function parsePiece(raw: string): Piece {
  const s = stripUnits(raw.trim());
  const toks = tokenize(s);
  if (!toks) return { kind: 'text', s: textKey(s) };
  // 관계 기호로 나눈다
  const sides: string[] = [];
  const ops: Rel[] = [];
  let cur = '';
  let i = 0;
  let depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    if (c === ')' || c === '}' || c === ']') depth--;
    let op: Rel | null = null; let len = 0;
    if (depth === 0) {
      if (s.startsWith('\\le', i) && !/[a-zA-Z]/.test(s[i + 3] || '')) { op = 'le'; len = 3; }
      else if (s.startsWith('\\ge', i) && !/[a-zA-Z]/.test(s[i + 3] || '')) { op = 'ge'; len = 3; }
      else if (s.startsWith('\\ne', i) && !/[a-zA-Z]/.test(s[i + 3] || '')) { op = 'ne'; len = 3; }
      else if (s.startsWith('<=', i)) { op = 'le'; len = 2; }
      else if (s.startsWith('>=', i)) { op = 'ge'; len = 2; }
      else if (s.startsWith('!=', i)) { op = 'ne'; len = 2; }
      else if (c === '<') { op = 'lt'; len = 1; }
      else if (c === '>') { op = 'gt'; len = 1; }
      else if (c === '=') { op = 'eq'; len = 1; }
    }
    if (op) { sides.push(cur); ops.push(op); cur = ''; i += len; continue; }
    cur += c; i++;
  }
  sides.push(cur);
  const nodes = sides.map((x) => parseExpr(x));
  if (nodes.some((n) => !n)) return { kind: 'text', s: textKey(s) };
  if (!ops.length) return { kind: 'expr', e: nodes[0] as Node };
  return { kind: 'rel', sides: nodes as Node[], ops };
}

void REL_OPS;

function textKey(s: string): string {
  return s.replace(/[\s{}$\\]/g, '').replace(/[.。]$/, '').toLowerCase();
}

function isSingleVar(n: Node): string | null {
  return n.t === 'var' && n.v !== 'π' && n.v !== '∞' ? n.v : null;
}

const FLIP: Record<Rel, Rel> = { eq: 'eq', ne: 'ne', lt: 'gt', le: 'ge', gt: 'lt', ge: 'le' };

function test(op: Rel, a: number, b: number): boolean {
  const eps = 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  switch (op) {
    case 'eq': return Math.abs(a - b) <= eps;
    case 'ne': return Math.abs(a - b) > eps;
    case 'lt': return a < b - eps;
    case 'le': return a <= b + eps;
    case 'gt': return a > b + eps;
    case 'ge': return a >= b - eps;
  }
}

/** 등식 A=B 를 「한 문자 = 값」 꼴이면 (문자, 값) 으로 */
function asAssignment(p: Piece): { v: string; e: Node } | null {
  if (p.kind !== 'rel' || p.ops.length !== 1 || p.ops[0] !== 'eq') return null;
  const [l, r] = p.sides;
  const lv = isSingleVar(l); const rv = isSingleVar(r);
  if (lv && !collectVars(r, new Set()).has(lv)) return { v: lv, e: r };
  if (rv && !collectVars(l, new Set()).has(rv)) return { v: rv, e: l };
  return null;
}

/** 한 문자에 대한 부등식이면 그 문자 */
function relVar(p: Piece): string | null {
  if (p.kind !== 'rel') return null;
  const vs = new Set<string>();
  p.sides.forEach((n) => collectVars(n, vs));
  return vs.size === 1 ? Array.from(vs)[0] : null;
}

function truthAt(p: Piece & { kind: 'rel' }, env: Record<string, number>): boolean | null {
  const vals = p.sides.map((n) => evalAll(n, env));
  if (vals.some((v) => v.length !== 1 || Number.isNaN(v[0]))) return null;
  for (let i = 0; i < p.ops.length; i++) if (!test(p.ops[i], vals[i][0], vals[i + 1][0])) return false;
  return true;
}

function constsOf(n: Node, out: number[]): void {
  const vs = collectVars(n, new Set());
  if (!vs.size) { const v = evalAll(n, {}); if (v.length === 1 && Number.isFinite(v[0])) out.push(v[0]); return; }
  if (n.t === 'bin' || n.t === 'pm') { constsOf(n.a, out); constsOf(n.b, out); }
  else if (n.t === 'neg') { const t: number[] = []; constsOf(n.a, t); t.forEach((x) => out.push(x, -x)); }
}

function samePiece(a: Piece, b: Piece): boolean {
  if (a.kind === 'text' || b.kind === 'text') {
    const ka = a.kind === 'text' ? a.s : null; const kb = b.kind === 'text' ? b.s : null;
    return ka !== null && kb !== null && ka === kb;
  }
  if (a.kind === 'expr' && b.kind === 'expr') return sameExpr(a.e, b.e);

  // 「x=3」 ↔ 「3」
  const aa = asAssignment(a); const ba = asAssignment(b);
  if (a.kind === 'expr' && ba) return sameExpr(a.e, ba.e);
  if (b.kind === 'expr' && aa) return sameExpr(aa.e, b.e);
  if (a.kind !== 'rel' || b.kind !== 'rel') return false;

  if (aa && ba) return aa.v === ba.v && sameExpr(aa.e, ba.e);

  const allEq = (p: Piece & { kind: 'rel' }) => p.ops.every((o) => o === 'eq');
  if (allEq(a) && allEq(b) && a.ops.length === 1 && b.ops.length === 1) {
    // 일반 등식 — (좌-우) 가 상수배로 같으면 같은 식 (y=-2x+5 ↔ 2x+y=5)
    const fa: Node = { t: 'bin', op: '-', a: a.sides[0], b: a.sides[1] };
    const fb: Node = { t: 'bin', op: '-', a: b.sides[0], b: b.sides[1] };
    const vars = Array.from(new Set([...collectVars(fa, new Set()), ...collectVars(fb, new Set())])).sort();
    let ratio: number | null = null;
    for (let k = 0; k < 6; k++) {
      const env = envFor(vars, k);
      const x = evalAll(fa, env); const y = evalAll(fb, env);
      if (x.length !== 1 || y.length !== 1 || Number.isNaN(x[0]) || Number.isNaN(y[0])) return false;
      if (Math.abs(x[0]) < 1e-12 && Math.abs(y[0]) < 1e-12) continue;
      if (Math.abs(y[0]) < 1e-12) return false;
      const r = x[0] / y[0];
      if (ratio === null) ratio = r; else if (!close(ratio, r)) return false;
    }
    return ratio !== null || vars.length === 0;
  }

  // 부등식 — 한 문자짜리는 여러 점에서 참·거짓을 맞춰 본다
  const va = relVar(a); const vb = relVar(b);
  if (va && vb && va === vb) {
    const pts: number[] = [];
    [...a.sides, ...b.sides].forEach((n) => constsOf(n, pts));
    const probe: number[] = [-1000, 1000, 0];
    for (const c of pts) probe.push(c, c - 1e-4, c + 1e-4, c - 0.5, c + 0.5);
    for (let x = -20; x <= 20; x += 0.37) probe.push(x);
    for (const x of probe) {
      const ta = truthAt(a, { [va]: x }); const tb = truthAt(b, { [vb]: x });
      if (ta === null || tb === null) continue;
      if (ta !== tb) return false;
    }
    return true;
  }
  // 여러 문자 관계식 — 기호를 한쪽 방향으로 맞춰 칸별 비교
  if (a.ops.length === b.ops.length) {
    const direct = a.ops.every((o, i) => o === b.ops[i]) && a.sides.every((n, i) => sameExpr(n, b.sides[i]));
    if (direct) return true;
    const rs = [...b.sides].reverse(); const ro = [...b.ops].reverse().map((o) => FLIP[o]);
    return a.ops.every((o, i) => o === ro[i]) && a.sides.every((n, i) => sameExpr(n, rs[i]));
  }
  return false;
}

// ── 여러 개 · 소문항 ──────────────────────────────────────────────────────

/** 「x=1±√2」 같은 ± 를 갈래로 펼친다 (식 하나 → 값 여러 개) */
function expandPm(p: Piece): Piece[] {
  const hasPm = (n: Node): boolean => n.t === 'pm' || (n.t === 'bin' && (hasPm(n.a) || hasPm(n.b))) || (n.t === 'neg' && hasPm(n.a)) || (n.t === 'fn' && hasPm(n.a));
  const split = (n: Node): Node[] => {
    switch (n.t) {
      case 'pm': return [...split(n.a).flatMap((x) => split(n.b).map((y) => ({ t: 'bin', op: '+', a: x, b: y } as Node))),
        ...split(n.a).flatMap((x) => split(n.b).map((y) => ({ t: 'bin', op: '-', a: x, b: y } as Node)))];
      case 'bin': return split(n.a).flatMap((x) => split(n.b).map((y) => ({ ...n, a: x, b: y })));
      case 'neg': return split(n.a).map((x) => ({ t: 'neg', a: x } as Node));
      case 'fn': return split(n.a).map((x) => ({ ...n, a: x }));
      default: return [n];
    }
  };
  if (p.kind === 'expr' && hasPm(p.e)) return split(p.e).map((e) => ({ kind: 'expr', e }));
  const as = asAssignment(p);
  if (as && hasPm(as.e)) return split(as.e).map((e) => ({ kind: 'rel', sides: [{ t: 'var', v: as.v }, e], ops: ['eq'] }));
  return [p];
}

function piecesOf(s: string): Piece[] {
  // 「또는」·「,」·「;」 로 나눈 답 여러 개 (괄호 안의 쉼표는 좌표라 안 나눔)
  const parts = splitTop(s.replace(/또는|혹은|그리고|and|or/g, ','), [',', ';', '\\quad']);
  return parts.flatMap((x) => expandPm(parsePiece(x)));
}

function sameList(a: Piece[], b: Piece[]): boolean {
  if (a.length !== b.length || !a.length) return false;
  const used = new Array(b.length).fill(false);
  for (const x of a) {
    const j = b.findIndex((y, idx) => !used[idx] && samePiece(x, y));
    if (j < 0) return false;
    used[j] = true;
  }
  return true;
}

/** (1) … (2) … 로 나뉜 소문항 답 */
export function splitParts(s: string): string[] | null {
  const re = /\(\s*(\d)\s*\)/g;
  const marks: { n: number; at: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) marks.push({ n: Number(m[1]), at: m.index, end: m.index + m[0].length });
  if (marks.length < 2 || marks[0].n !== 1 || s.slice(0, marks[0].at).trim()) return null;
  if (!marks.every((x, i) => x.n === i + 1)) return null;
  return marks.map((x, i) => s.slice(x.end, i + 1 < marks.length ? marks[i + 1].at : s.length).trim());
}

// ── 정답 데이터 정리 ───────────────────────────────────────────────────────

/** 정답 칸의 흔한 오염 걷기: 「{9}」·「[해설]…」 꼬리·바깥 $ */
export function cleanCorrectAnswer(raw: string): string {
  let s = String(raw ?? '').trim();
  // 정답 칸 뒤에 붙어 들어온 해설·출처 꼬리
  const cut = s.search(/\$?\s*\[\s*(해설|풀이|출처)\s*\]/);
  if (cut >= 0) s = s.slice(0, cut);
  s = s.replace(/^\$+|\$+$/g, '').trim();
  // 짝 안 맞는 바깥 중괄호
  if (/^\{[^{}]*\}?$/.test(s)) s = s.replace(/^\{|\}$/g, '');
  else if (/^[^{}]*\}$/.test(s)) s = s.slice(0, -1);
  return s.trim();
}

/** 정답이 아직 사람이 적어야 하는 상태(해설참조 등)인가 */
export function isPlaceholderAnswer(raw: string): boolean {
  const s = cleanCorrectAnswer(raw).replace(/\s/g, '');
  return !s || /^(해설참조|풀이참조|해설|풀이|정답없음|-|—)$/.test(s);
}

// ── 바깥으로 ──────────────────────────────────────────────────────────────

/**
 * 학생 답이 정답과 같은가. 언제나 true/false.
 * (빈 답은 호출하는 쪽에서 미응답으로 처리)
 */
export function mathAnswersEqual(studentRaw: string, correctRaw: string): boolean {
  const correct = cleanCorrectAnswer(correctRaw);
  const student = String(studentRaw ?? '').trim();
  if (!student || !correct) return false;

  const cParts = splitParts(correct);
  if (cParts) {
    const sParts = splitParts(student) ?? student.split(/\s*\|\|\s*/);
    if (sParts.length !== cParts.length) return false;
    return cParts.every((c, i) => mathAnswersEqual(sParts[i], c));
  }

  const c = cleanMath(correct);
  const st = cleanMath(student);
  if (textKey(c) === textKey(st)) return true;
  return sameList(piecesOf(st), piecesOf(c));
}

/** 정답 꼴을 보고 소문항이 몇 개인지 (입력칸 수) */
export function partCount(correctRaw: string): number {
  const p = splitParts(cleanCorrectAnswer(correctRaw));
  return p ? p.length : 1;
}
