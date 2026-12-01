import { describe, expect, it } from 'vitest';
import { canManageEnrollment, isLoginBlocked, nextEnrollmentStatus, normalizeEnrollmentStatus } from './enrollment-status';

describe('학생 재원 상태 (2026-12-01)', () => {
  it('전이표 — 삭제는 퇴원생만', () => {
    expect(nextEnrollmentStatus('active', 'leave')).toBe('on_leave');
    expect(nextEnrollmentStatus('on_leave', 'return')).toBe('active');
    expect(nextEnrollmentStatus('on_leave', 'withdraw')).toBe('withdrawn');
    expect(nextEnrollmentStatus('withdrawn', 'restore')).toBe('active');
    expect(nextEnrollmentStatus('withdrawn', 'delete')).toBe('deleted');
    expect(nextEnrollmentStatus('active', 'delete')).toBeNull();
    expect(nextEnrollmentStatus('on_leave', 'delete')).toBeNull();
    expect(nextEnrollmentStatus('deleted', 'restore')).toBeNull();
    expect(nextEnrollmentStatus('active', 'return')).toBeNull();
  });

  it('재원만 로그인된다 — 모르는 값은 재원', () => {
    expect(isLoginBlocked('active')).toBe(false);
    expect(isLoginBlocked(null)).toBe(false);
    expect(isLoginBlocked(undefined)).toBe(false);
    expect(isLoginBlocked('on_leave')).toBe(true);
    expect(isLoginBlocked('withdrawn')).toBe(true);
    expect(isLoginBlocked('deleted')).toBe(true);
    expect(normalizeEnrollmentStatus('??')).toBe('active');
  });

  it('상태를 바꾸는 사람은 원장급만', () => {
    expect(canManageEnrollment({ isSuperAdmin: true })).toBe(true);
    expect(canManageEnrollment({ role: 'ORG_ADMIN' })).toBe(true);
    expect(canManageEnrollment({ role: 'ADMIN' })).toBe(true);
    expect(canManageEnrollment({ role: 'TEACHER', isAcademyAdmin: true })).toBe(true);
    expect(canManageEnrollment({ role: 'TEACHER' })).toBe(false);
    expect(canManageEnrollment({ role: 'STUDENT' })).toBe(false);
  });
});
