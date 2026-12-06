import { describe, expect, it } from 'vitest';
import {
  bookPrefixOf, buildAnalysisTree, fillList, judgeType, levelOfRecent, parseScope, recentScore,
  resolveResultTypeCode, thinList, type ResultRow,
} from './student-mastery';

const row = (ok: boolean, at: string, d: number | null = 5, code = 'MS07-01-01-01-01'): ResultRow =>
  ({ code, d, ok, at, pid: `${code}-${at}`, examId: null });

describe('매쓰홀릭 판정 (최근 5문항 가중합 6·6·4·2·1)', () => {
  const lv = (pat: string) => levelOfRecent([...pat].map((c) => c === 'O'));
  it('실측 패턴 — 08 §15 표', () => {
    // 매쓰홀릭 실측 60패턴 중 경계 근처
    expect(lv('OOO')).toBe('master');      // 16
    expect(lv('XOOOO')).toBe('master');    // 17
    expect(lv('OXOOO')).toBe('good');      // 15
    expect(lv('OO')).toBe('good');         // 12
    expect(lv('OXOO')).toBe('good');       // 10
    expect(lv('XXOOO')).toBe('good');      // 13
    expect(lv('XOO')).toBe('shaky');       // 8
    expect(lv('OOOXO')).toBe('shaky');     // 7
    expect(lv('OOOOX')).toBe('shaky');     // 7
    expect(lv('XOXOX')).toBe('shaky');     // -4
    expect(lv('OXXOX')).toBe('weak');      // -5
    expect(lv('OXXXO')).toBe('weak');      // -5
    expect(lv('X')).toBe('weak');          // -6
    expect(lv('XX')).toBe('weak');         // -12
    expect(lv('OOXXX')).toBe('severe');    // -13
    expect(lv('XXX')).toBe('severe');      // -16
  });
  it('1문항 맞힘은 보류, 없으면 미학습', () => {
    expect(lv('O')).toBe('thin');
    expect(lv('')).toBe('none');
  });
  it('5문항보다 오래된 결과는 안 본다', () => {
    expect(lv('XXXXXOOOOO')).toBe('master');
    expect(recentScore([true, true, true, true, true, true])).toBe(19);
  });
  it('judgeType — 정답률은 범위 전체, 단계는 최근 5', () => {
    const j = judgeType(['2026-10-01', '2026-10-02', '2026-10-03', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
      .map((at, i) => row(i >= 3, at)));
    expect(j.n).toBe(7);
    expect(j.pct).toBe(57);
    expect(j.recent).toEqual([false, false, true, true, true, true].slice(-5));
    expect(j.level).toBe('master');    // XOOOO
  });
});

describe('resolveResultTypeCode', () => {
  it('지금 분류 → 고정 코드 → 채점행 코드', () => {
    expect(resolveResultTypeCode('MS07-01', 'MS07-02', 'MS07-03')).toBe('MS07-01');
    expect(resolveResultTypeCode(null, 'MS07-02', 'MS07-03')).toBe('MS07-02');
    expect(resolveResultTypeCode('', '', 'MS07-03')).toBe('MS07-03');
    expect(resolveResultTypeCode('X1', null, null)).toBeNull();
  });
});

describe('buildAnalysisTree · fillList', () => {
  const names = [
    { code: 'MS07-01', depth: 2, name: '다항식' },
    { code: 'MS07-01-01', depth: 3, name: '다항식의 연산' },
    { code: 'MS07-01-01-01', depth: 4, name: '덧셈과 뺄셈' },
    { code: 'MS07-01-01-01-01', depth: 5, name: '유형 A' },
    { code: 'MS07-01-01-01-02', depth: 5, name: '유형 B' },
    { code: 'MS07-02', depth: 2, name: '방정식' },
  ];
  const A = 'MS07-01-01-01-01'; const B = 'MS07-01-01-01-02';
  const rows: ResultRow[] = [
    row(false, '2026-12-01', 5, A), row(false, '2026-12-02', 5, A), row(true, '2026-12-03', 5, A),
    row(true, '2026-12-01', 5, B),
    row(true, '2026-12-01', 5, 'MS99-01-01'),     // 트리에 없는 코드
  ];
  const { roots, unplaced } = buildAnalysisTree(names, rows);
  it('결과 있는 가지만, 단원까지 합산', () => {
    expect(roots.map((r) => r.code)).toEqual(['MS07-01']);
    expect(roots[0].n).toBe(4);
    expect(unplaced).toBe(1);
  });
  it('채울 것 = 약한 유형, 보류는 따로', () => {
    expect(fillList(roots).map((n) => n.code)).toEqual([A]);
    expect(thinList(roots).map((n) => n.code)).toEqual([B]);
  });
});

describe('범위', () => {
  it('parseScope', () => {
    expect(parseScope('weeks:4')).toEqual({ kind: 'weeks', weeks: 4 });
    expect(parseScope('weeks:99')).toEqual({ kind: 'all' });
    expect(parseScope('book:코어 블랙')).toEqual({ kind: 'book', prefix: '코어 블랙' });
    expect(parseScope('course:15425b60-6d50-4f32-ad26-6831001187fe').kind).toBe('course');
    expect(parseScope(null)).toEqual({ kind: 'all' });
  });
  it('bookPrefixOf', () => {
    expect(bookPrefixOf('코어 블랙 공통수학1 03 이차방정식')).toBe('코어 블랙');
    expect(bookPrefixOf('빈출유형 트레이닝 공통수학1 베이직 · 1회 다항식 · 확인')).toBe('빈출유형 트레이닝');
    expect(bookPrefixOf('25-3-1-F 엄궁중')).toBeNull();
  });
});
