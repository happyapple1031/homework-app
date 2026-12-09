# 과제 진행 현황 웹앱: Claude에게

> 일하는 방식·안전 규칙·기록 습관 같은 **공통 규칙**은 사용자 폴더의 `.claude\CLAUDE.md`에 있어요.
> (원본: OneDrive `Claude 공통 설정\CLAUDE.md`. 이 컴퓨터에 없으면 그 폴더의 `사용법.md`대로 복사해 주세요.)
> 이 파일에는 **이 앱에만 해당하는 것**만 적어요.

## 먼저 읽을 문서
- **[구현계획.md](구현계획.md)**: 지금 어디까지 했는지, Supabase에 무엇을 적용했는지(✅ 표), 다음 할 일. 이어서 작업할 때 기준 문서예요.
- **[과제앱_기획서.md](과제앱_기획서.md)**: 원래 기획. 막히면 이걸 기준으로 판단해요.

## 이 앱의 목표와 사용자
- 종이에 풀고 답만 입력하면 진행 상황이 쌓이는 과제 앱. 학생은 **초등학교 3학년**, 기기는 **태블릿**.
- 핵심 목표: **학생이 한 문제에 오래 머물거나 막히면 선생님이 수업 중에 알아채고, 어떤 유형을 어려워하는지 알고, 제때 도와주기.**

## 이 앱만의 규칙
- Supabase SQL은 `supabase/migrations/`에 다음 번호로(지금 022까지), 구현계획.md "Supabase에 적용한 것" 표에 ⬜로 추가해요.
- Edge Function(`grade-essay`, `parse-worksheet`)을 고치면 대시보드 Code 탭에 다시 붙여 넣어야 해요.
- AI(Gemini)에는 학생 번호도 보내지 않아요.
- **화면 크기:** 학생 화면·교사 화면 모두 **태블릿 세로(768×1024), 태블릿 가로(1280×800), 컴퓨터 가로(1440×900)** 세 가지에 맞아야 해요. 화면을 고치면 세 크기에서 넘침·잘림·답답함이 없는지 확인해요. (2026-12-02 선생님 요청)

## 주소와 계정
- 배포 주소: https://homework-app-chi.vercel.app (교사는 `/teacher`)
- GitHub (공개): https://github.com/happyapple1031/homework-app — 대학원 이클래스 제출용. **공개 저장소라 개인 메일·비밀값을 절대 넣지 않아요.** 이 저장소의 커밋 메일은 가림용(`…@users.noreply.github.com`)으로 설정돼 있어요. 2026-12-06 이전 기록은 이 컴퓨터의 `private-history` 브랜치에만 있고 올리지 않아요.
- Supabase 프로젝트: `vheruusersikeabqkldb` (대시보드 로그인은 GitHub 계정)
- Vercel: GitHub 계정(happyapple1031)으로 로그인. 새 컴퓨터에서는 `npx vercel login` 후 나온 주소에서 [Confirm]
- 다시 올리는 명령은 구현계획.md "배포" 부분에 있어요. **올리기 전에 먼저 물어봐요.**

## 기술 (Claude용 메모)
- React 19 + Vite + TypeScript, React Router(화면별 lazy 로딩), Tailwind CSS v4 (색은 `src/styles/index.css`의 `@theme`)
- Supabase: DB·RLS, Realtime, Storage, Edge Function. 학생은 익명 로그인, 교사는 구글 로그인 + `teachers` 허용 목록(관리자 `is_admin`)
- 상태는 저장하지 않고 `events` 기록에서 계산 (`src/lib/derive.ts`, `timing.ts`, `stuck.ts`)
- 확인: `npm run build`. 개발 서버는 `.claude/launch.json`의 `dev` (http://localhost:5173)
