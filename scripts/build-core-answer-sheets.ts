/**
 * 코어 시리즈 학생용 빠른정답 — 권(단계 × 과목)마다 PDF 한 부. 단원 19장의 정답을 단원 순으로 모은다.
 *
 *   npx tsx scripts/build-core-answer-sheets.ts [출력폴더]
 *
 * 읽기만 한다 (DB 변경 없음). 정답 표시 규칙은 앱 빠른정답과 같다:
 *   객관식 → ①~⑤ (복수정답은 ③④), 서답형 → quickAnswerDisplay (회귀 테스트된 순수 함수).
 * PDF 는 이 컴퓨터의 크롬 헤드리스로 찍는다 (브라우저 다운로드 불필요). AI 호출 없음.
 */
import { config } from 'dotenv';
config({ path: '.env.local' });
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import katex from 'katex';
import { createClient } from '@supabase/supabase-js';
import { extractAnswerNumber } from '../src/lib/exam/exam-problem-mapper';
import { quickAnswerDisplay } from '../src/components/exam-paper/quick-answer-display';

const OUT_DIR = (process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '') || path.join(os.homedir(), 'Desktop', '코어 시리즈 빠른정답');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const LEVEL_COLOR: Record<string, string> = { '코어 옐로우': '#ca8a04', '코어 블루': '#2563eb', '코어 블랙': '#18181b' };

