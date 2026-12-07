'use client';

// ============================================================================
// 학생 화면 ▸ 학습 분석 — 범위별 유형 숙달 · 채울 것 (docs/PLAN_STUDENT_ANALYSIS.md S3)
// ----------------------------------------------------------------------------
// 판정 = 매쓰홀릭 유형분석 규칙(최근 5문항 가중합 6·6·4·2·1, 08 §15). 범위 = 전체·최근 N주·교재·코스.
// 단원은 단계를 매기지 않고 아래 유형 분포를 보여 준다(매쓰홀릭도 칸 = 유형 단위).
// 기본은 판서 유형 단위(대표 12-07) — 세부유형은 너무 잘아 「1문항 틀림 = 약점」이 잡음이 된다. 교재 밖 문항은 소단원.
// ============================================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import type { AnalysisPayload } from '@/app/api/classes/[classId]/students/[studentId]/analysis/route';
import type { AnalysisNode } from '@/lib/analysis/student-mastery';
import { LEVEL_LABEL, type CellLevel } from '@/lib/class/mastery-bands';

const DOT: Record<CellLevel, string> = {
  master: 'bg-emerald-400', good: 'bg-emerald-500', shaky: 'bg-amber-400', weak: 'bg-red-500',
  severe: 'bg-red-700', thin: 'bg-zinc-500', none: 'bg-zinc-600',
};
const CHIP: Record<CellLevel, string> = {
  master: 'bg-emerald-400/15 text-emerald-300', good: 'bg-emerald-500/10 text-emerald-300',
  shaky: 'bg-amber-400/15 text-amber-300', weak: 'bg-red-500/15 text-red-300',
  severe: 'bg-red-700/30 text-red-200', thin: 'bg-white/5 text-content-tertiary', none: 'bg-white/5 text-content-muted',
};
const ORDER: CellLevel[] = ['master', 'good', 'shaky', 'weak', 'severe', 'thin'];

