// ============================================================================
// GET /api/classes/[classId]/students/[studentId]/analysis — 학생 분석 (docs/PLAN_STUDENT_ANALYSIS.md S3)
//   ?subject=MS07  과목 (없으면 이 학생이 가장 많이 푼 과목)
//   ?scope=all | weeks:N | course:<courseId> | book:<교재 묶음>
//   ?view=book(기본, 판서 유형 단위 — 교재 밖은 소단원) | fine(수학비서 세부유형)
// ----------------------------------------------------------------------------
// 채점 원본(B라인)을 범위로 걸러 과목 트리(대단원→유형)에 올리고, 채울 것·더 풀 것을 뽑는다.
// 판정·유형 코드 기준은 lib/analysis/student-mastery (반 숙달 판과 같은 7단계).
// ★ 신원 병합: resolveClassStudents 의 refsByStudent (승격 전 roster id 포함).
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/server';
import { requireAuthScope } from '@/lib/auth/guard';
import { assertInstituteAccess } from '@/lib/security/institute-guard';
import { resolveClassStudents, displayName, gradeLabel } from '@/lib/class/class-students';
import { subjectOf } from '@/lib/class/mastery-bands';
import {
  bookPrefixOf, buildAnalysisTree, buildBookTree, type BookType, fillList, parseScope, resolveResultTypeCode, thinList,
  type AnalysisNode, type ResultRow, type TreeName,
} from '@/lib/analysis/student-mastery';

export const dynamic = 'force-dynamic';

interface RouteParams { params: Promise<{ classId: string; studentId: string }> }

const PAGE = 1000;

export interface AnalysisProblem { pid: string; ok: boolean; at: string; d: number | null; examId: string | null; examTitle: string }

export interface AnalysisPayload {
  student: { id: string; name: string; grade: string };
  subject: { code: string; name: string } | null;
  subjects: Array<{ code: string; name: string; items: number }>;
  scopes: Array<{ value: string; label: string }>;
  scope: string;
  total: { n: number; correct: number };
  roots: AnalysisNode[];
  fill: AnalysisNode[];
  thin: AnalysisNode[];
  /** 유형 코드 → 푼 문항 (펼쳐보기용) */
  problems: Record<string, AnalysisProblem[]>;
  /** 숫자변형(쌍둥이)이 있는 틀린 문항 수 — 유형 코드별 */
  twinsReady: Record<string, number>;
  unplaced: number;
  /** book = 판서 유형 단위(빈출유형 트레이닝), fine = 수학비서 세부유형 단위 */
  view: 'book' | 'fine';
  views: Array<'book' | 'fine'>;
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { classId, studentId } = await params;
  const authed = await requireAuthScope();
  if (!authed.ok) return authed.response;
  if (!supabaseAdmin) return NextResponse.json({ error: 'Supabase not configured' }, { status: 500 });
  const sb = supabaseAdmin;

  // 1) 반 · 격리 · 이 반 학생인가
  const { data: cls } = await sb.from('classes').select('id, institute_id').eq('id', classId).is('deleted_at', null).maybeSingle();
  if (!cls) return NextResponse.json({ error: '반을 찾을 수 없습니다' }, { status: 404 });
  try { assertInstituteAccess(authed.data.scope, (cls as { institute_id: string | null }).institute_id); }
  catch { return NextResponse.json({ error: 'Forbidden' }, { status: 403 }); }
  const roster = await resolveClassStudents(sb, classId);
  if (!roster.studentIds.includes(studentId)) return NextResponse.json({ error: '이 반 학생이 아닙니다' }, { status: 404 });
  const refs = roster.refsByStudent.get(studentId) ?? [studentId];
  const u = roster.userById.get(studentId);
  const student = { id: studentId, name: displayName(u), grade: gradeLabel(u?.grade ?? null) };

  const url = new URL(req.url);
  const scopeRaw = url.searchParams.get('scope') ?? 'all';
  const scope = parseScope(scopeRaw);

  // 2) 이 반의 코스 (범위 선택지)
  const { data: courseRows } = await sb.from('courses').select('id, title').eq('class_id', classId).order('created_at');
  const courses = (courseRows ?? []) as Array<{ id: string; title: string }>;

