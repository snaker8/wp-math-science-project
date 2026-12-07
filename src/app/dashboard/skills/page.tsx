// 옛 「유형/문제 관리」 — 유형 트리가 시간 초과로 안 뜨던 보기 전용 화면. 2026-12-07 걷음.
// 유형으로 문제를 찾아 시험지·빠른정답·해설지로 내는 일은 「시험지 출제」에서 한다.
import { redirect } from 'next/navigation';

export default function SkillsPage() {
  redirect('/dashboard/exam-create');
}