function dateLabel(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function Recent({ recent }: { recent: boolean[] }) {
  return (
    <span className="inline-flex gap-0.5" title="최근 결과 (오른쪽이 최신)">
      {recent.map((ok, i) => (
        <span key={i} className={`h-2 w-2 rounded-full ${ok ? 'bg-emerald-400' : 'bg-red-500'}`} />
      ))}
    </span>
  );
}

function DistBar({ dist }: { dist?: Partial<Record<CellLevel, number>> }) {
  if (!dist) return null;
  const total = ORDER.reduce((n, l) => n + (dist[l] ?? 0), 0);
  if (total === 0) return null;
  return (
    <span className="inline-flex h-1.5 w-28 overflow-hidden rounded-full bg-white/5" title={ORDER.filter((l) => dist[l]).map((l) => `${LEVEL_LABEL[l]} ${dist[l]}`).join(' · ')}>
      {ORDER.filter((l) => dist[l]).map((l) => (
        <span key={l} className={DOT[l]} style={{ width: `${((dist[l] ?? 0) * 100) / total}%` }} />
      ))}
    </span>
  );
}

function makeHref(codes: string[]): string {
  const q = new URLSearchParams({ typeCodes: codes.join(','), from: '학생 분석' });
  return `/dashboard/create?${q.toString()}`;
}

export default function StudentAnalysisPanel({ classId, studentId }: { classId: string; studentId: string }) {
  const [scope, setScope] = useState('all');
  const [subject, setSubject] = useState<string | null>(null);
  const [view, setView] = useState<'book' | 'fine'>('book');
  const [data, setData] = useState<AnalysisPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [openProblems, setOpenProblems] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const q = new URLSearchParams({ scope });
      if (subject) q.set('subject', subject);
      q.set('view', view);
      const res = await fetch(`/api/classes/${classId}/students/${studentId}/analysis?${q}`, { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setData(j as AnalysisPayload);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setLoading(false); }
  }, [classId, studentId, scope, subject, view]);
  useEffect(() => { void load(); }, [load]);

  const leafCount = useMemo(() => {
    const c: Partial<Record<CellLevel, number>> = {};
    const walk = (n: AnalysisNode) => { if (n.children.length === 0) c[n.level] = (c[n.level] ?? 0) + 1; else n.children.forEach(walk); };
    (data?.roots ?? []).forEach(walk);
    return c;
  }, [data]);

  const toggle = (code: string) => setOpen((s) => { const n = new Set(s); if (n.has(code)) n.delete(code); else n.add(code); return n; });

  const renderNode = (n: AnalysisNode, depth: number) => {
    const isLeaf = n.children.length === 0;
    const expanded = open.has(n.code);
    return (
      <div key={n.code}>
        <div
          className={`flex items-center gap-2 border-b border-white/5 py-1.5 pr-3 text-sm hover:bg-white/[0.03] ${isLeaf ? 'cursor-pointer' : 'cursor-pointer'}`}
          style={{ paddingLeft: 12 + depth * 16 }}
          onClick={() => (isLeaf ? setOpenProblems(openProblems === n.code ? null : n.code) : toggle(n.code))}
        >
          {isLeaf
            ? <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${DOT[n.level]}`} />
            : expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-content-tertiary" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-content-tertiary" />}
          <span className={`min-w-0 flex-1 truncate ${isLeaf ? 'text-content-secondary' : 'font-medium text-content-primary'}`}>{n.name}</span>
          {isLeaf ? (
            <>
              <span className={`rounded px-1.5 py-0.5 text-[11px] ${CHIP[n.level]}`}>{LEVEL_LABEL[n.level]}</span>
              <span className="w-24 text-right"><Recent recent={n.recent} /></span>
            </>
          ) : <DistBar dist={n.dist} />}
          <span className="w-16 text-right text-xs tabular-nums text-content-tertiary">{n.correct}/{n.n}</span>
          <span className="w-12 text-right text-xs tabular-nums text-content-muted">{dateLabel(n.lastAt)}</span>
        </div>
        {isLeaf && openProblems === n.code && (
          <div className="border-b border-white/5 bg-white/[0.02] py-1.5 text-xs" style={{ paddingLeft: 40 + depth * 16 }}>
            {(data?.problems[n.code] ?? []).map((p, i) => (
              <div key={p.pid + i} className="flex gap-3 py-0.5 text-content-tertiary">
                <span className={p.ok ? 'text-emerald-300' : 'text-red-300'}>{p.ok ? '맞음' : '틀림'}</span>
                <span className="tabular-nums">{dateLabel(p.at)}</span>
                <span className="truncate">{p.examTitle || '—'}</span>
                {p.d != null && <span className="tabular-nums text-content-muted">난이도 {p.d}</span>}
              </div>
            ))}
          </div>
        )}
        {!isLeaf && expanded && n.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-white/10">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-content-primary">학습 분석</h2>
        <span className="text-[11px] text-content-muted" title="유형마다 최근 5문항(최신부터 6·6·4·2·1점)으로 판정 — 매쓰홀릭 유형분석과 같은 규칙">최근 5문항 기준</span>
        <div className="ml-auto flex flex-wrap items-center gap-1 text-[11px]">
          {(data?.views.length ?? 0) > 1 && (
            <span className="mr-1 inline-flex overflow-hidden rounded-md border border-white/10" title="판서 유형 = 빈출유형 트레이닝 판서의 유형(세부유형 여러 개 묶음), 교재 밖 문항은 소단원으로">
              {(['book', 'fine'] as const).map((v) => (
                <button key={v} onClick={() => setView(v)} className={`px-2 py-0.5 ${view === v ? 'bg-white/15 text-content-primary' : 'text-content-tertiary hover:text-content-primary'}`}>{v === 'book' ? '판서 유형' : '세부유형'}</button>
              ))}
            </span>
          )}
          {(data?.subjects.length ?? 0) > 1 && (
            <select value={subject ?? data?.subject?.code ?? ''} onChange={(e) => setSubject(e.target.value)} className="rounded-md border border-white/10 bg-transparent px-2 py-0.5 text-content-secondary">
              {data!.subjects.map((s) => <option key={s.code} value={s.code} className="bg-zinc-900">{s.name} ({s.items})</option>)}
            </select>
          )}
          {(data?.scopes ?? [{ value: 'all', label: '전체' }]).map((s) => (
            <button key={s.value} onClick={() => setScope(s.value)} className={`rounded-full px-2 py-0.5 ${scope === s.value ? 'bg-white text-black' : 'border border-white/10 text-content-tertiary hover:text-content-primary'}`}>{s.label}</button>
          ))}
        </div>
      </div>

      {error ? <p className="px-4 py-6 text-sm text-red-300">{error}</p>
        : loading && !data ? <p className="flex items-center gap-2 px-4 py-6 text-sm text-content-tertiary"><Loader2 className="h-4 w-4 animate-spin" /> 불러오는 중</p>
        : !data || data.roots.length === 0 ? <p className="px-4 py-8 text-center text-sm text-content-muted">이 범위에 채점된 문항이 없습니다.</p>
        : (
          <div className={`grid gap-0 md:grid-cols-[1fr_300px] ${loading ? 'opacity-60' : ''}`}>
            <div className="min-w-0 border-white/10 md:border-r">
              <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-2 text-xs text-content-tertiary">
                <span>{data.subject?.name} · {data.total.correct}/{data.total.n}문항</span>
                {ORDER.filter((l) => leafCount[l]).map((l) => (
                  <span key={l} className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-sm ${DOT[l]}`} />{LEVEL_LABEL[l]} {leafCount[l]}</span>
                ))}
                {data.unplaced > 0 && <span className="text-content-muted" title="유형 코드가 없거나 과목 트리에 없는 문항">분류 밖 {data.unplaced}</span>}
              </div>
              <div className="max-h-[560px] overflow-y-auto">{data.roots.map((r) => renderNode(r, 0))}</div>
            </div>

            <aside className="min-w-0">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
                <h3 className="text-xs font-semibold text-content-primary">채울 것 {data.fill.length}</h3>
                {data.fill.length > 0 && (
                  <Link href={makeHref(data.fill.slice(0, 10).flatMap((f) => f.codes ?? [f.code.replace(/-\?$/, '')]))} className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-black hover:bg-white/90">
                    상위 {Math.min(10, data.fill.length)}유형 출제
                  </Link>
                )}
              </div>
              {data.fill.length === 0 ? <p className="px-4 py-4 text-xs text-content-muted">약한 유형이 없습니다.</p> : (
                <ol className="max-h-[420px] overflow-y-auto">
                  {data.fill.map((f, i) => (
                    <li key={f.code} className="border-b border-white/5 px-4 py-2">
                      <div className="flex items-start gap-2 text-xs">
                        <span className="w-4 shrink-0 tabular-nums text-content-muted">{i + 1}</span>
                        <span className="min-w-0 flex-1 text-content-secondary">{f.name}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${CHIP[f.level]}`}>{LEVEL_LABEL[f.level]}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 pl-6 text-[11px] text-content-muted">
                        <Recent recent={f.recent} />
                        <span className="tabular-nums">{f.correct}/{f.n}</span>
                        {data.twinsReady[f.code] ? <span title="틀린 문항 중 숫자변형(쌍둥이)이 있는 수">숫자변형 {data.twinsReady[f.code]}</span> : null}
                        <Link href={makeHref(f.codes ?? [f.code.replace(/-\?$/, '')])} className="ml-auto text-content-tertiary underline-offset-2 hover:text-content-primary hover:underline">같은 유형 출제</Link>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              {data.thin.length > 0 && (
                <div className="border-t border-white/10 px-4 py-2 text-[11px] text-content-muted">
                  더 풀어 봐야 할 유형 {data.thin.length} — 1문항만 맞혀 아직 판정하지 않음
                </div>
              )}
            </aside>
          </div>
        )}
    </section>
  );
}
