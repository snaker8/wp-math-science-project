/**
 * 코어 옐로우·블루 미적분1 — 고2 학교기출(MS10)에서 단원·난이도로 골라 단원별 시험지를 만든다.
 *
 *   npx tsx scripts/build-core-calc1.ts            # 미리보기만 (DB 변경 없음)
 *   npx tsx scripts/build-core-calc1.ts --commit   # 폴더·시험지 생성
 *
 * 기준 (2026-12-01 대표 「수학비서 난이도로」):
 *   · 미적분1 은 우리 기준 난이도가 적분 단원에 거의 없어 수학비서 난이도를 쓴다 (있으면 수학비서, 없으면 우리 기준).
 *   · 옐로우 3~4, 모자라면 5·2 로 채우고 표시. 장 = 중단원 1~2개, 장당 출제 수 비례 12~30 (합 약 380).
 *   · 나머지 규칙(정답 필수·고장 제외·해설 있는 문항 먼저·최근 연도·같은 본문 중복 제거)은 고1 코어와 같다. AI 호출 없음.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import fs from 'fs';
import path from 'path';
import { createClient } from '@supabase/supabase-js';

const COMMIT = process.argv.includes('--commit');
const OUT = process.env.CORE_OUT || path.join(process.cwd(), 'scripts', '.core-calc1-plan.json');
const CREATED_BY = 'a629ecb4-965a-43eb-b42e-c0e17c8ff5b9';

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

type Unit = { subj: '미적분1'; no: number; name: string; mids: string[]; n: number };
type Row = [string, string[], number];
// n = 고2 학교기출 MS10 중단원별 출제 수(2026-12-01 집계, 3,751) × 380 비례, 12~30
const UNITS: Unit[] = ([
  ['좌극한과 우극한', ['01-01'], 12],
  ['극한의 성질과 계산', ['01-02'], 22],
  ['극한식의 해석', ['01-03'], 20],
  ['극한의 활용', ['01-04'], 13],
  ['함수의 연속', ['02-01'], 22],
  ['연속함수의 성질과 사잇값 정리', ['02-02', '02-03'], 26],
  ['미분계수', ['03-01'], 14],
  ['도함수와 미분법', ['03-02', '03-03'], 30],
  ['미분가능성과 연속성', ['03-04'], 18],
  ['접선의 방정식', ['04-01', '04-02'], 22],
  ['평균값 정리', ['04-03'], 12],
  ['함수의 증가·감소와 극대·극소', ['05-01', '05-02'], 17],
  ['극대·극소의 활용', ['05-03'], 15],
  ['함수의 최대·최소', ['05-04'], 12],
  ['방정식·부등식과 미분', ['06-01', '06-02'], 21],
  ['속도와 가속도', ['06-03'], 12],
  ['부정적분', ['07-01', '07-02', '07-03'], 12],
  ['정적분의 계산', ['08-01', '08-02'], 18],
  ['정적분으로 정의된 함수', ['08-03'], 23],
  ['정적분과 넓이', ['09-01', '09-02'], 20],
  ['속도와 거리', ['09-03'], 12],
] as Row[]).map(([name, mids, n], i) => ({ subj: '미적분1', no: i + 1, name, n, mids: mids.map((m) => `MS10-${m}`) }));

type Level = { key: 'yellow' | 'blue' | 'black'; label: string; main: number[]; extra?: { d: number; max: number }; fallback: number[] };
const LEVELS: Level[] = [
  { key: 'yellow', label: '코어 옐로우', main: [3, 4], fallback: [5, 2] },
  // 2026-12-01 대표 「코어 블루도 만들어라」 — 고1 코어와 같은 기준. 옐로우는 이미 있으면 제목 중복으로 건너뛴다(선택 결과는 같아 겹침 없음)
  { key: 'blue', label: '코어 블루', main: [5], fallback: [4, 6] },
];

type Cand = { id: string; sub: string; d: number; year: number; title: string; content: string; hasAnswer: boolean; hasSol: boolean; broken: string | null };

/** 2026-11-20 검수에서 눈으로 확인한 고장 문항 (본문 잘림·글자 깨짐·표/그림 유실·기호 유실) */
const BROKEN_IDS = new Set([
  '812e6401-6931-4153-b65d-613d1c14f586', '19e5e744-503a-49a7-a06e-8115f5b37f68',
  '8efcc711-c032-445e-90b4-1d5ba6304675', '474fc877-70a0-4565-9c3c-45453eae1b0b',
  '5fe0c203-1576-4118-93ee-7964aabad1cc',
]);
const BAD_WARN = /객관식 정답 미추출|보기 2개|보기 이미지 일부 누락|표 포함 의심|서답형 정답 미입력/;

