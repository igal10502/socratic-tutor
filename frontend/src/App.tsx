import { BrowserRouter, Route, Routes } from 'react-router'
import CoursePage from './pages/CoursePage'
import LibraryPage from './pages/LibraryPage'
import ReaderPage from './pages/ReaderPage'

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LibraryPage />} />
      <Route path="/courses/:courseId" element={<CoursePage />} />
      <Route path="/documents/:docId" element={<ReaderPage />} />
      <Route path="*" element={<p className="p-6">Not found.</p>} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  )
}
