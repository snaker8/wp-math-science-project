import { describe, it, expect } from 'vitest';
import { mathAnswersEqual as eq, cleanCorrectAnswer, splitParts, isPlaceholderAnswer } from './math-answer';

describe('수식 단답 — 꼴이 달라도 값이 같으면 정답', () => {
  it('정수·소수·분수', () => {
    expect(eq('12', '12')).toBe(true);
    expect(eq('-4', '$-4$')).toBe(true);
    expect(eq('\\frac{2}{4}', '\\dfrac{1}{2}')).toBe(true);
    expect(eq('0.5', '\\frac{1}{2}')).toBe(true);
    expect(eq('1/2', '\\dfrac12')).toBe(true);
    expect(eq('-\\frac{12}{35}', '-\\frac{12}{35}')).toBe(true);
    expect(eq('\\frac{-12}{35}', '-\\frac{12}{35}')).toBe(true);
    expect(eq('\\frac{12}{35}', '-\\frac{12}{35}')).toBe(false);
    expect(eq('13', '12')).toBe(false);
  });

  it('루트', () => {
    expect(eq('5\\sqrt{2}', '5\\sqrt{2}')).toBe(true);
    expect(eq('\\sqrt{50}', '5\\sqrt{2}')).toBe(true);
    expect(eq('\\frac{1}{\\sqrt{3}}', '\\dfrac{\\sqrt{3}}{3}')).toBe(true);
    expect(eq('-\\frac{\\sqrt{2}}{2}', '-\\dfrac{\\sqrt2}{2}')).toBe(true);
    expect(eq('14\\sqrt{2}+10', '10+14\\sqrt{2}')).toBe(true);
    expect(eq('\\frac{4\\sqrt{34}}{25}', '\\dfrac{4\\sqrt{34}}{25}')).toBe(true);
    expect(eq('1.414', '\\sqrt{2}')).toBe(false);
    expect(eq('\\sqrt[3]{-8}', '-2')).toBe(true);
  });

  it('π', () => {
    expect(eq('12\\pi', '12\\pi')).toBe(true);
    expect(eq('\\frac{13\\pi}{6}', '\\dfrac{13}{6}\\pi')).toBe(true);
    expect(eq('12', '12\\pi')).toBe(false);
  });

  it('여러 개 — 순서 무관', () => {
    expect(eq('5, 7', '7$,$5')).toBe(true);
    expect(eq('4, -2, \\frac{1}{2}', '\\dfrac{1}{2}$,$4$,$-2')).toBe(true);
    expect(eq('5', '7$,$5')).toBe(false);
    expect(eq('ㄷ, ㄱ', 'ㄱ, ㄷ')).toBe(true);
    expect(eq('ㄱ, ㄴ', 'ㄱ, ㄷ')).toBe(false);
  });

  it('좌표는 순서대로', () => {
    expect(eq('(1, 2)', '\\left(1,2\\right)')).toBe(true);
    expect(eq('(2, 1)', '\\left(1,2\\right)')).toBe(false);
  });

  it('등식', () => {
    expect(eq('x=3', 'x=3')).toBe(true);
    expect(eq('3', 'x=3')).toBe(true);
    expect(eq('a=\\frac{8}{6}', 'a=\\dfrac{4}{3}')).toBe(true);
    expect(eq('y=-2x+5', 'y=-2x+5')).toBe(true);
    expect(eq('2x+y=5', 'y=-2x+5')).toBe(true);
    expect(eq('y=2x+5', 'y=-2x+5')).toBe(false);
    expect(eq('y=\\frac{4}{3}x', 'y=\\dfrac{4}{3}x')).toBe(true);
    expect(eq('x=-1, y=-1', 'x=-1$,$y=-1')).toBe(true);
  });

  it('부등식', () => {
    expect(eq('k>\\frac{133}{12}', 'k>\\dfrac{133}{12}')).toBe(true);
    expect(eq('\\frac{133}{12}<k', 'k>\\dfrac{133}{12}')).toBe(true);
    expect(eq('k\\ge\\frac{133}{12}', 'k>\\dfrac{133}{12}')).toBe(false);
    expect(eq('-2\\le x<5', '-2≤x<5')).toBe(true);
    expect(eq('-2<x<5', '-2≤x<5')).toBe(false);
    expect(eq('x\\le 3', 'x≤3')).toBe(true);
  });

  it('±', () => {
    expect(eq('1+\\sqrt{2}, 1-\\sqrt{2}', 'x=1\\pm\\sqrt{2}')).toBe(true);
    expect(eq('x=1\\pm\\sqrt{2}', '1\\pm\\sqrt2')).toBe(true);
  });

  it('문자식', () => {
    expect(eq('(x+1)(x-1)', 'x^{2}-1')).toBe(true);
    expect(eq('x^2+2x+1', '(x+1)^2')).toBe(true);
    expect(eq('x^2+2x', '(x+1)^2')).toBe(false);
    expect(eq('2^{10}', '1024')).toBe(true);
  });

  it('단위·꼴 잡음', () => {
    expect(eq('5', '5개')).toBe(true);
    expect(eq('60', '60^{\\circ}')).toBe(true);
    expect(eq('9', '{9}')).toBe(true);
    expect(eq('61', '{61')).toBe(true);
  });

  it('소문항 (1)(2)', () => {
    expect(eq('(1) 8 (2) 8\\pi', '(1)$8$(2)$8\\pi')).toBe(true);
    expect(eq('8 || 8\\pi', '(1)$8$(2)$8\\pi')).toBe(true);
    expect(eq('8 || 8', '(1)$8$(2)$8\\pi')).toBe(false);
  });

  it('정답 칸 정리', () => {
    expect(cleanCorrectAnswer('3$[해설]점근선의 …')).toBe('3');
    expect(cleanCorrectAnswer('{45}$[해설]…')).toBe('45');
    expect(splitParts('(1)$\\dfrac{1}{25}$(2)$\\dfrac{16}{25}')).toEqual(['$\\dfrac{1}{25}$', '$\\dfrac{16}{25}']);
    expect(isPlaceholderAnswer('해설참조')).toBe(true);
    expect(isPlaceholderAnswer('12')).toBe(false);
  });

  it('MathLive 가 내보내는 표기', () => {
    expect(eq('-\\frac{\\sqrt3}{3}', '-\\dfrac{\\sqrt{3}}{3}')).toBe(true);
    expect(eq('\\frac12', '0.5')).toBe(true);
    expect(eq('\\text{ㄱ},\\text{ㄷ}', 'ㄱ, ㄷ')).toBe(true);
    expect(eq('x\\le3', 'x≤3')).toBe(true);
    expect(eq('2^{10}', '1024')).toBe(true);
    expect(eq('\\frac{\\placeholder{}}{3}', '1')).toBe(false);
    expect(eq('1\\pm\\sqrt2', 'x=1\\pm\\sqrt{2}')).toBe(true);
  });

  it('언제나 참/거짓 — 못 읽는 답도 글자로 판정', () => {
    expect(eq('삼각형', '삼각형')).toBe(true);
    expect(eq('사각형', '삼각형')).toBe(false);
    expect(eq('', '3')).toBe(false);
  });
});
