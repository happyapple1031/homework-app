// CSV(엑셀) 내보내기. 엑셀에서 한글이 깨지지 않게 맨 앞에 BOM을 붙여요.

type CellValue = string | number | null | undefined

function escape(v: CellValue): string {
  if (v == null) return ''
  let s = String(v)
  // 엑셀이 수식으로 실행하지 않게 (=, +, @ 로 시작하는 답 등). 음수(-5)는 그대로 둬요.
  if (/^[=+@\t\r]/.test(s) || /^-[^\d.]/.test(s)) s = `'${s}`
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`
  return s
}

export function toCsv(rows: CellValue[][]): string {
  return '﻿' + rows.map((r) => r.map(escape).join(',')).join('\r\n')
}

export function downloadCsv(filename: string, rows: CellValue[][]) {
  const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.replace(/[\\/:*?"<>|]/g, '_')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 2026-11-27 10:05:33 */
export function localTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
