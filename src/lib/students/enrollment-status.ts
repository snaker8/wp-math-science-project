// 학생 재원·휴원·퇴원·삭제 상태 (2026-12-01)
//   마이그레이션: supabase/migrations/20261201_001_student_enrollment_status.sql
//   참고: docs/benchmark/matholic/13-member-admin.md (매쓰홀릭 퇴원=정지·복원 / 삭제는 퇴원 목록에서만)

export type EnrollmentStatus = 'active' | 'on_leave' | 'withdrawn' | 'deleted';

export const ENROLLMENT_LABEL: Record<EnrollmentStatus, string> = {
  active: '재원',
  on_leave: '휴원',
  withdrawn: '퇴원',
  deleted: '삭제',
};

export function normalizeEnrollmentStatus(v: unknown): EnrollmentStatus {
  return v === 'on_leave' || v === 'withdrawn' || v === 'deleted' ? v : 'active';
}

/** 로그인·API 를 막는 상태 */
export function isLoginBlocked(status: unknown): boolean {
  const s = normalizeEnrollmentStatus(status);
  return s !== 'active';
}

export type EnrollmentAction = 'leave' | 'return' | 'withdraw' | 'restore' | 'delete';

/** 상태 전이표 — 허용된 (현재 상태, 동작) → 다음 상태. 삭제는 퇴원생만. */
export const ENROLLMENT_TRANSITIONS: Record<EnrollmentAction, { from: EnrollmentStatus[]; to: EnrollmentStatus; label: string }> = {
  leave: { from: ['active'], to: 'on_leave', label: '휴원' },
  return: { from: ['on_leave'], to: 'active', label: '복귀' },
  withdraw: { from: ['active', 'on_leave'], to: 'withdrawn', label: '퇴원' },
  restore: { from: ['withdrawn'], to: 'active', label: '복원' },
  delete: { from: ['withdrawn'], to: 'deleted', label: '삭제' },
};

export function nextEnrollmentStatus(current: EnrollmentStatus, action: EnrollmentAction): EnrollmentStatus | null {
  const t = ENROLLMENT_TRANSITIONS[action];
  return t && t.from.includes(current) ? t.to : null;
}

/** 삭제 후 남는 익명 이름 */
export const DELETED_STUDENT_NAME = '(삭제된 학생)';

/**
 * 상태를 바꿀 수 있는 사람 — 원장급만 (대표 2026-12-01, 강사는 보기만).
 *   super_admin · ORG_ADMIN · ADMIN · 학원관리자 토글(preferences.isAcademyAdmin)이 켜진 강사
 */
export function canManageEnrollment(opts: { isSuperAdmin?: boolean; role?: string | null; isAcademyAdmin?: boolean }): boolean {
  if (opts.isSuperAdmin) return true;
  if (opts.role === 'ORG_ADMIN' || opts.role === 'ADMIN') return true;
  return opts.isAcademyAdmin === true;
}