  // 3) 채점 세션
  const { data: psRows } = await sb.schema('diagnostics' as never).from('print_sessions')
    .select('id, student_id, exam_id, completed_at, issued_at').in('student_id', refs);
  const sessions = (psRows ?? []) as Array<{ id: string; student_id: string; exam_id: string | null; completed_at: string | null; issued_at: string | null }>;

  const examIds = Array.from(new Set(sessions.map((s) => s.exam_id).filter((x): x is string => !!x)));
  const examTitle = new Map<string, string>();
  for (let i = 0; i < examIds.length; i += 200) {
    const { data } = await sb.from('exams').select('id, title').in('id', examIds.slice(i, i + 200));
    for (const e of (data ?? []) as Array<{ id: string; title: string | null }>) examTitle.set(e.id, e.title ?? '');
  }
  const books = Array.from(new Set(Array.from(examTitle.values()).map(bookPrefixOf).filter((x): x is string => !!x)));
  const scopes = [
    { value: 'all', label: '전체' },
    { value: 'weeks:4', label: '최근 4주' },
    { value: 'weeks:8', label: '최근 8주' },
    ...books.map((b) => ({ value: `book:${b}`, label: b })),
    ...courses.map((c) => ({ value: `course:${c.id}`, label: `코스 · ${c.title}` })),
  ];

  // 4) 범위 → 세션 거르기
  let allowedExams: Set<string> | null = null;
  if (scope.kind === 'course') {
    const { data: steps } = await sb.from('course_steps').select('id').eq('course_id', scope.courseId);
    const stepIds = ((steps ?? []) as Array<{ id: string }>).map((s) => s.id);
    allowedExams = new Set();
    for (let i = 0; i < stepIds.length; i += 200) {
      const { data } = await sb.from('assignments').select('exam_id').in('course_step_id', stepIds.slice(i, i + 200)).is('deleted_at', null);
      for (const a of (data ?? []) as Array<{ exam_id: string | null }>) if (a.exam_id) allowedExams.add(a.exam_id);
    }
    // 오답유사 등 코스에서 파생된 개인 시험지도 범위 안 — parent_assignment 경유
    if (stepIds.length > 0) {
      const { data: kids } = await sb.from('assignments').select('exam_id, parent_assignment_id').not('parent_assignment_id', 'is', null).in('course_step_id', stepIds);
      for (const a of (kids ?? []) as Array<{ exam_id: string | null }>) if (a.exam_id) allowedExams.add(a.exam_id);
    }
  } else if (scope.kind === 'book') {
    allowedExams = new Set(examIds.filter((id) => bookPrefixOf(examTitle.get(id)) === scope.prefix));
  }
  const since = scope.kind === 'weeks' ? new Date(Date.now() - scope.weeks * 7 * 86400_000).toISOString() : null;
  const usable = sessions.filter((s) => !allowedExams || (s.exam_id && allowedExams.has(s.exam_id)));
  const sessionById = new Map(usable.map((s) => [s.id, s]));

  // 5) 채점 결과 + 출제 때 고정 코드
  type SR = { session_id: string; sequence_number: number; problem_id: string | null; is_correct: boolean | null; mathsecr_code: string | null; teacher_note: string | null; graded_at: string | null };
  const results: SR[] = [];
  const snapByKey = new Map<string, string | null>();
  const sessIds = usable.map((s) => s.id);
  for (let i = 0; i < sessIds.length; i += 300) {
    const chunk = sessIds.slice(i, i + 300);
    for (let from = 0; ; from += PAGE) {
      const { data } = await sb.schema('diagnostics' as never).from('session_results')
        .select('session_id, sequence_number, problem_id, is_correct, mathsecr_code, teacher_note, graded_at')
        .in('session_id', chunk).order('id').range(from, from + PAGE - 1);
      const rows = (data ?? []) as SR[];
      results.push(...rows);
      if (rows.length < PAGE) break;
    }
    for (let from = 0; ; from += PAGE) {
      const { data } = await sb.schema('diagnostics' as never).from('session_problems')
        .select('session_id, sequence_number, type_code_snapshot')
        .in('session_id', chunk).order('id').range(from, from + PAGE - 1);
      const rows = (data ?? []) as Array<{ session_id: string; sequence_number: number; type_code_snapshot: string | null }>;
      for (const r of rows) snapByKey.set(`${r.session_id}|${r.sequence_number}`, r.type_code_snapshot);
      if (rows.length < PAGE) break;
    }
  }

