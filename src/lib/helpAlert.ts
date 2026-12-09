// 현황판 도움 요청 알림
//  - 새 도움 요청이 오면 "띵" (켜기·끄기, 이 기기에 기억)
//  - 오래(3분) 기다린 학생이 있으면 한 번 더 "띵띵" (학생마다 한 번씩)
//  - 브라우저 탭 제목에 기다리는 수: "(3) 🙋 곱셈 심화 1" (소리를 꺼도 탭 제목은 보여요. 조용하니까요)
// 소리는 파일 없이 브라우저가 직접 만들어요(Web Audio). 브라우저는 화면을 한 번 눌러야 소리를 내게 해 줘요.
import { useEffect, useRef, useState } from 'react'
import type { Cell } from './derive'

const KEY = 'homework.helpSound'
export const LONG_WAIT_SEC = 180

let ctx: AudioContext | null = null
function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') ctx.resume()
    return ctx
  } catch {
    return null
  }
}

// 종소리 한 음: 바탕음 + 배음(2·3·4.2배)을 같이 울리고 천천히 사라지게 → 클릭 소리가 아니라 "띵~"
function bell(a: AudioContext, out: AudioNode, freq: number, t: number, len = 1.1) {
  for (const [mul, vol] of [[1, 1], [2, 0.45], [3, 0.2], [4.2, 0.12]] as const) {
    const o = a.createOscillator()
    const g = a.createGain()
    o.type = 'sine'
    o.frequency.value = freq * mul
    const end = t + len / mul ** 0.5 // 높은 배음은 더 빨리 사라져요
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, end)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(end + 0.05)
  }
}

/** 초인종 같은 "띵~동" (2026-12-09: 짧은 "삑"이 클릭 소리 같다는 선생님 의견). times번 울려요 */
export function ding(times = 1) {
  const a = audio()
  if (!a) return
  // 여러 음이 겹쳐도 소리가 깨지지 않게 크기를 눌러 주고, 전체를 크게
  const comp = a.createDynamicsCompressor()
  const master = a.createGain()
  master.gain.value = 0.8
  comp.connect(master).connect(a.destination)
  for (let i = 0; i < times; i++) {
    const t = a.currentTime + 0.02 + i * 1.0
    bell(a, comp, 784, t) // 솔 "띵"
    bell(a, comp, 622, t + 0.38, 1.4) // 미♭ "동~"
  }
}

/** 소리 켜기·끄기 (기본은 켜짐) */
export function useHelpSound(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) !== 'off')
  return [
    on,
    (v) => {
      localStorage.setItem(KEY, v ? 'on' : 'off')
      setOn(v)
      if (v) ding() // 켤 때 한 번 들려줘요 (이 클릭으로 브라우저가 소리를 허락해요)
    },
  ]
}

/** 도움 요청이 바뀔 때 소리·탭 제목을 맞춰요 */
export function useHelpAlert({ cells, title, now, soundOn, ready }: { cells: Map<string, Cell>; title: string; now: number; soundOn: boolean; ready: boolean }) {
  const seen = useRef<Set<string> | null>(null) // 이미 알린 요청 (처음 불러온 것은 알리지 않아요)
  const reminded = useRef<Set<string>>(new Set()) // 오래 기다려서 한 번 더 알린 요청

  // 브라우저는 페이지를 한 번 눌러야 소리를 허락해요 → 첫 클릭 때 소리 장치를 깨워 둬요
  useEffect(() => {
    const wake = () => audio()
    document.addEventListener('pointerdown', wake, { once: true })
    return () => document.removeEventListener('pointerdown', wake)
  }, [])

  const waiting: { key: string; helpAt: string; going: boolean }[] = []
  for (const [k, c] of cells) if (c.help && c.helpAt) waiting.push({ key: `${k}:${c.helpAt}`, helpAt: c.helpAt, going: c.going })
  const signature = waiting.map((w) => w.key).sort().join('|')

  // 새 요청 → 띵
  useEffect(() => {
    if (!ready) return // 기록을 처음 다 불러오기 전에는 알리지 않아요
    const keys = new Set(signature ? signature.split('|') : [])
    if (seen.current === null) {
      seen.current = keys
      return
    }
    const fresh = [...keys].some((k) => !seen.current!.has(k))
    seen.current = keys
    if (fresh && soundOn) ding()
  }, [signature, soundOn, ready])

  // 오래 기다린 학생 → 띵띵 (학생 요청마다 한 번)
  useEffect(() => {
    if (!ready) return
    let late = false
    for (const w of waiting) {
      if (w.going || reminded.current.has(w.key)) continue
      if (now - Date.parse(w.helpAt) >= LONG_WAIT_SEC * 1000) {
        reminded.current.add(w.key)
        late = true
      }
    }
    if (late && soundOn) ding(2)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, signature, soundOn, ready])

  // 탭 제목
  const count = waiting.length
  useEffect(() => {
    const before = document.title
    document.title = count > 0 ? `(${count}) 🙋 ${title}` : title
    return () => {
      document.title = before
    }
  }, [count, title])
}
