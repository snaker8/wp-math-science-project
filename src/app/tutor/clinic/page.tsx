// 옛 「오답 클리닉 생성」 — 가짜 예시 문제(mock)만 보여 주던 화면이라 걷음 (2026-12-07 대표 「수정하거나 없어야」).
// 오답 클리닉은 출제의 「오답 (학생별)」과 학생 학습 분석 「채울 것 → 같은 유형 내기」가 맡는다.
import { redirect } from 'next/navigation';

export default function ClinicCreationPage() {
  redirect('/dashboard/exam-create?source=wrong');
}
