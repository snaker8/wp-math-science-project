// 옛 「새 시험지 만들기」 카드 화면 — 「시험지 출제」의 출처 탭과 같은 내용이라 걷음(2026-12-07).
import { redirect } from 'next/navigation';

export default function NewExamPage() {
  redirect('/dashboard/exam-create');
}
