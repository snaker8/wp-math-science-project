// ============================================================================
// 학생 분석 — 범위별 숙달 · 채울 것 (docs/PLAN_STUDENT_ANALYSIS.md S2)
// ----------------------------------------------------------------------------
// 채점 원본(B라인 session_results)을 그때그때 센다. DB 숙달(student_node_status, α/β/γ 누적)은
// 건드리지 않는다 — 이 파일은 읽을 때 범위(전체·교재·최근 N주)를 걸러 세는 쪽이다.
//
// ★ 판정 기준은 mastery-bands.ts 7단계(반 숙달 판과 같은 것) — 화면마다 다르게 보이지 않게.
//   여기에 두 가지만 더한다:
//   ① 최근 가중 — 같은 묶음 안에서 최신 결과일수록 무겁다 (다시 풀어 맞히면 올라간다)
//   ② 난이도 가중 — 어려운 걸 맞힌 건 더, 쉬운 걸 틀린 건 더 친다
//   판정 보류(3문항 미만)·마스터 자격(5문항)은 실제 문항 수로 센다 — 가중으로 부풀리지 않는다.
// ★ 유형 코드 = 지금 분류 → 없으면 출제 때 고정 코드 → 없으면 채점행 코드 (resolveResultTypeCode).
//   12-06 실측: 채점 1,538건 중 420건이 고정 코드 ≠ 지금 분류 (12/02 수학비서 트리 변경 등).
// ============================================================================

import { isWeakLevel, levelOfRecent, recentScore, RECENT_WEIGHTS, type CellLevel } from '@/lib/class/mastery-bands';

/**
 * 판정 = 최근 5문항 가중합 (매쓰홀릭 유형분석 실측 규칙, docs/benchmark/matholic/08 §15).
 *   최신부터 가중치 6·6·4·2·1, 맞으면 +, 틀리면 −.
 *   ≥16 마스터 · 10~15 잘함 · −4~9 불안정 · −12~−5 약점 · ≤−13 심각.
 *   1문항만 맞힘 → 판정 보류. 1문항 틀림 → 약점(−6).
 *   기간·누적 정답률이 아니다 — 예전 오답은 5문항 지나면 빠진다 (다시 풀어 맞히면 올라간다).
 */
export { RECENT_WEIGHTS, recentScore, levelOfRecent } from '@/lib/class/mastery-bands';

export interface ResultRow {
  /** 유형 코드 (MS…) */
  code: string;
  /** 난이도 1~10, 미상 null */
  d: number | null;
  ok: boolean;
  /** 채점 시각 ISO */
  at: string;
  pid: string;
  examId: string | null;
}

export interface Judged {
  /** 실제 채점 문항 수 (범위 안 전체) */
  n: number;
  correct: number;
  /** 정답률 0~100 (문항 0이면 null) */
  pct: number | null;
  /** 최근 5문항 가중합 (유형 칸만, 묶음 노드는 null) */
  score: number | null;
  level: CellLevel;
  /** 최근 결과 (오래된 → 최신), 최대 5개 */
  recent: boolean[];
  lastAt: string | null;
  /** 묶음 노드(단원): 아래 유형들의 단계 분포 */
  dist?: Partial<Record<CellLevel, number>>;
}

export function resolveResultTypeCode(
  current: string | null | undefined,
  snapshot: string | null | undefined,
  rowCode: string | null | undefined,
): string | null {
  for (const c of [current, snapshot, rowCode]) {
    if (c && c.startsWith('MS')) return c;
  }
  return null;
}

function byTime(a: ResultRow, b: ResultRow) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; }

/** 유형 하나 판정 */
export function judgeType(rows: ResultRow[]): Judged {
  const n = rows.length;
  if (n === 0) return { n: 0, correct: 0, pct: null, score: null, level: 'none', recent: [], lastAt: null };
  const sorted = [...rows].sort(byTime);
  const oks = sorted.map((r) => r.ok);
  const correct = oks.filter(Boolean).length;
  return {
    n, correct, pct: Math.round((correct * 100) / n),
    score: recentScore(oks), level: levelOfRecent(oks),
    recent: oks.slice(-RECENT_WEIGHTS.length),
    lastAt: sorted[n - 1].at || null,
  };
}

/** 묶음(단원) — 단계는 매기지 않고 아래 유형 분포 + 정답률 */
export function judgeGroup(rows: ResultRow[], childLevels: CellLevel[]): Judged {
  const n = rows.length;
  const correct = rows.filter((r) => r.ok).length;
  const dist: Partial<Record<CellLevel, number>> = {};
  for (const l of childLevels) dist[l] = (dist[l] ?? 0) + 1;
  const last = rows.reduce<string | null>((m, r) => (!m || r.at > m ? r.at : m), null);
  return { n, correct, pct: n ? Math.round((correct * 100) / n) : null, score: null, level: 'none', recent: [], lastAt: last, dist };
}

// ── 트리 ────────────────────────────────────────────────────────────────────

export interface TreeName { code: string; depth: number; name: string }

export interface AnalysisNode extends Judged {
  code: string;
  depth: number;
  name: string;
  children: AnalysisNode[];
}

/** code 가 node 아래(자기 자신 포함)인가 */
export function underCode(code: string, node: string): boolean {
  return code === node || code.startsWith(node + '-');
}

