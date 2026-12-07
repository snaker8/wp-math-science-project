// 옛 「수업 홈」 — 「출제 관리」와 같은 화면(학생 트리 + 학습 보고서)이라 걷음(2026-12-07).
// 반 허브(/dashboard/class/[classId])는 그대로다.
import { redirect } from 'next/navigation';

export default function ClassHomePage() {
  redirect('/dashboard/assignments');
}
