// Review (#review; spec 4.2, F-16, F-17): today's due subskills interleaved across
// courses, what comes up next, and open misconceptions to revisit. "Review now"
// opens the reader on the subskill's pages with its review question.
import { Bar } from '../components/Bar.tsx'
import { button, Crumb, LoadError, Page, primaryButton, TopBar, UsageNote } from '../components/Layout.tsx'
import { useApp } from '../lib/appContext.ts'
import { localDate } from '../lib/format.ts'
import { practise } from '../lib/intent.ts'
import { useLoad } from '../lib/load.ts'
import type { Course, Mistake, Skill, StudyDoc } from '../lib/model.ts'
import { routeHash } from '../lib/router.ts'
import { dueLabel, reviewQueue, type QueueItem } from '../tutor/review.ts'

interface CourseData {
  course: Course
  skills: Skill[]
  mistakes: Mistake[]
  docs: StudyDoc[]
}

async function loadReviewData(repo: ReturnType<typeof useApp>['repo']): Promise<CourseData[]> {
  const [courses, docs] = await Promise.all([repo.listCourses(), repo.listDocs()])
  return Promise.all(
    courses.map(async (course) => {
      const [skills, mistakes] = await Promise.all([repo.listSkills(course.id), repo.listMistakes(course.id)])
      return { course, skills, mistakes, docs: docs.filter((d) => d.courseId === course.id) }
    }),
  )
}

function ItemRow({ item, data, today, primary }: { item: QueueItem; data: CourseData[]; today: string; primary: boolean }) {
  const c = data.find((x) => x.course.id === item.courseId)!
  const skill = c.skills.find((s) => s.slug === item.skill.slug)!
  const canOpen = c.docs.length > 0
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1 basis-full sm:basis-auto">
        <p className="font-medium" dir="auto">
          {skill.name}
        </p>
        <p className="text-xs text-slate-500" dir="auto">
          {c.course.name}
        </p>
      </div>
      <span className="flex items-center gap-2 text-xs text-slate-500">
        <Bar level={skill.level} /> {skill.level}/5
      </span>
      <span className={`w-28 text-sm ${item.due < today ? 'text-amber-700 dark:text-amber-400' : 'text-slate-600 dark:text-slate-300'}`}>
        {dueLabel(item.due, today)}
      </span>
      <button
        type="button"
        className={primary ? primaryButton : button}
        disabled={!canOpen}
        title={canOpen ? 'Open its pages and ask one review question' : 'This course has no documents left'}
        onClick={() => practise(skill, c.docs)}
      >
        {primary ? 'Review now' : 'Practise early'}
      </button>
    </li>
  )
}

export default function ReviewPage() {
  const { platform, repo } = useApp()
  const canSave = platform.capabilities.db.available
  const loaded = useLoad('review', () => (canSave ? loadReviewData(repo) : Promise.resolve([])))
  const today = localDate()
  const data = loaded.data ?? []
  const queue = reviewQueue(
    data.map((c) => ({ id: c.course.id, name: c.course.name, skills: c.skills })),
    today,
  )
  const open = data.flatMap((c) => c.mistakes.filter((m) => m.open).map((m) => ({ c, m, skill: c.skills.find((s) => s.slug === m.skillSlug) })))
  const inQueue = data.some((c) => c.skills.some((s) => s.review))
  const later = data
    .flatMap((c) => c.skills.filter((s) => s.review).map((s) => s.review!.due))
    .filter((d) => d > today)
    .sort()[0]

  return (
    <Page>
      <TopBar>
        <Crumb>Review</Crumb>
        <span className="ms-auto">
          <UsageNote />
        </span>
      </TopBar>
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">Review</h1>
        <p className="mb-6 text-sm text-slate-500">
          Subskills at level 3 or above come back after 1, 3, 7 and 14 days. A correct review moves one along; a miss starts it over.
        </p>

        {!canSave && <p className="text-slate-600 dark:text-slate-300">{platform.capabilities.db.reason}</p>}
        {loaded.error && <LoadError message={loaded.error} onRetry={loaded.reload} />}
        {loaded.loading && !loaded.data && <p className="text-slate-500">Loading…</p>}

        {loaded.data && (
          <>
            <section aria-label="Due today" className="mb-8">
              <h2 className="mb-3 font-semibold">
                Due today <span className="font-normal text-slate-500">({queue.due.length})</span>
              </h2>
              {queue.due.length > 0 ? (
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  {queue.due.map((item) => (
                    <ItemRow key={`${item.courseId}:${item.skill.slug}`} item={item} data={data} today={today} primary />
                  ))}
                </ul>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  {inQueue ? (
                    <p>Nothing is due today.{later && ` The next review is ${dueLabel(later, today)} (${later}).`}</p>
                  ) : data.length === 0 ? (
                    <p>
                      No courses yet. <a className="underline" href="#library">Create one in the library</a>, add a lecture and build its skill map.
                    </p>
                  ) : (
                    <p>No subskill is in the review queue yet. One joins when it reaches level 3 in a reader's Check tab.</p>
                  )}
                </div>
              )}
            </section>

            {queue.upcoming.length > 0 && (
              <section aria-label="Coming up" className="mb-8">
                <h2 className="mb-3 font-semibold">Coming up this week</h2>
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  {queue.upcoming.map((item) => (
                    <ItemRow key={`${item.courseId}:${item.skill.slug}`} item={item} data={data} today={today} primary={false} />
                  ))}
                </ul>
              </section>
            )}

            <section aria-label="Open misconceptions">
              <h2 className="mb-3 font-semibold">
                Open misconceptions <span className="font-normal text-slate-500">({open.length})</span>
              </h2>
              {open.length === 0 ? (
                <p className="text-sm text-slate-500">None open. Misconceptions are logged when a check answer shows one.</p>
              ) : (
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  {open.map(({ c, m, skill }) => (
                    <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                      <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                        <p dir="auto">{m.misconception}</p>
                        <p className="text-xs text-slate-500" dir="auto">
                          {skill?.name ?? m.skillSlug} · {c.course.name}
                          {m.pages.slice(0, 3).map((p) => (
                            <a key={`${p.doc}-${p.n}`} className="ms-2 whitespace-nowrap underline" href={routeHash({ name: 'doc', id: p.doc, page: p.n })}>
                              p. {p.n}
                            </a>
                          ))}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={button}
                        disabled={!skill || c.docs.length === 0}
                        title="Ask a fresh question on it; a correct answer closes it"
                        onClick={() => skill && practise(skill, c.docs)}
                      >
                        Revisit
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </Page>
  )
}
