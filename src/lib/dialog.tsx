// 앱 화면 안에 직접 그리는 확인 창 (브라우저 기본 confirm/alert/prompt 대신)
// 어떤 브라우저는(예: Claude 앱 안 브라우저) 기본 확인 창을 막아서 "취소"로 처리해 버려요.
//   if (!(await ask('지울까요?', { ok: '지우기', danger: true }))) return
//   await tell('저장했어요')
//   const name = await askText('반 이름을 적어 주세요')
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

type Opts = { ok?: string; cancel?: string; danger?: boolean }

function open<T>(render: (done: (v: T) => void) => React.ReactNode): Promise<T> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (v: T) => {
      root.unmount()
      host.remove()
      resolve(v)
    }
    root.render(render(done))
  })
}

function Shell(props: { message: string; children: React.ReactNode; onCancel: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [props])
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 flex flex-col gap-5">
        <p className="whitespace-pre-line text-lg leading-relaxed">{props.message}</p>
        {props.children}
      </div>
    </div>
  )
}

/** 예/아니요 확인. 누르면 true */
export function ask(message: string, opts: Opts = {}): Promise<boolean> {
  return open<boolean>((done) => (
    <Shell message={message} onCancel={() => done(false)}>
      <div className="flex justify-end gap-2">
        <button onClick={() => done(false)} className="rounded-xl border border-line px-5 py-2.5">{opts.cancel ?? '취소'}</button>
        <button
          autoFocus
          onClick={() => done(true)}
          className={`rounded-xl px-5 py-2.5 font-bold text-white ${opts.danger ? 'bg-wrong' : 'bg-accent'}`}
        >
          {opts.ok ?? '확인'}
        </button>
      </div>
    </Shell>
  ))
}

/** 알림 (확인 버튼 하나) */
export function tell(message: string): Promise<void> {
  return open<void>((done) => (
    <Shell message={message} onCancel={() => done()}>
      <div className="flex justify-end">
        <button autoFocus onClick={() => done()} className="rounded-xl bg-accent px-5 py-2.5 font-bold text-white">확인</button>
      </div>
    </Shell>
  ))
}

/** 글자 입력. 취소하면 null */
export function askText(message: string, opts: Opts & { placeholder?: string } = {}): Promise<string | null> {
  return open<string | null>((done) => <TextAsk message={message} opts={opts} done={done} />)
}

function TextAsk({ message, opts, done }: { message: string; opts: Opts & { placeholder?: string }; done: (v: string | null) => void }) {
  const [v, setV] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <Shell message={message} onCancel={() => done(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          done(v)
        }}
        className="flex flex-col gap-4"
      >
        <input ref={ref} value={v} onChange={(e) => setV(e.target.value)} placeholder={opts.placeholder} className="rounded-xl border border-line px-3 py-2 text-lg" />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => done(null)} className="rounded-xl border border-line px-5 py-2.5">{opts.cancel ?? '취소'}</button>
          <button className={`rounded-xl px-5 py-2.5 font-bold text-white ${opts.danger ? 'bg-wrong' : 'bg-accent'}`}>{opts.ok ?? '확인'}</button>
        </div>
      </form>
    </Shell>
  )
}
