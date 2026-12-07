'use client';

import DeployExamModal from '@/components/exam/DeployExamModal';
import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { bandLabelOf } from '@/lib/class/mastery-bands';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FileText,
  Pencil,
  PlusCircle,
  RotateCcw,
  AlertCircle,
  Loader2,
  Wand2,
  ChevronRight,
  ChevronDown,
  Check,
  ArrowRight,
  X,
  Minus,
  Plus,
  FileEdit,
  Search,
  Repeat2,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useSubjectTrack } from '@/contexts/SubjectTrackContext';
import { MixedContentRenderer } from '@/components/shared/MixedContentRenderer';
import { EditableExamHeader } from '@/components/exam/EditableExamHeader';
import { TemplateSelector } from '@/components/exam/TemplateSelector';
import { DEFAULT_EXAM_META, type ExamMeta } from '@/config/exam-templates';
import { distributeByRatios, ratiosFromCounts, STAGE_RATIOS, STAGE_LABELS, type BandRatios } from '@/lib/exam/difficulty-stages';
import { sortProblemIds, sameOrder, PROBLEM_SORT_OPTIONS, type ProblemSortMode } from '@/lib/exam/sort-problems';
import dynamic from 'next/dynamic';
import { useExamProblems } from '@/hooks/useExamProblems';
import type { ProblemData } from '@/components/exam-paper/ExamPaperView';
// ★ 인쇄 엔진(~2000줄)은 dynamic — 시험지가 생성된 뒤에만 필요
const ExamPaperView = dynamic(() => import('@/components/exam-paper/ExamPaperView').then((m) => m.ExamPaperView), { ssr: false });
const QuickAnswerView = dynamic(() => import('@/components/exam-paper/ExamPaperView').then((m) => m.QuickAnswerView), { ssr: false });
const SolutionView = dynamic(() => import('@/components/exam-paper/ExamPaperView').then((m) => m.SolutionView), { ssr: false });
const CandidatePool = dynamic(() => import('@/components/exam-create/CandidatePool').then((m) => m.CandidatePool), { ssr: false });

// ============================================================================
// Types
// ============================================================================

interface MathsecrNode {
  t: string; // text
  c: string; // code
  ch?: MathsecrNode[];
}

interface SubjectInfo {
  code: string;
  name: string;
}

type CreateMode = 'auto' | 'manual';
// ★ 5단 밴드 — 판(유형분석)과 같은 말. 난이도 1~10 을 개념 1~3 · 기본 4~5 · 실력 6~7 · 심화 8~9 · 고난도 10 으로 묶는다.
type DifficultyLevel = '개념' | '기본' | '실력' | '심화' | '고난도';
type PreviewTab = '시험지' | '빠른정답' | '해설지';

interface PreviewProblem {
  id: string;
  number: number;
  content: string;
  typeCode: string;
  typeName: string;
  difficulty: number;
  choices: string[];
  answer: string | number;
  solution: string;
  source: string;
}

interface SearchProblem {
  id: string;
  content: string;
  typeCode: string;
  typeName: string;
  difficulty: number;
  choices: string[];
  answer: string | number;
  source: string;
  year: string;
  alreadyInExam: boolean;
}

// ============================================================================
// Constants
// ============================================================================

const DIFF_ORDER: DifficultyLevel[] = ['개념', '기본', '실력', '심화', '고난도'];

// 답안 형태 — problems.answer_type 생성 컬럼. 매쓰홀릭 출제 구성 패널 「답안 형태(전체/객관식/주관식)」 대응.
const ANSWER_TYPES: Array<{ value: string; label: string }> = [
  { value: '', label: '전체' },
  { value: 'multiple_choice', label: '객관식' },
  { value: 'short_answer', label: '주관식' },
];
// 최대 문제수 프리셋 — 예전엔 50 이 코드에 박혀 있었다
const MAX_PRESETS = [10, 20, 25, 30, 50] as const;   // 매쓰홀릭 프리셋과 같게 (2026-10-14)
// ★ 내 단계(원장이 저장한 비율) — localStorage
const MY_STAGES_KEY = 'msb_diff_my_stages';
// ★ 중복출제 방지 (2026-10-13, 매쓰홀릭 「중복출제 방지 — 최근 한달간 출제했던 문항을 제외」 등가, 기본 켜짐 30일)
//   0 = 끄기. 학원 단위로 최근 N일 안에 출제한 문항을 가능 문항수·자동 출제·교체 후보 모두에서 뺀다.
const DEDUPE_DAYS_KEY = 'msb_dedupe_days';
const WITH_SOLUTION_KEY = 'msb_with_solution';
// ★ 출제 방식·유형별 문제수 (2026-10-14, 매쓰홀릭 「출제 방식 / 유형별 문제수」 등가) — 규칙은 src/lib/exam/selection.ts
const SELECTION_MODE_KEY = 'msb_selection_mode';
const PER_TYPE_CAP_KEY = 'msb_per_type_cap';
type SelectionMode = 'band' | 'random' | 'even';
const SELECTION_MODE_OPTIONS: { value: SelectionMode; label: string; hint: string }[] = [
  { value: 'band', label: '난이도별 맞춤', hint: '아래 밴드 칸의 수대로 뽑는다' },
  { value: 'random', label: '무작위', hint: '문제 수만큼 난이도를 골고루 섞어 뽑는다' },
  { value: 'even', label: '소단원별 균등', hint: '소단원을 돌아가며 같은 수씩 뽑는다' },
];
const DEDUPE_PRESETS: { days: number; label: string }[] = [
  { days: 14, label: '2주' },
  { days: 30, label: '1개월' },
  { days: 90, label: '3개월' },
  { days: 180, label: '6개월' },
];
type MyStage = { name: string; ratios: BandRatios };

const DIFF_COLORS: Record<DifficultyLevel, { bg: string; text: string; border: string }> = {
  '개념':   { bg: 'bg-sky-500/20', text: 'text-sky-400', border: 'border-sky-500/30' },
  '기본':   { bg: 'bg-emerald-500/20', text: 'text-emerald-400', border: 'border-emerald-500/30' },
  '실력':   { bg: 'bg-amber-500/20', text: 'text-amber-400', border: 'border-amber-500/30' },
  '심화':   { bg: 'bg-orange-500/20', text: 'text-orange-400', border: 'border-orange-500/30' },
  '고난도': { bg: 'bg-rose-500/20', text: 'text-rose-400', border: 'border-rose-500/30' },
};

const BADGE_CLS: Record<DifficultyLevel, string> = {
  '개념':   'border-sky-500 bg-sky-500/10 text-sky-400',
  '기본':   'border-emerald-500 bg-emerald-500/10 text-emerald-400',
  '실력':   'border-amber-500 bg-amber-500/10 text-amber-400',
  '심화':   'border-orange-500 bg-orange-500/10 text-orange-400',
  '고난도': 'border-rose-500 bg-rose-500/10 text-rose-400',
};
/** 난이도 1~10 → 배지. 예전엔 1~5 표라 6~10 이 전부 '중' 으로 찍혔다 (2026-09-12 수정) */
function diffBadge(d: number | null | undefined): { label: string; cls: string } {
  const label = bandLabelOf(d) as DifficultyLevel | null;
  return label
    ? { label: `${label} ${d}`, cls: BADGE_CLS[label] }
    : { label: '미분류', cls: 'border-zinc-600 bg-zinc-600/10 text-zinc-500' };
}

// ============================================================================
// Sub Components
// ============================================================================

function StepBadge({ number, active }: { number: number; active?: boolean }) {
  return (
    <span className={`
      flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold transition-colors
      ${active ? 'bg-white text-black' : 'bg-zinc-700 text-content-secondary'}
    `}>
      {number}
    </span>
  );
}

// ============================================================================
// Column 1: Mathsecr Tree Panel
// ============================================================================

