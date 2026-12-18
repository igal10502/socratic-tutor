import { lazy, Suspense } from 'react'
import { AiSettings } from './components/AiSettings.tsx'
import { DevPanel } from './components/DevPanel.tsx'
import { Page, TopBar } from './components/Layout.tsx'
import { AppProvider } from './lib/app.tsx'
import { useRoute } from './lib/router.ts'
import CoursePage from './pages/CoursePage.tsx'
import LibraryPage from './pages/LibraryPage.tsx'
import ReviewPage from './pages/ReviewPage.tsx'

// Course-wide tools load when opened.
const AssessPage = lazy(() => import('./pages/AssessPage.tsx'))
const AidsPage = lazy(() => import('./pages/AidsPage.tsx'))
import type { DevPlatform } from './platform/devPlatform.ts'
import type { Platform } from './platform/types.ts'

// pdf.js and react-pdf only load when a reader opens.
const DocReader = lazy(() => import('./pages/ReaderPage.tsx').then((m) => ({ default: m.DocReader })))
const LocalReader = lazy(() => import('./pages/ReaderPage.tsx').then((m) => ({ default: m.LocalReader })))

function Placeholder({ text }: { text: string }) {
  return (
    <Page>
      <TopBar />
      <p className="p-6">
        {text}{' '}
        <a className="underline" href="#library">
          Go to the library
        </a>
      </p>
    </Page>
  )
}

function Routes() {
  const route = useRoute()
  switch (route.name) {
    case 'library':
      return <LibraryPage />
    case 'course':
      return <CoursePage key={route.id} courseId={route.id} />
    case 'doc':
      return <DocReader id={route.id} page={route.page} />
    case 'read':
      return <LocalReader page={route.page} />
    case 'review':
      return <ReviewPage />
    case 'assess':
      return <AssessPage key={route.id} courseId={route.id} />
    case 'aids':
      return <AidsPage key={route.id} courseId={route.id} />
    case 'notfound':
      return <Placeholder text="There is nothing at this address." />
  }
}

export default function App({ platform }: { platform: Platform }) {
  return (
    <AppProvider platform={platform}>
      <Suspense
        fallback={
          <Page>
            <p className="p-6 text-slate-500">Loading…</p>
          </Page>
        }
      >
        <Routes />
      </Suspense>
      {platform.kind === 'dev' && <DevPanel platform={platform as DevPlatform} />}
      {platform.kind === 'desktop' && window.studydesk && <AiSettings bridge={window.studydesk} />}
    </AppProvider>
  )
}