const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const CIRCLED = ['', '①', '②', '③', '④', '⑤'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** `$…$`·`$$…$$` 는 KaTeX, 나머지는 글자 */
function renderMixed(s: string): string {
  const parts = s.split(/(\$\$[\s\S]+?\$\$|\$[^$]+?\$)/g);
  return parts.map((p) => {
    const m = p.match(/^\$\$([\s\S]+)\$\$$/) || p.match(/^\$([^$]+)\$$/);
    if (m) {
      // 빠른답은 한 줄 답이라 크기 조절 괄호가 필요 없다 — \left( \right) 는 헤드리스 인쇄에서 괄호가 위로 뜬다(실측)
      const tex = m[1].replace(/\\displaystyle/g, '')
        .replace(/\\rm\s*([A-Za-z])/g, '\\mathrm{$1}') // `\rmP` → 글자 rmP 로 새는 것 방지
        .replace(/(^|[^\\a-zA-Z])rm([A-Z]+)/g, '$1$2') // 역슬래시 잃은 `rmP`(원래 \rm P) → P
        .replace(/(^|[^\\a-zA-Z])rm(cm|mm|km|m|kg|g|L|mL)\b/g, '$1\\,\\mathrm{$2}') // `8rmcm`(원래 8\rm cm) → 8 cm
        .replace(/\\(?:left|right)(?![a-zA-Z])\s*\./g, '')
        .replace(/\\(?:left|right)(?![a-zA-Z])\s*/g, '');
      try { return katex.renderToString(tex, { throwOnError: false, output: 'html' }); }
      catch { return esc(p); }
    }
    return esc(p).replace(/\n/g, '<br>');
  }).join('');
}

function multiCircled(str: string, isMC: boolean): string | null {
  let nums: number[] = [];
  const c = str.match(/[①②③④⑤]/g);
  if (c && c.length) nums = c.map((x) => '①②③④⑤'.indexOf(x) + 1);
  else if (isMC && /^[1-5]\s*번?(?:[\s,，、]+[1-5]\s*번?)+$/.test(str.trim())) nums = (str.match(/[1-5]/g) || []).map(Number);
  const u = Array.from(new Set(nums)).filter((n) => n >= 1 && n <= 5).sort((a, b) => a - b);
  return u.length >= 2 ? u.map((n) => CIRCLED[n]).join('') : null;
}

/** 앱 QuickAnswerView.formatAnswer 와 같은 판단 → HTML */
const widthOf = (s: string) => s.replace(/\\[a-zA-Z]+|[${}\s\\]/g, '').length;
/** 칸 너비: 1 = 한 칸, 2 = 두 칸, 5 = 한 줄 전체 */
const spanOf = (s: string) => (/\n/.test(s) || widthOf(s) >= 34 ? 5 : widthOf(s) >= 12 ? 2 : 1);
let polluted = 0;
const PLACEHOLDER = /^(해설|풀이)(참조|참고)?$/;
function answerHtml(aj: Record<string, any>): { html: string; long: boolean; span: number; bad?: boolean } {
  const ans = extractAnswerNumber(aj || {});
  if (ans === undefined || ans === '-') return { html: '<span class="none">-</span>', long: false, span: 1 };
  if (PLACEHOLDER.test(String(ans).replace(/[^가-힣]/g, ""))) return { html: '<span class="none">해설 참조</span>', long: false, span: 1, bad: true };
  const isMC = (Array.isArray(aj.choices) ? aj.choices.length : 0) >= 2;
  const one = (html: string) => ({ html, long: false, span: 1 });
  if (typeof ans === 'number' && ans >= 1 && ans <= 5 && isMC) return one(CIRCLED[ans]);
  // 9월 적재분 서답형 답 칸에 `값[해설]…` 이 섞여 있다(메모 project_mathsecr_solution_harvest) → [해설] 앞까지만.
  //   `$…$(3)` 처럼 붙은 소문항 번호는 띄워서 quickAnswerDisplay 가 줄을 나누게 한다.
  const raw = String(ans).trim();
  const cut = raw.split(/\[\s*해설\s*\]/)[0].trim();
  if (cut !== raw) polluted++;
  const str = cut.replace(/\$(?=\(\s*[2-9]\s*\))/g, '$ ')
    // 역슬래시 잃은 화살표 (가져오기 때 `\Rightarrow` → `RARROW`) — 실측: 블랙 공통수학2 13-19
    .replace(/LRARROW/g, ' \\Leftrightarrow ').replace(/RARROW/g, ' \\Rightarrow ').replace(/LARROW/g, ' \\Leftarrow ');
  if (!str || PLACEHOLDER.test(str.replace(/[^가-힣]/g, ''))) return { html: '<span class="none">해설 참조</span>', long: false, span: 1, bad: true };
  if (isMC) {
    const multi = multiCircled(str, true);
    if (multi) return one(multi);
    if (/^[1-5]$/.test(str)) return one(CIRCLED[+str]);
    const cp = str.match(/^([①②③④⑤])/);
    if (cp) return one(cp[1]);
    const ban = str.match(/^\s*\(?\s*([1-5])\s*\)?\s*번\s*$/);
    if (ban) return one(CIRCLED[+ban[1]]);
    return { html: renderMixed(str), long: spanOf(str) > 1, span: spanOf(str) };
  }
  const d = quickAnswerDisplay(str);
  return { html: renderMixed(d), long: spanOf(d) > 1, span: spanOf(d) };
}

let KATEX_CSS = '';
function pageHtml(docTitle: string, color: string, h1: string, sub: string, meta: string, body: string) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(docTitle)}</title><style>
${KATEX_CSS}
@page { size: A4; margin: 14mm 13mm 14mm 13mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Pretendard', 'Malgun Gothic', '맑은 고딕', sans-serif; color: #111827; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
header { display: flex; align-items: flex-end; justify-content: space-between; border-bottom: 2.5px solid ${color}; padding-bottom: 8px; margin-bottom: 14px; }
header .k { font-size: 10px; letter-spacing: .22em; color: #6b7280; font-weight: 600; }
header h1 { margin: 2px 0 0; font-size: 22px; letter-spacing: -.02em; }
header h1 b { color: ${color}; }
header .meta { font-size: 11px; color: #6b7280; text-align: right; }
section { break-inside: avoid; margin-bottom: 12px; }
h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 5px; font-size: 13px; }
h3 .no { display: inline-block; min-width: 26px; padding: 1px 6px; border-radius: 4px; background: ${color}; color: #fff; font-size: 11px; text-align: center; }
h3 .cnt { margin-left: auto; font-size: 10px; color: #9ca3af; font-weight: 500; }
.grid { display: grid; grid-template-columns: repeat(5, 1fr); border-top: 1px solid #d1d5db; border-left: 1px solid #d1d5db; }
.cell { display: flex; min-height: 26px; border-right: 1px solid #d1d5db; border-bottom: 1px solid #d1d5db; }
.n { flex: 0 0 26px; display: flex; align-items: center; justify-content: center; background: #f3f4f6; color: #6b7280; font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; }
.a { flex: 1; display: flex; align-items: center; justify-content: center; padding: 3px 5px; font-size: 13px; line-height: 1.35; text-align: center; min-width: 0; overflow-wrap: anywhere; }
.cell.long .a { justify-content: flex-start; text-align: left; font-size: 11.5px; line-height: 2.1; }
.a .katex { font-size: 1.02em; }
.ln { margin: 4px 0; line-height: 1.6; }
.none { color: #d1d5db; }
footer { margin-top: 10px; font-size: 9.5px; color: #9ca3af; text-align: right; }
.sub { font-size: 12px; color: #374151; margin-top: 3px; font-weight: 600; }
</style></head><body>
<header><div><div class="k">QUICK ANSWER</div><h1>${h1}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>
<div class="meta">${meta}</div></header>
${body}
</body></html>`;
}

/** 문항 목록 → 칸 HTML */
function cellsOf(eps: any[], label: string, acc: { missing: number; bad: string[] }) {
  return eps.map((ep: any, i: number) => {
    const a = answerHtml(ep.problems?.answer_json || {});
    if (a.html.includes('class="none">-')) acc.missing++;
    if (a.bad) acc.bad.push(`${label} ${ep.no ?? i + 1}번`);
    const body = a.html.includes('<br>') ? a.html.split('<br>').map((x) => `<div class="ln">${x}</div>`).join('') : a.html;
    return `<div class="cell${a.long ? ' long' : ''}" style="grid-column: span ${a.span}"><div class="n">${String(ep.no ?? i + 1).padStart(2, '0')}</div><div class="a"><span class="v">${body}</span></div></div>`;
  });
}

/**
 * 폴더 모드 — 폴더 안 시험지 한 장 = 빠른정답 PDF 한 부. 단원(수학비서 대단원)별로 나눠 싣는다. 번호는 교재 번호 그대로.
 *   npx tsx scripts/build-core-answer-sheets.ts --folder "동부산 2026 기말 대비" [출력폴더] [--label "2026 2학기 기말 내신대비"]
 */
async function folderMode(folderName: string, outDir: string, label: string) {
  fs.mkdirSync(outDir, { recursive: true });
  const { data: fo } = await sb.from('book_groups').select('id').eq('name', folderName).is('deleted_at', null).limit(1).single();
  const { data: exams } = await sb.from('exams').select('id,title').eq('book_group_id', fo!.id).is('deleted_at', null).order('title');
  const { data: l1 } = await sb.from('mathsecr_types').select('subject_code,level1_code,level1_name').eq('depth', 2);
  const unitName = new Map((l1 || []).map((r: any) => [`MS${r.subject_code}-${r.level1_code}`, r.level1_name as string]));
  for (const ex of exams || []) {
    const { data: eps, error } = await sb.from('exam_problems').select('sequence_number, problem_id, problems(answer_json)').eq('exam_id', ex.id).order('sequence_number');
    if (error) throw new Error(error.message);
    const ids = (eps || []).map((e: any) => e.problem_id);
    const { data: cls } = await sb.from('classifications').select('problem_id,type_code,created_at').in('problem_id', ids).order('created_at', { ascending: false });
    const unitOf = new Map<string, string>();
    for (const c of cls || []) if (!unitOf.has(c.problem_id) && /^MS\d\d-\d\d/.test(c.type_code || '')) unitOf.set(c.problem_id, unitName.get(c.type_code.slice(0, 7)) || '기타');
    const groups: Array<{ unit: string; eps: any[] }> = [];
    (eps || []).forEach((e: any, i: number) => {
      const u = unitOf.get(e.problem_id) || '기타';
      if (!groups.length || groups[groups.length - 1].unit !== u) groups.push({ unit: u, eps: [] });
      groups[groups.length - 1].eps.push({ ...e, no: i + 1 });
    });
    const acc = { missing: 0, bad: [] as string[] };
    polluted = 0;
    const sections = groups.map((g, gi) => `<section><h3><span class="no">${String(gi + 1).padStart(2, '0')}</span>${esc(g.unit)}<span class="cnt">${g.eps[0].no}~${g.eps[g.eps.length - 1].no}번 · ${g.eps.length}문항</span></h3><div class="grid">${cellsOf(g.eps, g.unit, acc).join('')}</div></section>`);
    const m = ex.title.match(/^\[(.+?)\].*?·\s*(.+)$/);
    const head = m ? `<b>${esc(m[1])}</b> ${esc(m[2])}` : esc(ex.title);
    const html = pageHtml(`${ex.title} 빠른정답`, '#111827', `${head}`, `${label} 빠른정답`, `${(eps || []).length}문항<br>과사람 동부산`, sections.join('\n'));
    const safe = ex.title.replace(/[\\/:*?"<>|]/g, '');
    const htmlPath = path.join(os.tmpdir(), `answers-${ex.id}.html`);
    fs.writeFileSync(htmlPath, html, 'utf8');
    const pdfPath = path.join(outDir, `${safe} 빠른정답.pdf`);
    execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdfPath}`, `file:///${htmlPath.replace(/\\/g, '/')}`], { stdio: 'ignore' });
    console.log(`${ex.title}: ${(eps || []).length}문항 · 단원 ${groups.length} · 정답 없음 ${acc.missing} · 해설 섞인 답 정리 ${polluted} · 「해설」만 ${acc.bad.length}${acc.bad.length ? ` (${acc.bad.join(', ')})` : ''}`);
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { data: root } = await sb.from('book_groups').select('id').eq('name', '코어 시리즈').is('parent_id', null)
    .is('deleted_at', null).is('institute_id', null).single();
  const { data: levels } = await sb.from('book_groups').select('id,name').eq('parent_id', root!.id).is('deleted_at', null);
  KATEX_CSS = fs.readFileSync(path.join(process.cwd(), 'node_modules/katex/dist/katex.min.css'), 'utf8')
    .replace(/url\(fonts\//g, `url(file:///${path.join(process.cwd(), 'node_modules/katex/dist/fonts').replace(/\\/g, '/')}/`);

  for (const lv of (levels || []).sort((a, b) => ['코어 옐로우', '코어 블루', '코어 블랙'].indexOf(a.name) - ['코어 옐로우', '코어 블루', '코어 블랙'].indexOf(b.name))) {
    const { data: subjs } = await sb.from('book_groups').select('id,name').eq('parent_id', lv.id).is('deleted_at', null).order('name');
    for (const sj of subjs || []) {
      const { data: exams } = await sb.from('exams').select('id,title').eq('book_group_id', sj.id).is('deleted_at', null).order('title');
      const sections: string[] = [];
      let total = 0, missing = 0;
      const badList: string[] = [];
      polluted = 0;
      for (const ex of exams || []) {
        const { data: eps, error } = await sb.from('exam_problems').select('sequence_number, problems(answer_json)')
          .eq('exam_id', ex.id).order('sequence_number');
        if (error) throw new Error(error.message);
        const unit = ex.title.replace(`${lv.name} ${sj.name} `, ''); // "01 다항식의 연산"
        const [no, ...nm] = unit.split(' ');
        const cells = (eps || []).map((ep: any, i: number) => {
          const a = answerHtml(ep.problems?.answer_json || {});
          if (a.html.includes('class="none">-')) missing++;
          if (a.bad) badList.push(`${unit} ${i + 1}번`);
          return `<div class="cell${a.long ? ' long' : ''}" style="grid-column: span ${a.span}"><div class="n">${String(i + 1).padStart(2, '0')}</div><div class="a"><span class="v">${a.html.includes("<br>") ? a.html.split("<br>").map((x) => `<div class="ln">${x}</div>`).join("") : a.html}</span></div></div>`;
        });
        total += cells.length;
        sections.push(`<section><h3><span class="no">${esc(no)}</span>${esc(nm.join(' '))}<span class="cnt">${cells.length}문항</span></h3><div class="grid">${cells.join('')}</div></section>`);
      }
      const color = LEVEL_COLOR[lv.name] || '#111827';
      const title = `${lv.name} ${sj.name}`;
      const html = pageHtml(`${title} 빠른정답`, color, `<b>${esc(lv.name)}</b> ${esc(sj.name)} 빠른정답`, '', `${(exams || []).length}단원 · ${total}문항<br>과사람`, sections.join('\n'));
      const htmlPath = path.join(os.tmpdir(), `core-answers-${lv.name}-${sj.name}.html`);
      fs.writeFileSync(htmlPath, html, 'utf8');
      const pdfPath = path.join(OUT_DIR, `${title} 빠른정답.pdf`);
      execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${pdfPath}`, `file:///${htmlPath.replace(/\\/g, '/')}`], { stdio: 'ignore' });
      console.log(`${title}: ${(exams || []).length}단원 ${total}문항 · 정답 없음 ${missing} · 해설 섞인 답 정리 ${polluted} · 답 칸에 「해설」만 ${badList.length}${badList.length ? ` (${badList.join(', ')})` : ''} → ${pdfPath}`);
    }
  }
}

const fi = process.argv.indexOf('--folder');
if (fi > 0) {
  KATEX_CSS = fs.readFileSync(path.join(process.cwd(), 'node_modules/katex/dist/katex.min.css'), 'utf8')
    .replace(/url\(fonts\//g, `url(file:///${path.join(process.cwd(), 'node_modules/katex/dist/fonts').replace(/\\/g, '/')}/`);
  const li = process.argv.indexOf('--label');
  const rest = process.argv.slice(2).filter((a, i, arr) => !a.startsWith('--') && arr[i - 1] !== '--folder' && arr[i - 1] !== '--label');
  folderMode(process.argv[fi + 1], rest[0] || path.join(os.homedir(), 'Desktop', process.argv[fi + 1] + ' 빠른정답'), li > 0 ? process.argv[li + 1] : '')
    .catch((e) => { console.error(e); process.exit(1); });
} else {
  main().catch((e) => { console.error(e); process.exit(1); });
}
