import { supabase } from './supabase'

// 학생 태블릿은 화면에 보이지 않는 익명 계정을 하나 받아요.
// 여러 곳에서 동시에 불러도 계정이 하나만 생기도록 한 번만 실행해요.
let pending: Promise<void> | null = null

export function ensureStudentSession(): Promise<void> {
  if (!pending) {
    pending = (async () => {
      const { data } = await supabase.auth.getSession()
      if (data.session) return
      const { error } = await supabase.auth.signInAnonymously()
      if (error) throw error
    })().catch((e) => {
      pending = null
      throw e
    })
  }
  return pending
}