  // 6) 지금 분류
  const pids = Array.from(new Set(results.map((r) => r.problem_id).filter((x): x is string => !!x)));
  const clsById = new Map<string, { type_code: string | null; difficulty: string | number | null }>();
  for (let i = 0; i < pids.length; i += 200) {
    const { data } = await sb.from('classifications').select('problem_id, type_code, difficulty').in('problem_id', pids.slice(i, i + 200));
    for (const c of (data ?? []) as Array<{ problem_id: string; type_code: string | null; difficulty: string | number | null }>) clsById.set(c.problem_id, c);
  }

  // 7) 행 만들기
  const rows: ResultRow[] = [];
  const bySubject = new Map<string, number>();
  let unplacedNoCode = 0;
  for (const r of results) {
    if ((r.teacher_note ?? '').includes('자동채점 보류') || r.is_correct == null || !r.problem_id) continue;
    const sess = sessionById.get(r.session_id);
    if (!sess) continue;
    const at = r.graded_at ?? sess.completed_at ?? sess.issued_at ?? '';
    if (since && at < since) continue;
    const c = clsById.get(r.problem_id);
    const code = resolveResultTypeCode(c?.type_code, snapByKey.get(`${r.session_id}|${r.sequence_number}`), r.mathsecr_code);
    if (!code) { unplacedNoCode += 1; continue; }
    const dn = c?.difficulty == null ? null : parseInt(String(c.difficulty), 10);
    rows.push({ code, d: dn != null && Number.isFinite(dn) ? dn : null, ok: r.is_correct === true, at, pid: r.problem_id, examId: sess.exam_id });
    const subj = subjectOf(code);
    bySubject.set(subj, (bySubject.get(subj) ?? 0) + 1);
  }

  const subjectCodes = Array.from(bySubject.entries()).sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const { data: sn } = subjectCodes.length
    ? await sb.from('mathsecr_types').select('code, subject_name').in('code', subjectCodes)
    : { data: [] };
  const subjName = new Map(((sn ?? []) as Array<{ code: string; subject_name: string | null }>).map((r) => [r.code, r.subject_name ?? r.code]));
  const subjects = subjectCodes.map((code) => ({ code, name: subjName.get(code) ?? code, items: bySubject.get(code) ?? 0 }));

  const want = url.searchParams.get('subject');
  const subj = want && subjectCodes.includes(want) ? want : subjectCodes[0] ?? null;
  const base: AnalysisPayload = {
    student, subject: subj ? { code: subj, name: subjName.get(subj) ?? subj } : null, subjects, scopes, scope: scopeRaw,
    total: { n: 0, correct: 0 }, roots: [], fill: [], thin: [], problems: {}, twinsReady: {}, unplaced: unplacedNoCode,
    view: 'fine', views: ['fine'],
  };
  if (!subj) return NextResponse.json(base);

  // 8) 과목 트리 이름
  const names: TreeName[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await sb.from('mathsecr_types')
      .select('code, depth, level1_name, level2_name, level3_name, level4_name')
      .like('code', `${subj}-%`).in('depth', [2, 3, 4, 5]).order('code').range(from, from + PAGE - 1);
    const rs = (data ?? []) as Array<{ code: string; depth: number; level1_name: string | null; level2_name: string | null; level3_name: string | null; level4_name: string | null }>;
    for (const r of rs) {
      const name = r.depth === 2 ? r.level1_name : r.depth === 3 ? r.level2_name : r.depth === 4 ? r.level3_name : r.level4_name;
      names.push({ code: r.code, depth: r.depth, name: name || r.code });
    }
    if (rs.length < PAGE) break;
  }

  const subjRows = rows.filter((r) => subjectOf(r.code) === subj);

