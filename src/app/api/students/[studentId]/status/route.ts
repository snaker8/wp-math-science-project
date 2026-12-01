// ============================================================================
// POST /api/students/[studentId]/status — 재원·휴원·퇴원·복원·삭제 (2026-12-01)
//
// body: { action: 'leave'|'return'|'withdraw'|'restore'|'delete', source?: 'user'|'roster',
//         note?: string, confirmName?: string }
//
//   휴원  active→on_leave    로그인 차단(auth ban + 미들웨어), 반 유지
//   복귀  on_leave→active    차단 해제
//   퇴원  →withdrawn         로그인 차단 + deleted_at + 반 배정 ACCEPTED→WITHDRAWN(어느 반이었는지 기억)
//   복원  withdrawn→active   차단 해제 + 기억해 둔 반으로 되돌림
//   삭제  withdrawn→deleted  confirmName 이 이름과 같아야 함. 개인 정보만 지우고
//                            문항 풀이 기록(exam_records·diagnostics.sessions/session_results/items·
//                            print_sessions·student_pitfall_history)은 익명으로 남긴다 — 문항 정답률 등 공통 데이터.
//                            users 행을 지우면 exam_records 등이 cascade 로 같이 사라지므로 행은 남기고 익명화.
//
// 권한: 원장급만 (super_admin · ORG_ADMIN · ADMIN · 학원관리자 토글 강사) — 강사는 보기만.
// 격리: assertInstituteAccess (CLAUDE.md #8)
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/server';
import { requireAuthScope } from '@/lib/auth/guard';
import { assertInstituteAccess } from '@/lib/security/institute-guard';
import { applyRosterEnrollment, applyUserEnrollment } from '@/lib/students/enrollment-apply';
import {
  canManageEnrollment,
  ENROLLMENT_LABEL,
  ENROLLMENT_TRANSITIONS,
  nextEnrollmentStatus,
  normalizeEnrollmentStatus,
  type EnrollmentAction,
} from '@/lib/students/enrollment-status';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const authed = await requireAuthScope();
  if (!authed.ok) return authed.response;
  const { user, scope } = authed.data;
  if (!supabaseAdmin) return NextResponse.json({ error: 'Supabase not configured' }, { status: 500 });
  const sb = supabaseAdmin;

  // ── 권한: 원장급만 ──
  const { data: me } = await sb.from('users').select('preferences').eq('id', user.id).maybeSingle();
  const isAcademyAdmin = ((me?.preferences as Record<string, unknown> | null) ?? {}).isAcademyAdmin === true;
  if (!canManageEnrollment({ isSuperAdmin: scope.isSuperAdmin, role: scope.role, isAcademyAdmin })) {
    return NextResponse.json({ error: '학생 상태는 원장(학원 관리자)만 바꿀 수 있습니다' }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: string; source?: string; note?: string; confirmName?: string;
  };
  const action = body.action as EnrollmentAction;
  if (!action || !Object.prototype.hasOwnProperty.call(ENROLLMENT_TRANSITIONS, action)) {
    return NextResponse.json({ error: '알 수 없는 동작입니다' }, { status: 400 });
  }
  const source = body.source === 'roster' ? 'roster' : 'user';
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 200) : null;
  const { studentId } = await params;
  const now = new Date().toISOString();

  // ── 대상 읽기 + 격리 ──
  const table = source === 'roster' ? 'roster_students' : 'users';
  const cols = source === 'roster'
    ? 'id, institute_id, full_name, enrollment_status, promoted_user_id'
    : 'id, institute_id, full_name, role, enrollment_status, status_prev_class_ids';
  const { data: row, error: readErr } = await sb.from(table).select(cols).eq('id', studentId).maybeSingle();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
  if (!row) return NextResponse.json({ error: '학생을 찾을 수 없습니다' }, { status: 404 });
  const r = row as unknown as Record<string, unknown>;
  if (source === 'user' && r.role !== 'STUDENT') {
    return NextResponse.json({ error: '학생 계정이 아닙니다' }, { status: 400 });
  }
  if (source === 'roster' && r.promoted_user_id) {
    return NextResponse.json({ error: '정식 등록된 학생입니다 — 학생 계정 쪽에서 바꿔 주세요' }, { status: 400 });
  }
  try {
    assertInstituteAccess(scope, (r.institute_id as string | null) ?? null);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }

  const current = normalizeEnrollmentStatus(r.enrollment_status);
  const next = nextEnrollmentStatus(current, action);
  if (!next) {
    return NextResponse.json(
      { error: `지금 상태(${ENROLLMENT_LABEL[current]})에서는 「${ENROLLMENT_TRANSITIONS[action].label}」을 할 수 없습니다` },
      { status: 409 },
    );
  }
  if (action === 'delete') {
    const name = String(r.full_name || '').trim();
    if ((body.confirmName || '').trim() !== name) {
      return NextResponse.json({ error: '확인용 이름이 학생 이름과 다릅니다' }, { status: 400 });
    }
  }

  try {
    if (source === 'roster') {
      await applyRosterEnrollment(sb, studentId, action, next, note, now);
    } else {
      await applyUserEnrollment(sb, studentId, action, next, note, now, (r.status_prev_class_ids as string[] | null) ?? null);
    }
  } catch (e) {
    console.error('[students/status]', action, studentId, e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, status: next });
}

