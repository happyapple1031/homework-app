// AI가 알려 준 문제 위치로 문제마다 그림을 저절로 잘라 넣기 (12/8)
//  - ② 문제지 사진에 넣은 파일에 있는 문제만 잘라요 (정답지·종이로 푸는 과제는 그대로)
//  - 위치가 조금 어긋날 수 있어서 둘레를 넉넉하게 잡고, 선생님이 이상한 것만 ✂️로 다시 잘라요
import type { Draft } from './drafts'
import { boxToRect, cropImage, loadSheetImage, uploadPromptImage } from './sheet'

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
