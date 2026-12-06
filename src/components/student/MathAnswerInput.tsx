'use client';

// ============================================================================
// 학생 수식 단답 입력 — 분수·루트·π·거듭제곱·부등호·여러 개·ㄱㄴㄷ
// ----------------------------------------------------------------------------
// 2026-12-06 대표 「매쓰홀릭처럼 단답형 입력이 분수·루트 등 여러 형식을 다 받아야」
//   · MathLive(MIT) 수식 칸 + 화면 수식 키보드. 입력값은 LaTeX 로 저장
//   · 채점은 서버 compareAnswer → math-answer.ts (값으로 비교)
//   · 소문항 (1)(2) 는 칸을 나눠 받고 「 || 」 로 이어 한 줄로 저장
//   · 키보드 자판(물리 키보드)도 그대로 — / 는 분수, sqrt 는 √, pi 는 π
// ============================================================================

import { useEffect, useRef, useState } from 'react';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'math-field': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        'math-virtual-keyboard-policy'?: string;
        'smart-fence'?: string;
        placeholder?: string;
      };
    }
  }
}

type MathfieldLike = HTMLElement & {
  value: string;
  mathVirtualKeyboardPolicy: string;
  smartFence: boolean;
  smartMode: boolean;
  menuItems: unknown[];
  focus: () => void;
};

const PART_SEP = ' || ';

let loading: Promise<void> | null = null;

/** MathLive 를 한 번만 불러 설정한다 (브라우저에서만). */
function loadMathLive(): Promise<void> {
  if (loading) return loading;
  loading = import('mathlive').then((ml) => {
    ml.MathfieldElement.fontsDirectory = '/mathlive/fonts';
    ml.MathfieldElement.soundsDirectory = null;
    const kb = (window as unknown as { mathVirtualKeyboard: { layouts: unknown } }).mathVirtualKeyboard;
    const k = (label: string, latex: string, extra: Record<string, unknown> = {}) => ({ label, insert: latex, ...extra });
    kb.layouts = [
      {
        label: '수식',
        tooltip: '수식',
        rows: [
          ['7', '8', '9', k('분수', '\\frac{#@}{#?}', { class: 'small' }), k('√', '\\sqrt{#0}'), k('∛', '\\sqrt[3]{#0}'), k('π', '\\pi'), k('xⁿ', '#@^{#?}')],
          ['4', '5', '6', '+', '-', k('×', '\\times'), 'x', 'y'],
          ['1', '2', '3', '(', ')', k('±', '\\pm'), 'a', 'b'],
          ['0', '.', k(',', ','), '=', '<', '>', k('≤', '\\le'), k('≥', '\\ge')],
          [k('ㄱ', '\\text{ㄱ}'), k('ㄴ', '\\text{ㄴ}'), k('ㄷ', '\\text{ㄷ}'), k('ㄹ', '\\text{ㄹ}'), 'k', 'n', '[left]', '[right]', '[backspace]'],
        ],
      },
      'alphabetic',
    ];
  });
  return loading;
}

function OneField({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label?: string; autoFocus?: boolean }) {
  const ref = useRef<MathfieldLike | null>(null);
  const [ready, setReady] = useState(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let alive = true;
    loadMathLive().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const mf = ref.current;
    if (!ready || !mf) return;
    mf.mathVirtualKeyboardPolicy = 'auto';
    mf.smartFence = true;
    mf.menuItems = [];
    // 빈 칸(분수 분모를 안 채움 등)은 \placeholder{} 로 남는다 — 그대로 저장해 채점에서 오답 처리
    const onInput = () => onChangeRef.current(mf.value);
    mf.addEventListener('input', onInput);
    return () => mf.removeEventListener('input', onInput);
  }, [ready]);

  // 밖에서 값이 바뀌면(문항 이동·복원) 칸에 반영
  useEffect(() => {
    const mf = ref.current;
    if (ready && mf && mf.value !== value) mf.value = value;
  }, [ready, value]);

  useEffect(() => {
    if (ready && autoFocus) ref.current?.focus();
  }, [ready, autoFocus]);

  return (
    <div className="flex items-center gap-2">
      <style>{'math-field::part(menu-toggle){display:none}math-field::part(virtual-keyboard-toggle){color:#111}'}</style>
      {label &&<span className="shrink-0 text-base font-bold text-gray-700">{label}</span>}
      <div
        onPointerDown={(e) => {
          // 칸 테두리·여백을 눌러도 이 칸으로 — 다른 칸에 커서가 남아 있으면 옮겨 온다
          const mf = ref.current;
          if (mf && e.target !== mf) { e.preventDefault(); mf.focus(); }
        }}
        className="flex-1 min-h-14 rounded-2xl border-2 border-gray-200 focus-within:border-gray-900 bg-white px-3 flex items-center cursor-text"
      >
        {ready ? (
          <math-field
            ref={ref as unknown as React.Ref<HTMLElement>}
            math-virtual-keyboard-policy="auto"
            style={{ width: '100%', fontSize: '1.6rem', border: 'none', outline: 'none', background: 'transparent', padding: '6px 0' }}
          />
        ) : (
          <span className="text-gray-400 text-sm">수식 입력 준비 중…</span>
        )}
      </div>
    </div>
  );
}

/** 학생 답 칸. parts>1 이면 (1)(2)… 칸을 나눠 받는다. */
export function MathAnswerInput({ value, onChange, parts = 1 }: { value: string; onChange: (v: string) => void; parts?: number }) {
  const n = Math.max(1, Math.min(parts, 6));
  if (n === 1) {
    return (
      <div className="space-y-2">
        <OneField value={value} onChange={onChange} />
        <Hint />
      </div>
    );
  }
  const cur = value ? value.split(PART_SEP) : [];
  const vals = Array.from({ length: n }, (_, i) => cur[i] ?? '');
  const set = (i: number, v: string) => {
    const next = [...vals];
    next[i] = v;
    onChange(next.every((x) => !x.trim()) ? '' : next.join(PART_SEP));
  };
  return (
    <div className="space-y-2">
      {vals.map((v, i) => <OneField key={i} label={`(${i + 1})`} value={v} onChange={(x) => set(i, x)} />)}
      <Hint />
    </div>
  );
}

function Hint() {
  return (
    <p className="text-xs text-gray-500">
      분수·√·π·부등호는 아래 수식 키보드로 넣어요. 답이 여러 개면 쉼표( , )로 나눠 적어요.
    </p>
  );
}

/** 저장된 학생 답(LaTeX)을 보여 줄 때 — 소문항 구분자를 (1)(2) 로 */
export function displayStudentMath(v: string): string {
  if (!v.includes(PART_SEP)) return v;
  return v.split(PART_SEP).map((x, i) => `(${i + 1}) ${x}`).join('  ');
}
