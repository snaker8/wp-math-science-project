/**
 * 동부산 2026 기말 — 학교별 범위 맞춤 기출 교재 (중1-2 · 중2-2)
 *
 *   npx tsx scripts/build-dongbusan-final.ts            # 미리보기만 (DB 변경 없음)
 *   npx tsx scripts/build-dongbusan-final.ts --commit   # 폴더 「동부산 2026 기말 대비」 + 시험지 생성
 *
 * 범위가 같은 학교는 한 권으로 묶고 제목에 학교 이름을 같이 넣는다 (대표 2026-11-30).
 *
 * 범위 원본: 시트 「[2026 기말] 동부산 내신대비 관리」 › 학교별 시험 범위 (11/30 읽음, 12/7 이후 시험 학교만)
 * 고르는 순서: 그 학교 기출 → 기말(F) 시험지 → 해설 있음 → 최근 연도. 같은 본문은 하나만. AI 호출 없음.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

const COMMIT = process.argv.includes('--commit');
const CREATED_BY = 'a629ecb4-965a-43eb-b42e-c0e17c8ff5b9';
const OUT = process.env.DBS_OUT || path.join(process.cwd(), 'scripts', '.dongbusan-final-plan.json');
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

// 단원 → 수학비서 대단원 코드
const UNIT: Record<string, string[]> = {
  '작도와 합동': ['MS02-03'], '다각형': ['MS02-04'], '원과 부채꼴': ['MS02-05'], '다면체와 회전체': ['MS02-06'],
  '입체도형의 겉넓이와 부피': ['MS02-07'], '자료의 정리와 해석': ['MS02-08'],
  '도형의 닮음': ['MS04-05', 'MS04-08'], '평행선과 선분의 길이의 비': ['MS04-06'], '삼각형의 무게중심': ['MS04-07'],
  '피타고라스 정리': ['MS04-09'], '경우의 수': ['MS04-10'], '확률': ['MS04-11'],
};
const CAP = { 중1: 15, 중2: 20 } as const;
const M1 = ['다각형', '원과 부채꼴', '다면체와 회전체', '입체도형의 겉넓이와 부피', '자료의 정리와 해석'];
const M2 = ['도형의 닮음', '평행선과 선분의 길이의 비', '삼각형의 무게중심', '피타고라스 정리', '경우의 수', '확률'];

type Target = { school: string; grade: '중1' | '중2'; date: string; units: string[]; note?: string };
const TARGETS: Target[] = [
  { school: '남천중', grade: '중1', date: '12/07', units: ['작도와 합동', '다각형', '원과 부채꼴', '다면체와 회전체', '입체도형의 겉넓이와 부피'],
    note: '공지 「Ⅳ-1 기본도형 p.164~183 + Ⅴ 평면·입체도형」 — 중간이 위치 관계까지라 작도와 합동부터로 봄, 통계 제외' },
  { school: '대천중', grade: '중2', date: '12/07', units: ['도형의 닮음', '평행선과 선분의 길이의 비', '삼각형의 무게중심', '경우의 수', '확률'], note: '피타고라스는 중간 범위' },
  { school: '분포중', grade: '중2', date: '12/07', units: M2 },
  { school: '상당중', grade: '중1', date: '12/07', units: ['원과 부채꼴', '다면체와 회전체', '입체도형의 겉넓이와 부피', '자료의 정리와 해석'], note: '선생님 메모 「원과 부채꼴~대푯값」' },
  { school: '신곡중', grade: '중1', date: '12/07', units: M1 },
  { school: '신곡중', grade: '중2', date: '12/07', units: M2 },
  { school: '양운중', grade: '중1', date: '12/07', units: ['다면체와 회전체', '입체도형의 겉넓이와 부피', '자료의 정리와 해석'] },
  { school: '해강중', grade: '중1', date: '12/07', units: ['작도와 합동', ...M1] },
  // 시트 「확인」은 닮음부터였으나 해강중 중간이 이미 「도형의 닮음」까지(교과서 138~215쪽) → 평행선부터 (대표 2026-11-30 「진행」)
  { school: '해강중', grade: '중2', date: '12/07', units: M2.slice(1), note: '중간에 도형의 닮음까지 봄 — 기말은 평행선부터' },
  { school: '부흥중', grade: '중1', date: '12/08', units: ['다면체와 회전체', '입체도형의 겉넓이와 부피', '자료의 정리와 해석'] },
  { school: '부흥중', grade: '중2', date: '12/08', units: M2 },
  { school: '센텀중', grade: '중2', date: '12/08', units: M2.slice(1) },
  { school: '동아중', grade: '중1', date: '12/10', units: M1 },
  { school: '동아중', grade: '중2', date: '12/10', units: M2.slice(1) },
  { school: '화명중', grade: '중1', date: '12/14', units: ['다면체와 회전체', '입체도형의 겉넓이와 부피', '자료의 정리와 해석'] },
  { school: '일광중', grade: '중1', date: '12/15', units: M1 },
  { school: '해운대중', grade: '중1', date: '12/16', units: M1.slice(0, 4) },
  { school: '해운대중', grade: '중2', date: '12/16', units: M2 },
];

const BAD_WARN = /객관식 정답 미추출|보기 2개|보기 이미지 일부 누락|표 포함 의심|서답형 정답 미입력/;
function brokenReason(content: string, aj: Record<string, any>, images: unknown): string | null {
  const ch = Array.isArray(aj.choices) ? aj.choices : [];
  const ans = String(aj.correct_answer ?? aj.finalAnswer ?? aj.answer ?? '');
  if (ch.length > 0 && ch.length < 4) return '보기 1~3개';
  if (ch.length === 0 && /^\s*[①②③④⑤]\s*$/.test(ans)) return '보기 사라짐';
  const nimg = Array.isArray(images) ? images.length : 0;
  if (/(그림과 같이|다음 그림|아래 그림|그림에서|그림처럼)/.test(content) && nimg === 0 && !/\[도형/.test(content)) return '그림 없음';
  const w = Array.isArray(aj._hmlWarnings) ? aj._hmlWarnings.join(' ') : '';
  if (BAD_WARN.test(w)) return '가져오기 경고';
  return null;
}

async function pageAll<T>(build: (from: number, to: number) => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const norm = (s: string) => (s || '').replace(/\s+/g, '').replace(/[$\\{}]/g, '').slice(0, 120);
// 해운대중 ⊄ 해운대여중
const schoolOf = (title: string, school: string) =>
  title.includes(school) && !(school === '해운대중' && title.includes('해운대여중'));

type Cand = { id: string; code: string; d: number; year: number; title: string; final: boolean; content: string; hasSol: boolean };

async function main() {
  const exams = await pageAll<{ id: string; title: string }>((a, b) =>
    sb.from('exams').select('id,title').is('deleted_at', null).eq('exam_type', '학교기출').order('id').range(a, b));
  const examOk = new Map<string, { title: string; year: number; final: boolean }>();
  for (const e of exams) {
    if (/유사|변형|쌍둥이/.test(e.title)) continue;
    const m = e.title.match(/^(\d{2})-\d-\d-([FM])/);
    examOk.set(e.id, { title: e.title, year: m ? 2000 + Number(m[1]) : 0, final: m?.[2] === 'F' });
  }
  const examIds = [...examOk.keys()];
  const examOf = new Map<string, string>();
  for (let i = 0; i < examIds.length; i += 150) {
    const chunk = examIds.slice(i, i + 150);
    const links = await pageAll<{ exam_id: string; problem_id: string }>((a, b) =>
      sb.from('exam_problems').select('exam_id,problem_id').in('exam_id', chunk).order('id').range(a, b));
    for (const l of links) if (!examOf.has(l.problem_id)) examOf.set(l.problem_id, l.exam_id);
  }

  // 최신 분류 하나 (중1-2 · 중2-2 만)
  const pids = [...examOf.keys()];
  const cls = new Map<string, { code: string; d: number }>();
  for (let i = 0; i < pids.length; i += 200) {
    const chunk = pids.slice(i, i + 200);
    const { data, error } = await sb.from('classifications').select('problem_id,type_code,difficulty,created_at')
      .in('problem_id', chunk).order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    for (const c of data || []) {
      if (cls.has(c.problem_id)) continue;
      if (!/^MS0[24]-/.test(c.type_code || '')) continue;
      cls.set(c.problem_id, { code: c.type_code, d: Number(String(c.difficulty ?? '').replace(/\D/g, '')) || 0 });
    }
  }

  const ids = [...cls.keys()];
  const cands: Cand[] = [];
  const brokenCnt: Record<string, number> = {};
  let noAns = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await sb.from('problems').select('id,content_latex,answer_json,deleted_at,solution_latex,images').in('id', chunk);
    if (error) throw new Error(error.message);
    for (const p of data || []) {
      if (p.deleted_at) continue;
      const aj = (p.answer_json || {}) as Record<string, any>;
      const ans = aj.answer ?? aj.correct_answer ?? aj.finalAnswer;
      if (ans === undefined || ans === null || String(ans).trim() === '' || (p.content_latex || '').length <= 10) { noAns++; continue; }
      const br = brokenReason(p.content_latex || '', aj, p.images);
      if (br) { brokenCnt[br] = (brokenCnt[br] || 0) + 1; continue; }
      const c = cls.get(p.id)!;
      const ex = examOk.get(examOf.get(p.id)!)!;
      cands.push({ id: p.id, code: c.code, d: c.d, year: ex.year, title: ex.title, final: ex.final, content: p.content_latex || '',
        hasSol: (p.solution_latex || '').trim().length > 20 });
    }
  }
  console.log(`후보 ${cands.length}문항 · 정답/본문 없음 ${noAns} · 고장 제외 ${JSON.stringify(brokenCnt)}\n`);

  // 범위(학년+단원)가 같은 학교끼리 한 권
  const groups = new Map<string, { grade: Target['grade']; units: string[]; schools: Target[] }>();
  for (const t of TARGETS) {
    const k = `${t.grade}|${t.units.join(',')}`;
    if (!groups.has(k)) groups.set(k, { grade: t.grade, units: t.units, schools: [] });
    groups.get(k)!.schools.push(t);
  }
  const plan: any[] = [];
  for (const g of groups.values()) {
    const cap = CAP[g.grade];
    const names = g.schools.map((s) => s.school);
    const isOwn = (title: string) => names.some((n) => schoolOf(title, n));
    const picks: Array<Cand & { unit: string; own: boolean }> = [];
    const unitRows: string[] = [];
    for (const u of g.units) {
      const seen = new Set<string>();
      const pool = cands.filter((c) => UNIT[u].some((p) => c.code.startsWith(p)))
        .map((c) => ({ ...c, unit: u, own: isOwn(c.title) }))
        .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.final) - Number(a.final) || Number(b.hasSol) - Number(a.hasSol)
          || b.year - a.year || a.id.localeCompare(b.id));
      const got: typeof picks = [];
      for (const c of pool) {
        if (got.length >= cap) break;
        const k = norm(c.content);
        if (seen.has(k)) continue;
        seen.add(k); got.push(c);
      }
      got.sort((a, b) => a.code.localeCompare(b.code) || a.d - b.d);
      picks.push(...got);
      unitRows.push(`${u} ${got.length}${got.some((x) => x.own) ? `(자기학교 ${got.filter((x) => x.own).length})` : ''}`);
    }
    if (!picks.length) continue;
    const sem = g.grade === '중1' ? '중1-2' : '중2-2';
    const title = `[${sem}] 2026 기말 대비 기출 · ${names.join('·')}`;
    const own = picks.filter((p) => p.own).length;
    const dates = g.schools.map((s) => `${s.school} ${s.date}`);
    const notes = g.schools.filter((s) => s.note).map((s) => `${s.school}: ${s.note}`);
    plan.push({ grade: g.grade, schools: names, dates, units: g.units, notes, title, count: picks.length, own, problemIds: picks.map((p) => p.id),
      first: g.schools.map((s) => s.date).sort()[0] });
    console.log(`${title}  ${picks.length}문항 · 자기학교 ${own}  (${dates.join(', ')})`);
    console.log(`   ${unitRows.join(' | ')}${notes.length ? `
   ※ ${notes.join(' / ')}` : ''}`);
  }

  // 학교끼리 얼마나 겹치나 (같은 학년)
  for (const g of ['중1', '중2']) {
    const ps = plan.filter((p) => p.grade === g);
    const all = new Set(ps.flatMap((p) => p.problemIds));
    console.log(`\n${g}: ${ps.length}권 · 쓰인 문항 합 ${ps.reduce((s, p) => s + p.count, 0)} · 서로 다른 문항 ${all.size}`);
  }
  fs.writeFileSync(OUT, JSON.stringify(plan, null, 1));
  console.log(`계획 저장: ${OUT}`);
  if (!COMMIT) return;

  // 폴더 (공통 저장소 — 과사람 센터들의 시험지·폴더는 institute_id NULL)
  const ROOT = '동부산 2026 기말 대비';
  const { data: f0 } = await sb.from('book_groups').select('id').eq('name', ROOT).is('parent_id', null).is('deleted_at', null).is('institute_id', null).limit(1);
  let root = f0?.[0]?.id as string | undefined;
  if (!root) {
    const { data: ins, error } = await sb.from('book_groups')
      .insert({ name: ROOT, parent_id: null, institute_id: null, created_by: CREATED_BY, group_type: 'workbook', subject: null }).select('id').single();
    if (error || !ins) throw new Error(`폴더 생성 실패: ${error?.message}`);
    root = ins.id as string;
  }
  const created: string[] = [];
  for (const p of [...plan].sort((a, b) => a.grade.localeCompare(b.grade) || a.first.localeCompare(b.first))) {
    const { data: dup } = await sb.from('exams').select('id').eq('title', p.title).eq('book_group_id', root).is('deleted_at', null).limit(1);
    if (dup && dup[0]) { console.log(`이미 있음 — 건너뜀: ${p.title}`); continue; }
    const { data: ex, error } = await sb.from('exams').insert({
      institute_id: null, created_by: CREATED_BY, title: p.title, grade: p.grade, subject: '수학',
      status: 'DRAFT', exam_type: '자체교재', book_group_id: root,
      settings: { dongbusanFinal2026: { schools: p.schools, dates: p.dates, units: p.units, notes: p.notes } },
    }).select('id').single();
    if (error || !ex) throw new Error(`시험지 생성 실패 ${p.title}: ${error?.message}`);
    const { error: epErr } = await sb.from('exam_problems').insert(
      p.problemIds.map((pid: string, i: number) => ({ exam_id: ex.id, problem_id: pid, sequence_number: i + 1, points: null }))); // 기본값 10점이 찍히지 않게
    if (epErr) {
      await sb.from('exams').delete().eq('id', ex.id);
      throw new Error(`문항 연결 실패 ${p.title}: ${epErr.message}`);
    }
    created.push(ex.id);
    console.log(`생성: ${p.title} (${p.count}문항) ${ex.id}`);
  }
  console.log(`폴더 ${root} · 생성 ${created.length}장`);
  fs.writeFileSync(OUT.replace(/\.json$/, '.created.json'), JSON.stringify(created));
}

main().catch((e) => { console.error(e); process.exit(1); });
