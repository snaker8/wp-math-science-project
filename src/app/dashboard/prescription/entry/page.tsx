// 옛 담임 수동 진단 입력 — 2026-12-06 걷음(최근 60일 사용 0건). 수동 채점은 채점 화면 「수동 입력」 탭에 있다.
import { redirect } from 'next/navigation';

export default function PrescriptionEntryRemoved() {
  redirect('/dashboard/grading?tab=manual');
}
