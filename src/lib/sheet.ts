// 문제지 사진: 종이 없이 태블릿으로 문제를 보고 풀 때, 학생 화면에 띄울 사진들 (018 SQL)
// 해설 사진과 같은 'explanations' 저장소(공개, 무작위 이름)의 교사 폴더에 JPEG로 올려요.
// PDF는 쪽마다 사진으로 바꿔서 올려요 (학생 태블릿에서 PDF가 안 열리는 경우가 많아서).

import { supabase } from './supabase'
import { canvasToBlob, downscale } from './image'

const BUCKET = 'explanations'
const MAX_SIDE = 2000 // 글씨가 또렷할 만큼 (긴 변)
const MAX_PAGES = 20

export const sheetUrl = (path: string) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl

async function myUid(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const uid = data.session?.user.id
  if (!uid) throw new Error('다시 로그인해 주세요.')
  return uid
}

async function uploadJpeg(uid: string, blob: Blob): Promise<string> {
  const path = `${uid}/sheet-${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return path
}

/** PDF 쪽마다 JPEG로 (pdf.js는 필요할 때만 불러와요) */
async function pdfToJpegs(file: File, onProgress?: (msg: string) => void): Promise<Blob[]> {
  const pdfjs = await import('pdfjs-dist')
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const doc = await task.promise
  if (doc.numPages > MAX_PAGES) {
    await task.destroy()
    throw new Error(`${file.name}: ${MAX_PAGES}쪽까지만 넣을 수 있어요 (지금 ${doc.numPages}쪽)`)
  }
  const out: Blob[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    onProgress?.(`${file.name} ${i}/${doc.numPages}쪽 바꾸는 중...`)
    const page = await doc.getPage(i)
    const base = page.getViewport({ scale: 1 })
    const scale = MAX_SIDE / Math.max(base.width, base.height)
    const vp = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(vp.width)
    canvas.height = Math.round(vp.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise
    out.push(await canvasToBlob(canvas, 0.85))
  }
  await task.destroy()
  return out
}

/** 고른 파일들(사진·PDF)을 올리고 경로들을 순서대로 돌려줘요 */
export async function uploadSheetFiles(files: File[], onProgress?: (msg: string) => void): Promise<string[]> {
  return (await uploadSheetFilesByFile(files, onProgress)).flat()
}

/** 위와 같지만 파일마다 나눠서 돌려줘요: [파일][쪽] = 경로 (AI가 알려 준 "몇 번째 파일 몇 쪽"에 맞춰 자를 때) */
export async function uploadSheetFilesByFile(files: File[], onProgress?: (msg: string) => void): Promise<string[][]> {
  const uid = await myUid()
  const out: string[][] = []
  let count = 0
  for (const file of files) {
    const paths: string[] = []
    out.push(paths)
    if (file.size === 0) throw new Error(`${file.name}: 파일 내용이 비어서 들어왔어요. 크롬·엣지 같은 보통 브라우저에서 다시 올려 주세요.`)
    const name = file.name.toLowerCase()
    if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
      for (const blob of await pdfToJpegs(file, onProgress)) {
        onProgress?.(`올리는 중... (${++count}장)`)
        paths.push(await uploadJpeg(uid, blob))
      }
    } else if (file.type.startsWith('image/')) {
      onProgress?.(`올리는 중... (${++count}장)`)
      paths.push(await uploadJpeg(uid, await downscale(file, MAX_SIDE, 0.85)))
    } else {
      throw new Error(`${file.name}: 사진이나 PDF만 올릴 수 있어요`)
    }
  }
  return out
}

/**
 * 더는 안 쓰는 문제지 사진 지우기.
 * [복사해서 새 과제]로 만든 다른 과제가 같은 사진을 쓰고 있으면 남겨 둬요.
 * exceptAssignment: 지금 고치는(또는 지우는) 과제는 "다른 과제"에서 빼요
 */
export async function removeUnusedSheetFiles(paths: string[], exceptAssignment?: string) {
  if (paths.length === 0) return
  let q = supabase.from('assignments').select('sheet_pages').overlaps('sheet_pages', paths)
  if (exceptAssignment) q = q.neq('id', exceptAssignment)
  const { data, error } = await q
  if (error) return // 018 SQL 전이거나 못 읽으면 지우지 않아요 (남는 편이 안전)
  const stillUsed = new Set((data ?? []).flatMap((r) => (r.sheet_pages as string[] | null) ?? []))
  const removable = paths.filter((p) => !stillUsed.has(p))
  if (removable.length) await supabase.storage.from(BUCKET).remove(removable)
}

// ---------- 문제마다 보일 그림 (019 SQL: questions.prompt_image) ----------

/** 문제 그림 하나 올리기 (잘라 낸 조각이나 고른 사진) */
export async function uploadPromptImage(blob: Blob): Promise<string> {
  const uid = await myUid()
  const path = `${uid}/prompt-${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return path
}

type Rect = { x: number; y: number; w: number; h: number }

/** 문제지 사진 불러오기 (잘라 그릴 수 있게) */
export async function loadSheetImage(path: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.crossOrigin = 'anonymous' // 공개 저장소라 잘라 그려도 돼요
  img.src = sheetUrl(path)
  await img.decode()
  return img
}

/**
 * AI가 알려 준 네모 [ymin, xmin, ymax, xmax] (쪽 전체 = 0~1000) → 원본 픽셀 네모.
 * 위치가 조금 어긋나도 문제가 잘리지 않게 둘레를 pad(0~1000 기준)만큼 넉넉하게 잡아요
 */
export function boxToRect(box: number[], W: number, H: number, pad = 20): Rect {
  const [y0, x0, y1, x1] = box
  const cl = (v: number) => Math.min(1000, Math.max(0, v))
  const left = (cl(x0 - pad) / 1000) * W
  const top = (cl(y0 - pad) / 1000) * H
  const right = (cl(x1 + pad) / 1000) * W
  const bottom = (cl(y1 + pad) / 1000) * H
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** 문제지 사진에서 네모 부분만 잘라 JPEG로 (rect는 원본 픽셀 기준) */
export async function cropSheet(path: string, rect: Rect): Promise<Blob> {
  return cropImage(await loadSheetImage(path), rect)
}

export function cropImage(img: HTMLImageElement, rect: Rect): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(rect.w))
  canvas.height = Math.max(1, Math.round(rect.h))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height)
  return canvasToBlob(canvas, 0.88)
}

/** 더는 안 쓰는 문제 그림 지우기 (복사한 다른 과제의 문제가 쓰면 남겨요) */
export async function removeUnusedPromptImages(paths: string[], exceptAssignment?: string) {
  if (paths.length === 0) return
  let q = supabase.from('questions').select('prompt_image').in('prompt_image', paths)
  if (exceptAssignment) q = q.neq('assignment_id', exceptAssignment)
  const { data, error } = await q
  if (error) return
  const stillUsed = new Set((data ?? []).map((r) => r.prompt_image as string))
  const removable = paths.filter((p) => !stillUsed.has(p))
  if (removable.length) await supabase.storage.from(BUCKET).remove(removable)
}
