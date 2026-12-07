// 옛 「출판교재 유사문제」 — 전부 가짜 데이터(mockTextbooks)였다. 2026-12-07 걷음.
// 유사문제는 클라우드 시험지 화면의 문항별 「유사문제」에서 만든다.
import { redirect } from 'next/navigation';

export default function SimilarPage() {
  redirect('/dashboard/cloud');
}
