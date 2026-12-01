// 학생 재원 상태 바꾸기 — DB 동작 (2026-12-01)
//   호출: POST /api/students/[studentId]/status (권한·격리·전이 검사는 라우트가 한다)
//   검증: scripts/verify-enrollment-status.ts (시험 학생으로 휴원→복귀→퇴원→복원→퇴원→삭제)
import type { SupabaseClient } from '@supabase/supabase-js';
import { DELETED_STUDENT_NAME, type EnrollmentAction } from '@/lib/students/enrollment-status';

const BAN_FOREVER = '876000h'; // 100년
type SB = SupabaseClient;

// ---------------------------------------------------------------------------
async function must<T extends { error: { message: string } | null }>(p: PromiseLike<T>, what: string): Promise<T> {
  const res = await p;
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res;
}

export async function applyUserEnrollment(
  sb: SB, id: string, action: EnrollmentAction, next: string, note: string | null, now: string,
  prevClassIds: string[] | null,
) {
  const base = { enrollment_status: next, status_changed_at: now, status_note: note };

  if (action === 'leave') {
    await must(sb.from('users').update(base).eq('id', id), '휴원 저장');
    await ban(sb, id, true);
    return;
  }
  if (action === 'return') {
    await must(sb.from('users').update(base).eq('id', id), '복귀 저장');
    await ban(sb, id, false);
    return;
  }
  if (action === 'withdraw') {
    const { data: enr } = await must(
      sb.from('class_enrollments').select('class_id').eq('student_id', id).eq('status', 'ACCEPTED'),
      '반 배정 읽기',
    );
    const classIds = Array.from(new Set(((enr || []) as Array<{ class_id: string }>).map((e) => e.class_id)));
    await must(
      sb.from('users').update({ ...base, deleted_at: now, status_prev_class_ids: classIds }).eq('id', id),
      '퇴원 저장',
    );
    if (classIds.length) {
      await must(
        sb.from('class_enrollments').update({ status: 'WITHDRAWN' }).eq('student_id', id).eq('status', 'ACCEPTED'),
        '반에서 빼기',
      );
    }
    await ban(sb, id, true);
    return;
  }
  if (action === 'restore') {
    await must(
      sb.from('users').update({ ...base, deleted_at: null, status_prev_class_ids: null }).eq('id', id),
      '복원 저장',
    );
    const ids = prevClassIds || [];
    if (ids.length) {
      // 아직 살아 있는 반으로만 되돌린다
      const { data: alive } = await sb.from('classes').select('id').in('id', ids).is('deleted_at', null);
      const aliveIds = ((alive || []) as Array<{ id: string }>).map((c) => c.id);
      if (aliveIds.length) {
        await must(
          sb.from('class_enrollments').update({ status: 'ACCEPTED' })
            .eq('student_id', id).eq('status', 'WITHDRAWN').in('class_id', aliveIds),
          '반 되돌리기',
        );
      }
    }
    await ban(sb, id, false);
    return;
  }
  // delete — 개인 정보만 지우고 풀이 기록은 익명으로 남긴다
  await wipePersonal(sb, id);
  await must(sb.from('class_enrollments').delete().eq('student_id', id), '반 배정 지우기');
  await must(sb.from('textbook_access').delete().eq('user_id', id), '교재 권한 지우기');
  await must(sb.from('exam_records').update({ ip_address: null, user_agent: null }).eq('student_id', id), '접속 기록 지우기');
  await must(
    sb.from('users').update({
      ...base,
      status_note: null,
      full_name: DELETED_STUDENT_NAME,
      email: `deleted-${id}@deleted.local`,
      phone: null,
      parent_phone: null,
      parent_id: null,
      school: null,
      avatar_url: null,
      status_prev_class_ids: null,
      deleted_at: now,
    }).eq('id', id),
    '학생 정보 지우기',
  );
  // 로그인 아이디(전화번호)를 풀어 같은 번호로 새로 등록할 수 있게 하고, 비밀번호도 못 쓰게 바꾼다
  const { error: authErr } = await sb.auth.admin.updateUserById(id, {
    email: `deleted-${id}@deleted.local`,
    email_confirm: true,
    password: crypto.randomUUID() + crypto.randomUUID(),
    user_metadata: { full_name: DELETED_STUDENT_NAME, role: 'STUDENT' },
    ban_duration: BAN_FOREVER,
  });
  if (authErr) throw new Error(`로그인 계정 지우기: ${authErr.message}`);
}

export async function applyRosterEnrollment(sb: SB, id: string, action: EnrollmentAction, next: string, note: string | null, now: string) {
  const base = { enrollment_status: next, status_changed_at: now, status_note: note };
  if (action !== 'delete') {
    await must(sb.from('roster_students').update(base).eq('id', id), '상태 저장');
    return;
  }
  await wipePersonal(sb, id);
  await must(
    sb.from('roster_students').update({
      ...base,
      status_note: null,
      full_name: DELETED_STUDENT_NAME,
      school: null,
      class_label: null,
    }).eq('id', id),
    '학생 정보 지우기',
  );
}

/** 학생 개인 기록 — 상담·성적표·공유 링크·개인 집계·리포트 코멘트. 문항 풀이 결과는 건드리지 않는다. */
async function wipePersonal(sb: SB, id: string) {
  const del = (t: string, col = 'student_id') => must(sb.from(t).delete().eq(col, id), `${t} 지우기`);
  await del('parent_share_tokens');
  await del('student_counsellings');
  await del('student_exam_scores');
  await del('student_school_exam_scores');
  await del('student_analytics');
  await del('difficulty_analytics');
  const dg = sb.schema('diagnostics');
  await must(dg.from('lesson_plans').delete().eq('student_id', id), 'lesson_plans 지우기');
  await must(dg.from('student_node_status').delete().eq('student_id', id), 'student_node_status 지우기');
  await must(
    dg.from('sessions').update({ share_token: null, ai_comment_json: null, teacher_comment_json: null, note: null })
      .eq('student_id', id),
    '진단 코멘트 지우기',
  );
  await must(
    dg.from('print_sessions').update({ share_token: null, ai_comment_json: null, teacher_comment_json: null, teacher_note: null })
      .eq('student_id', id),
    '인쇄 진단 코멘트 지우기',
  );
}

async function ban(sb: SB, id: string, on: boolean) {
  const { error } = await sb.auth.admin.updateUserById(id, { ban_duration: on ? BAN_FOREVER : 'none' });
  // 미들웨어·서버 가드가 enrollment_status 로도 막으므로 치명적이지 않다
  if (error) console.warn('[students/status] auth ban', on, id, error.message);
}
