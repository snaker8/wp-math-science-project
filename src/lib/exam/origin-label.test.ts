import { describe, expect, it } from 'vitest';
import { buildVariantOrigin, buildOrigin, formatOriginTitle } from './origin-label';

describe('formatOriginTitle', () => {
  it('학교기출 고등', () => {
    expect(formatOriginTitle('21-1-1-F 상산고 수학상', 'school')).toBe('상산고 2021 고1-1 기말 수학상');
  });
  it('학교기출 중학교', () => {
    expect(formatOriginTitle('24-2-2-M 인지중 수학', 'school')).toBe('인지중 2024 중2-2 중간 수학');
  });
  it('모의고사', () => {
    expect(formatOriginTitle('25-05 교육청 고3 확률과 통계', 'mock')).toBe('2025년 5월 교육청 고3 확률과 통계');
  });
  it('형식이 다르면 제목 그대로', () => {
    expect(formatOriginTitle('쎈 공통수학1', 'textbook')).toBe('쎈 공통수학1');
  });
});

describe('buildOrigin', () => {
  it('번호를 붙인다', () => {
    expect(buildOrigin({ title: '24-1-2-F 상산고 공통수학1', exam_type: '학교기출' }, 14)).toEqual({
      label: '상산고 2024 고1-2 기말 공통수학1 14번',
      kind: 'school',
    });
  });
  it('유사·변형 시험지는 출처가 아니다', () => {
    expect(buildOrigin({ title: '23-1-2-F 만덕고 수학(하) (유사1)', exam_type: '학교기출' }, 3)).toBeNull();
  });
  it('진단평가·출제 시험지는 출처가 아니다', () => {
    expect(buildOrigin({ title: '진단평가A', exam_type: '진단평가' }, 1)).toBeNull();
    expect(buildOrigin({ title: '공통수학1 6단계', exam_type: null }, 1)).toBeNull();
  });
});

describe('buildVariantOrigin — 문제은행 숫자변형', () => {
  it('학교기출 원문제 → 「… 변형」', () => {
    expect(buildVariantOrigin('22-1-1-F 휘문고 수학상 15번 숫자변형')).toEqual({ label: '휘문고 2022 고1-1 기말 수학상 15번 변형', kind: 'school' });
  });
  it('모의고사·교재 원문제', () => {
    expect(buildVariantOrigin('25-09 교육청 고1 15번 숫자변형')).toEqual({ label: '2025년 9월 교육청 고1 15번 변형', kind: 'mock' });
    expect(buildVariantOrigin('완쏠 유형 공통수학1 합본 120번 숫자변형')?.kind).toBe('textbook');
  });
  it('형식이 아니면 출처 없음', () => {
    expect(buildVariantOrigin('문제은행')).toBeNull();
    expect(buildVariantOrigin(null)).toBeNull();
  });
});
