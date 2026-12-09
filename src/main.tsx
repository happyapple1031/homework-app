import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import './styles/index.css'
import RoomCodePage from './pages/student/RoomCodePage'
import SeatPage from './pages/student/SeatPage'
import StartPage from './pages/StartPage'

// 화면별로 파일을 나눠서, 학생 태블릿은 학생 화면만 내려받아요 (첫 화면이 빨리 떠요)
const OmrPage = lazy(() => import('./pages/student/OmrPage'))
const RecordPage = lazy(() => import('./pages/student/RecordPage'))
const TeacherGuard = lazy(() => import('./pages/teacher/TeacherGuard'))
const TeacherHomePage = lazy(() => import('./pages/teacher/TeacherHomePage'))
const NewAssignmentPage = lazy(() => import('./pages/teacher/NewAssignmentPage'))
const BoardPage = lazy(() => import('./pages/teacher/BoardPage'))

const Loading = () => <main className="min-h-dvh flex items-center justify-center text-2xl">불러오는 중...</main>

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          {/* 첫 화면: 학생/선생님 고르기 */}
          <Route path="/" element={<StartPage />} />
          {/* 학생 */}
          <Route path="/join" element={<RoomCodePage />} />
          <Route path="/s/:code" element={<SeatPage />} />
          <Route path="/s/:code/:no" element={<OmrPage />} />
          <Route path="/record" element={<RecordPage />} />
          {/* 교사 (로그인 화면은 /teacher 안에 있어요) */}
          <Route path="/teacher/login" element={<Navigate to="/teacher" replace />} />
          <Route path="/teacher" element={<TeacherGuard />}>
            <Route index element={<TeacherHomePage />} />
            <Route path="class/:classId/new" element={<NewAssignmentPage />} />
            <Route path="assignment/:id" element={<BoardPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
)
