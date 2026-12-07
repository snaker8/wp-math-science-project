'use client';

// ============================================================================
// 시험지 출제 페이지 (1차) — 필터 + 검색
// /dashboard/exam-create
//
// CLAUDE.md 다음 우선순위:
//   문제은행에서 단원·유형·난이도 필터 → 문제 선택 → 시험지 생성 → PDF 출력
//
// 1차 PR 범위:
//   - 단원(mathsecr 트리 picker) + 난이도 multi-select + 키워드 검색
//   - 검색 결과 카드 리스트 (typeName, difficulty, content preview)
// 다음 PR (2차): 문제 선택 + 시험지 편성 + 저장
// 다음 PR (3차): PDF 출력
// ============================================================================

import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  Filter,
  BookOpen,
  Loader2,
  Layers,
  Plus,
  Check,
  X,
  ClipboardCheck,
  School,
  Library,
  FileText,
  Sparkles,
  Target,
  Undo2,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { MixedContentRenderer } from '@/components/shared/MixedContentRenderer';
// ★ 글자 수로 자르면 LaTeX 한가운데가 끊겨 쓰레기가 샌다 (egin{ta 사고)
import { truncateLatexPreview } from '@/lib/utils/latex-preview';
import { MathsecrTreePicker } from '@/components/papers/MathsecrTreePicker';
import { extractSchoolName, classifySchoolLevel } from '@/lib/utils/school-extract';
import { parseExamTitleMeta } from '@/lib/workflow/exam-title-meta';
import { examCourse } from '@/lib/exams/parse-exam-title';

// ★ 카드 미리보기 — [도형]·[도형:line:35%] 마커는 그림 자리표시라 글자로 보이면 안 된다 (2026-10-25 부흥중 카드).
//   그림 자체는 편성·인쇄 화면에서 렌더된다. 여기선 걷어내고 "그림" 표시만.
// ★ 학교기출 카드 목록을 한 번에 그리는 묶음 크기. 스크롤이 끝에 닿으면 다음 묶음을 더한다.
const SCHOOL_RENDER_STEP = 60;

/** 화면에 들어오면 onVisible 을 부르는 빈 요소 — 카드 목록 끝에 두어 다음 묶음을 불러온다. */
function LoadMoreSentinel({ onVisible, label }: { onVisible: () => void; label: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) onVisible(); }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [onVisible]);
  return (
    <div ref={ref} className="col-span-full flex items-center justify-center gap-2 py-4 text-[11px] text-zinc-500">
      <Loader2 className="h-3 w-3 animate-spin" /> {label}
    </div>
  );
}

function previewLatex(s: string): string {
  return truncateLatexPreview(
    (s || '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')          // 마크다운 그림 `![이미지](url)` — 카드에선 통째로 렌더돼 키가 커지거나 잘려 `![이미지]...` 로 샌다
      .replace(/\[도형(?::[^\]]*)?\]/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
    200,
  );
}
import { SelectionTray, type PickedProblem } from '@/components/exam-create/SelectionTray';
import { WeakClinicPanel, type WeakProblemRow } from '@/components/exam-create/WeakClinicPanel';
import { WrongSourcePanel, type WrongSourceRow } from '@/components/exam-create/WrongSourcePanel';
import { CURRICULUM_OPTIONS } from '@/lib/workflow/curriculum-options';

// ============================================================================
// 출처별 카테고리 탭 (매쓰플랫 식 — 학교시험 / 유형기준 / 출처기준 식 구성)
//   사용자 요구 (2026-05-16):
//     "시험지 출제 페이지를 개선해야한다. 각 단원선택으로 되는 하나의 종류만
//     있는데 진단평가, 학교기출문제, 시중교재, 모의고사 등을 선택해서 그 안에서
//     또 트리가 나눠져야하는 형태로... 모든 문제 포함 단원 선택도 유지"
// ============================================================================
type SourceTab = 'all' | 'diagnostic' | 'school' | 'textbook' | 'mock' | 'weak' | 'wrong';

const SOURCE_TABS: Array<{
  id: SourceTab;
  label: string;
  description: string;
  icon: LucideIcon;
  color: string;
  available: boolean;
}> = [
  {
    id: 'all',
    label: '전체 문제',
    description: '모든 출처 — 단원·유형 트리에서 직접 선택',
    icon: Layers,
    color: 'indigo',
    available: true,
  },
  {
    id: 'diagnostic',
    label: '진단평가',
    description: '진단평가 회차별 시험지',
    icon: ClipboardCheck,
    color: 'indigo',
    available: true,
  },
  {
    id: 'school',
    label: '학교기출',
    description: '학교 → 시험지 → 문제 (자산화 대부분이 학교기출)',
    icon: School,
    color: 'emerald',
    available: true,
  },
  {
    id: 'textbook',
    label: '시중교재',
    description: '교재 → 시험지 → 문제',
    icon: Library,
    color: 'amber',
    available: true,
  },
  {
    id: 'mock',
    label: '모의고사',
    description: '연도 → 시험지 → 문제 (모의고사·수능·평가원)',
    icon: FileText,
    color: 'rose',
    available: true,
  },
  // ★ 취약 보충 — 다른 탭과 성격이 다르다. 출처가 아니라 **학생의 약점**이 입력이다.
  //   교사가 고르는 게 아니라 시스템이 찾아 담아주고, 교사는 빼기만 한다.
  //   (매쓰홀릭 "취약과제 만들기" 대응 — docs/benchmark/matholic/08-type-analysis.md §10-1)
  {
    id: 'weak',
    label: '취약 보충',
    description: '학생·기간만 정하면 약한 유형을 찾아 문제까지 담아준다',
    icon: Target,
    color: 'rose',
    available: true,
  },
  // ★ 오답 — 「틀린 그 문제」가 출발점. 취약(약한 유형에서 새 문제)과 다르다 (설계서 S4)
  {
    id: 'wrong',
    label: '오답',
    description: '틀린 문제를 그대로 또는 같은 유형 새 문제로 — 채점 기록 기준',
    icon: Undo2,
    color: 'rose',
    available: true,
  },
];

interface ProblemRow {
  id: string;
  content_latex: string;
  source_name: string | null;
  source_year: number | null;
  classifications:
    | {
        type_code: string;
        expanded_type_code: string | null;
        difficulty: string;
        cognitive_domain: string;
      }
    | Array<{ type_code: string; difficulty: string }>;
}

/**
 * `/api/problems/search` 의 실제 응답 형태.
 *
 * ★ 이 화면이 쓰는 ProblemRow 와 **필드 이름이 다르다** (2026-09-01 실측):
 *     API   content / source / year / typeCode / difficulty   (평탄한 구조)
 *     화면  content_latex / source_name / source_year / classifications[]
 *   그대로 넣으면 전부 빈값이 되어 결과 카드가 전부 "(문제 내용 없음)" 으로 뜬다.
 *   실제로 그 상태로 방치돼 있었고, 그래서 이 화면이 메뉴에서 빠져 있었다.
 *   ★ API 는 /dashboard/create 등 다른 화면도 쓰므로 건드리지 않는다. 여기서 맞춘다.
 */
interface SearchApiRow {
  id: string;
  content: string;
  source: string;
  year: number | string;
  typeCode: string;
  typeName: string;
  difficulty: number;
  cognitiveDomain: string;
  alreadyInExam?: boolean;
  images?: unknown[];
}

interface SearchResponse {
  problems: SearchApiRow[];
}

/** 검색 API 응답 → 이 화면의 ProblemRow */
function adaptSearchRow(r: SearchApiRow): ProblemRow {
  return {
    id: String(r.id || ''),
    content_latex: String(r.content || ''),
    source_name: r.source ? String(r.source) : null,
    source_year: r.year ? Number(r.year) || null : null,
    classifications: [
      {
        type_code: String(r.typeCode || ''),
        difficulty: String(r.difficulty ?? ''),
      },
    ],
  };
}

const DIFFICULTIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export default function ExamCreatePage() {
  const router = useRouter();
  // ★ 출처별 카테고리 탭 — 'all' + 'diagnostic' Phase 2 까지 작동.
  const [activeTab, setActiveTab] = useState<SourceTab>('all');
  const [typeCode, setTypeCode] = useState<string>('');
  const [typeName, setTypeName] = useState<string>('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedDiffs, setSelectedDiffs] = useState<Set<number>>(new Set());
  const [keyword, setKeyword] = useState('');

  // ★ Phase 2 — 진단평가 탭 state
  interface DiagnosticExam {
    id: string;
    title: string;
    grade: string | null;
    diagnostic_category?: string | null;
    diagnostic_round?: number | null;
    total_points?: number | null;
    created_at: string;
  }
  const [diagExams, setDiagExams] = useState<DiagnosticExam[]>([]);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [selectedDiagExamId, setSelectedDiagExamId] = useState<string | null>(null);
  const [diagProblems, setDiagProblems] = useState<ProblemRow[]>([]);
  const [diagProblemsLoading, setDiagProblemsLoading] = useState(false);

  // ★ Phase 3 — 학교기출 탭 state
  interface SchoolExam {
    id: string;
    title: string;
    grade: string | null;
    subject: string | null;
    exam_type: string | null;
    created_at: string;
    school?: string | null;  // 클라이언트에서 extractSchoolName 결과
    // ★ PR-1 (2026-05-28) 추가 학교 기출 메타 컬럼
    school_name?: string | null;
    district?: string | null;
    semester?: number | null;
    exam_year?: number | null;
    exam_round?: string | null;
    chapter?: string | null;
  }
  const [schoolExams, setSchoolExams] = useState<SchoolExam[]>([]);
  const [schoolLoading, setSchoolLoading] = useState(false);
  const [schoolError, setSchoolError] = useState<string | null>(null);
  const [selectedSchool, setSelectedSchool] = useState<string | null>(null);
  // ★ 2026-10-25 (대표 「학교 선택하고 어느 단원·유형을 선택하면 그 학교 전체 기출을」) — 설계서 ❷ 를 학교기출 소스에도.
  //   시험지 한 장이 아니라 **그 학교의 시험지 여러 장(기본 = 전체 연도)** 이 풀이고, 풀을 단원·유형 칩으로 거른다.
  //   selectedSchoolExamIds 가 비어 있으면 "전체 연도".
  const [selectedSchoolExamIds, setSelectedSchoolExamIds] = useState<Set<string>>(new Set());
  const [schoolProblems, setSchoolProblems] = useState<ProblemRow[]>([]);   // 범위(학교×연도) 풀 — 시험지별 합집합
  const [schoolProblemsLoading, setSchoolProblemsLoading] = useState(false);
  const schoolPoolCache = React.useRef<Map<string, ProblemRow[]>>(new Map()); // examId → 문제 (한 번 받은 시험지는 재요청 안 함)
  // ★ 단원·유형 복수 선택 (2026-10-25 대표) — 빈 집합 = 전체. 학교는 ALL_SCHOOLS 센티널이면 목록의 모든 학교가 풀.
  const [schoolUnitFilters, setSchoolUnitFilters] = useState<Set<string>>(new Set());   // 중단원 코드(MS03-06-01)
  const [schoolTypeFilters, setSchoolTypeFilters] = useState<Set<string>>(new Set());   // 소단원 코드(4세그먼트)
  // ★ 단원 트리 펼침 상태 (과목 MS03 · 대단원 MS03-06). 비어 있으면 과목이 하나일 때만 자동으로 펼친다.
  const [schoolTreeOpen, setSchoolTreeOpen] = useState<Set<string>>(new Set());
  // ★ 카드 목록은 스크롤에 맞춰 나눠 그린다 — 전체 학교 풀(수천 건)을 한 번에 KaTeX 로 그리면 화면이 몇 초 멈춘다.
  const [schoolRenderLimit, setSchoolRenderLimit] = useState(SCHOOL_RENDER_STEP);
  const ALL_SCHOOLS = '__ALL__';
  // ★ 여러 학교 (2026-11-14 대표 「여러 학교 과정별로 선택해 뽑을 수 있게」) — 왼쪽 목록의 체크로 고른 학교들이 한 풀.
  //   pickedSchools 가 차 있으면 selectedSchool 은 MULTI_SCHOOLS 센티널.
  const MULTI_SCHOOLS = '__MULTI__';
  const BUNDLE_PRINT_MAX = 40; // class/[classId]/print 의 MAX_EXAMS 와 같게
  const [pickedSchools, setPickedSchools] = useState<Set<string>>(new Set());
  // ★ 과정 (제목의 과목 → 2022 개정 이름. 수학2 시험지 = 미적분1). 빈값 = 전체.
  const [filterCourse, setFilterCourse] = useState<string>('');
  const [schoolTypeNames, setSchoolTypeNames] = useState<Map<string, string>>(new Map()); // 코드 → 이름 (/api/mathsecr/tree)
  const [schoolQuery, setSchoolQuery] = useState('');

  // ★ PR-3 (2026-05-28) — 매쓰플랫식 4-필터 풀세트 state
  interface RegionTreeNode {
    sido: string;
    sigungus: Array<{ sigungu: string; schools: string[] }>;
  }
  const [schoolFilterOptions, setSchoolFilterOptions] = useState<{
    regionTree: RegionTreeNode[];
    otherSchools: string[];
    grades: string[];
    examRounds: string[];
  } | null>(null);
  // 4-필터 선택 상태
  const [filterSchoolLevel, setFilterSchoolLevel] = useState<'전체' | '초' | '중' | '고'>('전체');
  const [filterGradeSemester, setFilterGradeSemester] = useState<string>('');  // "중2-1" 같은 표기 (빈값=전체)
  const [filterExamRound, setFilterExamRound] = useState<string>('');  // "중간"/"기말"/"단원집" (빈값=전체)
  const [filterChapter, setFilterChapter] = useState<string>('');  // 단원명 (빈값=전체)
  const [regionPickerOpen, setRegionPickerOpen] = useState(false);
  const [selectedSchoolNames, setSelectedSchoolNames] = useState<Set<string>>(new Set());

  // ★ Phase 4 — 시중교재 탭 state
  interface BookGroup {
    id: string;
    name: string;
    subject?: string | null;
    publisher?: string | null;
    sort_order?: number | null;
  }
  interface TextbookExam {
    id: string;
    title: string;
    grade: string | null;
    subject: string | null;
    book_group_id: string | null;
    created_at: string;
  }
  const [bookGroups, setBookGroups] = useState<BookGroup[]>([]);
  const [textbookExams, setTextbookExams] = useState<TextbookExam[]>([]);
  const [textbookLoading, setTextbookLoading] = useState(false);
  const [textbookError, setTextbookError] = useState<string | null>(null);
  const [selectedBookGroupId, setSelectedBookGroupId] = useState<string | null>(null);
  const [selectedTextbookExamId, setSelectedTextbookExamId] = useState<string | null>(null);
  const [textbookProblems, setTextbookProblems] = useState<ProblemRow[]>([]);
  const [textbookProblemsLoading, setTextbookProblemsLoading] = useState(false);
  const [textbookQuery, setTextbookQuery] = useState('');

  // ★ Phase 5 — 모의고사 탭 state
  interface MockExam {
    id: string;
    title: string;
    grade: string | null;
    subject: string | null;
    exam_type: string | null;
    created_at: string;
    year?: number | null;  // 클라이언트에서 추출
  }
  const [mockExams, setMockExams] = useState<MockExam[]>([]);
  const [mockLoading, setMockLoading] = useState(false);
  const [mockError, setMockError] = useState<string | null>(null);
  const [selectedMockYear, setSelectedMockYear] = useState<number | null>(null);
  const [selectedMockExamId, setSelectedMockExamId] = useState<string | null>(null);
  const [mockProblems, setMockProblems] = useState<ProblemRow[]>([]);
  const [mockProblemsLoading, setMockProblemsLoading] = useState(false);
  const [mockQuery, setMockQuery] = useState('');
  const [problems, setProblems] = useState<ProblemRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pickedList, setPickedList] = useState<PickedProblem[]>([]);
  const pickedIds = useMemo(() => new Set(pickedList.map((p) => p.id)), [pickedList]);
  // ★ 2차 PR: 시험지 편성 모달 state
  const [composeOpen, setComposeOpen] = useState(false);
  const [examTitle, setExamTitle] = useState('');
  const [examGrade, setExamGrade] = useState('');
  const [examSubject, setExamSubject] = useState('');
  const [composing, setComposing] = useState(false);
  const [composeErr, setComposeErr] = useState<string | null>(null);
  // ★ 매쓰홀릭 학습지 설정 3종 (docs/benchmark/matholic/04 「가져올 것」, 2026-09-19)
  //   서술형 시작 번호 · 분할생성 · 기간(+반 배포). 전부 선택 사항 — 안 건드리면 종전과 같다.
  const [descOn, setDescOn] = useState(false);
  const [descFrom, setDescFrom] = useState(16);
  const [splitOn, setSplitOn] = useState(false);
  const [splitMode, setSplitMode] = useState<'count' | 'parts'>('count');
  const [splitValue, setSplitValue] = useState(10);
  const [periodStart, setPeriodStart] = useState('');
  const [periodDue, setPeriodDue] = useState('');
  const [deployClassId, setDeployClassId] = useState('');
  const [classOptions, setClassOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [composeDone, setComposeDone] = useState<{ examIds: string[]; assignments: number } | null>(null);

  // ★ 진단평가 시험지 목록 fetch — 탭 진입 시 1회
  useEffect(() => {
    if (activeTab !== 'diagnostic') return;
    if (diagExams.length > 0) return; // 이미 로드된 경우 재호출 X
    let cancelled = false;
    setDiagLoading(true);
    setDiagError(null);
    (async () => {
      try {
        const res = await fetch('/api/exams?is_diagnostic=true', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (!cancelled) setDiagExams((data.exams || []) as DiagnosticExam[]);
      } catch (e) {
        if (!cancelled) setDiagError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setDiagLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // ★ 학교기출 시험지 목록 fetch — 탭 진입 시 1회
  useEffect(() => {
    if (activeTab !== 'school') return;
    if (schoolExams.length > 0) return;
    let cancelled = false;
    setSchoolLoading(true);
    setSchoolError(null);
    (async () => {
      try {
        // ★ limit 명시 — 기본 200 이면 최신 200건만 와서 학교가 63개만 뜬다 (2026-09-02 사고).
        const res = await fetch('/api/exams?is_diagnostic=false&limit=3000', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        const rows = ((data.exams || []) as SchoolExam[]).map((ex) => {
          // ★ 학기·회차가 비어 있는 시험지(예: `26-2-2-M 부흥중`, 자산화 때 메타 미기록)는 제목 규격에서 보정 —
          //   안 하면 학기 필터가 "모름 = 통과" 로 처리해 2-2 를 골라도 섞여 나온다 (2026-10-25).
          const meta = parseExamTitleMeta(ex.title || '');
          return {
            ...ex,
            // ★ PR-1 새 컬럼이 있으면 우선, 없으면 title 정규식 추출 fallback
            school: ex.school_name || extractSchoolName(ex.title),
            semester: ex.semester ?? meta?.semester ?? null,
            exam_round: ex.exam_round ?? meta?.examRound ?? null,
            exam_year: ex.exam_year ?? meta?.examYear ?? null,
            grade: ex.grade || meta?.grade || ex.grade,
          };
        });
        if (!cancelled) setSchoolExams(rows);
      } catch (e) {
        if (!cancelled) setSchoolError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setSchoolLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // ★ PR-3 (2026-05-28) — 학교 필터 옵션(지역 트리/학년/회차) fetch — 탭 진입 시 1회
  useEffect(() => {
    if (activeTab !== 'school') return;
    if (schoolFilterOptions) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/exams/school-filter-options', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (!cancelled) {
          setSchoolFilterOptions({
            regionTree: data.regionTree || [],
            otherSchools: data.otherSchools || [],
            grades: data.grades || [],
            examRounds: data.examRounds || [],
          });
        }
      } catch (e) {
        console.warn('[exam-create] school-filter-options fetch 실패:', e);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // ★ 학교기출 — 4-필터를 통과한 시험지 (좌측 학교 목록·중간 시험지 목록·풀 범위가 모두 이 하나를 본다)
  const schoolExamsPreCourse = useMemo(() => schoolExams.filter((ex) => {
    // 1) 검색 키워드
    if (schoolQuery.trim()) {
      const q = schoolQuery.trim().toLowerCase();
      const match =
        (ex.school || '').toLowerCase().includes(q) ||
        (ex.title || '').toLowerCase().includes(q);
      if (!match) return false;
    }
    // 2) 학교급 필터 — grade 의 첫 글자 (중/고/초) 와 매칭
    if (filterSchoolLevel !== '전체') {
      const lv = classifySchoolLevel(ex.school || null);
      if (lv !== filterSchoolLevel) return false;
    }
    // 3) 학년·학기 필터 (예: "중2-1") — ex.grade + ex.semester 조합
    if (filterGradeSemester) {
      const m = filterGradeSemester.match(/^(초|중|고)?(\d)?(?:-([12]))?$/);
      if (m) {
        const lv = m[1];
        const gr = m[2];
        const sem = m[3] ? Number(m[3]) : null;
        if (lv) {
          const exLv = classifySchoolLevel(ex.school || null);
          if (exLv !== lv) return false;
        }
        if (gr && ex.grade && !String(ex.grade).includes(gr)) return false;
        if (sem != null && ex.semester != null && ex.semester !== sem) return false;
      }
    }
    // 4) 회차 필터 — exam_round 직접 일치
    if (filterExamRound && ex.exam_round !== filterExamRound) return false;
    // 5) 단원 필터 — chapter 부분일치 (다단원 시험지에선 fail 가능)
    if (filterChapter) {
      if (!(ex.chapter && ex.chapter.includes(filterChapter))) return false;
    }
    // 6) 지역·학교 팝업 다중선택 — selectedSchoolNames 가 있으면 그 학교만
    if (selectedSchoolNames.size > 0) {
      const n = ex.school_name || ex.school || '';
      if (!selectedSchoolNames.has(n)) return false;
    }
    return true;
  }), [schoolExams, schoolQuery, filterSchoolLevel, filterGradeSemester, filterExamRound, filterChapter, selectedSchoolNames]);
  // 과정 후보 — 다른 필터를 통과한 시험지에 실제로 있는 과정만 (건수 포함)
  const courseOptions = useMemo(() => {
    const m = new Map<string, number>();
    for (const ex of schoolExamsPreCourse) { const c = examCourse(ex.title); if (c) m.set(c, (m.get(c) || 0) + 1); }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], 'ko'));
  }, [schoolExamsPreCourse]);
  const filteredSchoolExams = useMemo(
    () => (filterCourse ? schoolExamsPreCourse.filter((ex) => examCourse(ex.title) === filterCourse) : schoolExamsPreCourse),
    [schoolExamsPreCourse, filterCourse],
  );

  // 풀 범위 = 선택한 학교의 (필터 통과) 시험지 전부, 연도를 골랐으면 그 시험지만
  const schoolScopeExamIds = useMemo(() => {
    if (!selectedSchool) return [] as string[];
    const all = (selectedSchool === ALL_SCHOOLS ? filteredSchoolExams
      : selectedSchool === MULTI_SCHOOLS ? filteredSchoolExams.filter((ex) => pickedSchools.has(ex.school || '(학교 미상)'))
      : filteredSchoolExams.filter((ex) => (ex.school || '(학교 미상)') === selectedSchool)).map((ex) => ex.id);
    if (selectedSchoolExamIds.size === 0) return all;
    return all.filter((id) => selectedSchoolExamIds.has(id));
  }, [filteredSchoolExams, selectedSchool, selectedSchoolExamIds, pickedSchools]);
  // 범위·단원·유형이 바뀌면 처음 묶음부터 다시 그린다
  useEffect(() => { setSchoolRenderLimit(SCHOOL_RENDER_STEP); }, [schoolScopeExamIds, schoolUnitFilters, schoolTypeFilters]);

  // ★ 범위의 시험지 문제를 모아 풀을 만든다 — 시험지별로 캐시, 합집합은 id 중복 제거(같은 문제가 두 시험지에 묶인 경우)
  useEffect(() => {
    if (schoolScopeExamIds.length === 0) { setSchoolProblems([]); return; }
    let cancelled = false;
    const missing = schoolScopeExamIds.filter((id) => !schoolPoolCache.current.has(id));
    const assemble = () => {
      const seen = new Set<string>();
      const rows: ProblemRow[] = [];
      for (const id of schoolScopeExamIds) {
        for (const p of schoolPoolCache.current.get(id) || []) {
          if (seen.has(p.id)) continue;
          seen.add(p.id); rows.push(p);
        }
      }
      return rows;
    };
    if (missing.length === 0) { setSchoolProblems(assemble()); return; }
    setSchoolProblemsLoading(true);
    (async () => {
      try {
        // 8개씩 병렬 — 전체 학교×과정이면 수백 장이라 4개씩으론 오래 걸린다
        for (let i = 0; i < missing.length; i += 8) {
          await Promise.all(missing.slice(i, i + 8).map(async (examId) => {
            const res = await fetch(`/api/exams/${examId}`, { cache: 'no-store' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            const rows: ProblemRow[] = ((data.problems || []) as Array<Record<string, unknown>>).map((r) => {
              const p = (r.problems || r) as Record<string, unknown>;
              return {
                id: String(p.id || ''),
                content_latex: String(p.content_latex || ''),
                source_name: (p.source_name as string) || null,
                source_year: (p.source_year as number) || null,
                classifications: (p.classifications as ProblemRow['classifications']) || [],
              };
            }).filter((p) => p.id);
            schoolPoolCache.current.set(examId, rows);
          }));
          if (cancelled) return;
        }
        if (!cancelled) setSchoolProblems(assemble());
      } catch (e) {
        if (!cancelled) setSchoolError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setSchoolProblemsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [schoolScopeExamIds]);

  // ★ 풀에 나온 과목의 유형 이름 — /api/mathsecr/tree?subject=XX (CDN 캐시, 인증·DB 없음). 코드 = 'MS'+경로 세그먼트 '-' 연결.
  useEffect(() => {
    const subjects = Array.from(new Set(schoolProblems.map((p) => {
      const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
      return (cls?.type_code || '').match(/^MS(\d{2})/)?.[1] || '';
    }).filter(Boolean)));
    const need = subjects.filter((s) => !schoolTypeNames.has(`MS${s}`));
    if (need.length === 0) return;
    let cancelled = false;
    (async () => {
      const next = new Map(schoolTypeNames);
      for (const s of need) {
        try {
          const res = await fetch(`/api/mathsecr/tree?subject=${s}`);
          const data = await res.json();
          type Node = { t: string; c: string; ch?: Node[] };
          const walk = (n: Node, prefix: string) => {
            const code = prefix ? `${prefix}-${n.c}` : `MS${n.c}`;
            next.set(code, n.t);
            (n.ch || []).forEach((ch) => walk(ch, code));
          };
          if (data?.tree) walk(data.tree as Node, '');
          else next.set(`MS${s}`, s);
        } catch { next.set(`MS${s}`, s); }
      }
      if (!cancelled) setSchoolTypeNames(next);
    })();
    return () => { cancelled = true; };
  }, [schoolProblems, schoolTypeNames]);

  // ★ 시중교재 — 책 목록 + book_group_id 있는 exams 일괄 fetch
  useEffect(() => {
    if (activeTab !== 'textbook') return;
    if (bookGroups.length > 0) return;
    let cancelled = false;
    setTextbookLoading(true);
    setTextbookError(null);
    (async () => {
      try {
        const [bgRes, exRes] = await Promise.all([
          fetch('/api/book-groups', { cache: 'no-store' }),
          fetch('/api/exams?is_diagnostic=false&limit=3000', { cache: 'no-store' }),
        ]);
        const bgData = await bgRes.json().catch(() => ({}));
        if (!bgRes.ok) throw new Error(bgData.error || `book-groups HTTP ${bgRes.status}`);
        const exData = await exRes.json().catch(() => ({}));
        if (!exRes.ok) throw new Error(exData.error || `exams HTTP ${exRes.status}`);
        if (!cancelled) {
          setBookGroups((bgData.groups || []) as BookGroup[]);
          // book_group_id 있는 시험지만 시중교재로 분류
          const withGroup = ((exData.exams || []) as TextbookExam[]).filter((ex) => ex.book_group_id);
          setTextbookExams(withGroup);
        }
      } catch (e) {
        if (!cancelled) setTextbookError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setTextbookLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // ★ 모의고사 시험지 목록 fetch — 탭 진입 시 1회
  useEffect(() => {
    if (activeTab !== 'mock') return;
    if (mockExams.length > 0) return;
    let cancelled = false;
    setMockLoading(true);
    setMockError(null);
    (async () => {
      try {
        const res = await fetch('/api/exams?is_diagnostic=false&limit=3000', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        // 모의고사 후보 필터 — exam_type 또는 title 패턴 매칭
        const MOCK_PATTERN = /모의고사|평가원|교육청|수능|학평/;
        const filtered = ((data.exams || []) as MockExam[])
          .filter((ex) => {
            if (ex.exam_type && /모의|수능|평가원|학평/.test(ex.exam_type)) return true;
            if (ex.title && MOCK_PATTERN.test(ex.title)) return true;
            return false;
          })
          .map((ex) => {
            // 연도 추출 — title 의 4자리 또는 2자리 연도 패턴
            const m4 = ex.title.match(/(20\d{2})/);
            const m2 = ex.title.match(/(?:^|\s)(\d{2})(?=\D|$)/);
            let year: number | null = null;
            if (m4) year = parseInt(m4[1], 10);
            else if (m2) {
              const n = parseInt(m2[1], 10);
              year = n >= 0 && n <= 99 ? 2000 + n : null;
            }
            return { ...ex, year };
          });
        if (!cancelled) setMockExams(filtered);
      } catch (e) {
        if (!cancelled) setMockError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setMockLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // ★ 모의고사 시험지 선택 시 문제 목록 fetch
  useEffect(() => {
    if (!selectedMockExamId) {
      setMockProblems([]);
      return;
    }
    let cancelled = false;
    setMockProblemsLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/exams/${selectedMockExamId}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        const rows: ProblemRow[] = ((data.problems || []) as Array<Record<string, unknown>>).map((r) => {
          const p = (r.problems || r) as Record<string, unknown>;
          return {
            id: String(p.id || ''),
            content_latex: String(p.content_latex || ''),
            source_name: (p.source_name as string) || null,
            source_year: (p.source_year as number) || null,
            classifications: (p.classifications as ProblemRow['classifications']) || [],
          };
        }).filter((p) => p.id);
        if (!cancelled) setMockProblems(rows);
      } catch (e) {
        if (!cancelled) setMockError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setMockProblemsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedMockExamId]);

  // ★ 시중교재 시험지 선택 시 문제 목록 fetch
  useEffect(() => {
    if (!selectedTextbookExamId) {
      setTextbookProblems([]);
      return;
    }
    let cancelled = false;
    setTextbookProblemsLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/exams/${selectedTextbookExamId}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        const rows: ProblemRow[] = ((data.problems || []) as Array<Record<string, unknown>>).map((r) => {
          const p = (r.problems || r) as Record<string, unknown>;
          return {
            id: String(p.id || ''),
            content_latex: String(p.content_latex || ''),
            source_name: (p.source_name as string) || null,
            source_year: (p.source_year as number) || null,
            classifications: (p.classifications as ProblemRow['classifications']) || [],
          };
        }).filter((p) => p.id);
        if (!cancelled) setTextbookProblems(rows);
      } catch (e) {
        if (!cancelled) setTextbookError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setTextbookProblemsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedTextbookExamId]);

  // ★ 진단평가 시험지 선택 시 문제 목록 fetch
  useEffect(() => {
    if (!selectedDiagExamId) {
      setDiagProblems([]);
      return;
    }
    let cancelled = false;
    setDiagProblemsLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/exams/${selectedDiagExamId}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        // /api/exams/[examId] 응답의 problems 배열 → ProblemRow 형식으로 매핑
        const rows: ProblemRow[] = ((data.problems || []) as Array<Record<string, unknown>>).map((r) => {
          const p = (r.problems || r) as Record<string, unknown>;
          return {
            id: String(p.id || ''),
            content_latex: String(p.content_latex || ''),
            source_name: (p.source_name as string) || null,
            source_year: (p.source_year as number) || null,
            classifications: (p.classifications as ProblemRow['classifications']) || [],
          };
        }).filter((p) => p.id);
        if (!cancelled) setDiagProblems(rows);
      } catch (e) {
        if (!cancelled) setDiagError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setDiagProblemsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedDiagExamId]);

  const handleSearch = async () => {
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (typeCode) params.set('typeCode', typeCode);
      if (selectedDiffs.size === 1) {
        params.set('difficulty', String(Array.from(selectedDiffs)[0]));
      }
      if (keyword.trim()) params.set('q', keyword.trim());
      params.set('limit', '50');

      const res = await fetch(`/api/problems/search?${params.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as SearchResponse;
      // ★ API 응답 필드명이 이 화면의 ProblemRow 와 다르다 — 반드시 변환해서 넣는다.
      //   (변환을 빼면 결과 카드가 전부 "(문제 내용 없음)" 이 된다)
      let filtered = (data.problems || []).map(adaptSearchRow);
      if (selectedDiffs.size > 1) {
        filtered = filtered.filter((p) => {
          const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
          if (!cls) return false;
          const d = parseInt(String(cls.difficulty), 10);
          return selectedDiffs.has(d);
        });
      }
      setProblems(filtered);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '검색 실패');
    } finally {
      setLoading(false);
    }
  };

  // 단원 선택 시 자동 검색
  useEffect(() => {
    if (typeCode) handleSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeCode]);

  // ★ 약점 → 출제 인계 — 처방 화면에서 넘어온 유형을 그대로 받아 바로 검색한다.
  //   `?typeCode=MS07-04-02&typeName=…&diff=3,4,5`
  //   typeCode 가 세팅되면 위 effect 가 검색을 돌리므로 여기선 값만 심는다.
  //   ★ useSearchParams 를 안 쓴다 — Next 14 에서 Suspense 경계가 없으면 빌드가 CSR 로 떨어진다.
  // ★ 통합 진입(/dashboard/exam/new) 에서 소스를 골라 들어온다 — `?source=school` 등.
  //   useSearchParams 대신 mount 때 한 번 읽는다 (아래 typeCode 와 같은 이유).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const s = new URLSearchParams(window.location.search).get('source');
    if (s && ['all', 'diagnostic', 'school', 'textbook', 'mock', 'weak', 'wrong'].includes(s)) {
      setActiveTab(s as SourceTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const q = new URLSearchParams(window.location.search);
    const code = q.get('typeCode');
    if (!code) return;
    setTypeName(q.get('typeName') || code);
    const diffs = (q.get('diff') || '')
      .split(',')
      .map((d) => parseInt(d, 10))
      .filter((d) => Number.isFinite(d) && d >= 1 && d <= 10);
    if (diffs.length) setSelectedDiffs(new Set(diffs));
    setTypeCode(code);   // 맨 마지막 — 이게 검색 트리거다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * 취약 보충 결과 → 담은 문제.
   * ★ 이 응답은 평평한 형태(typeCode/difficulty 가 최상위)라 ProblemRow 와 모양이 다르다.
   *   adaptSearchRow 를 거치지 않고 바로 변환한다.
   */
  const weakToPicked = (p: WeakProblemRow): PickedProblem => ({
    id: p.id,
    content_latex: p.content || '',
    typeCode: p.typeCode || '',
    difficulty: Number.isFinite(Number(p.difficulty)) ? Number(p.difficulty) : 0,
    sourceName: p.source || null,
    sourceYear: typeof p.year === 'number' ? p.year : null,
  });

  const wrongToPicked = (p: WrongSourceRow): PickedProblem => ({
    id: p.id,
    content_latex: p.content || '',
    typeCode: p.typeCode || '',
    difficulty: p.difficulty ?? 0,
    sourceName: p.source,
    sourceYear: p.year,
  });

  /** 지금 검색 결과 중 몇 개가 담겼나 — 「전부 담기」 버튼의 상태 */
  const pickedHere = useMemo(
    () => problems.filter((p) => pickedIds.has(p.id)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [problems, pickedIds],
  );

  const toPickedProblem = (p: ProblemRow): PickedProblem => {
    const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
    const diff = cls ? parseInt(String(cls.difficulty), 10) : 0;
    return {
      id: p.id,
      content_latex: p.content_latex || '',
      typeCode: cls?.type_code || '',
      difficulty: Number.isFinite(diff) ? diff : 0,
      sourceName: p.source_name,
      sourceYear: p.source_year,
    };
  };

  const togglePick = (p: ProblemRow) => {
    setPickedList((prev) => {
      if (prev.some((x) => x.id === p.id)) return prev.filter((x) => x.id !== p.id);
      return [...prev, toPickedProblem(p)];
    });
  };

  const toggleAll = (rows: ProblemRow[]) => {
    setPickedList((prev) => {
      const prevIds = new Set(prev.map((x) => x.id));
      const allIn = rows.length > 0 && rows.every((r) => prevIds.has(r.id));
      if (allIn) {
        const rowIds = new Set(rows.map((r) => r.id));
        return prev.filter((x) => !rowIds.has(x.id));
      }
      const toAdd = rows.filter((r) => !prevIds.has(r.id)).map(toPickedProblem);
      return [...prev, ...toAdd];
    });
  };

  /**
   * 학습지명 자동 제안 — 매쓰홀릭 04 실측 `(08.30 ~ 11.27) 공통수학1 (2022 개정) (26.08.30 02:17)`.
   * 우리 식: `(기간) 과정 · 단원 (시각)`. 기간이 없으면 기간 칸은 뺀다. 과정은 고른 유형 코드에서 읽는다.
   * 사소하지만 매번 손이 가던 자리다 — 지우고 새로 쓰는 건 자유다.
   */
  const suggestTitle = () => {
    const ms = /^MS(\d{2})/.exec(typeCode.split(',')[0] || '')?.[1];
    const course = ms ? CURRICULUM_OPTIONS.find((o) => o.code === ms)?.label ?? '' : '';
    const unit = typeName ? (typeName.split(' > ').pop() || '') : '';
    const mmdd = (ymd: string) => { const [, m, d] = ymd.split('-'); return `${m}.${d}`; };
    const period = periodStart && periodDue ? `(${mmdd(periodStart)} ~ ${mmdd(periodDue)}) ` : '';
    const now = new Date();
    const stamp = `${String(now.getFullYear()).slice(2)}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const body = [course, unit].filter(Boolean).join(' · ') || '시험지';
    return `${period}${body} (${stamp})`;
  };

  const openCompose = () => {
    if (!examTitle && (typeName || typeCode)) {
      setExamTitle(suggestTitle());
    }
    setComposeDone(null);
    setComposeOpen(true);
    // 반 목록은 모달을 열 때만 가져온다 (배포 안 할 때 비용 0)
    if (classOptions.length === 0) {
      fetch('/api/classes', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => setClassOptions(((d.classes || []) as Array<{ id: string; name: string }>).map((c) => ({ id: c.id, name: c.name }))))
        .catch(() => { /* 반 목록이 없어도 시험지는 만들 수 있다 */ });
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface-base text-content-primary">
      {/* Header */}
      <div className="flex-shrink-0 border-b border-white/[.08] bg-white/[.03] px-8 py-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[.08] bg-white/[.04]">
              <BookOpen className="h-5 w-5 text-content-tertiary" />
            </div>
            <div>
              <h1 className="text-xl font-bold">새 시험지 만들기 — 골라 담기</h1>
              <p className="mt-0.5 text-xs text-zinc-400">
                단원·유형·난이도로 문제은행을 검색하여 시험지에 편성
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard/exam/new"
              className="text-xs text-zinc-400 underline underline-offset-2 hover:text-content-primary"
            >
              ← 새 시험지 만들기
            </Link>
            <Link
              href="/dashboard/create"
              className="rounded-full border border-white/[.12] bg-white/[.04] px-3.5 py-1.5 text-xs font-semibold text-content-secondary hover:bg-white/[.08] hover:text-content-primary"
              title="유형과 문항 수·난이도 비율을 정하면 자동으로 뽑아 줍니다 (중복 출제 방지 포함)"
            >
              유형·난이도 비율로 자동 뽑기
            </Link>
            <div className="text-xs text-zinc-400">
              선택한 문항 <span className="font-bold text-content-primary tabular-nums">{pickedList.length}</span>개
            </div>
          </div>
        </div>

        {/* ★ 출처별 카테고리 탭 (매쓰플랫 식) */}
        <div className="flex items-stretch gap-1 mt-4 border-b border-zinc-800/60 -mb-px overflow-x-auto">
          {SOURCE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                disabled={!tab.available}
                className={`relative flex items-center gap-2 px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-all ${
                  isActive
                    ? 'text-content-primary'
                    : tab.available
                      ? 'text-zinc-400 hover:text-zinc-200'
                      : 'text-zinc-600 cursor-not-allowed'
                }`}
                title={tab.available ? tab.description : `${tab.description} (곧 출시)`}
              >
                <Icon size={15} className={isActive ? 'text-content-primary' : ''} />
                {tab.label}
                {!tab.available && (
                  <span className="text-[10px] px-1 py-0.5 rounded bg-zinc-800 text-zinc-500 font-normal">
                    곧 출시
                  </span>
                )}
                {isActive && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-white" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'diagnostic' ? (
        // ★ 진단평가 탭 — 시험지 list + 선택 → 문제 grid
        <div className="flex flex-1 overflow-hidden">
          {/* 좌측: 진단평가 시험지 목록 */}
          <aside className="w-[320px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/40 p-4">
            <div className="mb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-content-tertiary">진단평가 시험지</h3>
              <p className="mt-1 text-[10px] text-zinc-500">회차별</p>
            </div>
            {diagLoading ? (
              <div className="flex items-center gap-2 text-xs text-zinc-500 py-4">
                <Loader2 className="h-3 w-3 animate-spin" /> 시험지 목록 불러오는 중…
              </div>
            ) : diagError ? (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-300">
                {diagError}
              </div>
            ) : diagExams.length === 0 ? (
              <div className="text-xs text-zinc-500 py-4">
                진단평가 시험지가 없습니다. 자산화 시 BS·DD·PT·SC 패턴으로 자동 태깅됩니다.
              </div>
            ) : (
              <ul className="space-y-1.5">
                {diagExams.map((ex) => {
                  const isSelected = selectedDiagExamId === ex.id;
                  return (
                    <li key={ex.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedDiagExamId(ex.id)}
                        className={`w-full text-left rounded-lg border px-3 py-2 transition-all ${
                          isSelected
                            ? 'border-white/[.14] bg-white/[.08]'
                            : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-0.5">
                          {ex.diagnostic_category && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded border border-white/[.08] bg-white/[.04] text-content-secondary font-bold">
                              {ex.diagnostic_category}
                            </span>
                          )}
                          {ex.diagnostic_round != null && (
                            <span className="text-[10px] text-zinc-500">R{ex.diagnostic_round}</span>
                          )}
                          {ex.grade && (
                            <span className="text-[10px] text-zinc-500">· {ex.grade}</span>
                          )}
                        </div>
                        <div className="text-xs font-semibold text-content-primary truncate">{ex.title}</div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* 우측: 선택된 시험지의 문제 grid */}
          <main className="flex-1 overflow-y-auto p-6">
            {!selectedDiagExamId ? (
              <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                <ClipboardCheck className="mb-3 h-10 w-10 text-zinc-700" />
                <p className="text-sm">좌측에서 진단평가 시험지를 선택하세요.</p>
              </div>
            ) : diagProblemsLoading ? (
              <div className="flex items-center justify-center py-20 text-zinc-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 문제 불러오는 중…
              </div>
            ) : diagProblems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                <Layers className="mb-3 h-10 w-10 text-zinc-700" />
                <p className="text-sm">이 시험지에 문제가 없습니다.</p>
              </div>
            ) : (
              <>
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-xs text-zinc-400">
                    문제 <span className="font-bold text-content-primary tabular-nums">{diagProblems.length}</span>건
                    <span className="ml-2 text-zinc-500">— 골라서 새 시험지에 편성</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      toggleAll(diagProblems);
                    }}
                    className="text-xs text-content-secondary hover:text-content-primary underline"
                  >
                    전체 선택/해제
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {diagProblems.map((p) => {
                    const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
                    const diff = cls ? parseInt(String(cls.difficulty), 10) : 0;
                    const code = cls?.type_code || '';
                    const isPicked = pickedIds.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => togglePick(p)}
                        className={`text-left rounded-xl border p-4 transition-all ${
                          isPicked
                            ? 'border-white/[.14] bg-white/[.08]'
                            : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {diff > 0 && (
                              <span className="shrink-0 rounded border border-white/[.08] bg-white/[.04] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-content-secondary">
                                난이도 {diff}
                              </span>
                            )}
                            <code className="truncate text-[10px] text-zinc-500">{code}</code>
                          </div>
                          <div
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                              isPicked ? 'bg-white text-black' : 'border border-zinc-700'
                            }`}
                          >
                            {isPicked ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3 text-zinc-500" />}
                          </div>
                        </div>
                        <div className="line-clamp-3 text-xs text-zinc-300">
                          <MixedContentRenderer content={previewLatex(p.content_latex)} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </main>
        </div>
      ) : activeTab === 'school' ? (
        // ★ 학교기출 탭 — 매쓰플랫식 4-필터 풀세트 + 학교 그룹 → 시험지 → 문제 grid
        (() => {
          // ★ PR-3 매쓰플랫식 4-필터 적용
          //   각 필터는 빈값/전체면 통과. 선택된 학교들이 있으면 그 학교 exams 만.
          const filteredExams = filteredSchoolExams; // 필터 로직은 컴포넌트 상단 useMemo (풀 범위 effect 와 공유)
          const bySchool = new Map<string, SchoolExam[]>();
          for (const ex of filteredExams) {
            const key = ex.school || '(학교 미상)';
            if (!bySchool.has(key)) bySchool.set(key, []);
            bySchool.get(key)!.push(ex);
          }
          // 학교 레벨(초·중·고) 별 정렬 — 중·고 우선
          const sortedSchools = Array.from(bySchool.keys()).sort((a, b) => {
            const order: Record<string, number> = { '중': 0, '고': 1, '초': 2, '대': 3, '미분류': 4 };
            const la = classifySchoolLevel(a === '(학교 미상)' ? null : a);
            const lb = classifySchoolLevel(b === '(학교 미상)' ? null : b);
            if (order[la] !== order[lb]) return order[la] - order[lb];
            return a.localeCompare(b, 'ko');
          });
          const pickedList = sortedSchools.filter((sch) => pickedSchools.has(sch));
          const examsForSelected = !selectedSchool ? [] : selectedSchool === ALL_SCHOOLS ? filteredExams
            : selectedSchool === MULTI_SCHOOLS ? filteredExams.filter((ex) => pickedSchools.has(ex.school || '(학교 미상)'))
            : bySchool.get(selectedSchool) || [];
          const schoolLabel = selectedSchool === ALL_SCHOOLS ? `전체 학교 ${sortedSchools.length}개교`
            : selectedSchool === MULTI_SCHOOLS ? (pickedList.length <= 2 ? pickedList.join('·') : `${pickedList[0]} 외 ${pickedList.length - 1}개교`)
            : selectedSchool;
          const resetSchoolNarrowing = () => { setSelectedSchoolExamIds(new Set()); setSchoolUnitFilters(new Set()); setSchoolTypeFilters(new Set()); };
          // 카드 배지 — M=중간·F=기말 (대표: "m 은 중간 f 기말이다"). exam_round 가 비면 제목 규격에서
          const roundOf = (ex: SchoolExam) => ex.exam_round || ({ M: '중간', F: '기말' } as Record<string, string>)[(ex.title.match(/^\d\d-\d-\d-([MF])\b/) || [])[1] || ''] || '';
          // ★ PR-3 4-필터 옵션
          const GRADE_SEM_OPTIONS = ['', '중1-1', '중1-2', '중2-1', '중2-2', '중3-1', '중3-2', '고1', '고2', '고3'];
          const EXAM_ROUND_OPTIONS = ['', '중간', '기말', '단원집', '수행평가'];
          const chapterOptions = Array.from(new Set(schoolExams.map((e) => e.chapter).filter((c): c is string => !!c))).sort();
          // ★ 풀을 단원(중단원)·유형으로 거르기 — 칩에 문항 수를 붙여 "이 학교 기출이 어느 단원에 몇 개" 가 바로 보이게
          const codeOf = (p: ProblemRow) => {
            const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
            return cls?.type_code || '';
          };
          const unitOf = (code: string) => code.split('-').slice(0, 3).join('-');          // MS03-06-01 (중단원)
          const nameOf = (code: string) => schoolTypeNames.get(code) || code;
          const unitCounts = new Map<string, number>();
          let unclassified = 0;
          for (const p of schoolProblems) {
            const c = codeOf(p);
            if (!c) { unclassified++; continue; }
            const u = unitOf(c); unitCounts.set(u, (unitCounts.get(u) || 0) + 1);
          }
          // ★ 과목(학년·학기) → 대단원 → 중단원 트리. 전체 연도·전체 학기 풀은 중단원이 수십 개라 평면 칩으로는 어느 학기 것인지 알 수 없다.
          type UnitNode = { code: string; count: number; children: UnitNode[] };
          const subjectNodes: UnitNode[] = [];
          {
            const bySubject = new Map<string, Map<string, Map<string, number>>>();
            for (const [u, n] of unitCounts) {
              const seg = u.split('-');
              const subj = seg[0]; const chap = seg.slice(0, 2).join('-');
              if (!bySubject.has(subj)) bySubject.set(subj, new Map());
              const chapters = bySubject.get(subj)!;
              if (!chapters.has(chap)) chapters.set(chap, new Map());
              chapters.get(chap)!.set(u, n);
            }
            for (const [subj, chapters] of Array.from(bySubject.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
              const chapNodes: UnitNode[] = [];
              for (const [chap, units] of Array.from(chapters.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
                const unitNodes = Array.from(units.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([code, count]) => ({ code, count, children: [] as UnitNode[] }));
                chapNodes.push({ code: chap, count: unitNodes.reduce((s, x) => s + x.count, 0), children: unitNodes });
              }
              subjectNodes.push({ code: subj, count: chapNodes.reduce((s, x) => s + x.count, 0), children: chapNodes });
            }
          }
          const leavesOf = (n: UnitNode): string[] => n.children.length ? n.children.flatMap(leavesOf) : [n.code];
          const selState = (n: UnitNode): 'all' | 'some' | 'none' => {
            const leaves = leavesOf(n); const k = leaves.filter((c) => schoolUnitFilters.has(c)).length;
            return k === 0 ? 'none' : k === leaves.length ? 'all' : 'some';
          };
          const toggleNode = (n: UnitNode) => {
            const leaves = leavesOf(n); const all = selState(n) === 'all';
            setSchoolUnitFilters((s) => { const next = new Set(s); for (const c of leaves) { if (all) next.delete(c); else next.add(c); } return next; });
            setSchoolTypeFilters(new Set());
          };
          // 기본 펼침 = 과목이 하나뿐일 때 그 과목. schoolTreeOpen 은 기본값을 뒤집은 기록(XOR)이라 자동 펼침도 닫을 수 있다.
          const isOpen = (code: string) => (subjectNodes.length === 1 && code === subjectNodes[0].code) !== schoolTreeOpen.has(code);
          const toggleOpen = (code: string) => setSchoolTreeOpen((s) => { const next = new Set(s); if (next.has(code)) next.delete(code); else next.add(code); return next; });
          const inUnit = schoolUnitFilters.size ? schoolProblems.filter((p) => schoolUnitFilters.has(unitOf(codeOf(p)))) : schoolProblems;
          // 선택한 중단원(들) 안의 소단원(4세그먼트) 칩
          const typeCounts = new Map<string, number>();
          if (schoolUnitFilters.size) for (const p of inUnit) { const c = codeOf(p); const t = c.split('-').slice(0, 4).join('-'); typeCounts.set(t, (typeCounts.get(t) || 0) + 1); }
          const typeChips = Array.from(typeCounts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
          const visibleSchoolProblems = schoolTypeFilters.size ? inUnit.filter((p) => { const c = codeOf(p); return Array.from(schoolTypeFilters).some((t) => c.startsWith(t)); }) : inUnit;
          const toggleIn = (set: Set<string>, v: string) => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
          const scopeCount = schoolScopeExamIds.length;
          return (
            <div className="flex flex-1 flex-col overflow-hidden">
              {/* ★ 상단: 매쓰플랫식 4-필터 바 */}
              <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800/50 bg-zinc-950/60 px-4 py-2.5 text-xs">
                <span className="font-semibold text-content-tertiary">학교별 기출 필터</span>
                <select
                  value={filterSchoolLevel}
                  onChange={(e) => setFilterSchoolLevel(e.target.value as '전체' | '초' | '중' | '고')}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-content-primary focus:border-white/25 focus:outline-none"
                >
                  <option value="전체">학교급 전체</option>
                  <option value="중">중학교</option>
                  <option value="고">고등학교</option>
                  <option value="초">초등학교</option>
                </select>
                <select
                  value={filterGradeSemester}
                  onChange={(e) => setFilterGradeSemester(e.target.value)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-content-primary focus:border-white/25 focus:outline-none"
                >
                  {GRADE_SEM_OPTIONS.map((g) => (
                    <option key={g || 'all'} value={g}>{g || '학년·학기 전체'}</option>
                  ))}
                </select>
                {/* ★ 과정 — 고르면 학교를 안 눌러도 전체 학교가 풀이 된다(학교기출 → 과정 → 단원) */}
                {(courseOptions.length > 0 || filterCourse) && (
                  <select
                    value={filterCourse}
                    onChange={(e) => {
                      setFilterCourse(e.target.value);
                      resetSchoolNarrowing();
                      if (e.target.value && !selectedSchool) setSelectedSchool(ALL_SCHOOLS);
                    }}
                    title="시험지 과목 기준 — 옛 수학2 시험지는 미적분1, 수학1 은 대수로 묶입니다"
                    className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-content-primary focus:border-white/25 focus:outline-none"
                  >
                    <option value="">과정 전체</option>
                    {filterCourse && !courseOptions.some(([c]) => c === filterCourse) && <option value={filterCourse}>{filterCourse} 0</option>}
                    {courseOptions.map(([c, n]) => (
                      <option key={c} value={c}>{c} {n}</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setRegionPickerOpen(true)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-content-primary hover:border-white/25 transition flex items-center gap-1.5"
                >
                  <School className="h-3 w-3" />
                  {selectedSchoolNames.size > 0
                    ? `학교 ${selectedSchoolNames.size}개 선택`
                    : '지역·학교 선택'}
                </button>
                <select
                  value={filterExamRound}
                  onChange={(e) => setFilterExamRound(e.target.value)}
                  className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-content-primary focus:border-white/25 focus:outline-none"
                >
                  {EXAM_ROUND_OPTIONS.map((r) => (
                    <option key={r || 'all'} value={r}>{r || '회차 전체'}</option>
                  ))}
                </select>
                {chapterOptions.length > 0 && (
                  <select
                    value={filterChapter}
                    onChange={(e) => setFilterChapter(e.target.value)}
                    className="rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-content-primary focus:border-white/25 focus:outline-none"
                  >
                    <option value="">단원 전체</option>
                    {chapterOptions.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                )}
                {(filterSchoolLevel !== '전체' || filterGradeSemester || filterExamRound || filterChapter || filterCourse || selectedSchoolNames.size > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterSchoolLevel('전체');
                      setFilterGradeSemester('');
                      setFilterExamRound('');
                      setFilterChapter('');
                      setFilterCourse('');
                      setSelectedSchoolNames(new Set());
                    }}
                    className="ml-auto text-zinc-400 hover:text-rose-300 underline"
                  >
                    초기화
                  </button>
                )}
                <div className="ml-auto text-[10px] text-zinc-500">
                  매칭 시험지 <span className="text-content-primary font-bold tabular-nums">{filteredExams.length}</span>건
                </div>
              </div>

              {/* 지역·학교 팝업 */}
              {regionPickerOpen && schoolFilterOptions && (
                <RegionPicker
                  regionTree={schoolFilterOptions.regionTree}
                  otherSchools={schoolFilterOptions.otherSchools}
                  selected={selectedSchoolNames}
                  onChange={setSelectedSchoolNames}
                  onClose={() => setRegionPickerOpen(false)}
                />
              )}

              <div className="flex flex-1 overflow-hidden">
              {/* 좌측: 학교 list + 검색 */}
              <aside className="w-[260px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/40 p-4">
                <div className="mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-content-tertiary">학교</h3>
                  <p className="mt-1 text-[10px] text-zinc-500">자산화 대부분이 학교기출</p>
                </div>
                <div className="relative mb-3">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={schoolQuery}
                    onChange={(e) => setSchoolQuery(e.target.value)}
                    placeholder="학교명·시험지 검색"
                    className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1 pl-7 pr-2 text-xs text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                </div>
                {schoolLoading ? (
                  <div className="flex items-center gap-2 text-xs text-zinc-500 py-4">
                    <Loader2 className="h-3 w-3 animate-spin" /> 학교 목록 불러오는 중…
                  </div>
                ) : schoolError ? (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-300">
                    {schoolError}
                  </div>
                ) : sortedSchools.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4">검색 결과가 없습니다.</div>
                ) : (
                  <ul className="space-y-1">
                    {/* ★ 전체 학교 — 필터(학교급·학년학기·회차·지역)를 통과한 모든 학교의 시험지가 한 풀 (대표 「학교도 전체 선택 가능하게」) */}
                    <li>
                      <button
                        type="button"
                        onClick={() => { setSelectedSchool(ALL_SCHOOLS); setPickedSchools(new Set()); resetSchoolNarrowing(); }}
                        className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                          selectedSchool === ALL_SCHOOLS ? 'bg-white/[.08] text-content-primary' : 'text-zinc-300 hover:bg-white/5'
                        }`}
                      >
                        <span className="font-semibold">전체 학교</span>
                        <span className="text-[10px] text-zinc-500 flex-shrink-0">{sortedSchools.length}개교 · {filteredExams.length}장</span>
                      </button>
                    </li>
                    {sortedSchools.map((sch) => {
                      const count = bySchool.get(sch)!.length;
                      const level = classifySchoolLevel(sch === '(학교 미상)' ? null : sch);
                      const isPicked = pickedSchools.has(sch);
                      const isSelected = selectedSchool === sch || (selectedSchool === MULTI_SCHOOLS && isPicked);
                      return (
                        <li key={sch} className="flex items-center gap-1">
                          {/* 체크 = 여러 학교를 한 풀로. 이름을 누르면 그 학교 하나만. */}
                          <button
                            type="button"
                            title={isPicked ? '이 학교 빼기' : '이 학교도 함께 (여러 학교 선택)'}
                            aria-pressed={isPicked}
                            onClick={() => {
                              const next = new Set(pickedSchools);
                              // 한 학교만 보던 중이면 그 학교도 함께 담는다
                              if (selectedSchool && selectedSchool !== ALL_SCHOOLS && selectedSchool !== MULTI_SCHOOLS) next.add(selectedSchool);
                              if (next.has(sch)) next.delete(sch); else next.add(sch);
                              setPickedSchools(next);
                              setSelectedSchool(next.size > 0 ? MULTI_SCHOOLS : null);
                              resetSchoolNarrowing();
                            }}
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] leading-none ${isPicked ? 'border-white/[.35] bg-white/[.12] text-content-primary' : 'border-zinc-600 text-transparent hover:border-zinc-400'}`}
                          >
                            ✓
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSchool(sch);
                              setPickedSchools(new Set());
                              resetSchoolNarrowing(); // 학교 바꾸면 전체 연도부터
                            }}
                            className={`min-w-0 flex-1 flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isSelected
                                ? 'bg-white/[.08] text-content-primary'
                                : 'text-zinc-300 hover:bg-white/5'
                            }`}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              {level !== '미분류' && (
                                <span className="text-[10px] px-1 py-0.5 rounded bg-zinc-800 text-zinc-400 font-bold">
                                  {level}
                                </span>
                              )}
                              <span className="truncate">{sch}</span>
                            </span>
                            <span className="text-[10px] text-zinc-500 flex-shrink-0">{count}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>

              {/* 중간: 선택된 학교의 시험지 list */}
              <section className="w-[280px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/20 p-4">
                {!selectedSchool ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">학교를 선택하세요</div>
                ) : (
                  <>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-content-secondary">{schoolLabel} 시험지 <span className="text-zinc-500 font-normal">{examsForSelected.length}장</span></h4>
                      <button
                        type="button"
                        onClick={() => setSelectedSchoolExamIds(new Set())}
                        className={`rounded-full border px-2 py-0.5 text-[10px] ${selectedSchoolExamIds.size === 0 ? 'border-white/[.2] bg-white/[.1] text-content-primary' : 'border-zinc-700 text-zinc-400 hover:text-content-primary'}`}
                      >
                        전체 연도
                      </button>
                    </div>
                    {/* ★ 원본 묶음 출력 (2026-11-14 대표 「묶음 출력도 옵션으로」) — 문항을 한 권으로 합치지 않고
                        고른 시험지를 원본 그대로 한 번에 인쇄. 반 허브의 일괄 인쇄 화면(ExamPaperView)을 그대로 쓴다. */}
                    {(() => {
                      const n = schoolScopeExamIds.length;
                      const over = n > BUNDLE_PRINT_MAX;
                      return (
                        <button
                          type="button"
                          disabled={n === 0 || over}
                          title={over ? `한 번에 ${BUNDLE_PRINT_MAX}장까지 — 과정·회차·학교나 시험지 체크로 줄여 주세요` : '고른 시험지를 원본 그대로 한 번에 인쇄 (새 탭)'}
                          onClick={() => {
                            const qs = new URLSearchParams({ exams: schoolScopeExamIds.join(','), title: `${schoolLabel}${filterCourse ? ` ${filterCourse}` : ''} 원본`, back: '/dashboard/exam-create' });
                            window.open(`/dashboard/class/_/print?${qs.toString()}`, '_blank', 'noopener');
                          }}
                          className="mb-2 w-full rounded-md border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-zinc-500 hover:text-content-primary disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          원본 묶음 출력 {n}장{over ? ` (최대 ${BUNDLE_PRINT_MAX}장)` : ''}
                        </button>
                      );
                    })()}
                    {/* ★ 중간/기말 토글 (대표 「중간 기말도 선택가능하게」) — 상단 회차 필터와 같은 값을 쓴다 */}
                    <div className="mb-2 flex items-center gap-1 rounded-lg border border-zinc-800 p-0.5 w-fit">
                      {([['', '전체'], ['중간', '중간'], ['기말', '기말']] as Array<[string, string]>).map(([v, label]) => (
                        <button
                          key={v || 'all'}
                          type="button"
                          onClick={() => { setFilterExamRound(v); setSelectedSchoolExamIds(new Set()); }}
                          className={`rounded-md px-2 py-0.5 text-[10px] transition-colors ${
                            filterExamRound === v ? 'bg-white text-black font-semibold' : 'text-zinc-400 hover:text-content-primary'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="mb-2 text-[10px] text-zinc-500">아무 것도 안 고르면 전체 연도가 풀입니다. 카드를 누르면 그 시험지만(여러 장 가능), 다시 누르면 뺍니다.</p>
                    <ul className="space-y-1.5">
                      {examsForSelected.map((ex) => {
                        // ★ 전체 연도 상태에선 카드를 하이라이트하지 않는다 — 전부 켜져 보여 "맨 위를 누르면 다 눌린다"로 읽혔다 (대표)
                        const isSelected = selectedSchoolExamIds.has(ex.id);
                        const round = roundOf(ex);
                        return (
                          <li key={ex.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedSchoolExamIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(ex.id)) next.delete(ex.id); else next.add(ex.id);
                                return next;                                                 // 전부 해제되면 size 0 = 전체 연도
                              })}
                              className={`w-full text-left rounded-lg border px-3 py-2 transition-all ${
                                isSelected
                                  ? 'border-white/[.14] bg-white/[.08]'
                                  : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 mb-0.5">
                                {ex.grade && (
                                  <span className="text-[10px] px-1 py-0.5 rounded border border-white/[.08] bg-white/[.04] text-content-secondary">
                                    {ex.grade}
                                  </span>
                                )}
                                {round && (
                                  <span className={`text-[10px] px-1 py-0.5 rounded border ${round === '중간' ? 'border-sky-400/30 text-sky-300' : round === '기말' ? 'border-amber-400/30 text-amber-300' : 'border-white/[.08] text-content-secondary'}`}>
                                    {round}
                                  </span>
                                )}
                                {ex.exam_year && <span className="text-[10px] text-zinc-500">{ex.exam_year}년{ex.semester ? ` ${ex.semester}학기` : ''}</span>}
                                {(selectedSchool === ALL_SCHOOLS || selectedSchool === MULTI_SCHOOLS) && <span className="ml-auto text-[10px] text-zinc-500 truncate">{ex.school}</span>}
                              </div>
                              <div className="text-xs font-semibold text-content-primary truncate">{ex.title}</div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </section>

              {/* 우측: 시험지 문제 grid */}
              <main className="flex-1 overflow-y-auto p-6">
                {!selectedSchool ? (
                  <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                    <School className="mb-3 h-10 w-10 text-zinc-700" />
                    <p className="text-sm">좌측에서 학교를 먼저 선택하세요.</p>
                  </div>
                ) : schoolProblemsLoading ? (
                  <div className="flex items-center justify-center py-20 text-zinc-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {scopeCount}장의 문제 불러오는 중…
                  </div>
                ) : schoolProblems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                    <Layers className="mb-3 h-10 w-10 text-zinc-700" />
                    <p className="text-sm">선택한 범위에 문제가 없습니다.</p>
                  </div>
                ) : (
                  <>
                    {/* ★ 단원 트리 — 과목(학년·학기) → 대단원 → 중단원. 접힌 채로 시작하고, 고른 중단원만 위 칩으로 모아 보인다. */}
                    <div className="mb-2 rounded-lg border border-zinc-800/70 bg-zinc-950/40">
                      <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-800/60 px-3 py-2">
                        <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-content-tertiary">단원</span>
                        {schoolUnitFilters.size === 0 ? (
                          <span className="text-[11px] text-zinc-500">전체 <span className="tabular-nums text-zinc-400">{schoolProblems.length}</span>문항 — 아래에서 학기·단원을 골라 좁힙니다</span>
                        ) : (
                          <>
                            {Array.from(schoolUnitFilters).sort().map((u) => (
                              <button key={u} type="button" onClick={() => { setSchoolUnitFilters((s) => toggleIn(s, u)); setSchoolTypeFilters(new Set()); }}
                                title={`${nameOf(u.split('-')[0])} › ${nameOf(u.split('-').slice(0, 2).join('-'))} — 눌러서 해제`}
                                className="rounded-full border border-white/[.2] bg-white/[.1] px-2.5 py-1 text-[11px] text-content-primary hover:bg-white/[.15]">
                                {nameOf(u)} <span className="tabular-nums text-zinc-400">{unitCounts.get(u) || 0}</span> <span className="text-zinc-500">×</span>
                              </button>
                            ))}
                            <button type="button" onClick={() => { setSchoolUnitFilters(new Set()); setSchoolTypeFilters(new Set()); }}
                              className="ml-1 text-[11px] text-zinc-400 underline hover:text-content-primary">모두 해제</button>
                          </>
                        )}
                        {unclassified > 0 && (
                          <span className="ml-auto rounded-full border border-dashed border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-500" title="유형 분류가 아직 없는 문항 — 전체에만 포함">
                            미분류 <span className="tabular-nums">{unclassified}</span>
                          </span>
                        )}
                      </div>
                      <div className="max-h-72 overflow-y-auto px-2 py-1.5 text-[12px]">
                        {subjectNodes.map((subj) => {
                          const sOpen = isOpen(subj.code); const sSel = selState(subj);
                          return (
                            <div key={subj.code} className="py-0.5">
                              <div className="flex items-center gap-1.5 rounded px-1 py-1 hover:bg-white/[.04]">
                                <button type="button" onClick={() => toggleNode(subj)} title="이 학기 전체 선택/해제"
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] leading-none ${sSel === 'none' ? 'border-zinc-600 text-transparent' : 'border-white/[.35] bg-white/[.12] text-content-primary'}`}>
                                  {sSel === 'all' ? '✓' : sSel === 'some' ? '■' : ''}
                                </button>
                                <button type="button" onClick={() => toggleOpen(subj.code)} className="flex flex-1 items-center gap-1.5 text-left">
                                  <span className="w-3 text-zinc-500">{sOpen ? '▾' : '▸'}</span>
                                  <span className="font-semibold text-content-primary">{nameOf(subj.code)}</span>
                                  <span className="tabular-nums text-zinc-500">{subj.count}</span>
                                  <span className="text-[10px] text-zinc-600">대단원 {subj.children.length}</span>
                                </button>
                              </div>
                              {sOpen && subj.children.map((chap) => {
                                const cOpen = isOpen(chap.code); const cSel = selState(chap);
                                return (
                                  <div key={chap.code} className="ml-5">
                                    <div className="flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-white/[.04]">
                                      <button type="button" onClick={() => toggleNode(chap)} title="이 대단원 전체 선택/해제"
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] leading-none ${cSel === 'none' ? 'border-zinc-600 text-transparent' : 'border-white/[.35] bg-white/[.12] text-content-primary'}`}>
                                        {cSel === 'all' ? '✓' : cSel === 'some' ? '■' : ''}
                                      </button>
                                      <button type="button" onClick={() => toggleOpen(chap.code)} className="flex flex-1 items-center gap-1.5 text-left">
                                        <span className="w-3 text-zinc-500">{cOpen ? '▾' : '▸'}</span>
                                        <span className="text-zinc-200">{nameOf(chap.code)}</span>
                                        <span className="tabular-nums text-zinc-500">{chap.count}</span>
                                      </button>
                                    </div>
                                    {cOpen && (
                                      <div className="ml-5 flex flex-wrap gap-1 py-1 pl-1">
                                        {chap.children.map((u) => (
                                          <button key={u.code} type="button" onClick={() => toggleNode(u)} title={u.code}
                                            className={`rounded-full border px-2 py-0.5 text-[11px] ${schoolUnitFilters.has(u.code) ? 'border-white/[.2] bg-white/[.1] text-content-primary' : 'border-zinc-700 text-zinc-300 hover:text-content-primary'}`}>
                                            {schoolUnitFilters.has(u.code) ? '✓ ' : ''}{nameOf(u.code)} <span className="tabular-nums text-zinc-500">{u.count}</span>
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    {schoolUnitFilters.size > 0 && typeChips.length > 1 && (
                      <div className="mb-3 rounded-lg border border-zinc-800/70 bg-zinc-950/40 px-3 py-2">
                        <div className="mb-1 flex items-center gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-content-tertiary">유형</span>
                          <button type="button" onClick={() => setSchoolTypeFilters(new Set())}
                            className={`rounded-full border px-2 py-0.5 text-[10px] ${schoolTypeFilters.size === 0 ? 'border-white/[.2] bg-white/[.1] text-content-primary' : 'border-zinc-700 text-zinc-400 hover:text-content-primary'}`}>
                            전체 <span className="tabular-nums text-zinc-500">{inUnit.length}</span>
                          </button>
                        </div>
                        {/* 고른 중단원마다 한 줄 — 어느 단원의 유형인지 보이게 */}
                        {Array.from(schoolUnitFilters).sort().map((u) => {
                          const own = typeChips.filter(([t]) => t.startsWith(`${u}-`) || t === u);
                          if (own.length === 0) return null;
                          return (
                            <div key={u} className="flex flex-wrap items-center gap-1 py-0.5">
                              <span className="mr-1 text-[10px] text-zinc-500">{nameOf(u)}</span>
                              {own.map(([t, n]) => (
                                <button key={t} type="button" onClick={() => setSchoolTypeFilters((s) => toggleIn(s, t))} title={`${t} — 여러 유형 선택 가능`}
                                  className={`rounded-full border px-2 py-0.5 text-[10px] ${schoolTypeFilters.has(t) ? 'border-white/[.2] bg-white/[.1] text-content-primary' : 'border-zinc-700 text-zinc-300 hover:text-content-primary'}`}>
                                  {schoolTypeFilters.has(t) ? '✓ ' : ''}{nameOf(t)} <span className="tabular-nums text-zinc-500">{n}</span>
                                </button>
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="mb-3 flex items-center justify-between">
                      <div className="text-xs text-zinc-400">
                        문제 <span className="font-bold text-content-primary tabular-nums">{visibleSchoolProblems.length}</span>건
                        <span className="ml-2 text-zinc-500">
                          — {schoolLabel} 시험지 {scopeCount}장
                          {schoolUnitFilters.size > 0 ? ` · 단원 ${schoolUnitFilters.size}개` : ''}{schoolTypeFilters.size > 0 ? ` · 유형 ${schoolTypeFilters.size}개` : ''} · 골라서 새 시험지에 편성
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          toggleAll(visibleSchoolProblems);
                        }}
                        className="text-xs text-content-secondary hover:text-content-primary underline"
                      >
                        전체 선택/해제 ({visibleSchoolProblems.length})
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {visibleSchoolProblems.slice(0, schoolRenderLimit).map((p) => {
                        const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
                        const diff = cls ? parseInt(String(cls.difficulty), 10) : 0;
                        const code = cls?.type_code || '';
                        const isPicked = pickedIds.has(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePick(p)}
                            className={`text-left rounded-xl border p-4 transition-all ${
                              isPicked
                                ? 'border-white/[.14] bg-white/[.08]'
                                : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                            }`}
                          >
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {diff > 0 && (
                                  <span className="shrink-0 rounded border border-white/[.08] bg-white/[.04] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-content-secondary">
                                    난이도 {diff}
                                  </span>
                                )}
                                <code className="truncate text-[10px] text-zinc-500">{code}</code>
                              </div>
                              <div
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                                  isPicked ? 'bg-white text-black' : 'border border-zinc-700'
                                }`}
                              >
                                {isPicked ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3 text-zinc-500" />}
                              </div>
                            </div>
                            <div className="line-clamp-3 text-xs text-zinc-300">
                              <MixedContentRenderer content={previewLatex(p.content_latex)} />
                            </div>
                          </button>
                        );
                      })}
                      {visibleSchoolProblems.length > schoolRenderLimit && (
                        <LoadMoreSentinel
                          key={`more-${schoolRenderLimit}`}
                          onVisible={() => setSchoolRenderLimit((n) => n + SCHOOL_RENDER_STEP)}
                          label={`${Math.min(schoolRenderLimit, visibleSchoolProblems.length)} / ${visibleSchoolProblems.length} 표시 — 내리면 더 불러옵니다`}
                        />
                      )}
                    </div>
                  </>
                )}
              </main>
              </div>{/* end inner 3-pane row (PR-3 학교기출 4-필터 보강) */}
            </div>
          );
        })()
      ) : activeTab === 'textbook' ? (
        // ★ 시중교재 탭 — 교재(book_groups) → 시험지 → 문제
        (() => {
          // 교재명 검색 필터
          const filteredGroups = bookGroups.filter((bg) => {
            if (!textbookQuery.trim()) return true;
            const q = textbookQuery.trim().toLowerCase();
            return (bg.name || '').toLowerCase().includes(q) || (bg.publisher || '').toLowerCase().includes(q);
          });
          const examsForSelected = selectedBookGroupId
            ? textbookExams.filter((ex) => ex.book_group_id === selectedBookGroupId)
            : [];
          // 교재별 시험지 수 카운트
          const countByGroup = new Map<string, number>();
          for (const ex of textbookExams) {
            if (ex.book_group_id) {
              countByGroup.set(ex.book_group_id, (countByGroup.get(ex.book_group_id) || 0) + 1);
            }
          }
          return (
            <div className="flex flex-1 overflow-hidden">
              {/* 좌측: 교재 list + 검색 */}
              <aside className="w-[260px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/40 p-4">
                <div className="mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-content-tertiary">교재</h3>
                  <p className="mt-1 text-[10px] text-zinc-500">출판사·교재명별 자료</p>
                </div>
                <div className="relative mb-3">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={textbookQuery}
                    onChange={(e) => setTextbookQuery(e.target.value)}
                    placeholder="교재·출판사 검색"
                    className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1 pl-7 pr-2 text-xs text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                </div>
                {textbookLoading ? (
                  <div className="flex items-center gap-2 text-xs text-zinc-500 py-4">
                    <Loader2 className="h-3 w-3 animate-spin" /> 교재 목록 불러오는 중…
                  </div>
                ) : textbookError ? (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-300">
                    {textbookError}
                  </div>
                ) : filteredGroups.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4">
                    {bookGroups.length === 0
                      ? '등록된 교재가 없습니다. 자산화 시 book_group 으로 묶으면 표시됩니다.'
                      : '검색 결과가 없습니다.'}
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {filteredGroups.map((bg) => {
                      const count = countByGroup.get(bg.id) || 0;
                      const isSelected = selectedBookGroupId === bg.id;
                      return (
                        <li key={bg.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedBookGroupId(bg.id);
                              setSelectedTextbookExamId(null);
                            }}
                            disabled={count === 0}
                            className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isSelected
                                ? 'bg-white/[.08] text-content-primary'
                                : count > 0
                                  ? 'text-zinc-300 hover:bg-white/5'
                                  : 'text-zinc-600 cursor-not-allowed'
                            }`}
                          >
                            <span className="flex flex-col min-w-0">
                              <span className="truncate font-semibold">{bg.name}</span>
                              {bg.publisher && (
                                <span className="text-[10px] text-zinc-500 truncate">{bg.publisher}</span>
                              )}
                            </span>
                            <span className="text-[10px] text-zinc-500 flex-shrink-0">{count}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>

              {/* 중간: 교재의 시험지 list */}
              <section className="w-[280px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/20 p-4">
                {!selectedBookGroupId ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">교재를 선택하세요</div>
                ) : examsForSelected.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">이 교재에 시험지가 없습니다.</div>
                ) : (
                  <>
                    <h4 className="mb-2 text-xs font-bold text-content-secondary">
                      {bookGroups.find((g) => g.id === selectedBookGroupId)?.name} 시험지
                    </h4>
                    <ul className="space-y-1.5">
                      {examsForSelected.map((ex) => {
                        const isSelected = selectedTextbookExamId === ex.id;
                        return (
                          <li key={ex.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedTextbookExamId(ex.id)}
                              className={`w-full text-left rounded-lg border px-3 py-2 transition-all ${
                                isSelected
                                  ? 'border-white/[.14] bg-white/[.08]'
                                  : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 mb-0.5">
                                {ex.grade && (
                                  <span className="text-[10px] px-1 py-0.5 rounded border border-white/[.08] bg-white/[.04] text-content-secondary">
                                    {ex.grade}
                                  </span>
                                )}
                                {ex.subject && (
                                  <span className="text-[10px] text-zinc-500">{ex.subject}</span>
                                )}
                              </div>
                              <div className="text-xs font-semibold text-content-primary truncate">{ex.title}</div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </section>

              {/* 우측: 시험지 문제 grid */}
              <main className="flex-1 overflow-y-auto p-6">
                {!selectedTextbookExamId ? (
                  <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                    <Library className="mb-3 h-10 w-10 text-zinc-700" />
                    <p className="text-sm">
                      {selectedBookGroupId
                        ? '중간 패널에서 시험지를 선택하세요.'
                        : '좌측에서 교재를 먼저 선택하세요.'}
                    </p>
                  </div>
                ) : textbookProblemsLoading ? (
                  <div className="flex items-center justify-center py-20 text-zinc-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 문제 불러오는 중…
                  </div>
                ) : textbookProblems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                    <Layers className="mb-3 h-10 w-10 text-zinc-700" />
                    <p className="text-sm">이 시험지에 문제가 없습니다.</p>
                  </div>
                ) : (
                  <>
                    <div className="mb-3 flex items-center justify-between">
                      <div className="text-xs text-zinc-400">
                        문제 <span className="font-bold text-content-primary tabular-nums">{textbookProblems.length}</span>건
                        <span className="ml-2 text-zinc-500">— 골라서 새 시험지에 편성</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          toggleAll(textbookProblems);
                        }}
                        className="text-xs text-content-secondary hover:text-content-primary underline"
                      >
                        전체 선택/해제
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {textbookProblems.map((p) => {
                        const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
                        const diff = cls ? parseInt(String(cls.difficulty), 10) : 0;
                        const code = cls?.type_code || '';
                        const isPicked = pickedIds.has(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePick(p)}
                            className={`text-left rounded-xl border p-4 transition-all ${
                              isPicked
                                ? 'border-white/[.14] bg-white/[.08]'
                                : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                            }`}
                          >
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {diff > 0 && (
                                  <span className="shrink-0 rounded border border-white/[.08] bg-white/[.04] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-content-secondary">
                                    난이도 {diff}
                                  </span>
                                )}
                                <code className="truncate text-[10px] text-zinc-500">{code}</code>
                              </div>
                              <div
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                                  isPicked ? 'bg-white text-black' : 'border border-zinc-700'
                                }`}
                              >
                                {isPicked ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3 text-zinc-500" />}
                              </div>
                            </div>
                            <div className="line-clamp-3 text-xs text-zinc-300">
                              <MixedContentRenderer content={previewLatex(p.content_latex)} />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </main>
            </div>
          );
        })()
      ) : activeTab === 'mock' ? (
        // ★ 모의고사 탭 — 연도 → 시험지 → 문제
        (() => {
          // 검색 필터
          const filteredExams = mockExams.filter((ex) => {
            if (!mockQuery.trim()) return true;
            const q = mockQuery.trim().toLowerCase();
            return (ex.title || '').toLowerCase().includes(q);
          });
          // 연도별 그룹 (year null 은 '연도 미상')
          const byYear = new Map<string, MockExam[]>();
          for (const ex of filteredExams) {
            const key = ex.year != null ? String(ex.year) : '(연도 미상)';
            if (!byYear.has(key)) byYear.set(key, []);
            byYear.get(key)!.push(ex);
          }
          const sortedYears = Array.from(byYear.keys()).sort((a, b) => {
            // 연도 내림차순 (최신 우선), '(연도 미상)' 은 맨 뒤
            if (a === '(연도 미상)') return 1;
            if (b === '(연도 미상)') return -1;
            return b.localeCompare(a);
          });
          const selectedYearKey = selectedMockYear != null ? String(selectedMockYear) : null;
          const examsForYear = selectedYearKey ? byYear.get(selectedYearKey) || [] : [];
          return (
            <div className="flex flex-1 overflow-hidden">
              {/* 좌측: 연도 list + 검색 */}
              <aside className="w-[220px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/40 p-4">
                <div className="mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-content-tertiary">연도</h3>
                  <p className="mt-1 text-[10px] text-zinc-500">모의·수능·평가원·학평</p>
                </div>
                <div className="relative mb-3">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={mockQuery}
                    onChange={(e) => setMockQuery(e.target.value)}
                    placeholder="제목 검색"
                    className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1 pl-7 pr-2 text-xs text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                </div>
                {mockLoading ? (
                  <div className="flex items-center gap-2 text-xs text-zinc-500 py-4">
                    <Loader2 className="h-3 w-3 animate-spin" /> 시험지 불러오는 중…
                  </div>
                ) : mockError ? (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-300">
                    {mockError}
                  </div>
                ) : sortedYears.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4">
                    모의고사 시험지가 없습니다. exam_type 또는 제목에 &lsquo;모의고사·수능·평가원·학평&rsquo; 키워드가 있어야 분류됩니다.
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {sortedYears.map((yearKey) => {
                      const count = byYear.get(yearKey)!.length;
                      const isSelected = selectedYearKey === yearKey;
                      const isUnknown = yearKey === '(연도 미상)';
                      return (
                        <li key={yearKey}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMockYear(isUnknown ? -1 : parseInt(yearKey, 10));
                              setSelectedMockExamId(null);
                            }}
                            className={`w-full flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isSelected
                                ? 'bg-white/[.08] text-content-primary'
                                : 'text-zinc-300 hover:bg-white/5'
                            }`}
                          >
                            <span className="truncate font-semibold">
                              {isUnknown ? yearKey : `${yearKey}년`}
                            </span>
                            <span className="text-[10px] text-zinc-500 flex-shrink-0">{count}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>

              {/* 중간: 연도의 시험지 list */}
              <section className="w-[300px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/20 p-4">
                {selectedMockYear == null ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">연도를 선택하세요</div>
                ) : examsForYear.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">시험지가 없습니다.</div>
                ) : (
                  <>
                    <h4 className="mb-2 text-xs font-bold text-content-secondary">
                      {selectedMockYear === -1 ? '(연도 미상)' : `${selectedMockYear}년`} 시험지
                    </h4>
                    <ul className="space-y-1.5">
                      {examsForYear.map((ex) => {
                        const isSelected = selectedMockExamId === ex.id;
                        return (
                          <li key={ex.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedMockExamId(ex.id)}
                              className={`w-full text-left rounded-lg border px-3 py-2 transition-all ${
                                isSelected
                                  ? 'border-white/[.14] bg-white/[.08]'
                                  : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 mb-0.5">
                                {ex.exam_type && (
                                  <span className="text-[10px] px-1 py-0.5 rounded border border-white/[.08] bg-white/[.04] text-content-secondary">
                                    {ex.exam_type}
                                  </span>
                                )}
                                {ex.grade && (
                                  <span className="text-[10px] text-zinc-500">{ex.grade}</span>
                                )}
                              </div>
                              <div className="text-xs font-semibold text-content-primary truncate">{ex.title}</div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </section>

              {/* 우측: 시험지 문제 grid */}
              <main className="flex-1 overflow-y-auto p-6">
                {!selectedMockExamId ? (
                  <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                    <FileText className="mb-3 h-10 w-10 text-zinc-700" />
                    <p className="text-sm">
                      {selectedMockYear != null
                        ? '중간 패널에서 시험지를 선택하세요.'
                        : '좌측에서 연도를 먼저 선택하세요.'}
                    </p>
                  </div>
                ) : mockProblemsLoading ? (
                  <div className="flex items-center justify-center py-20 text-zinc-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 문제 불러오는 중…
                  </div>
                ) : mockProblems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
                    <Layers className="mb-3 h-10 w-10 text-zinc-700" />
                    <p className="text-sm">이 시험지에 문제가 없습니다.</p>
                  </div>
                ) : (
                  <>
                    <div className="mb-3 flex items-center justify-between">
                      <div className="text-xs text-zinc-400">
                        문제 <span className="font-bold text-content-primary tabular-nums">{mockProblems.length}</span>건
                        <span className="ml-2 text-zinc-500">— 골라서 새 시험지에 편성</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          toggleAll(mockProblems);
                        }}
                        className="text-xs text-content-secondary hover:text-content-primary underline"
                      >
                        전체 선택/해제
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      {mockProblems.map((p) => {
                        const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
                        const diff = cls ? parseInt(String(cls.difficulty), 10) : 0;
                        const code = cls?.type_code || '';
                        const isPicked = pickedIds.has(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePick(p)}
                            className={`text-left rounded-xl border p-4 transition-all ${
                              isPicked
                                ? 'border-white/[.14] bg-white/[.08]'
                                : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                            }`}
                          >
                            <div className="mb-2 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {diff > 0 && (
                                  <span className="shrink-0 rounded border border-white/[.08] bg-white/[.04] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-content-secondary">
                                    난이도 {diff}
                                  </span>
                                )}
                                <code className="truncate text-[10px] text-zinc-500">{code}</code>
                              </div>
                              <div
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                                  isPicked ? 'bg-white text-black' : 'border border-zinc-700'
                                }`}
                              >
                                {isPicked ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3 text-zinc-500" />}
                              </div>
                            </div>
                            <div className="line-clamp-3 text-xs text-zinc-300">
                              <MixedContentRenderer content={previewLatex(p.content_latex)} />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </main>
            </div>
          );
        })()
      ) : activeTab === 'weak' ? (
        // ★ 취약 보충 — 출처가 아니라 "학생의 약점"이 입력. 담아주고 교사가 뺀다.
        <WeakClinicPanel
          pickedIds={new Set(pickedList.map((p) => p.id))}
          onTogglePick={(p) => setPickedList((prev) =>
            prev.some((x) => x.id === p.id)
              ? prev.filter((x) => x.id !== p.id)
              : [...prev, weakToPicked(p)]
          )}
          onAddMany={(rows) => setPickedList((prev) => {
            const have = new Set(prev.map((x) => x.id));
            return [...prev, ...rows.filter((r) => !have.has(r.id)).map(weakToPicked)];
          })}
        />
      ) : activeTab === 'wrong' ? (
        // ★ 오답 소스 — 「틀린 그 문제」가 출발점 (설계서 S4). 담아주고 교사가 뺀다.
        <WrongSourcePanel
          pickedIds={new Set(pickedList.map((p) => p.id))}
          onTogglePick={(p) => setPickedList((prev) =>
            prev.some((x) => x.id === p.id)
              ? prev.filter((x) => x.id !== p.id)
              : [...prev, wrongToPicked(p)]
          )}
          onAddMany={(rows) => setPickedList((prev) => {
            const have = new Set(prev.map((x) => x.id));
            return [...prev, ...rows.filter((r) => !have.has(r.id)).map(wrongToPicked)];
          })}
        />
      ) : activeTab !== 'all' ? (
        // ★ 도달 불가 (모든 탭 활성화 완료) — 안전망 placeholder
        <div className="flex flex-1 items-center justify-center p-10">
          <div className="max-w-md text-center">
            {(() => {
              const tab = SOURCE_TABS.find((t) => t.id === activeTab)!;
              const Icon = tab.icon;
              return (
                <>
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-white/[.08] bg-white/[.04]">
                    <Icon size={28} className="text-content-tertiary" />
                  </div>
                  <h2 className="text-xl font-bold text-content-primary mb-2">{tab.label}</h2>
                  <p className="text-sm text-zinc-400 mb-4">{tab.description}</p>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-xs text-zinc-500">
                    <Sparkles size={14} className="inline mr-1 text-content-tertiary" />
                    준비 중입니다. 지금은 <button
                      type="button"
                      onClick={() => setActiveTab('all')}
                      className="text-content-secondary underline hover:text-content-primary"
                    >전체 문제</button> 탭에서 단원·유형으로 출제 가능.
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      ) : (
      <div className="flex flex-1 overflow-hidden">
        {/* 좌측 필터 */}
        <aside className="w-[320px] flex-shrink-0 overflow-y-auto border-r border-zinc-800/50 bg-zinc-950/40 p-5 space-y-4">
          {/* 단원 picker */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              단원 / 유형
            </label>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="w-full rounded-lg border border-white/[.08] bg-white/[.04] px-3 py-2 text-left text-sm text-content-secondary hover:bg-white/[.06]"
            >
              {typeCode ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs">{typeCode.split(',')[0]}</span>
                    {typeCode.includes(',') && (
                      <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-content-secondary tabular-nums">
                        +{typeCode.split(',').length - 1}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-zinc-400">{typeName}</div>
                </>
              ) : (
                <span className="text-zinc-500">트리에서 선택... (여러 단원 가능)</span>
              )}
            </button>
            {typeCode && (
              <button
                type="button"
                onClick={() => {
                  setTypeCode('');
                  setTypeName('');
                  setProblems([]);
                }}
                className="mt-1 text-[10px] text-zinc-500 hover:text-zinc-300"
              >
                선택 해제
              </button>
            )}
          </div>

          {/* 난이도 multi-select */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              난이도 (1~10, 다중 선택)
            </label>
            <div className="grid grid-cols-5 gap-1">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setSelectedDiffs((prev) => {
                      const next = new Set(prev);
                      if (next.has(d)) next.delete(d);
                      else next.add(d);
                      return next;
                    });
                  }}
                  // ★ 고른 난이도는 **흰 필**로 (2026-09-03 대표 지적).
                  //   전엔 bg-white/[.08] 이라 숫자만 살짝 진해지는 수준 — 5개씩 두 줄로
                  //   붙어 있는 버튼에서 그 정도 차이는 안 보인다. 무채 팔레트에서
                  //   제일 센 대비가 흰 바탕·검은 글씨이고, 이 프로그램의 CTA 언어와도 같다.
                  className={`rounded-md px-2 py-1.5 text-xs font-bold transition-colors ${
                    selectedDiffs.has(d)
                      ? 'border border-white bg-white text-black'
                      : 'bg-zinc-900 text-zinc-500 border border-zinc-800 hover:text-content-primary'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          {/* 키워드 */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              본문 키워드
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                placeholder="예: 미생물, 함수"
                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 py-1.5 pl-9 pr-3 text-xs text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
              />
            </div>
          </div>

          {/* 검색 버튼 */}
          <button
            type="button"
            onClick={handleSearch}
            disabled={loading || (!typeCode && !keyword.trim() && selectedDiffs.size === 0)}
            className="w-full rounded-lg border border-white/[.08] bg-white/[.04] px-3 py-2 text-xs font-semibold text-content-secondary hover:bg-white/[.06] hover:text-content-primary disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loading ? (
              <>
                <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                검색 중...
              </>
            ) : (
              <>
                <Filter className="mr-1 inline h-3 w-3" />
                검색
              </>
            )}
          </button>

          {!typeCode && !keyword.trim() && selectedDiffs.size === 0 && (
            <p className="text-[10px] text-zinc-500">
              단원/유형, 키워드, 난이도 중 하나 이상을 지정하세요. 트리에서 과목별 단원·세부유형을 고르거나 본문 키워드만으로도 검색할 수 있습니다.
            </p>
          )}
        </aside>

        {/* 우측 결과 */}
        <main className="flex-1 overflow-y-auto p-6">
          {err && (
            <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/5 px-4 py-2 text-xs text-rose-300">
              {err}
            </div>
          )}

          {loading && problems.length === 0 ? (
            <div className="flex items-center justify-center py-20 text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              <span className="text-sm">검색 중...</span>
            </div>
          ) : problems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
              <Layers className="mb-3 h-10 w-10 text-zinc-700" />
              <p className="text-sm">
                {typeCode || keyword.trim() || selectedDiffs.size > 0
                  ? '검색 결과가 없습니다. 필터를 조정해 보세요.'
                  : '좌측에서 단원/유형, 키워드, 난이도 중 하나 이상을 지정하고 검색하세요.'}
              </p>
            </div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-zinc-400">
                  검색 결과 <span className="font-bold text-content-primary tabular-nums">{problems.length}</span>건
                  {pickedHere > 0 && (
                    <span className="ml-2 text-content-tertiary">담김 <span className="tabular-nums">{pickedHere}</span></span>
                  )}
                </div>
                {/* ★ 하나씩 담을 수는 없다 — 검색 결과를 통째로 담고 빼는 자리 (대표 지적 2026-09-14) */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPickedList((prev) => {
                      const have = new Set(prev.map((x) => x.id));
                      return [...prev, ...problems.filter((p) => !have.has(p.id)).map(toPickedProblem)];
                    })}
                    disabled={pickedHere === problems.length}
                    className="rounded-full border border-zinc-700 px-2.5 py-1 text-[11px] text-content-secondary transition-colors hover:border-white/25 hover:text-content-primary disabled:opacity-40"
                  >
                    검색 결과 전부 담기
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ids = new Set(problems.map((p) => p.id));
                      setPickedList((prev) => prev.filter((x) => !ids.has(x.id)));
                    }}
                    disabled={pickedHere === 0}
                    className="rounded-full border border-zinc-800 px-2.5 py-1 text-[11px] text-zinc-500 transition-colors hover:text-zinc-300 disabled:opacity-40"
                  >
                    이 결과 빼기
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {problems.map((p) => {
                  const cls = Array.isArray(p.classifications) ? p.classifications[0] : p.classifications;
                  const diff = cls ? parseInt(String(cls.difficulty), 10) : 0;
                  const code = cls?.type_code || '';
                  const isPicked = pickedIds.has(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => togglePick(p)}
                      className={`text-left rounded-xl border p-4 transition-all ${
                        isPicked
                          ? 'border-white/[.14] bg-white/[.08]'
                          : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                      }`}
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {diff > 0 && (
                            <span className="shrink-0 rounded border border-white/[.08] bg-white/[.04] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-content-secondary">
                              난이도 {diff}
                            </span>
                          )}
                          <code className="truncate text-[10px] text-zinc-500">{code}</code>
                        </div>
                        <div
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                            isPicked ? 'bg-white text-black' : 'border border-zinc-700'
                          }`}
                        >
                          {isPicked ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3 text-zinc-500" />}
                        </div>
                      </div>
                      <div className="line-clamp-3 text-xs text-zinc-300">
                        <MixedContentRenderer content={previewLatex(p.content_latex)} />
                      </div>
                      {p.source_name && (
                        <div className="mt-2 truncate text-[10px] text-zinc-500">
                          {p.source_name}{p.source_year ? ` · ${p.source_year}` : ''}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </main>
      </div>
      )}

      {/* 트리 picker */}
      <MathsecrTreePicker
        open={pickerOpen}
        /* ★ 출제는 여러 유형에서 뽑는다 — 다중 체크 (보정 모달은 단일 그대로) */
        multiple
        initialSubjectCode={(typeCode.match(/^MS(\d{2})/) || [])[1] || '09'}
        onSelect={(code, fullPath) => {
          setTypeCode(code);
          setTypeName(fullPath);
          setPickedList([]); // 단원 바뀌면 선택 초기화
        }}
        onClose={() => setPickerOpen(false)}
      />

      {/* 푸터 — 시험지 편성 버튼 */}
      {pickedList.length > 0 && (
        <div className="flex-shrink-0 border-t border-white/[.08] bg-white/[.03] px-8 py-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-content-secondary">
              <span className="font-bold">{pickedList.length}</span>개 문항 선택됨
            </span>
            <button
              type="button"
              onClick={openCompose}
              className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200 whitespace-nowrap"
            >
              시험지 편성 →
            </button>
          </div>
        </div>
      )}

      {/* 선택 트레이 — 출처 탭 가로지르며 picked 누적 가시화 */}
      <SelectionTray
        picked={pickedList}
        onReorder={setPickedList}
        onRemove={(id) => setPickedList((prev) => prev.filter((x) => x.id !== id))}
        onClear={() => setPickedList([])}
        onCompose={openCompose}
        // ★ 교체 = 그 자리를 대신한다(번호 유지) · 추가 = 맨 뒤에 붙인다 (설계서 S3)
        onReplace={(targetId, c) => setPickedList((prev) => {
          if (prev.some((x) => x.id === c.id)) return prev;   // 이미 담긴 문제면 그대로
          return prev.map((x) => (x.id === targetId
            ? { id: c.id, content_latex: c.content, typeCode: c.typeCode, difficulty: c.difficulty ?? 0, sourceName: c.sourceName, sourceYear: c.sourceYear }
            : x));
        })}
        onAdd={(c) => setPickedList((prev) => (
          prev.some((x) => x.id === c.id)
            ? prev
            : [...prev, { id: c.id, content_latex: c.content, typeCode: c.typeCode, difficulty: c.difficulty ?? 0, sourceName: c.sourceName, sourceYear: c.sourceYear }]
        ))}
      />

      {/* 시험지 편성 모달 */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !composing) setComposeOpen(false);
          }}
        >
          <div className="w-[480px] max-w-[95vw] rounded-xl border border-zinc-700 bg-zinc-950 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3">
              <h2 className="text-base font-bold text-content-primary">시험지 편성</h2>
              <button
                type="button"
                onClick={() => !composing && setComposeOpen(false)}
                disabled={composing}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-content-primary disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5">
              <div className="rounded-lg border border-white/[.08] bg-white/[.04] px-3 py-2 text-xs text-content-secondary">
                선택 문항 <span className="font-bold">{pickedList.length}</span>개 / 단원: {typeName || '미지정'}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-xs font-semibold text-zinc-400">제목 *</label>
                  <button type="button" onClick={() => setExamTitle(suggestTitle())}
                    className="text-[10px] text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline"
                    title="기간 · 과정 · 단원 · 시각으로 이름을 다시 짓습니다">
                    자동 제안
                  </button>
                </div>
                <input
                  type="text"
                  value={examTitle}
                  onChange={(e) => setExamTitle(e.target.value)}
                  placeholder="예: 26 신곡중 3-1 중간고사 대비"
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-400">학년 (선택)</label>
                  <input
                    type="text"
                    value={examGrade}
                    onChange={(e) => setExamGrade(e.target.value)}
                    placeholder="예: 고2"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-zinc-400">과목 (선택)</label>
                  <input
                    type="text"
                    value={examSubject}
                    onChange={(e) => setExamSubject(e.target.value)}
                    placeholder="예: 대수"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
                  />
                </div>
              </div>

              {/* ★ 학습지 설정 — 매쓰홀릭 04 「가져올 것」 3종. 전부 선택 사항 */}
              <div className="space-y-2 rounded-lg border border-white/[.08] bg-white/[.03] p-3">
                {/* 서술형 시작 번호 */}
                <label className="flex items-center gap-2 text-xs text-content-secondary">
                  <input type="checkbox" checked={descOn} onChange={(e) => setDescOn(e.target.checked)} className="accent-white" />
                  <span className="font-semibold text-content-primary">서술형 시작 번호</span>
                  <input
                    type="number" min={1} max={100} value={descFrom} disabled={!descOn}
                    onChange={(e) => setDescFrom(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-14 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-center text-xs tabular-nums disabled:opacity-40"
                  />
                  <span className="text-zinc-500">번부터 서답형을 뒤로 모읍니다</span>
                </label>

                {/* 분할생성 */}
                <div className="flex flex-wrap items-center gap-2 text-xs text-content-secondary">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={splitOn} onChange={(e) => setSplitOn(e.target.checked)} className="accent-white" />
                    <span className="font-semibold text-content-primary">분할생성</span>
                  </label>
                  <select
                    value={splitMode} disabled={!splitOn} onChange={(e) => setSplitMode(e.target.value as 'count' | 'parts')}
                    className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-xs disabled:opacity-40"
                  >
                    <option value="count">N문제씩</option>
                    <option value="parts">K등분</option>
                  </select>
                  <input
                    type="number" min={1} max={100} value={splitValue} disabled={!splitOn}
                    onChange={(e) => setSplitValue(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-14 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-center text-xs tabular-nums disabled:opacity-40"
                  />
                  {splitOn && pickedList.length > 0 && (
                    <span className="text-zinc-500 tabular-nums">
                      → {splitMode === 'count'
                        ? `${Math.ceil(pickedList.length / Math.max(1, splitValue))}장`
                        : `${Math.min(splitValue, pickedList.length)}장`} (회차 학습용)
                    </span>
                  )}
                </div>

                {/* 기간 + 반 배포 */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-0.5 block text-[11px] font-semibold text-zinc-400">기간 (선택)</label>
                    <div className="flex items-center gap-1">
                      <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)}
                        className="w-full rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[11px]" />
                      <span className="text-[10px] text-zinc-500">~</span>
                      <input type="date" value={periodDue} onChange={(e) => setPeriodDue(e.target.value)}
                        className="w-full rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[11px]" />
                    </div>
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[11px] font-semibold text-zinc-400">반에 배포 (선택)</label>
                    <select
                      value={deployClassId} onChange={(e) => setDeployClassId(e.target.value)}
                      className="w-full rounded border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-[11px]"
                    >
                      <option value="">배포 안 함 — 시험지만</option>
                      {classOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                </div>
                {deployClassId && (
                  <p className="text-[10px] leading-snug text-zinc-500">
                    반 전원에게 과제로 나갑니다{periodDue ? ` · 제출기한 ${periodDue}` : ' · 제출기한 없음'}. 분할이면 장마다 과제 하나씩.
                  </p>
                )}
              </div>

              {composeErr && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-xs text-rose-300">
                  {composeErr}
                </div>
              )}

              {composeDone && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-200">
                  <div className="font-semibold">시험지 {composeDone.examIds.length}장 생성{composeDone.assignments > 0 ? ` · 과제 ${composeDone.assignments}건 배포` : ''}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {composeDone.examIds.map((id, i) => (
                      <button key={id} type="button" onClick={() => router.push(`/dashboard/cloud/${id}`)}
                        className="rounded border border-emerald-500/30 px-2 py-0.5 text-[11px] hover:bg-emerald-500/10">
                        {composeDone.examIds.length > 1 ? `${i + 1}/${composeDone.examIds.length} 열기` : '시험지 열기'}
                      </button>
                    ))}
                    {deployClassId && (
                      <button type="button" onClick={() => router.push(`/dashboard/class/${deployClassId}`)}
                        className="rounded border border-emerald-500/30 px-2 py-0.5 text-[11px] hover:bg-emerald-500/10">
                        반 허브로
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-zinc-800 px-5 py-3">
              <button
                type="button"
                onClick={() => !composing && setComposeOpen(false)}
                disabled={composing}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-400 hover:text-content-primary disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={composing || !examTitle.trim() || pickedList.length === 0}
                onClick={async () => {
                  setComposing(true);
                  setComposeErr(null);
                  try {
                    const res = await fetch('/api/exams/create-from-problems', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        title: examTitle.trim(),
                        grade: examGrade.trim() || null,
                        subject: examSubject.trim() || null,
                        problemIds: pickedList.map((p) => p.id),
                        descriptiveFrom: descOn ? descFrom : null,
                        split: splitOn ? { mode: splitMode, value: splitValue } : null,
                        period: (periodStart || periodDue)
                          ? { startsAt: periodStart || null, dueAt: periodDue ? `${periodDue}T23:59:59` : null }
                          : null,
                        classId: deployClassId || null,
                      }),
                    });
                    const d = await res.json();
                    if (!res.ok && res.status !== 207) {
                      throw new Error(d.error || `HTTP ${res.status}`);
                    }
                    const examIds: string[] = Array.isArray(d.examIds) ? d.examIds : (d.examId ? [d.examId] : []);
                    if (examIds.length === 0) throw new Error('examId 없음');
                    // 한 장이면 바로 그 시험지로. 여러 장이면 여기서 목록을 보여준다 — 어디로 갈지 고르게.
                    if (examIds.length === 1 && !deployClassId) {
                      router.push(`/dashboard/cloud/${examIds[0]}`);
                    } else {
                      setComposeDone({ examIds, assignments: Array.isArray(d.assignmentIds) ? d.assignmentIds.length : 0 });
                    }
                  } catch (e) {
                    setComposeErr(e instanceof Error ? e.message : '생성 실패');
                  } finally {
                    setComposing(false);
                  }
                }}
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {composing ? (
                  <>
                    <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                    생성 중...
                  </>
                ) : (
                  '시험지 생성'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// RegionPicker — PR-3 (2026-05-28) 매쓰플랫식 지역·학교 다중선택 팝업
//
// 좌측: 시도 list / 중앙: 시군구 list / 우측: 학교 체크박스 + 검색
// 매쓰플랫 캡쳐와 동일 — "선택한 학교 수 N개" + [전체 초기화] [적용하기]
// ============================================================================
interface RegionPickerProps {
  regionTree: Array<{ sido: string; sigungus: Array<{ sigungu: string; schools: string[] }> }>;
  otherSchools: string[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  onClose: () => void;
}

function RegionPicker({ regionTree, otherSchools, selected, onChange, onClose }: RegionPickerProps) {
  const [activeSido, setActiveSido] = React.useState<string | null>(regionTree[0]?.sido || null);
  const [activeSigungu, setActiveSigungu] = React.useState<string | null>(regionTree[0]?.sigungus[0]?.sigungu || null);
  const [draft, setDraft] = React.useState<Set<string>>(new Set(selected));
  const [search, setSearch] = React.useState('');

  const activeSidoNode = regionTree.find((n) => n.sido === activeSido);
  const activeSigunguNode = activeSidoNode?.sigungus.find((n) => n.sigungu === activeSigungu);
  const visibleSchools = (() => {
    const base = activeSigunguNode?.schools || (activeSido === null ? otherSchools : []);
    if (!search.trim()) return base;
    const q = search.trim().toLowerCase();
    return base.filter((s) => s.toLowerCase().includes(q));
  })();

  const toggleSchool = (school: string) => {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(school)) next.delete(school);
      else next.add(school);
      return next;
    });
  };

  const apply = () => {
    onChange(draft);
    onClose();
  };

  const reset = () => setDraft(new Set());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="relative w-[820px] max-h-[80vh] flex flex-col rounded-xl border border-zinc-700 bg-zinc-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-content-primary">지역·학교 선택</h3>
            <p className="mt-0.5 text-[10px] text-zinc-500">
              자산화된 학교 중에서만 선택 가능. 폴더 import 후 데이터가 점점 추가됨.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-content-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-zinc-800">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="학교명으로 검색"
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1.5 pl-7 pr-2 text-xs text-content-primary placeholder-zinc-500 focus:border-white/25 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-1 overflow-hidden">
          {/* 좌: 시도 */}
          <div className="w-[100px] flex-shrink-0 overflow-y-auto border-r border-zinc-800 p-2">
            <div className="mb-1 text-[10px] font-bold text-zinc-500 uppercase">지역</div>
            {regionTree.map((node) => (
              <button
                key={node.sido}
                type="button"
                onClick={() => {
                  setActiveSido(node.sido);
                  setActiveSigungu(node.sigungus[0]?.sigungu || null);
                }}
                className={`w-full rounded px-2 py-1 text-left text-xs transition ${
                  activeSido === node.sido
                    ? 'bg-white/[.08] text-content-primary'
                    : 'text-zinc-300 hover:bg-zinc-900'
                }`}
              >
                {node.sido}
              </button>
            ))}
            {otherSchools.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveSido(null);
                  setActiveSigungu(null);
                }}
                className={`w-full rounded px-2 py-1 text-left text-xs transition ${
                  activeSido === null
                    ? 'bg-white/[.08] text-content-primary'
                    : 'text-zinc-500 hover:bg-zinc-900'
                }`}
              >
                기타
              </button>
            )}
          </div>

          {/* 중: 시군구 */}
          <div className="w-[140px] flex-shrink-0 overflow-y-auto border-r border-zinc-800 p-2">
            <div className="mb-1 text-[10px] font-bold text-zinc-500 uppercase">시/구/군</div>
            {(activeSidoNode?.sigungus || []).map((node) => (
              <button
                key={node.sigungu}
                type="button"
                onClick={() => setActiveSigungu(node.sigungu)}
                className={`w-full rounded px-2 py-1 text-left text-xs transition ${
                  activeSigungu === node.sigungu
                    ? 'bg-white/[.08] text-content-primary'
                    : 'text-zinc-300 hover:bg-zinc-900'
                }`}
              >
                {node.sigungu}
                <span className="ml-1 text-[10px] text-zinc-500">({node.schools.length})</span>
              </button>
            ))}
          </div>

          {/* 우: 학교 체크박스 */}
          <div className="flex-1 overflow-y-auto p-2">
            <div className="mb-1 text-[10px] font-bold text-zinc-500 uppercase">학교</div>
            {visibleSchools.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500">학교가 없습니다.</div>
            ) : (
              <ul className="space-y-0.5">
                {visibleSchools.map((school) => (
                  <li key={school}>
                    <label className="flex items-center gap-2 rounded px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.has(school)}
                        onChange={() => toggleSchool(school)}
                        className="accent-emerald-500"
                      />
                      {school}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-3">
          <button
            type="button"
            onClick={reset}
            className="text-xs text-zinc-400 hover:text-rose-300 underline"
          >
            전체 초기화
          </button>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-zinc-400">
              선택한 학교 수 <span className="font-bold text-content-primary tabular-nums">{draft.size}</span>개
            </span>
            <button
              type="button"
              onClick={apply}
              className="rounded-full bg-white px-4 py-1.5 font-semibold text-black hover:bg-zinc-200 transition"
            >
              적용하기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