/**
 * 과목 하나의 트리(대단원 depth2 → … → 유형 depth5)에 결과를 올린다.
 * 결과가 하나도 없는 가지는 뺀다(판은 반 숙달 판이 보여 준다 — 여기는 「이 학생이 푼 것」).
 * 트리에 없는 코드(낡은 코드 등)는 unplaced 로 센다.
 */
export function buildAnalysisTree(names: TreeName[], rows: ResultRow[]): { roots: AnalysisNode[]; unplaced: number } {
  const byDepth = new Map<number, TreeName[]>();
  for (const t of names) {
    const arr = byDepth.get(t.depth) ?? [];
    arr.push(t);
    byDepth.set(t.depth, arr);
  }
  const known = new Set(names.map((t) => t.code));
  let unplaced = 0;
  const placed: ResultRow[] = [];
  for (const r of rows) {
    // 코드 자체가 트리에 있거나, 조상 중 하나라도 있으면 놓는다
    const parts = r.code.split('-');
    let ok = false;
    for (let k = parts.length; k >= 2 && !ok; k -= 1) if (known.has(parts.slice(0, k).join('-'))) ok = true;
    if (ok) placed.push(r); else unplaced += 1;
  }

  const build = (t: TreeName, pool: ResultRow[]): AnalysisNode | null => {
    const mine = pool.filter((r) => underCode(r.code, t.code));
    if (mine.length === 0) return null;
    const kids = (byDepth.get(t.depth + 1) ?? [])
      .filter((c) => c.code.startsWith(t.code + '-'))
      .map((c) => build(c, mine))
      .filter((x): x is AnalysisNode => !!x);
    if (kids.length === 0) return { code: t.code, depth: t.depth, name: t.name, children: [], ...judgeType(mine) };
    // 아래 유형에 못 놓인 문항(소단원까지만 분류)은 「유형 미지정」 칸으로
    const covered = new Set(kids.flatMap((k) => mine.filter((r) => underCode(r.code, k.code))));
    const rest = mine.filter((r) => !covered.has(r));
    if (rest.length > 0) kids.push({ code: t.code + '-?', depth: t.depth + 1, name: '유형 미지정', children: [], ...judgeType(rest) });
    const leafLevels: CellLevel[] = [];
    const walk = (x: AnalysisNode) => { if (x.children.length === 0) leafLevels.push(x.level); else x.children.forEach(walk); };
    kids.forEach(walk);
    return { code: t.code, depth: t.depth, name: t.name, children: kids, ...judgeGroup(mine, leafLevels) };
  };

  const minDepth = Math.min(...names.map((t) => t.depth));
  const roots = (byDepth.get(minDepth) ?? [])
    .map((t) => build(t, placed))
    .filter((x): x is AnalysisNode => !!x);
  return { roots, unplaced };
}

const SEVERITY: Partial<Record<CellLevel, number>> = { severe: 3, weak: 2, shaky: 1 };

/** 가장 깊은 노드(유형, 없으면 소단원)만 모은다 */
export function leaves(roots: AnalysisNode[]): AnalysisNode[] {
  const out: AnalysisNode[] = [];
  const walk = (n: AnalysisNode) => { if (n.children.length === 0) out.push(n); else n.children.forEach(walk); };
  roots.forEach(walk);
  return out;
}

/** 채울 것 — 불안정·약점·심각, 심한 순 → 점수 낮은 순 → 문항 많은 순 */
export function fillList(roots: AnalysisNode[]): AnalysisNode[] {
  return leaves(roots)
    .filter((n) => isWeakLevel(n.level))
    .sort((a, b) => (SEVERITY[b.level] ?? 0) - (SEVERITY[a.level] ?? 0)
      || (a.score ?? 0) - (b.score ?? 0) || b.n - a.n);
}

/** 더 풀어 봐야 할 것 — 판정 보류, 틀린 게 있는 것 먼저 */
export function thinList(roots: AnalysisNode[]): AnalysisNode[] {
  return leaves(roots)
    .filter((n) => n.level === 'thin')
    .sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0) || b.n - a.n);
}

// ── 범위 ────────────────────────────────────────────────────────────────────

export type AnalysisScope =
  | { kind: 'all' }
  | { kind: 'weeks'; weeks: number }
  | { kind: 'course'; courseId: string }
  | { kind: 'book'; prefix: string };

export function parseScope(raw: string | null | undefined): AnalysisScope {
  const s = (raw ?? '').trim();
  let m = /^weeks:(\d{1,2})$/.exec(s);
  if (m) { const w = Number(m[1]); if (w >= 1 && w <= 52) return { kind: 'weeks', weeks: w }; }
  m = /^course:([0-9a-f-]{36})$/i.exec(s);
  if (m) return { kind: 'course', courseId: m[1] };
  if (s.startsWith('book:') && s.length > 5 && s.length <= 60) return { kind: 'book', prefix: s.slice(5) };
  return { kind: 'all' };
}

/** 시험지 제목 → 교재 묶음 이름 (코어 블랙 · 빈출유형 트레이닝 …). 해당 없으면 null */
export function bookPrefixOf(title: string | null | undefined): string | null {
  const t = (title ?? '').trim();
  const m = /^(코어\s*(?:블랙|블루|옐로우))/.exec(t) || /^(빈출유형\s*트레이닝)/.exec(t);
  return m ? m[1].replace(/\s+/g, ' ') : null;
}
