// 옛 처방 페이지(α/β/γ 누적 판정) — 2026-12-06 걷음. 학생 분석은 반 → 학생 화면 「학습 분석」으로 옮겼다
// (docs/PLAN_STUDENT_ANALYSIS.md S5). 옛 북마크는 반 목록으로 보낸다.
import { redirect } from 'next/navigation';

export default function PrescriptionRemoved() {
  redirect('/dashboard/class');
}
