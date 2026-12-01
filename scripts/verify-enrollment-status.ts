// 학생 재원 상태 E2E (2026-12-01) — 시험 학생을 만들어 휴원→복귀→퇴원→복원→퇴원→삭제를 실제 DB 에서 돌리고 지운다.
//   npx tsx scripts/verify-enrollment-status.ts
import { config } from 'dotenv';
config({ path: '.env.local' });
import { createClient } from '@supabase/supabase-js';
import { applyRosterEnrollment, applyUserEnrollment } from '../src/lib/students/enrollment-apply';
import { DELETED_STUDENT_NAME } from '../src/lib/students/enrollment-status';

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const INST = '36b1b53a-218b-4054-a990-98f8c07b293e';
const TUTOR = '6a4b7c1c-62f7-4aa8-88e7-1fd133d0bd14';
const PROB = 'df65c696-7887-4913-a830-871905bd9b66';
const EMAIL = `e2e-enroll-${Date.now()}@local.suzag.com`;
const PW = `E2e-${Math.random().toString(36).slice(2)}A1`;

let fails = 0;
const ok = (cond: unknown, msg: string) => { console.log(`${cond ? '✓' : '✗'} ${msg}`); if (!cond) fails++; };
const row = async (id: string) => (await sb.from('users').select('full_name,email,phone,school,enrollment_status,deleted_at,status_note,status_prev_class_ids').eq('id', id).single()).data!;
const enr = async (id: string) => (await sb.from('class_enrollments').select('status').eq('student_id', id)).data!.map((e) => e.status);
const canLogin = async () => !(await anon.auth.signInWithPassword({ email: EMAIL, password: PW })).error;
const now = () => new Date().toISOString();

