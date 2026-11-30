// ============================================================================
// GET  /api/exams/[examId]/cover — 이 시험지에 저장된 표지 설정 (없으면 null)
// PUT  /api/exams/[examId]/cover — 표지 설정 저장 (exams.settings.cover). body: { cover: CoverSettings | null }
//
// 왜 (2026-11-30 대표 「프로그램 들어가니 표지 있던게 사라졌는데 / 코어 표지도 없고」):
//   표지는 인쇄 화면 상태(useState)라 다시 들어가면 꺼진 채로 시작했다. 교재 표지는 교재에 붙어 있어야 한다.
//   공용 시험지(institute NULL)의 일반 PATCH 는 제목 외 수정에 관리자 PIN 을 요구하므로,
//   인쇄 꾸밈일 뿐인 표지는 이 전용 경로로 저장한다 — 시험지에 접근 가능한 편집자면 저장 가능.
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/server';
import { requireAuthScope } from '@/lib/auth/guard';
import { assertExamAccess } from '@/lib/security/institute-guard';

export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const EDITOR_ROLES = new Set(['ADMIN', 'TEACHER', 'TUTOR', 'ORG_ADMIN']);
const MAX_BYTES = 20_000;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ examId: string }> }) {
  const authed = await requireAuthScope();
  if (!authed.ok) return authed.response;
  const { examId } = await params;
  if (!supabaseAdmin) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const guard = await assertExamAccess(supabaseAdmin, examId, authed.data.scope);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

  const { data, error } = await supabaseAdmin.from('exams').select('settings').eq('id', examId).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const cover = (data?.settings as Record<string, unknown> | null)?.cover ?? null;
  return NextResponse.json({ cover });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ examId: string }> }) {
  const authed = await requireAuthScope();
  if (!authed.ok) return authed.response;
  const { user, scope } = authed.data;
  if (!EDITOR_ROLES.has(user.role ?? '') && !scope.isSuperAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { examId } = await params;
  if (!supabaseAdmin) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const guard = await assertExamAccess(supabaseAdmin, examId, scope);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });

  const body = await request.json().catch(() => null);
  const cover = body?.cover;
  if (cover !== null && (typeof cover !== 'object' || Array.isArray(cover))) {
    return NextResponse.json({ error: 'cover 는 객체 또는 null' }, { status: 400 });
  }
  if (cover && JSON.stringify(cover).length > MAX_BYTES) return NextResponse.json({ error: '표지 설정이 너무 큽니다' }, { status: 413 });

  // settings 의 다른 키는 보존 (읽고 합쳐 쓴다)
  const { data: cur, error: readErr } = await supabaseAdmin.from('exams').select('settings').eq('id', examId).maybeSingle();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
  const settings = { ...((cur?.settings as Record<string, unknown> | null) || {}) };
  if (cover) settings.cover = cover; else delete settings.cover;
  const { error } = await supabaseAdmin.from('exams').update({ settings }).eq('id', examId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
