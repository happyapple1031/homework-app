// AI가 알려 준 문제 위치로 문제마다 그림을 저절로 잘라 넣기 (12/8)
//  - ② 문제지 사진에 넣은 파일에 있는 문제만 잘라요 (정답지·종이로 푸는 과제는 그대로)
//  - 위치가 조금 어긋날 수 있어서 둘레를 넉넉하게 잡고, 선생님이 이상한 것만 ✂️로 다시 잘라요
import type { Draft } from './drafts'
import { boxToRect, cropImage, loadSheetImage, uploadPromptImage } from './sheet'
import { supabase } from './supabase'

export type Placement = { file: number; page: number; box: number[] }

type Located = { file?: number | null; page?: number | null; box?: number[] | null }

/**
 * 넣을 문제(줄 앞 번호 no) → AI 결과의 위치.
 * AI 결과 글은 n번째 문제를 "n …" 줄로 만들어서, 선생님이 줄을 지우거나 고쳐도 번호로 짝을 찾아요
 */
export function placementsFor(nos: (number | null)[], aiQuestions: Located[]): (Placement | null)[] {
  return nos.map((no) => {
    const q = no != null && no >= 1 ? aiQuestions[no - 1] : undefined
    if (!q || !Array.isArray(q.box) || q.box.length !== 4 || q.file == null) return null
    return { file: q.file, page: q.page ?? 0, box: q.box }
  })
}

/**
 * pagesByFile: AI에게 보낸 파일 순서 → ②에 올린 쪽 경로들 (②에 넣지 않은 파일은 없음)
 * 잘라 넣은 문제 수를 돌려줘요. 하나가 실패해도 나머지는 계속해요
 */
export async function autoCropDrafts(
  drafts: Draft[],
  placements: (Placement | null)[],
  pagesByFile: Map<number, string[]>,
  onProgress?: (msg: string) => void,
): Promise<number> {
  const jobs = drafts
    .map((d, i) => ({ d, p: placements[i], path: placements[i] ? pagesByFile.get(placements[i]!.file)?.[placements[i]!.page] : undefined }))
    .filter((j): j is { d: Draft; p: Placement; path: string } => !!j.p && !!j.path && !j.d.promptImage)
  const images = new Map<string, Promise<HTMLImageElement>>()
  const uploaded = new Map<string, Promise<string>>() // 같은 네모(빈칸마다 나눈 문제)는 한 번만 올려요
  let done = 0
  let tried = 0
  for (const j of jobs) {
    onProgress?.(`문제 그림 자르는 중... (${++tried}/${jobs.length})`)
    try {
      const key = `${j.path}|${j.p.box.join(',')}`
      if (!uploaded.has(key)) {
        if (!images.has(j.path)) images.set(j.path, loadSheetImage(j.path))
        const img = await images.get(j.path)!
        uploaded.set(key, cropImage(img, boxToRect(j.p.box, img.naturalWidth, img.naturalHeight)).then(uploadPromptImage))
      }
      const path = await uploaded.get(key)!
      j.d.promptImage = path
      j.d.autoImage = path
      done++
    } catch (e) {
      uploaded.delete(`${j.path}|${j.p.box.join(',')}`)
      console.warn('자동 자르기 실패', e)
    }
  }
  return done
}

// ---------- 이미 넣은 문제를 ② 문제지 사진에서 찾아 자르기 (12/9) ----------
// 한 줄 입력·지난 과제·직접 넣은 문제처럼 AI가 학습지를 읽지 않은 문제도, 버튼 하나로 위치를 찾아 잘라요

/** 위치 찾기에 보낼 문제 (학생 정보 없음: 앱 번호·학습지 번호·문제 글·종류만) */
export type LocateTarget = { no: number; label: string; prompt: string; type: string }

/**
 * ② 문제지 사진(쪽마다 경로)에서 문제들의 위치를 찾아요.
 * 돌려주는 위치의 file = 문제지 쪽 순서(0부터), page = 0
 */
export async function locateOnSheet(sheetPages: string[], targets: LocateTarget[]): Promise<(Placement | null)[]> {
  // 보내는 크기를 줄이려고 쪽마다 긴 변 1400px로 (위치는 0~1000 비율이라 크기와 상관없어요)
  const files = await Promise.all(
    sheetPages.map(async (p) => {
      const img = await loadSheetImage(p).catch(() => {
        throw new Error('문제지 사진을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.')
      })
      const s = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * s)
      c.height = Math.round(img.naturalHeight * s)
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.drawImage(img, 0, 0, c.width, c.height)
      return { mime: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.8).split(',')[1] ?? '' }
    }),
  )
  const { data, error } = await supabase.functions.invoke('parse-worksheet', {
    body: { mode: 'locate', files, questions: targets.map((t, i) => ({ i, ...t })) },
  })
  if (error) {
    const ctx = (error as { context?: Response }).context
    let msg = error.message
    try {
      const body = ctx ? await ctx.json() : null
      if (body?.error) msg = body.error
    } catch { /* 그대로 */ }
    if (msg === 'NOT_TEACHER') msg = '등록된 교사 계정만 쓸 수 있어요.'
    throw new Error(msg)
  }
  // 함수를 다시 붙여 넣기 전(예전 버전)이면 locate를 모르고 학습지 읽기 결과(questions)를 돌려줘요
  if (!Array.isArray(data?.items)) throw new Error('서버 함수(parse-worksheet)를 대시보드에 다시 붙여 넣어야 쓸 수 있어요.')
  return placementsFromItems(targets.length, data.items)
}

/** 서버가 돌려준 [{i, file, box}] → 문제 순서대로 위치 (못 찾은 문제는 null) */
export function placementsFromItems(count: number, items: { i: number; file: number; box: number[] }[]): (Placement | null)[] {
  const out: (Placement | null)[] = Array(count).fill(null)
  for (const it of items) {
    if (Number.isInteger(it.i) && it.i >= 0 && it.i < count && Array.isArray(it.box) && it.box.length === 4) {
      out[it.i] = { file: it.file, page: 0, box: it.box }
    }
  }
  return out
}