async function main() {
  // ── 준비 ──
  const { data: cu, error: ce } = await sb.auth.admin.createUser({
    email: EMAIL, password: PW, email_confirm: true,
    user_metadata: { full_name: 'E2E시험학생', role: 'STUDENT', institute_id: INST },
  });
  if (ce) throw ce;
  const id = cu.user!.id;
  await sb.from('users').upsert({ id, email: EMAIL, full_name: 'E2E시험학생', role: 'STUDENT', institute_id: INST, phone: '010-0000-0000', school: '시험중' }, { onConflict: 'id' });
  const { data: cls, error: clsErr } = await sb.from('classes').insert({ institute_id: INST, tutor_id: TUTOR, name: 'E2E시험반' }).select('id').single();
  if (clsErr) throw clsErr;
  await sb.from('class_enrollments').insert({ class_id: cls!.id, student_id: id, status: 'ACCEPTED' });
  const { data: sess, error: sErr } = await sb.schema('diagnostics').from('sessions').insert({ student_id: id, session_type: 'EX', institute_id: INST, note: '개인 메모', share_token: `e2e${Date.now()}` }).select('id').single();
  if (sErr) throw sErr;
  // 채점 라인: print_sessions → session_results (문항별 정오 — 남아야 하는 공통 데이터)
  const { data: anyExam } = await sb.from('exams').select('id').limit(1).single();
  const { data: ps, error: psErr } = await sb.schema('diagnostics').from('print_sessions').insert({ student_id: id, exam_id: anyExam!.id, round_number: 1, session_type: 'EX', issued_at: now(), institute_id: INST, teacher_note: '개인 메모', share_token: `e2eps${Date.now()}` }).select('id').single();
  if (psErr) throw psErr;
  const { error: srErr } = await sb.schema('diagnostics').from('session_results').insert({ session_id: ps!.id, problem_id: PROB, sequence_number: 1, is_correct: true });
  if (srErr) throw srErr;
  const { error: tkErr } = await sb.from('parent_share_tokens').insert({ token: `e2e-${Date.now()}`, student_id: id, report_kind: 'exam' });
  if (tkErr) console.warn('공유 토큰 준비 실패(무시):', tkErr.message);
  const { data: ro } = await sb.from('roster_students').insert({ institute_id: INST, full_name: 'E2E명단학생', school: '시험중', class_label: 'A반' }).select('id').single();

  try {
    ok(await canLogin(), '처음엔 로그인된다');

    await applyUserEnrollment(sb, id, 'leave', 'on_leave', '방학', now(), null);
    let r = await row(id);
    ok(r.enrollment_status === 'on_leave' && !r.deleted_at && r.status_note === '방학', '휴원: 상태·메모, deleted_at 비어 있음');
    ok((await enr(id)).includes('ACCEPTED'), '휴원: 반 유지');
    ok(!(await canLogin()), '휴원: 로그인 막힘');

    await applyUserEnrollment(sb, id, 'return', 'active', null, now(), null);
    ok((await row(id)).enrollment_status === 'active', '복귀: 재원');
    ok(await canLogin(), '복귀: 로그인 다시 됨');

    await applyUserEnrollment(sb, id, 'withdraw', 'withdrawn', '이사', now(), null);
    r = await row(id);
    ok(r.enrollment_status === 'withdrawn' && !!r.deleted_at, '퇴원: 상태 + deleted_at');
    ok((r.status_prev_class_ids || []).includes(cls!.id), '퇴원: 어느 반이었는지 기억');
    ok((await enr(id)).every((s) => s === 'WITHDRAWN'), '퇴원: 반에서 빠짐(WITHDRAWN)');
    ok(!(await canLogin()), '퇴원: 로그인 막힘');

    await applyUserEnrollment(sb, id, 'restore', 'active', null, now(), r.status_prev_class_ids);
    r = await row(id);
    ok(r.enrollment_status === 'active' && !r.deleted_at, '복원: 재원 + deleted_at 비움');
    ok((await enr(id)).includes('ACCEPTED'), '복원: 원래 반으로 돌아옴');
    ok(await canLogin(), '복원: 로그인 됨');

    r = await row(id);
    await applyUserEnrollment(sb, id, 'withdraw', 'withdrawn', null, now(), null);
    await applyUserEnrollment(sb, id, 'delete', 'deleted', null, now(), null);
    r = await row(id);
    ok(r.enrollment_status === 'deleted' && r.full_name === DELETED_STUDENT_NAME && !r.phone && !r.school && r.email.startsWith('deleted-'), '삭제: 이름·연락처·학교 지움');
    ok(!(await canLogin()), '삭제: 옛 아이디로 로그인 안 됨');
    const tk = (await sb.from('parent_share_tokens').select('token').eq('student_id', id)).data!;
    ok(tk.length === 0, '삭제: 학부모 공유 링크 지움');
    const ss = (await sb.schema('diagnostics').from('sessions').select('id,note,share_token').eq('student_id', id)).data!;
    ok(ss.length === 1 && !ss[0].note && !ss[0].share_token, '삭제: 진단 세션은 남고 메모·공유토큰만 지움');
    const pss = (await sb.schema('diagnostics').from('print_sessions').select('id,teacher_note,share_token').eq('id', ps!.id)).data!;
    ok(pss.length === 1 && !pss[0].teacher_note && !pss[0].share_token, '삭제: 채점 회차는 남고 메모·공유토큰만 지움');
    const sr = (await sb.schema('diagnostics').from('session_results').select('id,is_correct').eq('session_id', ps!.id)).data!;
    ok(sr.length === 1 && sr[0].is_correct === true, '삭제: 문항 풀이 결과(정오)는 그대로 남음');
    ok((await enr(id)).length === 0, '삭제: 반 배정 기록 지움');

    // 명단 학생
    await applyRosterEnrollment(sb, ro!.id, 'leave', 'on_leave', null, now());
    ok((await sb.from('roster_students').select('enrollment_status').eq('id', ro!.id).single()).data!.enrollment_status === 'on_leave', '명단: 휴원');
    await applyRosterEnrollment(sb, ro!.id, 'withdraw', 'withdrawn', null, now());
    await applyRosterEnrollment(sb, ro!.id, 'delete', 'deleted', null, now());
    const rr = (await sb.from('roster_students').select('full_name,school,class_label,enrollment_status').eq('id', ro!.id).single()).data!;
    ok(rr.enrollment_status === 'deleted' && rr.full_name === DELETED_STUDENT_NAME && !rr.school && !rr.class_label, '명단: 삭제(익명화)');
  } finally {
    // ── 정리 ── 시험 데이터는 진짜로 지운다
    await sb.schema('diagnostics').from('print_sessions').delete().eq('id', ps!.id); // session_results cascade
    await sb.schema('diagnostics').from('sessions').delete().eq('id', sess!.id);
    await sb.from('parent_share_tokens').delete().eq('student_id', id);
    await sb.from('class_enrollments').delete().eq('class_id', cls!.id);
    await sb.from('classes').delete().eq('id', cls!.id);
    if (ro) await sb.from('roster_students').delete().eq('id', ro.id);
    const { error: de } = await sb.auth.admin.deleteUser(id);
    console.log(de ? `정리 실패: ${de.message}` : '정리 완료');
  }
  console.log(fails ? `실패 ${fails}` : '전부 통과');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
