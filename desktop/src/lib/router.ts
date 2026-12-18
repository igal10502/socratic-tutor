// Hash router (SPEC.md 4.4): only `#name` hashes work in an artifact (ASCII letters,
// digits, hyphens). No `#/path`, no query strings, no pushState, no react-router.
import { useEffect, useState } from 'react'

export type Route =
  | { name: 'library' }
  | { name: 'course'; id: string }
  | { name: 'doc'; id: string; page: number }
  | { name: 'read'; page: number } // a PDF opened without saving (A-02)
  | { name: 'review' }
  | { name: 'assess'; id: string }
  | { name: 'aids'; id: string }
  | { name: 'notfound'; hash: string }

/** Record ids are UUIDs: lowercase hex and hyphens. */
const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'
const COURSE_RE = new RegExp(`^course-${ID}$`)
const DOC_RE = new RegExp(`^doc-${ID}-p(\\d{1,5})$`)
const READ_RE = /^read-p(\d{1,5})$/
const ASSESS_RE = new RegExp(`^assess-${ID}$`)
const AIDS_RE = new RegExp(`^aids-${ID}$`)

/** Names the host reserves; we never use them (SPEC.md 4.4). */
const RESERVED = /^(settings|sidebar|customize|upgrade|downloads|comment-.*)$/

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '')
  if (h === '' || h === 'library') return { name: 'library' }
  if (h === 'review') return { name: 'review' }
  let m = COURSE_RE.exec(h)
  if (m) return { name: 'course', id: m[1] }
  m = DOC_RE.exec(h)
  if (m) return { name: 'doc', id: m[1], page: Math.max(1, Number(m[2])) }
  m = READ_RE.exec(h)
  if (m) return { name: 'read', page: Math.max(1, Number(m[1])) }
  m = ASSESS_RE.exec(h)
  if (m) return { name: 'assess', id: m[1] }
  m = AIDS_RE.exec(h)
  if (m) return { name: 'aids', id: m[1] }
  return { name: 'notfound', hash: h }
}

export function routeHash(route: Exclude<Route, { name: 'notfound' }>): string {
  let h: string
  switch (route.name) {
    case 'library':
      h = 'library'
      break
    case 'review':
      h = 'review'
      break
    case 'course':
      h = `course-${route.id}`
      break
    case 'doc':
      h = `doc-${route.id}-p${Math.max(1, Math.floor(route.page))}`
      break
    case 'read':
      h = `read-p${Math.max(1, Math.floor(route.page))}`
      break
    case 'assess':
      h = `assess-${route.id}`
      break
    case 'aids':
      h = `aids-${route.id}`
      break
  }
  if (!/^[A-Za-z0-9-]+$/.test(h) || RESERVED.test(h)) throw new Error(`not a valid route hash: ${h}`)
  return `#${h}`
}

export function navigate(route: Exclude<Route, { name: 'notfound' }>): void {
  const hash = routeHash(route)
  if (location.hash !== hash) location.hash = hash
}

/** The current route; re-renders on every hashchange. */
export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseHash(location.hash))
    window.addEventListener('hashchange', onChange)
    onChange()
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