function MathsecrTreePanel({
  tree,
  subjectCode,
  selectedL2Keys,
  onToggleL1,
  onToggleL2,
  onToggleL3,
  selectedL3Keys,
}: {
  tree: MathsecrNode | null;
  subjectCode: string;
  selectedL2Keys: Set<string>;
  selectedL3Keys: Set<string>;
  onToggleL1: (l1: MathsecrNode) => void;
  onToggleL2: (l1: MathsecrNode, l2: MathsecrNode) => void;
  onToggleL3: (key: string) => void;
}) {
  const [expandedL1, setExpandedL1] = useState<Set<string>>(new Set());
  const [expandedL2, setExpandedL2] = useState<Set<string>>(new Set());

  if (!tree || !tree.ch) return null;

  const toggleExpandL1 = (e: React.MouseEvent, code: string) => {
    e.stopPropagation();
    setExpandedL1(prev => {
      const next = new Set(prev);
      next.has(code) ? next.delete(code) : next.add(code);
      return next;
    });
  };

  const toggleExpandL2 = (e: React.MouseEvent, key: string) => {
    e.stopPropagation();
    setExpandedL2(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-0.5">
      {tree.ch.map((l1, l1Idx) => {
        const l1Key = `${subjectCode}-${l1.c}`;
        const isL1Expanded = expandedL1.has(l1Key);
        // L1 selected if ALL its L2 children are selected
        const l2Children = l1.ch || [];
        const l2SelectedCount = l2Children.filter(l2 => {
          const l2Key = `${l1Key}-${l2.c}`;
          return selectedL2Keys.has(l2Key);
        }).length;
        const isL1Selected = l2Children.length > 0 && l2SelectedCount === l2Children.length;
        const isL1Partial = l2SelectedCount > 0 && l2SelectedCount < l2Children.length;

        return (
          <div key={l1Key}>
            {/* L1: 대단원 */}
            <div className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm transition-all ${
              isL1Selected
                ? 'bg-white/[.08] text-content-primary'
                : 'text-content-secondary hover:bg-surface-raised/50 hover:text-content-primary'
            }`}>
              <button type="button" onClick={(e) => toggleExpandL1(e, l1Key)} className="p-0.5 shrink-0">
                {isL1Expanded ? <ChevronDown size={14} className="text-content-muted" /> : <ChevronRight size={14} className="text-content-muted" />}
              </button>
              <button type="button" onClick={() => onToggleL1(l1)} className="flex items-center gap-2 flex-1 text-left">
                <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                  isL1Selected ? 'border-white bg-white'
                  : isL1Partial ? 'border-white/60 bg-white/40'
                  : 'border-zinc-600'
                }`}>
                  {(isL1Selected || isL1Partial) && <Check size={9} className="text-black" />}
                </div>
                <span className="font-medium">{l1Idx + 1}. {l1.t}</span>
              </button>
            </div>

            {/* L2: 중단원 */}
            <AnimatePresence>
              {isL1Expanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  className="overflow-hidden"
                >
                  <div className="ml-6 space-y-0.5 border-l border-subtle pl-2 py-0.5">
                    {l2Children.map((l2, l2Idx) => {
                      const l2Key = `${l1Key}-${l2.c}`;
                      const isL2Expanded = expandedL2.has(l2Key);
                      const l3Children = l2.ch || [];
                      const l3SelectedCount = l3Children.filter(l3 => selectedL3Keys.has(`${l2Key}-${l3.c}`)).length;
                      const isL2Selected = selectedL2Keys.has(l2Key);
                      const isL2Partial = l3SelectedCount > 0 && l3SelectedCount < l3Children.length;

                      return (
                        <div key={l2Key}>
                          <div className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs transition-all ${
                            isL2Selected
                              ? 'bg-white/[.08] text-content-primary'
                              : 'text-content-tertiary hover:bg-surface-raised/30 hover:text-content-secondary'
                          }`}>
                            {l3Children.length > 0 && (
                              <button type="button" onClick={(e) => toggleExpandL2(e, l2Key)} className="p-0.5 shrink-0">
                                {isL2Expanded ? <ChevronDown size={12} className="text-content-muted" /> : <ChevronRight size={12} className="text-content-muted" />}
                              </button>
                            )}
                            {l3Children.length === 0 && <span className="w-5" />}
                            <button type="button" onClick={() => onToggleL2(l1, l2)} className="flex items-center gap-2 flex-1 text-left">
                              <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                                isL2Selected ? 'border-white bg-white'
                                : isL2Partial ? 'border-white/60 bg-white/40'
                                : 'border-zinc-600'
                              }`}>
                                {(isL2Selected || isL2Partial) && <Check size={9} className="text-black" />}
                              </div>
                              <span className={`text-[10px] font-bold shrink-0 ${isL2Selected ? 'text-content-primary' : 'text-content-muted'}`}>
                                {l1Idx + 1}.{l2Idx + 1}
                              </span>
                              <span className="flex-1 text-left truncate">{l2.t}</span>
                            </button>
                          </div>

                          {/* L3: 소단원 */}
                          <AnimatePresence>
                            {isL2Expanded && l3Children.length > 0 && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.1 }}
                                className="overflow-hidden"
                              >
                                <div className="ml-6 space-y-0.5 border-l border-subtle/50 pl-2 py-0.5">
                                  {l3Children.map((l3, l3Idx) => {
                                    const l3Key = `${l2Key}-${l3.c}`;
                                    const isL3Selected = selectedL3Keys.has(l3Key);

                                    return (
                                      <button
                                        key={l3Key}
                                        type="button"
                                        onClick={() => onToggleL3(l3Key)}
                                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-[11px] transition-all ${
                                          isL3Selected
                                            ? 'bg-white/[.08] text-content-primary'
                                            : 'text-content-tertiary hover:bg-surface-raised/20 hover:text-content-secondary'
                                        }`}
                                      >
                                        <div className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                                          isL3Selected ? 'border-white bg-white' : 'border-zinc-600'
                                        }`}>
                                          {isL3Selected && <Check size={8} className="text-black" />}
                                        </div>
                                        <span className={`text-[9px] font-bold shrink-0 ${isL3Selected ? 'text-content-primary' : 'text-content-muted'}`}>
                                          {l3Idx + 1}
                                        </span>
                                        <span className="flex-1 text-left truncate">{l3.t}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// Column 2: Type Detail Panel (세부유형)
// ============================================================================

function TypeDetailPanel({
  typeGroups,
  selectedTypeItems,
  onToggleType,
  onSelectAllGroup,
  onSelectAll,
  onChangeTypeCount,
}: {
  typeGroups: { label: string; key: string; items: { code: string; name: string; typeCode: string }[] }[];
  selectedTypeItems: Map<string, number>;
  onToggleType: (typeCode: string) => void;
  onSelectAllGroup: (key: string, items: { typeCode: string }[]) => void;
  /** ★ 소단원 전부의 세부유형을 한 번에 — 대표 「전체 선택하려면 일일이 체크해야」 */
  onSelectAll: (select: boolean) => void;
  onChangeTypeCount: (typeCode: string, count: number) => void;
}) {
  if (typeGroups.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 px-4">
        <AlertCircle size={24} className="text-content-muted" />
        <p className="text-xs text-content-muted text-center leading-relaxed">
          왼쪽에서 단원을 선택하면<br />세부 유형이 여기에 표시됩니다
        </p>
      </div>
    );
  }

  const totalItems = typeGroups.reduce((s, g) => s + g.items.length, 0);
  const allSelected = totalItems > 0 && typeGroups.every((g) => g.items.every((it) => selectedTypeItems.has(it.typeCode)));

  return (
    <div className="space-y-1">
      {/* ★ 전체 — 모든 소단원의 세부유형을 한 번에. 안 고르면 소단원 전체에서 뽑는다는 것도 여기서 말해 준다 */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-subtle bg-white/[.03]">
        <p className="flex-1 text-[10px] leading-relaxed text-content-tertiary">
          안 고르면 왼쪽 소단원의 <b className="text-content-secondary">모든 유형</b>에서 뽑습니다. 고르면 그 유형에서만 뽑고, 수를 <b className="text-content-secondary">2 이상</b>으로 올리면 그 유형은 최소 그만큼 넣습니다.
        </p>
        <button
          type="button"
          onClick={() => onSelectAll(!allSelected)}
          className="shrink-0 rounded-md border border-white/[.14] px-2 py-1 text-[10px] font-semibold text-content-secondary hover:border-white/30 hover:text-content-primary"
          title={allSelected ? '모든 세부유형 선택 해제' : `세부유형 ${totalItems}개 전부 선택`}
        >
          {allSelected ? '전체 해제' : `전체 선택 (${totalItems})`}
        </button>
      </div>
      {typeGroups.map((group) => (
        <div key={group.key}>
          <div className="flex items-center justify-between px-3 py-2 sticky top-0 bg-surface-raised/95 backdrop-blur-sm z-10 border-b border-subtle">
            <span className="text-xs font-bold text-content-secondary truncate flex-1">
              {group.label}
            </span>
            <button
              type="button"
              onClick={() => onSelectAllGroup(group.key, group.items)}
              className="text-[10px] text-content-secondary hover:text-content-primary font-medium shrink-0 ml-2"
            >
              전체 선택
            </button>
          </div>

          <div className="space-y-0.5 px-1">
            {group.items.map((item, idx) => {
              const isSelected = selectedTypeItems.has(item.typeCode);
              const count = selectedTypeItems.get(item.typeCode) || 0;

              return (
                <div
                  key={item.typeCode}
                  className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white/[.08] text-content-primary ring-1 ring-white/[.14]'
                      : 'text-content-tertiary hover:bg-surface-raised/30 hover:text-content-secondary'
                  }`}
                  onClick={() => onToggleType(item.typeCode)}
                >
                  <span className="font-mono text-[10px] text-content-muted shrink-0 w-6">{idx + 1}.</span>
                  <span className="flex-1 text-left truncate">{item.name}</span>

                  {isSelected && (
                    <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
                      <Check size={10} className="text-content-secondary" />
                      <button onClick={() => onChangeTypeCount(item.typeCode, Math.max(1, count - 1))} className="p-0.5 text-content-secondary hover:text-content-primary">
                        <Minus size={10} />
                      </button>
                      <span className="text-content-primary font-bold w-4 text-center tabular-nums">{count}</span>
                      <button onClick={() => onChangeTypeCount(item.typeCode, count + 1)} className="p-0.5 text-content-secondary hover:text-content-primary">
                        <Plus size={10} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// ============================================================================
// Column 2 (Manual Mode): Problem Search Panel
// ============================================================================

function ManualSearchPanel({
  subjectCode,
  selectedTypeCodes,
  manualSelected,
  onToggleSelect,
  source = '',
  schools = [],
  withSolution = false,
}: {
  subjectCode: string;
  selectedTypeCodes: string[];
  manualSelected: Set<string>;
  onToggleSelect: (id: string, problem: SearchProblem) => void;
  /** 출처 범위 (전체 '' / school / textbook / mock) — 검색도 같은 범위로 */
  source?: string;
  schools?: string[];
  /** 해설 있는 문제만 */
  withSolution?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [answerType, setAnswerType] = useState('');
  const [results, setResults] = useState<SearchProblem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const handleSearch = useCallback(async () => {
    setIsLoading(true);
    setHasSearched(true);
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (difficulty) params.set('band', difficulty);
      if (answerType) params.set('answerType', answerType);
      // ★ 선택된 typeCode 전체를 쉼표 구분으로 전달 (OR 검색)
      const tc = selectedTypeCodes.length > 0
        ? selectedTypeCodes.join(',')
        : subjectCode ? `MS${subjectCode}` : '';
      if (tc) params.set('typeCode', tc);
      if (source) params.set('source', source);
      if (source === 'school' && schools.length) params.set('schools', schools.join(','));
      if (withSolution) params.set('withSolution', '1');
      params.set('limit', '30');

      const res = await fetch(`/api/problems/search?${params}`);
      if (res.ok) {
        const data = await res.json();
        setResults(data.problems || []);
      }
    } catch {
      // ignore
    } finally {
      setIsLoading(false);
    }
  }, [query, difficulty, answerType, subjectCode, selectedTypeCodes, source, schools, withSolution]);

  // 엔터키 검색
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSearch();
  };

  return (
    <div className="flex flex-col h-full">
      {/* Search bar */}
      <div className="flex-shrink-0 px-3 py-2 border-b border-subtle space-y-2">
        <div className="flex gap-2">
          <div className="flex-1 relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-content-muted" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="키워드 검색..."
              className="w-full rounded-md border border-subtle bg-surface-raised pl-8 pr-3 py-1.5 text-xs text-content-primary placeholder:text-content-muted focus:border-white/25 focus:outline-none focus:ring-1 focus:ring-white/25"
            />
          </div>
          <select
            value={difficulty}
            onChange={e => setDifficulty(e.target.value)}
            className="rounded-md border border-subtle bg-surface-raised px-2 py-1.5 text-xs text-content-primary focus:border-white/25 focus:outline-none"
          >
            <option value="">난이도</option>
            {DIFF_ORDER.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <select
            value={answerType}
            onChange={e => setAnswerType(e.target.value)}
            title="답안 형태"
            className="rounded-md border border-subtle bg-surface-raised px-2 py-1.5 text-xs text-content-primary focus:border-white/25 focus:outline-none"
          >
            {ANSWER_TYPES.map((a) => <option key={a.value} value={a.value}>{a.label === '전체' ? '답안 형태' : a.label}</option>)}
          </select>
          <button
            type="button"
            onClick={handleSearch}
            disabled={isLoading}
            className="px-3 py-1.5 text-xs font-semibold text-content-secondary border border-white/[.08] bg-white/[.04] rounded-md hover:bg-white/[.06] hover:text-content-primary disabled:opacity-50 transition-colors shrink-0"
          >
            {isLoading ? <Loader2 size={12} className="animate-spin" /> : '검색'}
          </button>
        </div>
        {manualSelected.size > 0 && (
          <div className="text-[10px] text-content-secondary font-medium">
            {manualSelected.size}개 문제 선택됨
          </div>
        )}
      </div>

      {/* Results */}
      <div className="flex-1 overflow-auto p-2 space-y-2 scrollbar-thin">
        {isLoading ? (
          <div className="flex items-center justify-center py-8 gap-2">
            <Loader2 size={16} className="animate-spin text-content-muted" />
            <span className="text-xs text-content-muted">검색 중...</span>
          </div>
        ) : results.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 gap-2">
            <Search size={20} className="text-content-muted" />
            <span className="text-xs text-content-muted text-center">
              {hasSearched ? '검색 결과가 없습니다' : '키워드로 문제를 검색하세요'}
            </span>
          </div>
        ) : (
          results.map((p) => {
            const isSelected = manualSelected.has(p.id);
            const badge = diffBadge(p.difficulty);

            return (
              <div
                key={p.id}
                onClick={() => onToggleSelect(p.id, p)}
                className={`rounded-lg border p-3 cursor-pointer transition-all ${
                  isSelected
                    ? 'border-white/[.14] bg-white/[.08]'
                    : 'border-subtle bg-surface-card/80 hover:border-accent/30'
                }`}
              >
                <div className="flex items-start gap-2">
                  {/* Checkbox */}
                  <div className={`mt-0.5 w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                    isSelected ? 'border-white bg-white' : 'border-zinc-600'
                  }`}>
                    {isSelected && <Check size={10} className="text-black" />}
                  </div>

                  <div className="flex-1 min-w-0">
                    {/* Badges */}
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold border ${badge.cls}`}>
                        {badge.label}
                      </span>
                      {p.typeCode && (
                        <span className="text-[9px] font-mono text-content-muted">{p.typeCode}</span>
                      )}
                      {p.source && (
                        <span className="text-[9px] text-content-muted truncate">{p.source}</span>
                      )}
                    </div>

                    {/* Content preview */}
                    <div className="text-xs text-content-secondary line-clamp-3">
                      <MixedContentRenderer content={p.content} className="text-xs" />
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Column 3: 미리보기 — ★ 2026-10-10 인쇄 통일 (대표: "출제 해도 전혀 인쇄 프로세스에 들어가지도 않고
//   출력 누르면 화면 자체가 나오고 안 맞다"). 자체 미리보기·window.print(전체 화면)·html2canvas 래스터 PDF 를
//   걷고, 클라우드/시험관리와 같은 ExamPaperView 계열(측정→분할→렌더→출력 메뉴→PDF→한글)을 그대로 쓴다.
//   자동출제는 DB 에 시험지를 만들므로(generatedExamId) 그 id 로 같은 훅(useExamProblems)을 탄다.
// ============================================================================

function UnifiedPreviewPanel({
  previewTab,
  onTabChange,
  isLoading,
  examId,
  problems,
  paperName,
  templateId,
  examMeta,
  onOpenTemplateModal,
  onTemplateChange,
  onMetaChange,
  refetchProblems,
  excludeRecentDays = 0,
  withSolution = false,
}: {
  previewTab: PreviewTab;
  onTabChange: (tab: PreviewTab) => void;
  isLoading: boolean;
  examId: string | null;
  problems: ProblemData[];
  paperName: string;
  templateId: string;
  examMeta: ExamMeta;
  onOpenTemplateModal: () => void;
  onTemplateChange: (id: string, meta: ExamMeta) => void;
  onMetaChange: (meta: ExamMeta) => void;
  refetchProblems: () => void;
  /** 중복출제 방지 기간(일) — 교체 후보에도 같은 제외를 건다 */
  excludeRecentDays?: number;
  /** 해설 있는 문제만 — 교체 후보에도 */
  withSolution?: boolean;
}) {
  const tabs: PreviewTab[] = ['시험지', '빠른정답', '해설지'];
  const ready = !!examId && problems.length > 0;
  const title = paperName || '시험지';
  // ★ 문제 편집 패널 (2026-10-13, 매쓰홀릭 2단계 「문제 편집」 등가) — 미리보기 오른쪽에 붙박이 패널.
  //   시험지에서 문항을 클릭(또는 번호 선택)하면 그 자리의 후보(유사·단원·기출·고난도·서술형)를 보여주고 [교체]/[추가]/[빼기].
  //   2026-10-11 의 번호선택→모달 방식은 매번 열고 닫아야 해서 패널로 승격 (클라우드 펼쳐보기는 모달 유지).
  const [editOpen, setEditOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ProblemData | null>(null);
  const [editBusy, setEditBusy] = useState<string | null>(null);
  const [editErr, setEditErr] = useState<string | null>(null);
  const previewText = (s: string) => s.replace(/\$[^$]*\$/g, '…').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 28);
  // 패널이 열렸는데 기준 문항이 없거나 시험지에서 사라졌으면 첫 문항으로
  useEffect(() => {
    if (!editOpen) return;
    if (!editTarget || !problems.some((p) => p.id === editTarget.id)) setEditTarget(problems[0] ?? null);
  }, [editOpen, editTarget, problems]);
  const editIndex = editTarget ? problems.findIndex((p) => p.id === editTarget.id) : -1;
  const callEdit = async (label: string, init: RequestInit) => {
    if (!examId || editBusy) return false;
    setEditBusy(label); setEditErr(null);
    try {
      const res = await fetch(`/api/exams/${examId}/problems`, { headers: { 'Content-Type': 'application/json' }, ...init });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((j as { error?: string }).error || `HTTP ${res.status}`);
      refetchProblems();
      return true;
    } catch (e) {
      setEditErr(e instanceof Error ? e.message : String(e));
      return false;
    } finally { setEditBusy(null); }
  };
  const editReplace = async (c: { id: string }) => {
    if (!editTarget) return;
    const ok = await callEdit('replace', { method: 'PATCH', body: JSON.stringify({ action: 'replace', fromProblemId: editTarget.id, toProblemId: c.id }) });
    if (ok) setEditTarget({ ...editTarget, id: c.id });
  };
  const editAdd = async (c: { id: string }) => {
    await callEdit('add', { method: 'POST', body: JSON.stringify({ problemIds: [c.id] }) });
  };
  // ★ 정렬 6종 + 되돌리기 (매쓰홀릭 2단계 「정렬 ▾ / ↶」) — 순서는 PATCH reorder 로 저장, 이전 순서는 스택에 쌓아 되돌린다
  const [orderUndo, setOrderUndo] = useState<string[][]>([]);
  const applyOrder = async (next: string[], pushUndo: boolean) => {
    if (!examId || editBusy) return;
    const before = problems.map((p) => p.id);
    if (sameOrder(before, next)) return;
    setEditBusy('sort'); setEditErr(null);
    try {
      const res = await fetch(`/api/exams/${examId}/reorder`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderedProblemIds: next }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((j as { error?: string }).error || `HTTP ${res.status}`);
      if (pushUndo) setOrderUndo((u) => [...u.slice(-9), before]);
      refetchProblems();
    } catch (e) {
      setEditErr(e instanceof Error ? e.message : String(e));
    } finally { setEditBusy(null); }
  };
  const sortBy = (mode: ProblemSortMode) => void applyOrder(sortProblemIds(problems, mode), true);
  const undoOrder = () => {
    const prev = orderUndo[orderUndo.length - 1];
    if (!prev) return;
    setOrderUndo((u) => u.slice(0, -1));
    void applyOrder(prev, false);
  };
  const editRemove = async () => {
    if (!editTarget) return;
    const next = problems[editIndex + 1] ?? problems[editIndex - 1] ?? null;
    const ok = await callEdit('remove', { method: 'PATCH', body: JSON.stringify({ action: 'remove', problemId: editTarget.id }) });
    if (ok) setEditTarget(next);
  };
  // 시험지에서 문항 클릭 → 기준 문항 (ExamPaperView 가 보이는 문항 상자마다 data-problem-id 를 둔다)
  const pickFromPaper = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!editOpen) return;
    const el = (e.target as HTMLElement).closest('[data-problem-id]');
    if (!el) return;
    const p = problems.find((x) => x.id === el.getAttribute('data-problem-id'));
    if (p) setEditTarget(p);
  };

  return (
    <div className="flex flex-col h-full">
      {/* 상단 탭 바 */}
      <div className="flex items-center gap-1 px-4 py-2 border-b border-subtle shrink-0">
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => onTabChange(tab)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              previewTab === tab
                ? 'bg-white/[.08] text-content-primary'
                : 'text-content-tertiary hover:bg-white/[.04] hover:text-content-primary'
            }`}
          >
            {tab}
          </button>
        ))}
        {ready && previewTab === '시험지' && (
          <button
            type="button"
            onClick={() => setEditOpen((v) => !v)}
            className={`ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] transition-colors ${
              editOpen ? 'bg-white font-semibold text-black' : 'border border-subtle text-content-secondary hover:text-content-primary'
            }`}
            title="시험지의 문항을 골라 같은 유형·단원의 다른 문제로 바꾸거나 더하거나 뺀다"
          >
            <Repeat2 size={12} /> 문제 편집
          </button>
        )}
        <span className={`text-xs text-content-muted tabular-nums ${ready && previewTab === '시험지' ? '' : 'ml-auto'}`}>
          {ready ? `${problems.length} 문항` : ''}
        </span>
      </div>

      {/* 본문 — ExamPaperView 가 툴바(단수·간격·배열·디자인·출력·PDF·한글)까지 가진다. 문제 편집이 열리면 오른쪽에 후보 패널 */}
      <div className="flex flex-1 min-h-0 bg-zinc-950/50">
      {editOpen && ready && previewTab === '시험지' && editTarget && (
        <style>{`[data-problem-id="${editTarget.id}"]{outline:2px solid rgba(255,255,255,.55);outline-offset:2px;border-radius:4px}`}</style>
      )}
      <div className="flex-1 min-w-0 min-h-0 overflow-auto" onClickCapture={pickFromPaper}>
        {isLoading ? (
          <div className="flex items-center justify-center h-full gap-2">
            <Loader2 size={16} className="animate-spin text-content-tertiary" />
            <span className="text-xs text-content-muted">시험지 생성 중...</span>
          </div>
        ) : ready && examId ? (
          previewTab === '시험지' ? (
            <ExamPaperView
              problems={problems}
              examTitle={title}
              examId={examId}
              templateId={templateId}
              examMeta={examMeta}
              onOpenTemplateModal={onOpenTemplateModal}
              onTemplateChange={onTemplateChange}
              onMetaChange={onMetaChange}
              refetchProblems={refetchProblems}
            />
          ) : previewTab === '빠른정답' ? (
            <QuickAnswerView
              problems={problems}
              examTitle={title}
              templateId={templateId}
              examMeta={examMeta}
            />
          ) : (
            <SolutionView
              problems={problems}
              examTitle={title}
              examId={examId}
              templateId={templateId}
              examMeta={examMeta}
              onOpenTemplateModal={onOpenTemplateModal}
              refetchProblems={refetchProblems}
            />
          )
        ) : (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-2xl border border-white/[.08] bg-white/[.03]">
              <FileText size={28} className="text-content-muted" />
            </div>
            <p className="text-sm text-content-muted leading-relaxed">
              과목과 단원을 선택한 후<br />
              <strong className="text-content-secondary">자동출제</strong> 또는 <strong className="text-content-secondary">수동출제</strong>로<br />
              시험지를 생성하세요
            </p>
          </div>
        )}
      </div>

      {/* ★ 문제 편집 패널 — 기준 문항 고르기(클릭·번호·이전/다음) + 빼기 + 후보(유사·단원·기출·고난도·서술형) 교체/추가 */}
      {editOpen && ready && examId && previewTab === '시험지' && (
        <aside className="flex w-[340px] shrink-0 flex-col border-l border-subtle bg-surface">
          <div className="border-b border-subtle px-3 py-2">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-content-secondary">
              <span>편집할 문항 — 시험지에서 클릭하거나 고르세요</span>
              <button type="button" onClick={() => setEditOpen(false)} className="rounded p-0.5 text-content-muted hover:text-content-primary" title="패널 닫기">
                <X size={12} />
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={editIndex <= 0}
                onClick={() => setEditTarget(problems[editIndex - 1] ?? null)}
                className="rounded-md border border-subtle px-1.5 py-1 text-[11px] text-content-secondary hover:text-content-primary disabled:opacity-30"
                title="이전 문항"
              >‹</button>
              <select
                value={editTarget?.id ?? ''}
                onChange={(e) => { const p = problems.find((x) => x.id === e.target.value); if (p) setEditTarget(p); }}
                className="min-w-0 flex-1 rounded-md border border-subtle bg-surface-raised px-1.5 py-1 text-[11px] text-content-primary focus:border-white/25 focus:outline-none"
              >
                {problems.map((p) => <option key={p.id} value={p.id}>{p.number}. {previewText(p.content)}</option>)}
              </select>
              <button
                type="button"
                disabled={editIndex < 0 || editIndex >= problems.length - 1}
                onClick={() => setEditTarget(problems[editIndex + 1] ?? null)}
                className="rounded-md border border-subtle px-1.5 py-1 text-[11px] text-content-secondary hover:text-content-primary disabled:opacity-30"
                title="다음 문항"
              >›</button>
              <button
                type="button"
                disabled={!editTarget || !!editBusy || problems.length <= 1}
                onClick={() => void editRemove()}
                className="inline-flex items-center gap-1 rounded-md border border-subtle px-1.5 py-1 text-[11px] text-content-secondary hover:border-white/30 hover:text-content-primary disabled:opacity-30"
                title="이 문항을 시험지에서 뺀다 (번호는 다시 매겨진다)"
              >
                {editBusy === 'remove' ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />} 빼기
              </button>
            </div>
            <div className="mt-1.5 flex items-center gap-1">
              <select
                value=""
                disabled={!!editBusy || problems.length < 2}
                onChange={(e) => { const m = e.target.value as ProblemSortMode | ''; if (m) sortBy(m); e.currentTarget.value = ''; }}
                className="min-w-0 flex-1 rounded-md border border-subtle bg-surface-raised px-1.5 py-1 text-[11px] text-content-primary focus:border-white/25 focus:outline-none disabled:opacity-40"
                title="시험지 문항 순서를 다시 매긴다"
              >
                <option value="">정렬…</option>
                {PROBLEM_SORT_OPTIONS.map((o) => <option key={o.value} value={o.value} title={o.hint}>{o.label}</option>)}
              </select>
              <button
                type="button"
                disabled={orderUndo.length === 0 || !!editBusy}
                onClick={undoOrder}
                className="inline-flex items-center gap-1 rounded-md border border-subtle px-1.5 py-1 text-[11px] text-content-secondary hover:border-white/30 hover:text-content-primary disabled:opacity-30"
                title={orderUndo.length ? `정렬 전 순서로 되돌리기 (${orderUndo.length}단계)` : '되돌릴 정렬이 없습니다'}
              >
                {editBusy === 'sort' ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} 되돌리기
              </button>
            </div>
            {editErr && <p className="mt-1 text-[11px] text-content-secondary">{editErr}</p>}
          </div>
          {/* ★ 개요 (매쓰홀릭 2단계 「개요」 탭 등가) — 난이도·답안 유형·소단원 분포. 전부 화면 안에서 센다 */}
          <details className="border-b border-subtle px-3 py-1.5 text-[11px]" open>
            <summary className="cursor-pointer select-none text-content-secondary">개요 — {problems.length}문항</summary>
            {(() => {
              const bands = ['개념', '기본', '실력', '심화', '고난도'];
              const bandCount: Record<string, number> = Object.fromEntries(bands.map((b) => [b, 0]));
              let objective = 0;
              const units = new Map<string, number>();
              for (const p of problems) {
                const b = bandLabelOf(p.difficulty); if (b && b in bandCount) bandCount[b]++;
                if (p.choices && p.choices.length > 0) objective++;
                const u = (p.typeCode || '').split('-').slice(0, 4).join('-') || '미분류';
                units.set(u, (units.get(u) ?? 0) + 1);
              }
              const n = Math.max(1, problems.length);
              const pct = (v: number) => `${Math.round((v / n) * 100)}%`;
              return (
                <div className="mt-1.5 space-y-1.5">
                  <div className="space-y-0.5">
                    {bands.map((b) => (
                      <div key={b} className="flex items-center gap-2">
                        <span className="w-9 text-content-muted">{b}</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                          <div className="h-full rounded-full bg-white/60" style={{ width: pct(bandCount[b]) }} />
                        </div>
                        <span className="w-14 text-right tabular-nums text-content-secondary">{bandCount[b]} · {pct(bandCount[b])}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-content-secondary">
                    <span>객관식 <b className="text-content-primary tabular-nums">{objective}</b> ({pct(objective)})</span>
                    <span>주관식 <b className="text-content-primary tabular-nums">{problems.length - objective}</b> ({pct(problems.length - objective)})</span>
                    <span className="ml-auto">소단원 <b className="text-content-primary tabular-nums">{units.size}</b>개</span>
                  </div>
                </div>
              );
            })()}
          </details>
          <div className="min-h-0 flex-1">
            {editTarget && (
              <CandidatePool
                key={editTarget.id}
                baseId={editTarget.id}
                baseIndex={Math.max(0, editIndex)}
                excludeIds={problems.map((p) => p.id)}
                onReplace={(c) => void editReplace(c)}
                onAdd={(c) => void editAdd(c)}
                excludeRecentDays={excludeRecentDays}
                withSolution={withSolution}
              />
            )}
          </div>
        </aside>
      )}
      </div>
    </div>
  );
}

// ============================================================================
// Bottom: Difficulty Distribution Bar
// ============================================================================

function DifficultyDistributionBar({
  difficulties,
  availableCounts,
  totalQuestions,
  onChange,
  answerType,
  onAnswerType,
  maxQuestions,
  onMaxQuestions,
  diffStage,
  onStage,
  myStages,
  onSaveMyStage,
  onDeleteMyStage,
  dedupeDays,
  onDedupeDays,
  withSolution,
  onWithSolution,
  selectionMode,
  onSelectionMode,
  perTypeCap,
  onPerTypeCap,
  selectedCount,
  source,
  onSource,
  schools,
  onSchools,
  schoolOptions,
}: {
  difficulties: Record<DifficultyLevel, number>;
  availableCounts: Record<string, number>;
  totalQuestions: number;
  onChange: (d: Record<DifficultyLevel, number>) => void;
  answerType: string;
  onAnswerType: (v: string) => void;
  maxQuestions: number;
  onMaxQuestions: (n: number) => void;
  diffStage: number | string | null;
  onStage: (stage: number | string | null) => void;
  myStages: MyStage[];
  onSaveMyStage: () => void;
  onDeleteMyStage: (name: string) => void;
  /** 중복출제 방지 기간(일), 0 = 끄기 */
  dedupeDays: number;
  onDedupeDays: (days: number) => void;
  /** 해설 있는 문제만 (수학비서 「해설 있는 문항」 등가) */
  withSolution: boolean;
  onWithSolution: (v: boolean) => void;
  /** 출제 방식 — band 일 때만 밴드 칸·평가 난이도가 뜻이 있다 */
  selectionMode: SelectionMode;
  onSelectionMode: (m: SelectionMode) => void;
  /** 유형별 문제수 상한 0=전체·1~4 */
  perTypeCap: number;
  onPerTypeCap: (c: number) => void;
  /** 상한·중복제외 뒤 남은 후보 수 (매쓰홀릭 「선택 N」) */
  selectedCount: number;
  /** 출처 — '' 전체 · school 학교기출 · textbook 시중교재 · mock 모의고사 */
  source: '' | 'school' | 'textbook' | 'mock';
  onSource: (s: '' | 'school' | 'textbook' | 'mock') => void;
  schools: string[];
  onSchools: (s: string[]) => void;
  schoolOptions: string[];
}) {
  const [schoolPickerOpen, setSchoolPickerOpen] = useState(false);
  const [schoolQuery, setSchoolQuery] = useState('');
  // ★ 바깥 클릭·Esc 로 닫힘 (2026-10-25 대표 「골랐는데 안 사라지노」) — 복수 선택이라 고를 때마다 닫지는 않는다
  const schoolPickerRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!schoolPickerOpen) return;
    const onDown = (e: MouseEvent) => { if (schoolPickerRef.current && !schoolPickerRef.current.contains(e.target as Node)) setSchoolPickerOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSchoolPickerOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [schoolPickerOpen]);
  const levels: DifficultyLevel[] = DIFF_ORDER;
  const isBand = selectionMode === 'band';
  const excludedRecent = availableCounts.excludedRecent ?? 0;
  const dedupeLabel = DEDUPE_PRESETS.find((d) => d.days === dedupeDays)?.label ?? `${dedupeDays}일`;
  const expectedTotal = levels.reduce((s, l) => s + Math.min(difficulties[l], availableCounts[l] ?? difficulties[l]), 0);

  return (
    <div className="px-4 py-3">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <StepBadge number={3} active={totalQuestions > 0} />
          <span className="text-sm font-semibold text-content-primary">문항수를 선택해 주세요</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* ★ 출처 — 전체 / 학교기출(특정 학교) / 시중교재 / 모의고사. 고르면 「있는 문제 수」·검색·생성이 모두 그 범위로 (2026-10-25) */}
          <div ref={schoolPickerRef} className="relative flex items-center gap-1 rounded-lg border border-subtle p-0.5">
            {([['', '전체'], ['school', '학교기출'], ['textbook', '시중교재'], ['mock', '모의고사']] as Array<['' | 'school' | 'textbook' | 'mock', string]>).map(([v, label]) => (
              <button
                key={v || 'all'}
                type="button"
                onClick={() => { onSource(v); if (v !== 'school') { onSchools([]); setSchoolPickerOpen(false); } else setSchoolPickerOpen(true); }}
                className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                  source === v ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'
                }`}
              >
                {label}{v === 'school' && source === 'school' && schools.length > 0 ? ` ${schools.length}개교` : ''}
              </button>
            ))}
            {source === 'school' && (
              <button type="button" onClick={() => setSchoolPickerOpen((o) => !o)} className="px-1.5 text-[11px] text-content-secondary hover:text-content-primary" title="특정 학교만">
                {schools.length ? '학교 변경' : '학교 고르기'}
              </button>
            )}
            {source === 'school' && schoolPickerOpen && (
              // 패널이 화면 아래에 있어 **위로** 펼친다 — 아래로 펼치면 닫기 버튼이 화면 밖으로 잘렸다
              <div className="absolute left-0 bottom-full z-30 mb-1 w-72 rounded-lg border border-subtle bg-zinc-950 p-2 shadow-xl">
                {schools.length > 0 && (
                  <div className="mb-1.5 flex flex-wrap gap-1">
                    {schools.map((s) => (
                      <button key={s} type="button" onClick={() => onSchools(schools.filter((x) => x !== s))}
                        className="rounded-full border border-white/[.2] bg-white/[.1] px-2 py-0.5 text-[10px] text-content-primary hover:bg-white/[.16]" title="빼기">
                        {s} ×
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  value={schoolQuery}
                  onChange={(e) => setSchoolQuery(e.target.value)}
                  placeholder="학교명 검색 (비우면 전체 학교기출)"
                  className="mb-1.5 w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                />
                <div className="max-h-48 overflow-y-auto">
                  {schoolOptions.length === 0 && <div className="px-1 py-2 text-[11px] text-zinc-500">학교 목록 불러오는 중…</div>}
                  {schoolOptions.filter((s) => !schoolQuery.trim() || s.includes(schoolQuery.trim())).slice(0, 200).map((s) => {
                    const on = schools.includes(s);
                    return (
                      <button key={s} type="button" onClick={() => onSchools(on ? schools.filter((x) => x !== s) : [...schools, s])}
                        className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] ${on ? 'bg-white/[.1] text-content-primary' : 'text-zinc-300 hover:bg-white/5'}`}>
                        <span className="truncate">{s}</span>{on && <span className="text-[10px]">✓</span>}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-500">
                  <button type="button" onClick={() => onSchools([])} className="underline hover:text-content-primary">전체 학교</button>
                  <button type="button" onClick={() => setSchoolPickerOpen(false)} className="rounded bg-white px-2 py-0.5 font-semibold text-black">닫기</button>
                </div>
              </div>
            )}
          </div>
          {/* 답안 형태 — 고르면 아래 밴드별 「있는 문제 수」도 그 형태 기준으로 다시 센다 */}
          <div className="flex items-center gap-1 rounded-lg border border-subtle p-0.5">
            {ANSWER_TYPES.map((a) => (
              <button
                key={a.value}
                type="button"
                onClick={() => onAnswerType(a.value)}
                className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                  answerType === a.value ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
          {/* ★ 중복출제 방지 — 최근 N일 안에 이 학원이 출제한 문항 제외 (매쓰홀릭 등가, 기본 1개월). 끄면 기간 선택이 사라진다 */}
          <div
            className="flex items-center gap-1.5 rounded-lg border border-subtle px-2 py-1 text-[11px] text-content-secondary"
            title={dedupeDays > 0
              ? `최근 ${dedupeLabel} 안에 출제한 문항을 뺍니다${excludedRecent > 0 ? ` (지금 범위에서 ${excludedRecent}문제 제외)` : ''}`
              : '최근 출제한 문항도 다시 나올 수 있습니다'}
          >
            <button
              type="button"
              role="switch"
              aria-checked={dedupeDays > 0}
              onClick={() => onDedupeDays(dedupeDays > 0 ? 0 : 30)}
              className={`relative h-4 w-7 rounded-full transition-colors ${dedupeDays > 0 ? 'bg-white' : 'bg-white/15'}`}
            >
              <span className={`absolute top-0.5 h-3 w-3 rounded-full transition-all ${dedupeDays > 0 ? 'left-3.5 bg-black' : 'left-0.5 bg-white/70'}`} />
            </button>
            <span className={dedupeDays > 0 ? 'text-content-primary' : ''}>중복출제 방지</span>
            {dedupeDays > 0 && (
              <select
                value={DEDUPE_PRESETS.some((d) => d.days === dedupeDays) ? dedupeDays : 30}
                onChange={(e) => onDedupeDays(parseInt(e.target.value, 10) || 30)}
                className="h-5 rounded border border-subtle bg-surface-raised px-1 text-[11px] text-content-primary focus:border-white/25 focus:outline-none"
                aria-label="중복출제 방지 기간"
              >
                {DEDUPE_PRESETS.map((d) => <option key={d.days} value={d.days}>최근 {d.label}</option>)}
              </select>
            )}
            {dedupeDays > 0 && excludedRecent > 0 && (
              <span className="tabular-nums text-content-muted">{excludedRecent}문제 제외</span>
            )}
          </div>
          {/* ★ 해설 있는 문제만 (2026-11-11 대표 「수학비서처럼 해설 있는 문제 선택 옵션」) — 해설이 원래 없는 문항은 수업용에서 뺀다 */}
          <div
            className="flex items-center gap-1.5 rounded-lg border border-subtle px-2 py-1 text-[11px] text-content-secondary"
            title={withSolution ? '해설이 있는 문항에서만 뽑습니다 (있는 문제 수·교체 후보도 같은 조건)' : '해설이 없는 문항도 뽑힐 수 있습니다'}
          >
            <button
              type="button"
              role="switch"
              aria-checked={withSolution}
              onClick={() => onWithSolution(!withSolution)}
              className={`relative h-4 w-7 rounded-full transition-colors ${withSolution ? 'bg-white' : 'bg-white/15'}`}
            >
              <span className={`absolute top-0.5 h-3 w-3 rounded-full transition-all ${withSolution ? 'left-3.5 bg-black' : 'left-0.5 bg-white/70'}`} />
            </button>
            <span className={withSolution ? 'text-content-primary' : ''}>해설 있는 문제만</span>
          </div>
          {/* ★ 문제 수 — 매쓰홀릭 「문제 수」 프리셋 + 직접 입력 (2026-10-10). 단계가 켜져 있으면 바꾸는 즉시 다시 배분 */}
          <div className="flex items-center gap-1 text-[11px] text-content-secondary">
            문제 수
            <div className="flex items-center rounded-lg border border-subtle p-0.5">
              {MAX_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => onMaxQuestions(n)}
                  className={`rounded-md px-2 py-1 text-[11px] tabular-nums transition-colors ${
                    maxQuestions === n ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
            <input
              type="range"
              min={1}
              max={150}
              value={maxQuestions}
              onChange={(e) => onMaxQuestions(Math.max(1, Math.min(150, parseInt(e.target.value) || 1)))}
              className="h-1 w-24 cursor-pointer accent-white"
              aria-label="최대 문제수"
            />
            <input
              type="number"
              min={1}
              max={150}
              value={maxQuestions}
              onChange={(e) => onMaxQuestions(Math.max(1, Math.min(150, parseInt(e.target.value) || 1)))}
              className="h-7 w-12 rounded-md border border-subtle bg-surface-raised text-center text-[11px] text-content-primary focus:border-white/25 focus:outline-none
                [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
          </div>
          {/* 매쓰홀릭 「선택 N | 출제 M」 — 선택 = 상한·중복제외 뒤 후보 수, 출제 = 실제 시험지에 들어갈 수 */}
          <div className="flex items-center gap-2" title="선택 = 고른 유형에서 뽑을 수 있는 문제 수 · 출제 = 시험지에 들어갈 문항 수">
            <span className="text-xs text-content-secondary">선택</span>
            <span className="text-sm font-semibold tabular-nums text-content-secondary">{selectedCount}</span>
            <span className="text-content-muted">|</span>
            <span className="text-xs text-content-secondary">출제</span>
            <span className={`text-lg font-bold tabular-nums ${totalQuestions > maxQuestions ? 'text-amber-400' : 'text-content-primary'}`}>{totalQuestions}</span>
            <span className="text-[10px] text-content-muted">/ {maxQuestions}</span>
          </div>
        </div>
      </div>

      {/* ★ 출제 방식 · 유형별 문제수 (2026-10-14, 매쓰홀릭 1단계 「출제 방식 / 유형별 문제수」 등가) */}
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="text-content-secondary">출제 방식</span>
        <div className="flex items-center rounded-lg border border-subtle p-0.5">
          {SELECTION_MODE_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => onSelectionMode(o.value)}
              title={o.hint}
              className={`rounded-md px-2 py-1 transition-colors ${selectionMode === o.value ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'}`}
            >
              {o.label}
            </button>
          ))}
        </div>
        <span className="ml-2 text-content-secondary">유형별 문제수</span>
        <div className="flex items-center rounded-lg border border-subtle p-0.5" title="한 유형에서 최대 몇 문제까지 뽑을지 (전체 = 제한 없음)">
          {[0, 1, 2, 3, 4].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onPerTypeCap(c)}
              className={`rounded-md px-2 py-1 tabular-nums transition-colors ${perTypeCap === c ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'}`}
            >
              {c === 0 ? '전체' : `${c}개`}
            </button>
          ))}
        </div>
        {!isBand && (
          <span className="text-content-muted">
            {selectionMode === 'random' ? '문제 수만큼 난이도를 골고루 섞어 뽑습니다' : '소단원을 돌아가며 같은 수씩 뽑습니다'} — 아래 밴드 칸은 쓰지 않습니다
          </span>
        )}
      </div>

      {/* ★ 평가 난이도 단계 — 매쓰홀릭 「평가 난이도 맞춤/1~6단계 · 내 1단계/내 2단계 ⚙」 등가 (2026-10-10).
          단계를 고르면 문제 수를 밴드별 가능 문항수 안에서 자동 배분. 칸을 직접 고치면 「맞춤」으로 돌아간다. */}
      <div className={`mb-2 flex flex-wrap items-center gap-2 text-[11px] ${isBand ? '' : 'pointer-events-none opacity-40'}`}>
        <span className="text-content-secondary">평가 난이도</span>
        <div className="flex items-center rounded-lg border border-subtle p-0.5">
          <button
            type="button"
            onClick={() => onStage(null)}
            className={`rounded-md px-2 py-1 transition-colors ${diffStage === null ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'}`}
          >
            맞춤
          </button>
          {[1, 2, 3, 4, 5, 6].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onStage(s)}
              title={STAGE_LABELS[s]}
              className={`rounded-md px-2 py-1 transition-colors ${diffStage === s ? 'bg-white text-black font-semibold' : 'text-content-tertiary hover:text-content-primary'}`}
            >
              {s}단계
            </button>
          ))}
        </div>
        <span className="text-content-muted">내 단계</span>
        <div className="flex items-center gap-1">
          {myStages.map((m) => (
            <span key={m.name} className={`inline-flex items-center rounded-md border border-subtle ${diffStage === `my:${m.name}` ? 'bg-white text-black' : 'text-content-secondary'}`}>
              <button type="button" onClick={() => onStage(`my:${m.name}`)} className="px-2 py-1">{m.name}</button>
              <button type="button" onClick={() => onDeleteMyStage(m.name)} title="삭제" className="pr-1.5 text-[10px] opacity-60 hover:opacity-100">×</button>
            </span>
          ))}
          <button
            type="button"
            onClick={onSaveMyStage}
            disabled={totalQuestions === 0}
            title="지금 칸의 비율을 내 단계로 저장"
            className="rounded-md border border-dashed border-subtle px-2 py-1 text-content-tertiary hover:text-content-primary disabled:opacity-40"
          >
            + 현재 비율 저장
          </button>
        </div>
        {expectedTotal < totalQuestions && (
          <span className="ml-auto text-amber-400">실제 출제 예상 {expectedTotal}문항 (가능 문항 부족)</span>
        )}
      </div>

      <div className={`grid grid-cols-5 gap-2 ${isBand ? '' : 'pointer-events-none opacity-40'}`}>
        {levels.map((level) => {
          const available = availableCounts[level] || 0;
          const value = difficulties[level];
          const maxForThis = Math.min(maxQuestions - (totalQuestions - value), available || 99);
          const colors = DIFF_COLORS[level];
          const expected = Math.min(value, available);

          return (
            <div key={level} className={`flex flex-col items-center gap-1 rounded-lg border ${colors.border} ${colors.bg} px-2 py-2`}>
              <span className={`text-[10px] font-bold ${colors.text}`}>{level}</span>
              <input
                type="number"
                value={value}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(maxForThis, parseInt(e.target.value) || 0));
                  onStage(null);
                  onChange({ ...difficulties, [level]: v });
                }}
                className="h-8 w-12 rounded border border-subtle bg-surface-raised text-center text-sm font-bold text-content-primary
                  focus:border-white/25 focus:outline-none focus:ring-1 focus:ring-white/25
                  [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
              <span className="text-[9px] text-content-muted" title="가능 문항수">가능 {available}</span>
              {value > 0 && expected < value && (
                <span className="text-[9px] text-amber-400" title="실제 출제 예상">예상 {expected}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// Main Page Component
// ============================================================================

export default function PaperCreatePage() {
  const router = useRouter();
  // ★ 2026-09-12 — 과학 트랙 안내 카드를 걷었다.
  //   이 return 이 아래 훅들보다 **위에** 있어, 화면에 머문 채 트랙을 전환하면
  //   React 가 훅 개수 불일치로 터졌다 (eslint rules-of-hooks 39건).
  //   과학은 featureFlags.SCIENCE_TRACK_DISABLED 로 잠갔으므로 분기 자체가 필요 없다.

  // ---- State ----
  const [paperName, setPaperName] = useState(() =>
    `[${new Date().toISOString().slice(0, 10)}] 시험지`
  );
  const [createMode, setCreateMode] = useState<CreateMode>('auto');

  // Mathsecr subject/tree
  const [subjects, setSubjects] = useState<SubjectInfo[]>([]);
  const [selectedSubjectCode, setSelectedSubjectCode] = useState('');
  const [mathsecrTree, setMathsecrTree] = useState<MathsecrNode | null>(null);
  const [isLoadingTree, setIsLoadingTree] = useState(false);

  // Tree selection: L2 keys = "{subjectCode}-{L1.c}-{L2.c}", L3 keys = "{subjectCode}-{L1.c}-{L2.c}-{L3.c}"
  const [selectedL2Keys, setSelectedL2Keys] = useState<Set<string>>(new Set());
  const [selectedL3Keys, setSelectedL3Keys] = useState<Set<string>>(new Set());

  // Type-level selection (Column 2) — key: full MS typeCode
  const [selectedTypeItems, setSelectedTypeItems] = useState<Map<string, number>>(new Map());

  // Difficulty
  const [difficulties, setDifficulties] = useState<Record<DifficultyLevel, number>>({
    '개념': 0, '기본': 0, '실력': 0, '심화': 0, '고난도': 0,
  });
  const [availableCounts, setAvailableCounts] = useState<Record<string, number>>({});
  // 출제 구성 — 답안 형태 · 최대 문제수 (설계서 S1 「출제 구성 패널」)
  const [answerType, setAnswerType] = useState('');
  // ★ 출처 — 전체 / 학교기출(특정 학교 복수) / 시중교재 / 모의고사 (2026-10-25 대표 「유형별 출제에서도 구분을 두고, 특정 학교 기출만 원하면 거기서도」)
  //   검색·집계·생성 세 호출에 같은 값을 실어 「보이는 수 = 뽑히는 수」.
  const [sourceKind, setSourceKind] = useState<'' | 'school' | 'textbook' | 'mock'>('');
  const [sourceSchools, setSourceSchools] = useState<string[]>([]);
  const [schoolOptions, setSchoolOptions] = useState<string[]>([]);
  useEffect(() => {
    if (sourceKind !== 'school' || schoolOptions.length > 0) return;
    (async () => {
      try {
        const res = await fetch('/api/exams/school-filter-options', { cache: 'no-store' });
        const data = await res.json();
        const names = new Set<string>();
        for (const sido of (data.regionTree || []) as Array<{ sigungus?: Array<{ schools?: string[] }> }>)
          for (const sg of sido.sigungus || []) for (const s of sg.schools || []) names.add(s);
        for (const s of (data.otherSchools || []) as string[]) names.add(s);
        setSchoolOptions(Array.from(names).sort((a, b) => a.localeCompare(b, 'ko')));
      } catch { /* 목록 못 받으면 입력으로 */ }
    })();
  }, [sourceKind, schoolOptions.length]);
  const [maxQuestions, setMaxQuestions] = useState<number>(30);
  // ★ 중복출제 방지 기간(일) — 기본 30, 0 = 끄기. localStorage 에 남겨 다음 출제에도 유지
  const [dedupeDays, setDedupeDays] = useState<number>(30);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('band');
  const [perTypeCap, setPerTypeCap] = useState<number>(0);   // 0 = 전체, 1~4
  useEffect(() => {
    try {
      const m = localStorage.getItem(SELECTION_MODE_KEY); if (m === 'band' || m === 'random' || m === 'even') setSelectionMode(m);
      const c = parseInt(localStorage.getItem(PER_TYPE_CAP_KEY) ?? '', 10); if (Number.isFinite(c) && c >= 0 && c <= 4) setPerTypeCap(c);
    } catch { /* ignore */ }
  }, []);
  const changeSelectionMode = (m: SelectionMode) => { setSelectionMode(m); try { localStorage.setItem(SELECTION_MODE_KEY, m); } catch { /* ignore */ } };
  const changePerTypeCap = (c: number) => { setPerTypeCap(c); try { localStorage.setItem(PER_TYPE_CAP_KEY, String(c)); } catch { /* ignore */ } };
  useEffect(() => {
    try { const raw = localStorage.getItem(DEDUPE_DAYS_KEY); if (raw !== null) { const n = parseInt(raw, 10); if (Number.isFinite(n) && n >= 0) setDedupeDays(n); } } catch { /* ignore */ }
  }, []);
  const changeDedupeDays = (days: number) => {
    setDedupeDays(days);
    try { localStorage.setItem(DEDUPE_DAYS_KEY, String(days)); } catch { /* ignore */ }
  };
  // ★ 해설 있는 문제만 — 기본 꺼짐. 다음 출제에도 유지
  const [withSolution, setWithSolution] = useState(false);
  useEffect(() => { try { setWithSolution(localStorage.getItem(WITH_SOLUTION_KEY) === '1'); } catch { /* ignore */ } }, []);
  const changeWithSolution = (v: boolean) => { setWithSolution(v); try { localStorage.setItem(WITH_SOLUTION_KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  // ★ 평가 난이도 단계 (2026-10-10, 매쓰홀릭 등가): null=맞춤(수동) · 1~6 · 'my:이름'. 단계가 켜져 있으면
  //   문제 수·가능 문항수가 바뀔 때마다 밴드를 다시 배분한다. 칸을 손으로 고치면 맞춤으로.
  const [diffStage, setDiffStage] = useState<number | string | null>(null);
  const [myStages, setMyStages] = useState<MyStage[]>([]);
  useEffect(() => {
    try { const raw = localStorage.getItem(MY_STAGES_KEY); if (raw) setMyStages(JSON.parse(raw)); } catch { /* ignore */ }
  }, []);
  const persistMyStages = (next: MyStage[]) => {
    setMyStages(next);
    try { localStorage.setItem(MY_STAGES_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const stageRatios = useCallback((stage: number | string | null): BandRatios | null => {
    if (stage === null) return null;
    if (typeof stage === 'number') return STAGE_RATIOS[stage] || null;
    const name = stage.startsWith('my:') ? stage.slice(3) : stage;
    return myStages.find((m) => m.name === name)?.ratios || null;
  }, [myStages]);

  // ★ 판 인계 (설계서 S6) — 반 허브 숙달 판에서 고른 칸이 그대로 넘어온다
  //   `?typeCodes=MS07-…,MS07-…&bands=실력:3,심화:2&from=판`
  //   판은 「어디가 약한가」를 보여줄 뿐 거기서 시험지가 안 나왔다. 그 한 걸음을 잇는다.
  const [handoffCodes, setHandoffCodes] = useState<string[]>([]);
  const [handoffFrom, setHandoffFrom] = useState('');

  // Manual mode
  const [manualSelected, setManualSelected] = useState<Set<string>>(new Set());
  const [manualProblems, setManualProblems] = useState<Map<string, SearchProblem>>(new Map());

  // Preview
  const [previewTab, setPreviewTab] = useState<PreviewTab>('시험지');
  const [previewProblems, setPreviewProblems] = useState<PreviewProblem[]>([]);

  // Template
  const [previewTemplateId, setPreviewTemplateId] = useState('simple');
  const [previewExamMeta, setPreviewExamMeta] = useState<ExamMeta>({ ...DEFAULT_EXAM_META });
  const [showTemplateModal, setShowTemplateModal] = useState(false);

  // Generation state
  const [isGenerating, setIsGenerating] = useState(false);
  // ★ 회차 출제 (2026-10-14, 매쓰홀릭 3단계 「회차 출제 1~3회차」 등가) — 같은 조건으로 N장, 앞 회차 문항은 다음 회차에서 뺀다
  const [rounds, setRounds] = useState<number>(1);
  const [roundsNotice, setRoundsNotice] = useState<string | null>(null);
  const [generatedExamId, setGeneratedExamId] = useState<string | null>(null);
  const [showDeploy, setShowDeploy] = useState(false);
  // ★ 인쇄 통일 (2026-10-10): 생성된 시험지는 DB 에 있으므로 클라우드·시험관리와 같은 훅·매핑으로 읽는다
  const { problems: generatedDbProblems, isLoading: generatedLoading, refetch: refetchGenerated } = useExamProblems(generatedExamId);
  const unifiedProblems: ProblemData[] = useMemo(() => generatedDbProblems.map((p) => ({
    id: p.id,
    number: p.number,
    points: p.points,
    difficulty: p.difficulty,
    cognitiveDomain: p.cognitiveDomain as ProblemData['cognitiveDomain'],
    content: p.content,
    choices: p.choices,
    choiceImages: p.choiceImages,
    choiceHeaders: p.choiceHeaders,
    choiceLayout: p.choiceLayout,
    answer: p.answer,
    answerJson: p.answerJson,
    solution: p.solution,
    year: p.year,
    typeCode: p.typeCode,
    typeName: p.typeName,
    source: p.source,
    images: p.images,
    hasFigure: p.hasFigure,
    figureSvg: p.figureSvg,
    figureData: p.figureData,
    upscaledCropUrl: p.upscaledCropUrl,
    figureSource: p.figureSource,
    originLabel: p.originLabel,
    originKind: p.originKind,
  })), [generatedDbProblems]);

  // ---- Computed ----
  // typeGroups for Column 2 — 선택된 L3의 세부유형(L4)  (selectedTypeCodes 가 압축에 쓰므로 먼저 선언)
  const typeGroups = useMemo(() => {
    if (!mathsecrTree || selectedL3Keys.size === 0) return [];

    const groups: { label: string; key: string; items: { code: string; name: string; typeCode: string }[] }[] = [];

    for (const l3Key of selectedL3Keys) {
      const parts = l3Key.split('-'); // [subjectCode, l1c, l2c, l3c]
      if (parts.length < 4) continue;

      const [, l1c, l2c, l3c] = parts;
      const l1 = mathsecrTree.ch?.find(n => n.c === l1c);
      if (!l1) continue;
      const l2 = l1.ch?.find(n => n.c === l2c);
      if (!l2) continue;
      const l3 = l2.ch?.find(n => n.c === l3c);
      if (!l3 || !l3.ch || l3.ch.length === 0) continue;

      groups.push({
        label: `${l1.t} > ${l2.t} > ${l3.t}`,
        key: l3Key,
        items: l3.ch.map(l4 => ({
          code: l4.c,
          name: l4.t,
          typeCode: `MS${selectedSubjectCode}-${l1c}-${l2c}-${l3c}-${l4.c}`,
        })),
      });
    }

    return groups;
  }, [mathsecrTree, selectedL3Keys, selectedSubjectCode]);

  const selectedTypeCodes = useMemo(() => {
    // ★ 판에서 넘어온 유형이 우선 — 단, 사용자가 트리에서 직접 고르기 시작하면 그쪽이 이긴다
    if (selectedL3Keys.size === 0 && handoffCodes.length > 0) return handoffCodes;
    // ★ 세부유형(오른쪽)을 골랐으면 그 코드가 범위다. (2026-09-20 결함 수정 — 이전엔 오른쪽 체크가
    //   출제·문항수 집계 어디에도 안 실려, 일일이 체크해도 결과가 같았다.)
    if (selectedTypeItems.size > 0) {
      // ★ 압축: 소단원의 세부유형을 전부 골랐으면 소단원 접두어 하나로 보낸다(뜻은 같다).
      //   「전체 선택」이 1,057개 코드를 실어 URL·필터가 터지는 것 방지 (실측 09-20: 중1-1 = 소단원 210 · 세부유형 1,057).
      const out: string[] = [];
      for (const g of typeGroups) {
        const picked = g.items.filter((it) => selectedTypeItems.has(it.typeCode));
        if (picked.length === 0) continue;
        if (picked.length === g.items.length) out.push(`MS${g.key}`);
        else picked.forEach((it) => out.push(it.typeCode));
      }
      if (out.length > 0) return out;
    }
    // L3 keys → MS prefix codes for API
    return [...selectedL3Keys].map(key => {
      // key format: "07-01-02-03" → "MS07-01-02-03"
      const parts = key.split('-');
      return `MS${parts.join('-')}`;
    });
  }, [selectedL3Keys, handoffCodes, selectedTypeItems, typeGroups]);

  // ★ 소단원을 해제하면 그 아래 세부유형 선택도 걷는다 — 화면엔 안 보이는데 범위만 좁히는 일 방지
  useEffect(() => {
    if (selectedTypeItems.size === 0) return;
    const visible = new Set(typeGroups.flatMap((g) => g.items.map((it) => it.typeCode)));
    if ([...selectedTypeItems.keys()].every((k) => visible.has(k))) return;
    setSelectedTypeItems((prev) => {
      const next = new Map<string, number>();
      prev.forEach((v, k) => { if (visible.has(k)) next.set(k, v); });
      return next;
    });
  }, [typeGroups, selectedTypeItems]);

  // ★ 출제 문항 수 — 난이도별 맞춤은 밴드 칸의 합, 무작위·균등은 min(문제 수, 선택 N)
  const selectedCount = availableCounts.selected ?? 0;
  const totalQuestions = createMode === 'manual'
    ? manualSelected.size
    : selectionMode === 'band'
      ? Object.values(difficulties).reduce((sum, val) => sum + val, 0)
      : Math.min(maxQuestions, selectedCount);

  const categoryLabel = useMemo(() => {
    const subj = subjects.find(s => s.code === selectedSubjectCode);
    return subj?.name || '';
  }, [subjects, selectedSubjectCode]);

  const scopeText = useMemo(() => {
    if (selectedL2Keys.size === 0) return '';
    const labels: string[] = [];
    if (!mathsecrTree) return '';
    for (const key of selectedL2Keys) {
      const parts = key.split('-');
      if (parts.length < 3) continue;
      const [, l1c, l2c] = parts;
      const l1 = mathsecrTree.ch?.find(n => n.c === l1c);
      const l2 = l1?.ch?.find(n => n.c === l2c);
      if (l2) labels.push(l2.t);
    }
    if (labels.length <= 2) return labels.join(', ');
    return `${labels[0]} ~ ${labels[labels.length - 1]}`;
  }, [selectedL2Keys, mathsecrTree]);

  // ---- Fetch subjects on mount ----
  useEffect(() => {
    async function fetchSubjects() {
      try {
        const res = await fetch('/api/mathsecr/tree');
        if (!res.ok) return;
        const data = await res.json();
        setSubjects(data.subjects || []);
      } catch {
        // ignore
      }
    }
    fetchSubjects();
  }, []);

  // ---- Fetch tree when subject changes ----
  useEffect(() => {
    if (!selectedSubjectCode) {
      setMathsecrTree(null);
      return;
    }
    let cancelled = false;
    setIsLoadingTree(true);
    async function fetchTree() {
      try {
        const res = await fetch(`/api/mathsecr/tree?subject=${selectedSubjectCode}`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) setMathsecrTree(data.tree || null);
      } catch {
        // ignore
      } finally {
        if (!cancelled) setIsLoadingTree(false);
      }
    }
    fetchTree();
    return () => { cancelled = true; };
  }, [selectedSubjectCode]);

  // ---- Fetch available counts (debounced) ----
  // ★ 판 인계 — mount 때 한 번만 읽는다.
  //   useSearchParams 를 안 쓴다 (Next 14 에서 Suspense 경계가 없으면 빌드가 CSR 로 떨어진다).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    const codes = (q.get('typeCodes') || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (codes.length === 0) return;
    setHandoffCodes(codes);
    setHandoffFrom(q.get('from') || '');

    // 과목은 코드에서 읽는다 (MS07-… → 07). handleSubjectChange 는 난이도를 지우므로 직접 심는다.
    const m = /^MS(\d{2})/.exec(codes[0]);
    if (m) setSelectedSubjectCode(m[1]);

    // bands=실력:3,심화:2 — 칸 하나가 문제 하나다
    const bandsParam = q.get('bands') || '';
    if (bandsParam) {
      const next: Record<DifficultyLevel, number> = { '개념': 0, '기본': 0, '실력': 0, '심화': 0, '고난도': 0 };
      let any = false;
      for (const piece of bandsParam.split(',')) {
        const [label, n] = piece.split(':');
        const key = (label || '').trim() as DifficultyLevel;
        if (!(key in next)) continue;
        next[key] = Math.max(1, parseInt(n ?? '1', 10) || 1);
        any = true;
      }
      if (any) setDifficulties(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedTypeCodes.length === 0) {
      setAvailableCounts({});
      return;
    }
    const timer = setTimeout(async () => {
      try {
        // ★ POST 본문으로 — 세부유형 코드가 수백 개면 GET URL 이 헤더 한도(Vercel 16KB)를 넘는다
        const res = await fetch('/api/exams/available-counts', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ typeCodes: selectedTypeCodes, answerType, excludeRecentDays: dedupeDays, perTypeCap, source: sourceKind, schools: sourceKind === 'school' ? sourceSchools : [], withSolution }),
        });
        if (res.ok) {
          const data = await res.json();
          setAvailableCounts(data);
        }
      } catch {
        // ignore
      }
    }, 300);
    return () => clearTimeout(timer);
    // ★ answerType 도 deps — 답안 형태를 바꾸면 밴드별 「있는 문제 수」를 다시 세야 한다
    // ★ 배열 대신 문자열 키 — 같은 범위인데 배열 참조만 바뀌어 6번씩 다시 세던 것 (실측 09-20)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTypeCodes.join(','), answerType, dedupeDays, perTypeCap, sourceKind, sourceSchools.join('|'), withSolution]);

  // ★ 단계 적용 — 문제 수·가능 문항수·단계가 바뀔 때마다 (맞춤이면 손대지 않음)
  useEffect(() => {
    const ratios = stageRatios(diffStage);
    if (!ratios) return;
    const avail = {
      개념: availableCounts['개념'], 기본: availableCounts['기본'], 실력: availableCounts['실력'],
      심화: availableCounts['심화'], 고난도: availableCounts['고난도'],
    };
    const hasAvail = Object.values(avail).some((v) => typeof v === 'number');
    setDifficulties(distributeByRatios(maxQuestions, ratios, hasAvail ? avail : undefined));
  }, [diffStage, maxQuestions, availableCounts, stageRatios]);

  const handleSaveMyStage = () => {
    const ratios = ratiosFromCounts(difficulties);
    if (!ratios) return;
    const name = (prompt('이 비율의 이름을 입력하세요 (예: 내 1단계)') || '').trim();
    if (!name) return;
    persistMyStages([...myStages.filter((m) => m.name !== name), { name, ratios }]);
    setDiffStage(`my:${name}`);
  };
  const handleDeleteMyStage = (name: string) => {
    persistMyStages(myStages.filter((m) => m.name !== name));
    if (diffStage === `my:${name}`) setDiffStage(null);
  };

  // ---- Handlers ----
  const handleReset = () => {
    setPaperName(`[${new Date().toISOString().slice(0, 10)}] 시험지`);
    setSelectedSubjectCode('');
    setMathsecrTree(null);
    setSelectedL2Keys(new Set());
    setSelectedL3Keys(new Set());
    setSelectedTypeItems(new Map());
    setCreateMode('auto');
    setDifficulties({ '개념': 0, '기본': 0, '실력': 0, '심화': 0, '고난도': 0 });
    setDiffStage(null);
    setPreviewProblems([]);
    setGeneratedExamId(null);
    setAvailableCounts({});
    setManualSelected(new Set());
    setManualProblems(new Map());
    setHandoffCodes([]);
    setHandoffFrom('');
  };

  const handleSubjectChange = (code: string) => {
    setSelectedSubjectCode(code);
    setSelectedL2Keys(new Set());
    setSelectedL3Keys(new Set());
    setSelectedTypeItems(new Map());
    setDifficulties({ '개념': 0, '기본': 0, '실력': 0, '심화': 0, '고난도': 0 });
  };

  // Toggle L1: select/deselect all L2 and L3 children
  const handleToggleL1 = useCallback((l1: MathsecrNode) => {
    const sc = selectedSubjectCode;
    const l2Children = l1.ch || [];
    const l2Keys = l2Children.map(l2 => `${sc}-${l1.c}-${l2.c}`);
    const l3Keys: string[] = [];
    l2Children.forEach(l2 => {
      (l2.ch || []).forEach(l3 => l3Keys.push(`${sc}-${l1.c}-${l2.c}-${l3.c}`));
    });

    setSelectedL2Keys(prev => {
      const allSelected = l2Keys.every(k => prev.has(k));
      const next = new Set(prev);
      if (allSelected) {
        l2Keys.forEach(k => next.delete(k));
      } else {
        l2Keys.forEach(k => next.add(k));
      }
      return next;
    });
    setSelectedL3Keys(prev => {
      const allSelected = l3Keys.every(k => prev.has(k));
      const next = new Set(prev);
      if (allSelected) {
        l3Keys.forEach(k => next.delete(k));
      } else {
        l3Keys.forEach(k => next.add(k));
      }
      return next;
    });
  }, [selectedSubjectCode]);

  // ★ 과정 전체 선택/해제 — 대단원을 하나씩 누르지 않아도 되게
  const allTreeKeys = useMemo(() => {
    const sc = selectedSubjectCode;
    const l2: string[] = []; const l3: string[] = [];
    (mathsecrTree?.ch || []).forEach((l1) => {
      (l1.ch || []).forEach((n2) => {
        l2.push(`${sc}-${l1.c}-${n2.c}`);
        (n2.ch || []).forEach((n3) => l3.push(`${sc}-${l1.c}-${n2.c}-${n3.c}`));
      });
    });
    return { l2, l3 };
  }, [mathsecrTree, selectedSubjectCode]);
  const allTreeSelected = allTreeKeys.l3.length > 0 && allTreeKeys.l3.every((k) => selectedL3Keys.has(k));
  const handleToggleAllTree = useCallback(() => {
    if (allTreeSelected) { setSelectedL2Keys(new Set()); setSelectedL3Keys(new Set()); return; }
    setSelectedL2Keys(new Set(allTreeKeys.l2));
    setSelectedL3Keys(new Set(allTreeKeys.l3));
  }, [allTreeSelected, allTreeKeys]);

  // Toggle L2: select/deselect all L3 children
  const handleToggleL2 = useCallback((l1: MathsecrNode, l2: MathsecrNode) => {
    const sc = selectedSubjectCode;
    const l2Key = `${sc}-${l1.c}-${l2.c}`;
    const l3Children = l2.ch || [];
    const l3Keys = l3Children.map(l3 => `${l2Key}-${l3.c}`);

    setSelectedL2Keys(prev => {
      const next = new Set(prev);
      next.has(l2Key) ? next.delete(l2Key) : next.add(l2Key);
      return next;
    });
    setSelectedL3Keys(prev => {
      const allSelected = l3Keys.every(k => prev.has(k));
      const next = new Set(prev);
      if (allSelected) {
        l3Keys.forEach(k => next.delete(k));
      } else {
        l3Keys.forEach(k => next.add(k));
      }
      return next;
    });
  }, [selectedSubjectCode]);

  // Toggle L3
  const handleToggleL3 = useCallback((l3Key: string) => {
    setSelectedL3Keys(prev => {
      const next = new Set(prev);
      next.has(l3Key) ? next.delete(l3Key) : next.add(l3Key);
      return next;
    });
    // Also update L2 parent
    const parts = l3Key.split('-');
    if (parts.length >= 4) {
      const l2Key = parts.slice(0, 3).join('-');
      // Check if all siblings of this L3 are now selected/deselected
      // We need the tree to know siblings, so just toggle L2 based on any child selected
      setSelectedL2Keys(prev => {
        const next = new Set(prev);
        // If we're deselecting and this might leave L2 empty, still keep L2 selected
        // as long as any L3 under it is selected. This is checked in the tree panel.
        // For simplicity, always keep L2 selected when any L3 is.
        next.add(l2Key);
        return next;
      });
    }
  }, []);

  // Type item handlers (Column 2)
  const handleToggleType = useCallback((typeCode: string) => {
    setSelectedTypeItems(prev => {
      const next = new Map(prev);
      next.has(typeCode) ? next.delete(typeCode) : next.set(typeCode, 1);
      return next;
    });
  }, []);

  const handleSelectAllGroup = useCallback((key: string, items: { typeCode: string }[]) => {
    setSelectedTypeItems(prev => {
      const next = new Map(prev);
      const allSelected = items.every(t => next.has(t.typeCode));
      if (allSelected) {
        items.forEach(t => next.delete(t.typeCode));
      } else {
        items.forEach(t => { if (!next.has(t.typeCode)) next.set(t.typeCode, 1); });
      }
      return next;
    });
  }, []);

  const handleSelectAllTypes = useCallback((select: boolean) => {
    setSelectedTypeItems((prev) => {
      if (!select) return new Map();
      const next = new Map(prev);
      typeGroups.forEach((g) => g.items.forEach((it) => { if (!next.has(it.typeCode)) next.set(it.typeCode, 1); }));
      return next;
    });
  }, [typeGroups]);

  const handleChangeTypeCount = useCallback((typeCode: string, count: number) => {
    setSelectedTypeItems(prev => {
      const next = new Map(prev);
      next.set(typeCode, Math.max(1, count));
      return next;
    });
  }, []);

  // Manual mode: toggle problem selection
  const handleManualToggle = useCallback((id: string, problem: SearchProblem) => {
    setManualSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
    setManualProblems(prev => {
      const next = new Map(prev);
      next.set(id, problem);
      return next;
    });
  }, []);

  // Save / Generate exam
  const handleSaveExam = async () => {
    if (!paperName.trim()) {
      alert('시험지 이름을 입력해주세요.');
      return;
    }

    if (createMode === 'manual') {
      if (manualSelected.size === 0) {
        alert('문제를 선택해주세요.');
        return;
      }
    } else {
      if (totalQuestions === 0) {
        alert('문항수를 설정해주세요.');
        return;
      }
    }

    setIsGenerating(true);

    try {
      const body: Record<string, unknown> = {
        title: paperName,
      };

      if (createMode === 'manual') {
        body.problemIds = [...manualSelected];
      } else {
        body.criteria = {
          subject: categoryLabel || '',
          typeCodes: selectedTypeCodes,
          difficulty_distribution: difficulties,
          answerType,
          source: sourceKind,
          schools: sourceKind === 'school' ? sourceSchools : [],
          excludeRecentDays: dedupeDays,
          withSolution,
          selection: selectionMode,
          perTypeCap,
          maxQuestions,
          mode: createMode,
          // ★ 유형별 문항수(오른쪽 −/+) — 그 유형은 최소 이만큼. 이전엔 화면에만 있고 안 보내던 값.
          typeCounts: (() => { const o: Record<string, number> = {}; selectedTypeItems.forEach((v, k) => { if (v >= 2) o[k] = v; }); return Object.keys(o).length ? o : undefined; })(),
        };
      }

      // ★ 회차 출제 — 자동 모드에서 rounds>1 이면 같은 조건으로 순서대로 N장. 제목에 (n회차), 앞 회차 문항 누적 제외.
      //   첫 회차를 미리보기에 띄우고, 나머지는 시험지 관리에 쌓인다. 한 회차가 실패하면 거기서 멈추고 알린다.
      const roundCount = createMode === 'auto' ? Math.max(1, Math.min(3, rounds)) : 1;
      const excludeAcc: string[] = [];
      let data: { examId?: string; problemIds?: string[]; error?: string } = {};
      const made: string[] = [];
      setRoundsNotice(null);
      for (let r = 1; r <= roundCount; r++) {
        const roundBody: Record<string, unknown> = { ...body };
        if (roundCount > 1) {
          roundBody.title = `${paperName} (${r}회차)`;
          roundBody.criteria = { ...(body.criteria as Record<string, unknown>), excludeProblemIds: excludeAcc };
        }
        const response = await fetch('/api/exams/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(roundBody),
        });
        const d = (await response.json()) as typeof data;
        if (!response.ok) {
          if (made.length > 0) { setRoundsNotice(`${made.length}회차까지 만들었습니다. ${r}회차 실패: ${d.error || `HTTP ${response.status}`}`); break; }
          throw new Error(d.error || 'Failed to generate');
        }
        if (r === 1) data = d;
        if (d.examId) made.push(d.examId);
        for (const id of d.problemIds ?? []) excludeAcc.push(id);
      }
      if (roundCount > 1 && made.length === roundCount) setRoundsNotice(`${roundCount}회차 생성 완료 — 1회차를 미리보기에 띄웠습니다. 나머지는 시험지 관리에 있습니다.`);

      if (data.examId) {
        setGeneratedExamId(data.examId);
        // Fetch generated problems for preview
        try {
          const examRes = await fetch(`/api/exams/${data.examId}`);
          if (examRes.ok) {
            const examData = await examRes.json();
            const probs: PreviewProblem[] = (examData.problems || []).map((ep: Record<string, unknown>, idx: number) => {
              const prob = (ep.problems || ep) as Record<string, unknown>;
              const classification = Array.isArray(prob.classifications) ? prob.classifications[0] as Record<string, unknown> | undefined : undefined;
              const answerJson = prob.answer_json as Record<string, unknown> | null;
              const choices: string[] = answerJson?.choices ? (answerJson.choices as string[]) : [];

              return {
                id: (prob.id || `gen-${idx}`) as string,
                number: ((ep.sequence_number as number) || idx + 1),
                content: (prob.content_latex || prob.content_html || '') as string,
                typeCode: (classification?.type_code || '') as string,
                typeName: '',
                difficulty: (classification?.difficulty || 3) as number,
                choices,
                answer: (answerJson?.answer || answerJson?.correct_answer || '') as string | number,
                solution: (prob.solution_latex || '') as string,
                source: (prob.source_name || '') as string,
              };
            });
            setPreviewProblems(probs);
            setPreviewTab('시험지');
          }
        } catch {
          // Preview fetch failed, but exam was created
        }
      }
    } catch (e) {
      console.error(e);
      alert('시험지 생성 실패: ' + (e instanceof Error ? e.message : '알 수 없는 오류'));
    } finally {
      setIsGenerating(false);
    }
  };

  // ============================================================================
  // Render
  // ============================================================================

  return (
    <section className="flex h-[calc(100vh-6rem)] flex-col overflow-hidden">
      {/* Header Area */}
      <div className="flex-shrink-0 pb-2">
        {/* Row 1: Title + actions */}
        <div className="flex items-center justify-between gap-4 mb-2">
          <h1 className="text-xl font-bold text-content-primary">시험지 출제</h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1.5 rounded-lg border border-subtle bg-surface-raised/80 px-3 py-2 text-xs font-medium text-content-secondary transition-all hover:bg-zinc-700"
            >
              <RotateCcw size={14} />
              <span>초기화</span>
            </button>
            {createMode === 'auto' && !generatedExamId && (
              <select
                value={rounds}
                onChange={(e) => setRounds(parseInt(e.target.value, 10) || 1)}
                className="h-8 rounded-lg border border-subtle bg-surface-raised px-2 text-xs text-content-primary focus:border-white/25 focus:outline-none"
                title="같은 조건으로 몇 장을 만들지 — 앞 회차에 나온 문항은 다음 회차에서 뺍니다"
                aria-label="회차 출제"
              >
                {[1, 2, 3].map((n) => <option key={n} value={n}>{n}회차</option>)}
              </select>
            )}
            {/* ★ 만든 자리에서 바로 학생에게 출제 (대표 2026-12-07 「어느 시험지든 만들면 학생에게 출제 되게」) */}
            {generatedExamId && (
              <button
                type="button"
                onClick={() => setShowDeploy(true)}
                className="flex items-center gap-1.5 rounded-full border border-white/[.14] bg-white/[.06] px-4 py-2 text-sm font-semibold text-content-primary hover:bg-white/[.1]"
              >
                <span>학생에게 출제</span>
              </button>
            )}
            <button
              type="button"
              onClick={generatedExamId ? () => router.push('/dashboard/exam-management') : handleSaveExam}
              disabled={generatedExamId ? false : (
                createMode === 'manual' ? manualSelected.size === 0 : totalQuestions === 0
              ) || !paperName.trim() || isGenerating}
              className="flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition-all hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
            >
              {isGenerating ? (
                <><Loader2 size={14} className="animate-spin" /><span>생성 중...</span></>
              ) : generatedExamId ? (
                <><ArrowRight size={14} /><span>시험지 관리로</span></>
              ) : (
                <><Wand2 size={14} /><span>{createMode === 'manual' ? '시험지 생성' : '자동 출제'}</span></>
              )}
            </button>
          </div>
        </div>

        {roundsNotice && (
          <p className="mb-2 rounded-lg border border-subtle bg-surface-raised/60 px-3 py-1.5 text-[11px] text-content-secondary">{roundsNotice}</p>
        )}
        {/* Row 2: Scope + paper name + mode */}
        <div className="flex items-center gap-3 mb-2">
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-widest text-content-tertiary">범위</span>
                <p className="text-xs text-content-secondary truncate mt-0.5">
                  {scopeText || '아래에서 과목 및 단원을 선택해 주세요'}
                </p>
              </div>
              <div className="shrink-0">
                <span className="text-[10px] font-bold uppercase tracking-widest text-content-tertiary">시험지명</span>
                <input
                  type="text"
                  value={paperName}
                  onChange={(e) => setPaperName(e.target.value)}
                  className="block w-52 rounded-md border border-subtle bg-surface-raised px-2 py-1 text-xs text-content-primary mt-0.5 focus:border-white/25 focus:outline-none focus:ring-1 focus:ring-white/25"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-center px-3">
              <span className="text-[10px] font-bold uppercase tracking-widest text-content-tertiary">총 문항수</span>
              <div className="text-xl font-bold text-content-primary tabular-nums mt-0.5">{totalQuestions}</div>
            </div>

            <div className="flex gap-1">
              {[
                { mode: 'auto' as CreateMode, icon: <Wand2 size={13} />, label: '자동출제' },
                { mode: 'manual' as CreateMode, icon: <Pencil size={13} />, label: '수동출제' },
              ].map(({ mode, icon, label }) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setCreateMode(mode)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                    createMode === mode
                      ? 'bg-white/[.08] text-content-primary ring-1 ring-white/[.14]'
                      : 'bg-zinc-700/50 text-content-secondary hover:bg-zinc-700'
                  }`}
                >
                  {icon}
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Main 3-Column Area */}
      <div className="flex flex-1 gap-0 overflow-hidden rounded-xl border border-subtle bg-surface-raised">
        {/* Left Group: Column 1 + Column 2 + Bottom */}
        {/* ★ 2026-10-11: 미리보기(A4)가 잘려 안 보인다는 캡처 — 왼쪽 묶음 56%→50%, 미리보기는 칸 폭 자동 맞춤(ExamPaperView fitScale) */}
        <div className="flex flex-col overflow-hidden" style={{ width: '50%' }}>
          <div className="flex flex-1 min-h-0">
            {/* Column 1: Mathsecr Tree */}
            <div className="w-1/2 border-r border-subtle flex flex-col overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-subtle flex-shrink-0">
                <StepBadge number={1} active={!selectedSubjectCode} />
                <span className="text-sm font-semibold text-content-primary">과목·단원 선택</span>
                {mathsecrTree && allTreeKeys.l3.length > 0 && (
                  <button
                    type="button"
                    onClick={handleToggleAllTree}
                    className="ml-auto shrink-0 rounded-md border border-white/[.14] px-2 py-0.5 text-[10px] font-semibold text-content-secondary hover:border-white/30 hover:text-content-primary tabular-nums"
                    title={allTreeSelected ? '과정 전체 해제' : '이 과정의 모든 단원 선택'}
                  >
                    {allTreeSelected ? '전체 해제' : '전체 선택'} {selectedL3Keys.size}/{allTreeKeys.l3.length}
                  </button>
                )}
              </div>

              {/* ★ 판에서 넘어온 유형 — 트리를 안 건드려도 이미 골라져 있다는 걸 보여준다 */}
              {handoffCodes.length > 0 && selectedL3Keys.size === 0 && (
                <div className="flex-shrink-0 flex items-start gap-2 border-b border-subtle bg-white/[.04] px-3 py-2">
                  <span className="mt-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-content-secondary">
                    {handoffFrom === '판' ? '숙달 판' : '인계'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-content-secondary">
                      약한 유형 <span className="font-bold tabular-nums text-content-primary">{handoffCodes.length}</span>개를 받았습니다.
                      트리에서 직접 고르면 그쪽이 우선합니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setHandoffCodes([]); setHandoffFrom(''); }}
                    className="p-0.5 text-content-tertiary transition-colors hover:text-content-primary"
                    title="인계 해제"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {/* Subject selector */}
              <div className="flex-shrink-0 px-3 py-2 border-b border-subtle">
                {selectedSubjectCode ? (
                  <div className="flex items-center gap-2 rounded-lg border border-white/[.14] bg-white/[.08] px-3 py-2">
                    <span className="text-xs font-medium text-content-primary flex-1 truncate">{categoryLabel}</span>
                    <button
                      type="button"
                      onClick={() => handleSubjectChange('')}
                      className="p-0.5 text-content-secondary hover:text-content-primary transition-colors"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <select
                    value={selectedSubjectCode}
                    onChange={e => handleSubjectChange(e.target.value)}
                    className="w-full rounded-lg border border-subtle bg-surface-raised px-3 py-2 text-sm text-content-primary focus:border-white/25 focus:outline-none focus:ring-1 focus:ring-white/25"
                  >
                    <option value="">과목을 선택해 주세요</option>
                    <optgroup label="중학교">
                      {subjects.filter(s => parseInt(s.code) <= 6).map(s => (
                        <option key={s.code} value={s.code}>{s.name}</option>
                      ))}
                    </optgroup>
                    <optgroup label="고등학교">
                      {subjects.filter(s => parseInt(s.code) >= 7).map(s => (
                        <option key={s.code} value={s.code}>{s.name}</option>
                      ))}
                    </optgroup>
                  </select>
                )}
              </div>

              {/* Tree */}
              <div className="flex-1 overflow-auto p-2 scrollbar-thin">
                {isLoadingTree ? (
                  <div className="flex items-center justify-center py-8 gap-2">
                    <Loader2 size={16} className="animate-spin text-content-muted" />
                    <span className="text-xs text-content-muted">트리 로딩 중...</span>
                  </div>
                ) : !mathsecrTree ? (
                  <div className="flex flex-col items-center justify-center py-8 gap-2">
                    <AlertCircle size={20} className="text-content-muted" />
                    <span className="text-xs text-content-muted text-center">
                      {selectedSubjectCode ? '트리를 불러올 수 없습니다' : '과목을 먼저 선택해 주세요'}
                    </span>
                  </div>
                ) : (
                  <MathsecrTreePanel
                    tree={mathsecrTree}
                    subjectCode={selectedSubjectCode}
                    selectedL2Keys={selectedL2Keys}
                    selectedL3Keys={selectedL3Keys}
                    onToggleL1={handleToggleL1}
                    onToggleL2={handleToggleL2}
                    onToggleL3={handleToggleL3}
                  />
                )}
              </div>
            </div>

            {/* Column 2: Type Detail or Manual Search */}
            <div className="w-1/2 flex flex-col overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-subtle flex-shrink-0">
                <StepBadge number={2} active={selectedL2Keys.size > 0 || createMode === 'manual'} />
                <span className="text-sm font-semibold text-content-primary">
                  {createMode === 'manual' ? '문제 검색' : '세부유형 선택'}
                </span>
                {createMode === 'auto' && selectedTypeItems.size > 0 && (
                  <span className="ml-auto text-[10px] font-bold text-content-secondary border border-white/[.08] bg-white/[.04] px-2 py-0.5 rounded-full tabular-nums">
                    {selectedTypeItems.size}개 선택
                  </span>
                )}
                {createMode === 'manual' && manualSelected.size > 0 && (
                  <span className="ml-auto text-[10px] font-bold text-content-secondary border border-white/[.08] bg-white/[.04] px-2 py-0.5 rounded-full tabular-nums">
                    {manualSelected.size}개 선택
                  </span>
                )}
              </div>

              <div className="flex-1 overflow-auto scrollbar-thin">
                {createMode === 'manual' ? (
                  <ManualSearchPanel
                    subjectCode={selectedSubjectCode}
                    selectedTypeCodes={selectedTypeCodes}
                    manualSelected={manualSelected}
                    onToggleSelect={handleManualToggle}
                    source={sourceKind}
                    schools={sourceKind === 'school' ? sourceSchools : []}
                    withSolution={withSolution}
                  />
                ) : (
                  <TypeDetailPanel
                    typeGroups={typeGroups}
                    selectedTypeItems={selectedTypeItems}
                    onToggleType={handleToggleType}
                    onSelectAllGroup={handleSelectAllGroup}
                    onSelectAll={handleSelectAllTypes}
                    onChangeTypeCount={handleChangeTypeCount}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Bottom: Difficulty Distribution (auto mode only) */}
          {createMode === 'auto' && (
            <div className="flex-shrink-0 border-t border-subtle">
              <DifficultyDistributionBar
                difficulties={difficulties}
                availableCounts={availableCounts}
                totalQuestions={totalQuestions}
                onChange={setDifficulties}
                answerType={answerType}
                onAnswerType={setAnswerType}
                maxQuestions={maxQuestions}
                onMaxQuestions={setMaxQuestions}
                diffStage={diffStage}
                onStage={setDiffStage}
                myStages={myStages}
                onSaveMyStage={handleSaveMyStage}
                onDeleteMyStage={handleDeleteMyStage}
                dedupeDays={dedupeDays}
                onDedupeDays={changeDedupeDays}
                withSolution={withSolution}
                onWithSolution={changeWithSolution}
                selectionMode={selectionMode}
                onSelectionMode={changeSelectionMode}
                perTypeCap={perTypeCap}
                source={sourceKind}
                onSource={setSourceKind}
                schools={sourceSchools}
                onSchools={setSourceSchools}
                schoolOptions={schoolOptions}
                onPerTypeCap={changePerTypeCap}
                selectedCount={selectedCount}
              />
            </div>
          )}

          {/* Bottom: Manual mode summary */}
          {createMode === 'manual' && manualSelected.size > 0 && (
            <div className="flex-shrink-0 border-t border-subtle px-4 py-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <StepBadge number={3} active />
                  <span className="text-sm font-semibold text-content-primary">선택된 문제</span>
                  <span className="text-lg font-bold text-content-primary tabular-nums">{manualSelected.size}</span>
                  <span className="text-xs text-content-muted">문항</span>
                </div>
                <button
                  type="button"
                  onClick={() => { setManualSelected(new Set()); setManualProblems(new Map()); }}
                  className="text-xs text-content-muted hover:text-content-secondary transition-colors"
                >
                  선택 초기화
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Column 3: Exam Preview */}
        <div className="flex-1 flex flex-col overflow-hidden border-l border-subtle">
          <UnifiedPreviewPanel
            previewTab={previewTab}
            onTabChange={setPreviewTab}
            isLoading={isGenerating || (!!generatedExamId && generatedLoading && unifiedProblems.length === 0)}
            examId={generatedExamId}
            problems={unifiedProblems}
            paperName={paperName}
            templateId={previewTemplateId}
            examMeta={previewExamMeta}
            onOpenTemplateModal={() => setShowTemplateModal(true)}
            onTemplateChange={(id, meta) => { setPreviewTemplateId(id); setPreviewExamMeta(meta); }}
            onMetaChange={setPreviewExamMeta}
            refetchProblems={refetchGenerated}
            excludeRecentDays={dedupeDays}
            withSolution={withSolution}
          />
      <DeployExamModal
        isOpen={showDeploy}
        onClose={() => setShowDeploy(false)}
        exam={generatedExamId ? { id: generatedExamId, title: paperName.trim() || '시험지' } : null}
      />
        </div>
      </div>

      {/* 템플릿 선택 모달 */}
      <TemplateSelector
        isOpen={showTemplateModal}
        onClose={() => setShowTemplateModal(false)}
        templateId={previewTemplateId}
        meta={previewExamMeta}
        onApply={(id, meta) => {
          setPreviewTemplateId(id);
          setPreviewExamMeta(meta);
        }}
      />
    </section>
  );
}
