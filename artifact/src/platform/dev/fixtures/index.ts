// Scripted replies for the dev mock platform (A-03). No network, no model.
// Shapes follow SPEC.md section 7.2; keys match CallSpec.fixture in tutor/calls.ts.

export const TEXT_FIXTURES: Record<string, string> = {
  default: [
    '## Round-robin scheduling (mock answer)',
    '',
    'This is a **scripted reply** from the dev platform; on claude.ai the tutor writes this. [p.1]',
    '',
    '### Why it exists',
    'Without time slices, one long process can starve the others. [p.2]',
    '',
    '### Precise definition',
    'Each ready process runs for at most one quantum $q$, then goes to the back of the queue. With $n$ processes the wait before a turn is at most $(n-1)q$:',
    '',
    '$$W_{max} = (n - 1) \\cdot q$$',
    '',
    '### Step by step',
    '| Time | Running | Queue after |',
    '|---|---|---|',
    '| 0-4 | P1 | P2, P3, P1 |',
    '| 4-8 | P2 | P3, P1 |',
    '',
    '```mermaid',
    'flowchart LR',
    '  R[Ready queue] -->|dispatch| C[CPU for q ms]',
    '  C -->|quantum ends| R',
    '  C -->|done| X[Exit]',
    '```',
    '',
    '```python',
    'from collections import deque',
    'def round_robin(bursts, q):',
    '    queue = deque(enumerate(bursts))',
    '    while queue:',
    '        pid, left = queue.popleft()',
    '        if left > q:',
    '            queue.append((pid, left - q))',
    '```',
    '',
    'Questions so far? See also [p.3].',
  ].join('\n'),
  chat: 'Good question (mock). The quantum $q$ is the longest a process runs before it is preempted. [p.1]',
  pong: 'pong',
}

/** A fixture may depend on the whole request text (e.g. the mock grade reads the answer). */
export type JsonFixture = unknown | ((input: string) => unknown)

export const JSON_FIXTURES: Record<string, JsonFixture> = {
  default: { ok: true },
  // A page with no text layer (a scan) also gets the text "read" from it (F-22).
  vision: (input: string) => ({
    ...(input.includes('(no extractable text on this page)')
      ? { ocrText: 'Lecture notes (scanned, mock)\nRound robin: every process runs for at most one quantum q.\nתזמון סבב: כל תהליך רץ לכל היותר קוונטום אחד.' }
      : {}),
    summary: 'A slide with a diagram of a ready queue feeding the CPU, and a small table. (mock)',
    figures: [
      {
        id: 'f1',
        kind: 'diagram',
        bbox: [0.05, 0.05, 0.6, 0.12],
        caption: 'Slide heading area',
        whatItShows: 'Processes cycling between the ready queue and the CPU.',
        explanation: 'Each arrow is one scheduling step; a process returns to the queue when its slice ends.',
        keyTerms: ['time slice', 'ready queue', 'preemption'],
      },
      {
        id: 'f2',
        kind: 'table',
        bbox: [0.05, 0.3, 0.55, 0.35],
        caption: 'Body lines',
        whatItShows: 'A table of processes and burst times.',
        explanation: 'Rows are processes; columns are arrival and burst time.',
        keyTerms: ['burst time'],
      },
    ],
  }),
  skillMap: {
    subskills: [
      { name: 'Process states', pages: [1, 2, 3, 4] },
      { name: 'Round robin', parent: 'CPU scheduling', pages: [5, 6, 7, 8] },
      { name: 'Deadlock', pages: [9, 10, 11, 12] },
    ],
  },
  question: {
    question: 'With quantum q = 4 ms, in what order do **P1 (10 ms)**, **P2 (4 ms)** and **P3 (6 ms)** first get the CPU, and when does P2 finish? (mock)',
    expected: 'P1 runs 0-4, P2 4-8 (finishes at 8), P3 8-12, then P1 again.',
    rubric: 'Order P1, P2, P3 for the first round; P2 finishes at 8 ms.',
    hints: ['Look at the arrival order on the slide.', 'Each process runs at most one quantum before going to the back of the queue.', 'With q = 2 and two jobs A(3), B(2): A 0-2, B 2-4 (done), A 4-5.'],
  },
  // Mock grading: an answer containing wrong or partial gets that verdict.
  grade: (input: string) => {
    // Only the quoted answer (the JSON template after it also says "partial" and "wrong").
    const answer = (/User answer:\n"""\n([\s\S]*?)\n"""/.exec(input)?.[1] ?? '').toLowerCase()
    if (answer.includes('wrong'))
      return { verdict: 'wrong', misconception: 'thinks the shortest job runs first in round robin', feedback: 'Not quite: round robin serves processes in **arrival order**, one quantum each. (mock)' }
    if (answer.includes('partial')) return { verdict: 'partial', feedback: 'The order is right, but P2 finishes at 8 ms, not 4. (mock)' }
    return { verdict: 'correct', feedback: 'Right: arrival order decides the first round, and P2 finishes at 8 ms. (mock)' }
  },
}