  // 판서 유형 — 이 과목을 다루는 빈출유형 트레이닝(베이직·마스터는 유형이 같아 베이직 기준)
  const bookTypes: BookType[] = [];
  {
    const { data: wbs } = await sb.from('workbooks').select('id').eq('level', 1).is('deleted_at', null);
    const wbIds = ((wbs ?? []) as Array<{ id: string }>).map((w) => w.id);
    if (wbIds.length > 0) {
      const { data: ls } = await sb.from('workbook_lessons').select('id, seq, title').in('workbook_id', wbIds);
      const lessonById = new Map(((ls ?? []) as Array<{ id: string; seq: number; title: string }>).map((l) => [l.id, l]));
      const lids = Array.from(lessonById.keys());
      for (let i = 0; i < lids.length; i += 200) {
        const { data } = await sb.from('workbook_types').select('id, lesson_id, seq, type_name, ms_codes').in('lesson_id', lids.slice(i, i + 200));
        for (const t of (data ?? []) as Array<{ id: string; lesson_id: string; seq: number; type_name: string; ms_codes: string[] | null }>) {
          const codes = (t.ms_codes ?? []).filter((c) => c && c.startsWith(subj + '-'));
          const L = lessonById.get(t.lesson_id);
          if (codes.length && L) bookTypes.push({ id: t.id, lessonSeq: L.seq, lessonTitle: L.title, seq: t.seq, name: t.type_name, codes });
        }
      }
    }
  }
  const views: Array<'book' | 'fine'> = bookTypes.length ? ['book', 'fine'] : ['fine'];
  const view: 'book' | 'fine' = bookTypes.length && url.searchParams.get('view') !== 'fine' ? 'book' : 'fine';

  let roots: AnalysisNode[]; let unplaced: number;
  const rowsByLeaf = new Map<string, ResultRow[]>();
  if (view === 'book') {
    const t = buildBookTree(bookTypes, names, subjRows);
    roots = t.roots; unplaced = t.unplaced;
    t.rowsByLeaf.forEach((v, k) => rowsByLeaf.set(k, v));
  } else {
    const t = buildAnalysisTree(names, subjRows);
    roots = t.roots; unplaced = t.unplaced;
    const walk = (n: AnalysisNode) => { if (n.children.length === 0) rowsByLeaf.set(n.code, subjRows.filter((r) => n.code.endsWith('-?') ? false : r.code === n.code || r.code.startsWith(n.code + '-'))); else n.children.forEach(walk); };
    roots.forEach(walk);
  }
  const fill = fillList(roots);
  const thin = thinList(roots);

  // 9) 펼쳐보기용 문항 + 숫자변형 준비 수 (채울 것 칸의 틀린 문항)
  const problems: Record<string, AnalysisProblem[]> = {};
  rowsByLeaf.forEach((rs, code) => {
    problems[code] = rs.map((r) => ({ pid: r.pid, ok: r.ok, at: r.at, d: r.d, examId: r.examId, examTitle: r.examId ? examTitle.get(r.examId) ?? '' : '' }))
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  });
  const wrongByFill = new Map<string, string[]>();
  for (const f of fill) wrongByFill.set(f.code, (rowsByLeaf.get(f.code) ?? []).filter((r) => !r.ok).map((r) => r.pid));
  const wrongPids = Array.from(new Set(Array.from(wrongByFill.values()).flat()));
  const twinsReady: Record<string, number> = {};
  if (wrongPids.length > 0) {
    const has = new Set<string>();
    for (let i = 0; i < wrongPids.length; i += 200) {
      const { data } = await sb.from('problem_twins').select('problem_id').in('problem_id', wrongPids.slice(i, i + 200));
      for (const t of (data ?? []) as Array<{ problem_id: string }>) has.add(t.problem_id);
    }
    wrongByFill.forEach((ps, code) => { const n = ps.filter((p) => has.has(p)).length; if (n) twinsReady[code] = n; });
  }

  return NextResponse.json({
    ...base,
    total: { n: subjRows.length, correct: subjRows.filter((r) => r.ok).length },
    roots, fill, thin, problems, twinsReady, unplaced: unplaced + unplacedNoCode, view, views,
  } satisfies AnalysisPayload);
}
