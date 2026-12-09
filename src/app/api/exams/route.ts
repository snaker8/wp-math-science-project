// ============================================================================
// GET /api/exams - 시험지 목록 조회
// supabaseAdmin으로 RLS 바이패스 + institute-guard 격리
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/server';
import { requireAuthScope } from '@/lib/auth/guard';
import { applyInstituteFilter, applyTrackFilter } from '@/lib/security/institute-guard';

// Next.js 14 Data Cache 비활성화 — supabaseAdmin 내부 fetch가 캐싱되는 문제 방지
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

export async function GET(request: NextRequest) {
  const authed = await requireAuthScope();
  if (!authed.ok) return authed.response;
  const { scope } = authed.data;

  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: 'Supabase not configured' },
      { status: 503 }
    );
  }

  try {
    // ★ 진단지 필터 (학원자료 페이지 진단평가 카테고리에서 사용)
    const { searchParams } = new URL(request.url);
    const isDiagnosticParam = searchParams.get('is_diagnostic');
    const diagnosticCategory = searchParams.get('diagnostic_category');
    // ★ 과목 필터 — CloudListClient 에서 과목 전환 시 서버 단 필터 (전체 재로드 후 클라 필터 회피).
    //   book_groups 와 동일한 패턴: .eq('subject', value). '전체' 등 빈값이면 무필터.
    const subjectParam = searchParams.get('subject');
    // ★ 목록 상한 — 기본 200 (여러 화면이 공유하는 목록이라 기본값은 그대로 둔다).
    //   학교기출 탭처럼 전량이 필요한 화면만 명시적으로 넓힌다.
    //   사고 (2026-09-02): 기출 1,741건을 적재했는데 학교기출 탭이 최신 200건만 받아
    //   학교가 63개만 떴다. 백필로 컬럼을 채운 뒤에도 숫자가 안 늘어 원인을 여기서 찾았다.
    const limitParam = Number(searchParams.get('limit'));
    const listLimit = Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(limitParam, 5000)
      : 200;

    // ★ 시험지 목록 조회 (institute-guard 격리). super_admin 은 전체, ORG_ADMIN 은 산하, 일반 user 는 자기 institute.
    //   ★ 서버가 한 번에 1,000행에서 자른다 — `.limit(5000)` 을 줘도 1,000건만 온다.
    //     클라우드 화면은 전체 목록이라 잘리면 폴더 트리·카운트·검색이 전부 어긋난다
    //     (실사고 2026-09-02: 시험지 1,741건인데 화면엔 200건 → limit 올렸더니 1,000건).
    //     그래서 1,000 넘게 요청하면 range 로 나눠 받는다.
    const PAGE = 1000;
    const buildQuery = (from: number, to: number) => {
      let q = supabaseAdmin!
        .from('exams')
        .select('id, title, description, status, total_points, created_at, book_group_id, subject, exam_type, grade, is_diagnostic, diagnostic_category, diagnostic_round, diagnostic_difficulty, school_name, district, semester, exam_year, exam_round, chapter')
        // ★ 소프트 삭제 제외 — 이 필터가 없었다. 지금까지 limit 200 에 가려 안 보였을 뿐,
        //   제한을 풀자 삭제한 시험지 1,141건이 그대로 올라왔다 (2026-09-02 실측).
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .range(from, to);

      if (isDiagnosticParam === 'true' || isDiagnosticParam === '1') q = q.eq('is_diagnostic', true);
      if (diagnosticCategory) q = q.eq('diagnostic_category', diagnosticCategory);
      if (subjectParam) q = q.eq('subject', subjectParam);
      // ★ 문제은행 보관 묶음(받아 온 문제를 100개씩 묶어 둔 것)은 시험지 목록에 올리지 않는다 (2026-12-10 대표:
      //   「시험지가 아니라 우리 문제은행 자산」). 문제는 유형으로 찾아 쓴다. 묶음을 직접 볼 때만 ?includeBank=1.
      //   neq 는 NULL 행도 떨어뜨리므로 or 로 NULL 을 살린다.
      if (searchParams.get('includeBank') !== '1') q = q.or('exam_type.is.null,exam_type.neq.문제은행');

      // ★ 격리 필터 + 트랙 필터 (flag false 시 트랙 필터는 no-op, 기존 동작 그대로)
      //   allowCommonPool: true — exams 도 공통풀(institute_id NULL) 자료는 모든 학원 공유.
      //   사용자 보고 (2026-05-16): "엄궁차수학에서 다른 공통자산이 안보인다" —
      //   PR #164 isolated_assets=true 적용 후 격리 학원에서 NULL 공통풀이 차단된 사고.
      //   problems / book_groups 와 동일한 공통풀 정책 적용.
      return applyTrackFilter(applyInstituteFilter(q, scope, { allowCommonPool: true }), scope);
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type ExamListRow = { id: string; [k: string]: any };
    const exams: ExamListRow[] = [];
    let examsError: { message: string } | null = null;
    // ★ 2026-11-25 속도: 1,000행 묶음을 차례로 받던 것을 동시에 받는다 (2,733장 = 3왕복 → 1왕복).
    //   첫 묶음을 먼저 받아 꽉 찼을 때만 나머지를 병렬로 — 작은 목록(기본 200)은 종전과 같다.
    {
      const first = await buildQuery(0, Math.min(PAGE, listLimit) - 1);
      if (first.error) examsError = first.error;
      else {
        const rows0 = (first.data || []) as ExamListRow[];
        exams.push(...rows0);
        if (rows0.length === Math.min(PAGE, listLimit) && listLimit > PAGE) {
          const starts: number[] = [];
          for (let from = PAGE; from < listLimit; from += PAGE) starts.push(from);
          const rest = await Promise.all(starts.map((from) => buildQuery(from, Math.min(from + PAGE, listLimit) - 1)));
          for (const r of rest) {
            if (r.error) { examsError = r.error; break; }
            exams.push(...((r.data || []) as ExamListRow[]));
          }
        }
      }
    }

    if (examsError) {
      console.error('[API/exams] List error:', examsError.message);
      return NextResponse.json(
        { error: 'Failed to fetch exams' },
        { status: 500 }
      );
    }

    // ★ 문제 수를 별도 쿼리로 가져오기 (exam_problems 테이블에서 그룹별 count)
    const examIds = (exams || []).map((e: any) => e.id);
    const problemCountMap = new Map<string, number>();

    // ★ id 묶음 — `.in()` 은 GET 쿼리스트링이라 id 를 수천 개 넣으면 요청 자체가 실패한다.
    //   (실측 2026-10-28: 시험지 2,469건 전체 목록에서 문항 수·미리보기가 전부 0/빈값 —
    //    오류는 try/catch 에 묻혀 조용히 0 으로 나갔다.) 200개씩 나눠 병렬로 받는다.
    const ID_CHUNK = 200;
    const idChunks: string[][] = [];
    for (let i = 0; i < examIds.length; i += ID_CHUNK) idChunks.push(examIds.slice(i, i + ID_CHUNK));

    // ★ 2026-11-25 속도: 문항 수 + 난이도 분포를 DB 함수 하나(exam_list_stats)로 500장씩 병렬.
    //   종전엔 exam_problems 8.5만 행을 1,000행씩 내려받아 셌다(약 90왕복) → 클라우드 목록 4초+.
    //   함수가 실패하면 아래 종전 방식으로 그대로 계산한다 (statsOk=false).
    const difficultyMap = new Map<string, { low: number; mid: number; high: number; total: number }>();
    let statsOk = false;
    if (examIds.length > 0) {
      try {
        const CHUNK = 500; // RPC 결과도 1,000행에서 잘린다 — 500장씩
        const chunks: string[][] = [];
        for (let i = 0; i < examIds.length; i += CHUNK) chunks.push(examIds.slice(i, i + CHUNK));
        const results = await Promise.all(chunks.map((ids) => supabaseAdmin!.rpc('exam_list_stats', { p_exam_ids: ids })));
        if (results.every((r) => !r.error)) {
          for (const { data } of results) {
            for (const r of (data || []) as Array<{ exam_id: string; problem_count: number; low: number; mid: number; high: number; total: number }>) {
              problemCountMap.set(r.exam_id, r.problem_count);
              if (r.total > 0) difficultyMap.set(r.exam_id, { low: r.low, mid: r.mid, high: r.high, total: r.total });
            }
          }
          statsOk = true;
        } else {
          console.warn('[API/exams] exam_list_stats 실패 — 종전 방식으로:', results.find((r) => r.error)?.error?.message);
          problemCountMap.clear(); difficultyMap.clear();
        }
      } catch (e) {
        console.warn('[API/exams] exam_list_stats 예외 — 종전 방식으로', e);
      }
    }

    if (examIds.length > 0 && !statsOk) {
      try {
        // ★ Supabase .select() 기본 limit 1000 초과 시 마지막 row 들이 잘려서
        //   일부 exam 의 problemCount=0 으로 표시되던 사고 (동백중 2-1 22건이 보이지 않던 케이스).
        //   exam_problems 가 1000+ rows 인 운영 환경에선 페이지네이션 필수 (묶음마다).
        const PAGE = 1000;
        await Promise.all(idChunks.map(async (ids) => {
          let from = 0;
          for (;;) {
            const { data: counts, error } = await supabaseAdmin!
              .from('exam_problems')
              .select('exam_id')
              .in('exam_id', ids)
              .range(from, from + PAGE - 1);
            if (error) { console.warn('[API/exams] count page error:', error.message); break; }
            if (!counts || counts.length === 0) break;
            for (const row of counts) {
              problemCountMap.set(row.exam_id, (problemCountMap.get(row.exam_id) || 0) + 1);
            }
            if (counts.length < PAGE) break;
            from += PAGE;
          }
        }));
      } catch {
        // exam_problems 테이블 접근 실패 시 무시 (문제 수 0으로 표시)
        console.warn('[API/exams] exam_problems count 조회 실패');
      }
    }

    // ★ 난이도 분포 카드 바 (하 1~3 / 중 4~6 / 상 7~10) — DB 집계 RPC 한 번으로.
    //   기존엔 classifications 전체(약 5천행)를 매 로드마다 페이지네이션 스캔 + JS 집계 →
    //   문제 수 증가에 따라 전체 페이지 로딩이 느려지던 병목(2026-06-27). problem_id 인덱스
    //   조인으로 DB 가 집계 → exam 당 1행만 반환(왕복 1회, 전송량 대폭 감소).
    if (examIds.length > 0 && !statsOk) {
      try {
        // ★ 500장씩 나눠 부른다 (2026-11-16) — RPC 결과도 1,000행에서 조용히 잘린다.
        //   시험지가 2,600장을 넘으면서 뒤쪽 1,470장의 바가 사라졌다(센텀여고·해강고 25-1-2-F).
        const CHUNK = 500;
        const chunks: string[][] = [];
        for (let i = 0; i < examIds.length; i += CHUNK) chunks.push(examIds.slice(i, i + CHUNK));
        const results = await Promise.all(chunks.map((ids) =>
          supabaseAdmin!.rpc('exam_difficulty_distribution', { p_exam_ids: ids })));
        for (const { data: dist, error } of results) {
          if (error) { console.warn('[API/exams] difficulty RPC 실패:', error.message); continue; }
          for (const r of (dist || []) as Array<{ exam_id: string; low: number; mid: number; high: number; total: number }>) {
            if (r.total > 0) difficultyMap.set(r.exam_id, { low: r.low, mid: r.mid, high: r.high, total: r.total });
          }
        }
      } catch {
        console.warn('[API/exams] difficulty 집계 실패');
      }
    }

    // (카드 액자 미리보기 조회 제거 — 대표 "별로라서" 2026-10-28. 카드는 문서 모티브만.)

    // ★ 기존 시험지 자동 보정: subject/exam_type/grade/book_group_id 백필
    // title에서 과목 감지 함수
    const detectSubjectFromTitle = (t: string) => {
      if (/공통과학1/.test(t)) return '공통과학1';
      if (/공통과학2/.test(t)) return '공통과학2';
      if (/물리/.test(t)) return '물리학1';
      if (/화학/.test(t)) return '화학1';
      if (/생명|생물/.test(t)) return '생명과학1';
      if (/지구/.test(t)) return '지구과학1';
      if (/과학/.test(t)) return '공통과학1';
      // ★ 수학(상)/수학(하) — 2015 개정 (공통수학1/2와 별개)
      if (/수학\s*\(\s*상\s*\)|수[학]?\s*상(?![수학각대])/.test(t)) return '수학(상)';
      if (/수학\s*\(\s*하\s*\)|수[학]?\s*하(?![수학다대])/.test(t)) return '수학(하)';
      if (/공통수학1/.test(t)) return '공통수학1';
      if (/공통수학2/.test(t)) return '공통수학2';
      if (/미적분/.test(t)) return '미적분';
      if (/확률과통계|확통/.test(t)) return '확률과통계';
      if (/기하/.test(t)) return '기하';
      // ★ 중학교 학년 — "중1", "중 1-1", "중1-1", "XX중 3-1", "XX중3-1" 모두 매칭
      if (/중\s*1(?:[- ]|\s|$)/.test(t) || /\b1-[12]\b/.test(t) && /중/.test(t)) return '중1';
      if (/중\s*2(?:[- ]|\s|$)/.test(t) || /\b2-[12]\b/.test(t) && /중/.test(t)) return '중2';
      if (/중\s*3(?:[- ]|\s|$)/.test(t) || /\b3-[12]\b/.test(t) && /중/.test(t)) return '중3';
      if (/수[학]?2/.test(t)) return '수학2';
      if (/수[학]?1/.test(t)) return '수학1';
      return '공통수학1';
    };
    // ★ 교육청(학력평가) 포함 — 빠져 있어 교육청 모의고사 495장이 학교기출로 보정됐다 (2026-10-29)
    const detectExamTypeFromTitle = (t: string) => /모의고사|모의|평가원|수능|교육청|학력평가|학평/.test(t) ? '모의고사' : '학교기출';
    const detectGradeFromTitle = (t: string) => {
      // ★ 중학교 학년 — 학교명 뒤 "X-1" 학기 패턴도 포함
      if (/중\s*1(?:[- ]|\s|$)/.test(t) || (/중/.test(t) && /\b1-[12]\b/.test(t))) return '중1';
      if (/중\s*2(?:[- ]|\s|$)/.test(t) || (/중/.test(t) && /\b2-[12]\b/.test(t))) return '중2';
      if (/중\s*3(?:[- ]|\s|$)/.test(t) || (/중/.test(t) && /\b3-[12]\b/.test(t)) || /중등/.test(t)) return '중3';
      if (/고3|3학년/.test(t)) return '고3';
      if (/고2|2학년/.test(t)) return '고2';
      return '고1';
    };

    // 과목→폴더명 매핑
    const subjectFolderMap: Record<string, string> = {
      // ★ 2015 개정 (수학상/하) — 공통수학1/2와 별개
      '수학(상)': '수학(상) 기출', '수학(하)': '수학(하) 기출',
      // 2022 개정
      '공통수학1': '공통수학1 기출', '공통수학2': '공통수학2 기출',
      '수학I': '대수 기출', '수학1': '대수 기출', '대수': '대수 기출',
      '수학II': '미적분1 기출', '수학2': '미적분1 기출', '미적분1': '미적분1 기출',
      '미적분': '미적분1 기출', '미적분2': '미적분1 기출',
      '확률과통계': '확률과 통계 기출', '확률과 통계': '확률과 통계 기출',
      '기하': '기하 기출',
      '중1': '중1 기출', '중2': '중2 기출', '중3': '중3 기출',
    };

    // 보정 필요한 시험지 수집 (book_group_id 없거나 subject/grade 없는 것만)
    // ★ 이미 book_group_id가 설정된 경우는 사용자 선택 존중 — 재분류 안 함
    // ★ is_diagnostic=true 인 경우 exam_type 보정 제외 — 진단평가는 exam_type NULL 이 정상
    const examsNeedFix = (exams || []).filter((e: any) =>
      e.title && (!e.book_group_id || !e.subject || !e.grade ||
        (!e.is_diagnostic && !e.exam_type))
    );

    if (examsNeedFix.length > 0) {
      // book_groups 조회 (1회) — 자기 institute + 공통 풀(NULL)
      const groupsBase = supabaseAdmin
        .from('book_groups')
        .select('id, name');
      const { data: allGroups } = await applyInstituteFilter(groupsBase, scope, { allowCommonPool: true });
      const groupNameMap = new Map<string, string>();
      (allGroups || []).forEach((g: any) => groupNameMap.set(g.name, g.id));

      // ★ 인메모리 매핑 (응답에 즉시 반영) + DB 업데이트 수집
      const dbUpdates: { id: string; updates: Record<string, any>; title: string }[] = [];

      for (const exam of examsNeedFix) {
        const title = exam.title || '';
        const updates: Record<string, any> = {};

        // subject 보정
        if (!exam.subject) {
          const detected = detectSubjectFromTitle(title);
          exam.subject = detected;
          updates.subject = detected;
        }
        // exam_type 보정 — is_diagnostic=true 면 exam_type NULL 이 정상이므로 스킵
        if (!exam.exam_type && !exam.is_diagnostic) {
          const detected = detectExamTypeFromTitle(title);
          exam.exam_type = detected;
          updates.exam_type = detected;
        }
        // grade 보정
        if (!exam.grade) {
          const detected = detectGradeFromTitle(title);
          exam.grade = detected;
          updates.grade = detected;
        }
        // book_group_id 보정
        if (!exam.book_group_id) {
          const subj = exam.subject || '';
          let targetFolder = subjectFolderMap[subj];
          if (!targetFolder) {
            if (/중1/.test(subj)) targetFolder = '중1 기출';
            else if (/중2/.test(subj)) targetFolder = '중2 기출';
            else if (/중3/.test(subj)) targetFolder = '중3 기출';
          }
          const groupId = targetFolder ? groupNameMap.get(targetFolder) : undefined;
          if (groupId) {
            exam.book_group_id = groupId;
            updates.book_group_id = groupId;
          }
        }

        if (Object.keys(updates).length > 0) {
          dbUpdates.push({ id: exam.id, updates, title });
        }
      }

      // ★ DB 업데이트 (백그라운드)
      if (dbUpdates.length > 0) {
        console.log(`[API/exams] 자동 보정 대상: ${dbUpdates.length}개`);
        (async () => {
          for (const { id, updates, title } of dbUpdates) {
            try {
              await supabaseAdmin
                .from('exams')
                .update(updates)
                .eq('id', id);
              console.log(`[API/exams] 보정 완료: "${title}" → ${JSON.stringify(updates)}`);
            } catch (e) {
              console.warn(`[API/exams] 보정 실패: "${title}"`, e);
            }
          }
        })().catch(e => console.warn('[API/exams] 자동 보정 전체 실패:', e));
      }
    }

    // 데이터 변환
    const result = (exams || []).map((exam: any) => {
      // description에서 메타 정보 추출
      const desc = exam.description || '';
      const fileNameMatch = desc.match(/업로드.*?파일:\s*(.+?)(?:\s*\(|$)/);
      const fileName = fileNameMatch?.[1]?.trim() || '';

      // 파일명에서 학교명/연도/과목 추출
      const schoolMatch = fileName.match(/([가-힣]+(?:고등학교|고|중학교|중|대학교|대))/);
      const yearMatch = fileName.match(/(\d{4})/);
      const hasImage = desc.includes('이미지') || desc.includes('image');

      return {
        id: exam.id,
        title: exam.title,
        // ★ title 우선 (사용자가 파일명 수정 시 title이 변경됨)
        // description에서 추출한 fileName은 원본 업로드명이라 수정 반영 안 됨
        fileName: exam.title || fileName,
        status: exam.status,
        problemCount: problemCountMap.get(exam.id) || 0,
        difficulty: difficultyMap.get(exam.id) || null,
        hasImage,
        school: schoolMatch?.[1] || '',
        year: yearMatch?.[1] || '',
        bookGroupId: exam.book_group_id || null,
        subject: exam.subject || '공통수학1',
        examType: exam.exam_type ?? (exam.is_diagnostic ? null : '학교기출'),
        grade: exam.grade || '고1',
        createdAt: exam.created_at,
        // ★ 2026-10-25 — 학교기출 메타를 그대로 내려보낸다. 지금까지 select 만 하고 응답에서 빠뜨려,
        //   출제 화면의 학년·학기/회차/단원 필터가 **한 번도 동작한 적이 없었다**(중2-2 를 골라도 2-1 이 뜸).
        school_name: exam.school_name ?? null,
        district: exam.district ?? null,
        semester: exam.semester ?? null,
        exam_year: exam.exam_year ?? null,
        exam_round: exam.exam_round ?? null,
        chapter: exam.chapter ?? null,
        // ★ 진단지 메타 — 학원자료 페이지·진단 분석에서 사용
        isDiagnostic: !!exam.is_diagnostic,
        diagnosticCategory: exam.diagnostic_category || null,
        diagnosticRound: exam.diagnostic_round || null,
        diagnosticDifficulty: exam.diagnostic_difficulty || null,
      };
    });

    return NextResponse.json(
      { exams: result, total: result.length },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API/exams] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