/** 무료로 잡을 수 있는 고장 — 사유 문자열, 멀쩡하면 null */
function brokenReason(id: string, content: string, aj: Record<string, any>, images: unknown): string | null {
  if (BROKEN_IDS.has(id)) return '검수 확인 고장';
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

async function main() {
  // 1) 고1 학교기출 시험지 (유사·변형 제외)
  const exams = await pageAll<{ id: string; title: string }>((a, b) =>
    sb.from('exams').select('id,title').is('deleted_at', null).eq('exam_type', '학교기출').in('grade', ['고2', 'H2', '11']).order('id').range(a, b));
  const examOk = new Map<string, { title: string; year: number }>();
  for (const e of exams) {
    if (/유사|변형|쌍둥이/.test(e.title)) continue;
    const m = e.title.match(/^(\d{2})-/);
    examOk.set(e.id, { title: e.title, year: m ? 2000 + Number(m[1]) : 0 });
  }
  const examIds = [...examOk.keys()];
  const links: Array<{ exam_id: string; problem_id: string }> = [];
  for (let i = 0; i < examIds.length; i += 150) {
    const chunk = examIds.slice(i, i + 150);
    links.push(...(await pageAll<{ exam_id: string; problem_id: string }>((a, b) =>
      sb.from('exam_problems').select('exam_id,problem_id').in('exam_id', chunk).order('id').range(a, b))));
  }
  const examOf = new Map<string, string>();
  for (const l of links) if (!examOf.has(l.problem_id)) examOf.set(l.problem_id, l.exam_id);

  // 2) 분류 (MS10) — 수학비서 난이도 우선
  const pids = [...examOf.keys()];
  const cls = new Map<string, { sub: string; d: number; ms: boolean }>();
  for (let i = 0; i < pids.length; i += 200) {
    const chunk = pids.slice(i, i + 200);
    const { data, error } = await sb.from('classifications').select('problem_id,type_code,difficulty,classification_source,created_at')
      .in('problem_id', chunk).order('created_at');
    if (error) throw new Error(error.message);
    for (const c of data || []) {
      if (!/^MS10-/.test(c.type_code || '')) continue;
      const d = Number(String(c.difficulty).replace(/\D/g, ''));
      if (!d) continue;
      const ms = (c.classification_source || '').startsWith('mathsecr');
      const prev = cls.get(c.problem_id);
      // 수학비서 난이도 우선, 없으면 우리 기준 (대표 2026-12-01)
      if (prev && (prev.ms || !ms)) continue;
      cls.set(c.problem_id, { sub: c.type_code.split('-').slice(0, 4).join('-'), d, ms });
    }
  }

  // 3) 문항 본문·정답
  const ids = [...cls.keys()];
  const cands: Cand[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await sb.from('problems').select('id,content_latex,answer_json,deleted_at,solution_latex,images').in('id', chunk);
    if (error) throw new Error(error.message);
    for (const p of data || []) {
      if (p.deleted_at) continue;
      const c = cls.get(p.id)!;
      const ex = examOk.get(examOf.get(p.id)!)!;
      const aj = (p.answer_json || {}) as Record<string, unknown>;
      const ans = aj.answer ?? aj.correct_answer ?? aj.finalAnswer;
      cands.push({ id: p.id, sub: c.sub, d: c.d, year: ex.year, title: ex.title, content: p.content_latex || '', hasAnswer: ans !== undefined && ans !== null && String(ans).trim() !== '',
        hasSol: (p.solution_latex || '').trim().length > 20,
        broken: brokenReason(p.id, p.content_latex || '', aj as Record<string, any>, p.images) });
    }
  }
  const brokenCnt: Record<string, number> = {};
  for (const c of cands) if (c.broken) brokenCnt[c.broken] = (brokenCnt[c.broken] || 0) + 1;
  console.log(`후보 ${cands.length}문항 (시험지 ${examOk.size}장) · 해설 있음 ${cands.filter((c) => c.hasSol).length} · 제외 ${JSON.stringify(brokenCnt)}`);

  // 4) 단원 × 단계별 선택
  const used = new Set<string>();
  const plan: any[] = [];
  for (const u of UNITS) {
    const pool = cands.filter((c) => u.mids.some((m) => c.sub.startsWith(m)) && c.hasAnswer && c.content.length > 10 && !c.broken);
    const freq = new Map<string, number>();
    for (const c of pool) freq.set(c.sub, (freq.get(c.sub) || 0) + 1);
    for (const lv of LEVELS) {
      const seen = new Set<string>();
      const pick: Cand[] = [];
      const take = (list: Cand[], n: number) => {
        // 소단원 빈도 비례 배분 → 소단원 안에서는 최근 연도 우선
        const bySub = new Map<string, Cand[]>();
        for (const c of list) {
          if (used.has(c.id) || seen.has(norm(c.content))) continue;
          (bySub.get(c.sub) || bySub.set(c.sub, []).get(c.sub)!).push(c);
        }
        // 해설 있는 문항 먼저 (2026-11-20 대표 승인) → 최근 연도
        for (const arr of bySub.values()) arr.sort((a, b) => Number(b.hasSol) - Number(a.hasSol) || b.year - a.year || a.id.localeCompare(b.id));
        const subs = [...bySub.keys()].sort((a, b) => (freq.get(b) || 0) - (freq.get(a) || 0));
        let got = 0;
        // 라운드로빈 — 빈도 큰 소단원이 먼저·자주 (가중치 = 빈도 비례 할당)
        const total = subs.reduce((s, k) => s + (freq.get(k) || 0), 0) || 1;
        const quota = new Map(subs.map((k) => [k, Math.max(1, Math.round((n * (freq.get(k) || 0)) / total))]));
        for (const k of subs) {
          for (const c of bySub.get(k)!.slice(0, quota.get(k)!)) {
            if (got >= n) break;
            if (seen.has(norm(c.content))) continue;
            pick.push(c); seen.add(norm(c.content)); got++;
          }
        }
        // 할당 뒤 모자라면 남은 것에서 최근 순
        if (got < n) {
          const rest = [...bySub.values()].flat().filter((c) => !pick.includes(c) && !seen.has(norm(c.content)))
            .sort((a, b) => Number(b.hasSol) - Number(a.hasSol) || (freq.get(b.sub) || 0) - (freq.get(a.sub) || 0) || b.year - a.year);
          for (const c of rest) { if (got >= n) break; pick.push(c); seen.add(norm(c.content)); got++; }
        }
        return got;
      };
      let extraN = 0;
      if (lv.extra) extraN = take(pool.filter((c) => c.d === lv.extra!.d), lv.extra.max);
      const mainN = take(pool.filter((c) => lv.main.includes(c.d)), u.n - extraN);
      let fillN = 0;
      for (const fd of lv.fallback) {
        if (pick.length >= u.n) break;
        fillN += take(pool.filter((c) => c.d === fd), u.n - pick.length);
      }
      pick.forEach((c) => used.add(c.id));
      // 정렬: 소단원 순 → 난이도 오름차순
      pick.sort((a, b) => a.sub.localeCompare(b.sub) || a.d - b.d);
      plan.push({
        subj: u.subj, no: u.no, unit: u.name, level: lv.key, label: lv.label,
        title: `${lv.label} ${u.subj} ${String(u.no).padStart(2, '0')} ${u.name}`,
        count: pick.length, main: mainN, extra: extraN, fill: fillN,
        diffs: pick.map((c) => c.d), years: pick.map((c) => c.year), sol: pick.filter((c) => c.hasSol).length,
        problemIds: pick.map((c) => c.id),
      });
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(plan, null, 1));
  for (const p of plan) {
    const dist: Record<number, number> = {};
    p.diffs.forEach((d: number) => (dist[d] = (dist[d] || 0) + 1));
    const recent = p.years.filter((y: number) => y >= 2023).length;
    console.log(`${p.title.padEnd(40)} ${p.count}문항 난이도${JSON.stringify(dist)} 23년+ ${recent} 해설 ${p.sol}${p.fill ? ` ⚠채움 ${p.fill}` : ''}`);
  }
  console.log(`계획 저장: ${OUT}`);

  if (!COMMIT) return;

  // 5) 폴더 「코어 시리즈」 > 단계 > 과목 — 없으면 만든다
  const folder = async (name: string, parent: string | null) => {
    let q = sb.from('book_groups').select('id').eq('name', name).is('deleted_at', null).is('institute_id', null);
    q = parent ? q.eq('parent_id', parent) : q.is('parent_id', null);
    const { data } = await q.limit(1);
    if (data && data[0]) return data[0].id as string;
    const { data: ins, error } = await sb.from('book_groups')
      .insert({ name, parent_id: parent, institute_id: null, created_by: CREATED_BY, group_type: 'workbook', subject: null })
      .select('id').single();
    if (error) throw new Error(`폴더 생성 실패 ${name}: ${error.message}`);
    return ins!.id as string;
  };
  const root = await folder('코어 시리즈', null);
  const created: string[] = [];
  for (const p of plan) {
    if (p.count === 0) continue;
    const lvF = await folder(p.label, root);
    const subjF = await folder(p.subj, lvF);
    const { data: dup } = await sb.from('exams').select('id').eq('title', p.title).eq('book_group_id', subjF).is('deleted_at', null).limit(1);
    if (dup && dup[0]) { console.log(`이미 있음 — 건너뜀: ${p.title}`); continue; }
    const { data: ex, error } = await sb.from('exams').insert({
      institute_id: null, created_by: CREATED_BY, title: p.title, grade: '고2', subject: '수학',
      status: 'DRAFT', exam_type: '자체교재', book_group_id: subjF,
      settings: { coreSeries: { level: p.level, subj: p.subj, unit: p.unit, no: p.no } },
    }).select('id').single();
    if (error || !ex) throw new Error(`시험지 생성 실패 ${p.title}: ${error?.message}`);
    const { error: epErr } = await sb.from('exam_problems').insert(
      p.problemIds.map((pid: string, i: number) => ({ exam_id: ex.id, problem_id: pid, sequence_number: i + 1, points: null })));
    if (epErr) {
      await sb.from('exams').delete().eq('id', ex.id);
      throw new Error(`문항 연결 실패 ${p.title}: ${epErr.message}`);
    }
    created.push(ex.id);
  }
  console.log(`생성 ${created.length}장`);
  fs.writeFileSync(OUT.replace(/\.json$/, '.created.json'), JSON.stringify(created));
}

main().catch((e) => { console.error(e); process.exit(1); });
