// 학생별 기록 화면 (024 SQL): 선생님 "학생별 기록"과 학생 "내 기록"이 같이 써요
//  - 맨 위: 푼 과제 · 맞힌 문제 · 힌트 · 도움 수
//  - 유형별: 👍 잘하는 유형 / 💪 더 연습할 유형 (처음 낸 답 기준, 친구와 비교하지 않아요)
//  - 과제 목록(최근 것부터): 문제마다 ○ ✗ △, [📖 내 답·정답 보기]
import { useState } from 'react'
import { SubjectChip } from './Subject'
import { friendly } from '../lib/errors'
import { answerText, correctText, explanationImageUrl, sheetLabel, type ReviewItem } from '../lib/types'
import { markOf, shortDate, summarize, topicStats, type Mark, type RecordItem, type RecordReview } from '../lib/record'

const MARK: Record<Mark, { sym: string; word: string; cls: string }> = {
  ok: { sym: '○', word: '맞힘', cls: 'bg-ok-bg text-accent-dark border-accent/40' },
  wrong: { sym: '✗', word: '틀림', cls: 'bg-wrong-bg text-wrong border-wrong/40' },
  partial: { sym: '△', word: '부분', cls: 'bg-help/25 text-ink border-help' },
  wait: { sym: '⏳', word: '확인 중', cls: 'bg-white text-ink-soft border-line border-dashed' },
  none: { sym: '·', word: '안 냄', cls: 'bg-sky-light text-ink-soft border-transparent' },
  hidden: { sym: '✓', word: '냄', cls: 'bg-sky text-ink border-transparent' },
}

