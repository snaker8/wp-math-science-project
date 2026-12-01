-- 학생 재원·휴원·퇴원·삭제 상태 (2026-12-01)
--   active    재원 — 평소
--   on_leave  휴원 — 로그인 차단, 반 유지, 출제·배정 대상에서 빠짐
--   withdrawn 퇴원 — 로그인 차단, 반에서 빠짐(class_enrollments → WITHDRAWN), 기록 보존, 복원 가능
--   deleted   삭제 — 퇴원생만. 이름·연락처·상담·성적표·공유링크 등 개인 정보를 지우고
--             문항 풀이 기록(exam_records·diagnostics.sessions/session_results/items)은 익명으로 남김
-- 퇴원·삭제 학생은 users.deleted_at 도 채운다 → 기존의 「deleted_at IS NULL」 필터가 그대로 숨긴다.

alter table public.users
  add column if not exists enrollment_status text not null default 'active',
  add column if not exists status_changed_at timestamptz,
  add column if not exists status_note text,
  add column if not exists status_prev_class_ids uuid[];

alter table public.users drop constraint if exists users_enrollment_status_check;
alter table public.users add constraint users_enrollment_status_check
  check (enrollment_status in ('active','on_leave','withdrawn','deleted'));

alter table public.roster_students
  add column if not exists enrollment_status text not null default 'active',
  add column if not exists status_changed_at timestamptz,
  add column if not exists status_note text;

alter table public.roster_students drop constraint if exists roster_students_enrollment_status_check;
alter table public.roster_students add constraint roster_students_enrollment_status_check
  check (enrollment_status in ('active','on_leave','withdrawn','deleted'));

-- 휴지통 버튼으로 지웠던 학생(=deleted_at)은 퇴원으로 본다 → 퇴원 탭에서 복원할 수 있다
update public.users
   set enrollment_status = 'withdrawn',
       status_changed_at = coalesce(status_changed_at, deleted_at)
 where role = 'STUDENT' and deleted_at is not null and enrollment_status = 'active';