export default function StudentRecord(props: {
  items: RecordItem[]
  loadReview: (assignmentId: string) => Promise<RecordReview[]>
  teacher?: boolean // 선생님 화면: 글을 조금 작게, 학생에게 하는 말 대신 선생님용 말
}) {
  const { items, loadReview, teacher = false } = props
  const sums = items.map(summarize)
  const okTotal = sums.reduce((n, s) => n + s.ok, 0)
  const hints = sums.reduce((n, s) => n + s.hints, 0)
  const helps = sums.reduce((n, s) => n + s.helps, 0)
  const { good, practice } = topicStats(items)

  if (items.length === 0) {
    return <p className="rounded-2xl bg-white p-6 text-center text-xl text-ink-soft">{teacher ? '이 번호로 푼 과제가 아직 없어요.' : '아직 푼 과제가 없어요.'}</p>
  }

  return (
    <div className="flex flex-col gap-5">
      {/* 모아 보기 */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <Stat icon="📚" label="푼 과제" value={`${items.length}개`} />
        <Stat icon="⭕" label="맞힌 문제" value={`${okTotal}개`} />
        <Stat icon="💡" label="힌트 본 문제" value={`${hints}개`} />
        <Stat icon="🙋" label="도움 요청한 문제" value={`${helps}개`} />
      </div>

      {/* 유형별 */}
      <section className="rounded-2xl bg-white border border-line-soft p-4 flex flex-col gap-3" aria-label="문제 유형별">
        <h2 className="text-xl sm:text-2xl font-bold">🏷 문제 유형별</h2>
        {good.length === 0 && practice.length === 0 ? (
          <p className="text-lg text-ink-soft">유형이 적힌 문제를 더 풀면 여기에 보여요.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <TopicBox title={teacher ? '👍 잘하는 유형' : '👍 잘하는 유형'} empty={teacher ? '아직 없어요' : '조금 더 풀면 생겨요!'} list={good} tone="good" />
            <TopicBox title={teacher ? '💪 더 연습할 유형' : '💪 더 연습해 볼 유형'} empty="없어요. 잘하고 있어요!" list={practice} tone="practice" />
          </div>
        )}
        <p className="text-sm text-ink-soft">처음 낸 답을 기준으로 봐요. 같은 유형을 2문제 넘게 푼 것만 보여요.</p>
      </section>

      {/* 과제 목록 */}
      <section className="flex flex-col gap-3" aria-label="과제 목록">
        <h2 className="text-xl sm:text-2xl font-bold">📝 푼 과제 (최근 것부터)</h2>
        <ul className="flex flex-col gap-3">
          {items.map((it, i) => (
            <AssignmentCard key={it.id} item={it} sum={sums[i]} loadReview={loadReview} teacher={teacher} />
          ))}
        </ul>
      </section>
    </div>
  )
}

function Stat({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white border border-line-soft px-3 py-3 flex flex-col items-center text-center">
      <span className="text-2xl" aria-hidden="true">{icon}</span>
      <span className="text-2xl sm:text-3xl font-bold tabular-nums">{value}</span>
      <span className="text-sm sm:text-base text-ink-soft break-keep">{label}</span>
    </div>
  )
}

function TopicBox({ title, empty, list, tone }: { title: string; empty: string; list: { topic: string; n: number; firstOk: number }[]; tone: 'good' | 'practice' }) {
  return (
    <div className={`rounded-xl p-3 ${tone === 'good' ? 'bg-ok-bg/60' : 'bg-help/15'}`}>
      <p className="mb-2 text-lg font-bold">{title}</p>
      {list.length === 0 ? (
        <p className="text-ink-soft">{empty}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {list.map((s) => (
            <li key={s.topic} className="rounded-full bg-white px-3 py-1.5 text-base sm:text-lg font-bold break-keep">
              {s.topic} <span className="text-sm font-normal text-ink-soft">처음에 {s.firstOk}/{s.n}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function AssignmentCard({ item, sum, loadReview, teacher }: { item: RecordItem; sum: ReturnType<typeof summarize>; loadReview: (id: string) => Promise<RecordReview[]>; teacher: boolean }) {
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState<RecordReview[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const exam = item.mode === 'exam'

  async function toggle() {
    if (open) return setOpen(false)
    setOpen(true)
    if (review) return
    setLoading(true)
    setError(null)
    try {
      setReview(await loadReview(item.id))
    } catch (e) {
      setError(friendly(e))
    } finally {
      setLoading(false)
    }
  }

  return (
    <li className="rounded-2xl bg-white border border-line-soft p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <SubjectChip subject={item.subject} />
        <h3 className="text-lg sm:text-xl font-bold break-keep">{item.title}</h3>
        {exam && <span className="rounded-full bg-sky px-2.5 py-0.5 text-sm font-bold">시험</span>}
        <span className="ml-auto text-sm sm:text-base text-ink-soft">{shortDate(item.joined_at ?? item.created_at)}</span>
      </div>

      <p className="text-base sm:text-lg">
        {item.hidden ? (
          <>🔒 {teacher ? '시험 중이라 학생에게는 결과를 숨겨요.' : '시험이 끝나면 결과가 보여요.'} ({sum.answered}/{sum.total} 냄)</>
        ) : (
          <>
            ⭕ <b>{sum.ok}</b> / {sum.total}문제 맞힘
            {!exam && <span className="text-ink-soft"> · 처음에 맞힘 {sum.firstOk}</span>}
            {sum.hints > 0 && <span className="text-ink-soft"> · 💡 {sum.hints}</span>}
            {sum.helps > 0 && <span className="text-ink-soft"> · 🙋 {sum.helps}</span>}
          </>
        )}
        {!item.finished_at && item.is_open && <span className="ml-2 rounded-full bg-help/25 px-2 py-0.5 text-sm font-bold">✏️ 푸는 중</span>}
        {item.finished_at && <span className="ml-2 rounded-full bg-ok-bg px-2 py-0.5 text-sm font-bold text-accent-dark">✔ 다 풀었어요</span>}
      </p>

      {/* 문제마다 결과 (색 + 기호 + 글자) */}
      <ul className="flex flex-wrap gap-1.5" aria-label="문제별 결과">
        {item.questions.map((q, i) => {
          const m = MARK[sum.marks[i]]
          return (
            <li
              key={q.id}
              title={`${q.position}번 ${m.word}${q.topic ? ` · ${q.topic}` : ''}${q.hint ? ' · 힌트 봄' : ''}${q.help ? ' · 도움 요청' : ''}`}
              className={`flex min-w-11 flex-col items-center rounded-xl border-2 px-1.5 py-0.5 leading-tight ${m.cls}`}
            >
              <span className="text-xs">{q.position}번</span>
              <span className="text-lg font-bold" aria-label={m.word}>{m.sym}</span>
              {(q.hint || q.help) && <span className="text-[10px]" aria-hidden="true">{q.help ? '🙋' : '💡'}</span>}
            </li>
          )
        })}
      </ul>

      {item.reviewable ? (
        <button onClick={toggle} className="self-start rounded-xl border-2 border-accent bg-white px-4 py-2 text-lg font-bold text-accent" aria-expanded={open}>
          {open ? '접기 ▴' : teacher ? '📖 학생 답 · 정답 보기' : '📖 내 답 · 정답 보기'}
        </button>
      ) : (
        <p className="text-sm sm:text-base text-ink-soft">{exam ? '선생님이 마감하면 정답을 볼 수 있어요.' : '다 풀거나 선생님이 마감하면 정답을 볼 수 있어요.'}</p>
      )}

      {open && (
        <div className="flex flex-col gap-2">
          {loading && <p className="text-ink-soft">불러오는 중...</p>}
          {error && <p className="font-bold text-wrong" role="alert">{error}</p>}
          {review?.map((r) => <ReviewRow key={r.question_id} r={r} teacher={teacher} />)}
        </div>
      )}
    </li>
  )
}

function ReviewRow({ r, teacher }: { r: RecordReview; teacher: boolean }) {
  const essay = r.type === 'essay'
  const mark: Mark = r.my_answer == null && r.my_kind == null ? 'none'
    : essay ? (r.my_verdict === 'o' ? 'ok' : r.my_verdict === 'partial' ? 'partial' : r.my_verdict === 'x' ? 'wrong' : 'wait')
    : r.my_correct ? 'ok' : 'wrong'
  const m = MARK[mark]
  const label = sheetLabel(r)
  const mine = r.my_kind == null ? '—' : essay && r.my_kind === 'photo' && !r.my_answer ? '📷 사진·손글씨로 냈어요' : answerText(r.type, r.my_answer, r.multi_choice, r.matching)
  return (
    <div className="rounded-xl bg-sky-light/60 p-3 flex flex-col gap-1.5 break-words">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold">{r.position}번</span>
        {label && <span className="rounded-xl bg-white px-1.5 text-sm font-bold">📄 {label}</span>}
        <span className={`rounded-full border-2 px-2 text-base font-bold ${m.cls}`}>{m.sym} {m.word}</span>
        {r.topic && <span className="text-sm text-ink-soft">🏷 {r.topic}</span>}
      </div>
      {r.prompt_text && <p className="whitespace-pre-wrap text-base text-ink-soft">{r.prompt_text}</p>}
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-base sm:text-lg">
        <span>{teacher ? '학생 답' : '내 답'}: <b className="whitespace-pre-wrap">{mine}</b></span>
        <span>정답: <b className="text-accent whitespace-pre-wrap">{correctText(r.type, r as unknown as ReviewItem, r.multi_choice, r.matching)}</b></span>
      </div>
      {r.explanation && <p className="whitespace-pre-wrap text-base sm:text-lg">💡 {r.explanation}</p>}
      {r.explanation_image && <img src={explanationImageUrl(r.explanation_image)} alt={`${r.position}번 해설 사진`} className="max-h-72 w-auto max-w-full rounded-xl bg-white" />}
    </div>
  )
}
