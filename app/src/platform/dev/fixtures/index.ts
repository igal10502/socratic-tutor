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
  cheatSheet: [
    '## Scheduling (mock cheat sheet)',
    '- **Round robin:** each ready process runs at most one quantum $q$, then goes to the back of the queue. [p.5]',
    '- Worst-case wait: $(n-1)q$.',
    '',
    '| Algorithm | Preemptive | Starvation |',
    '|---|---|---|',
    '| FCFS | no | no |',
    '| RR | yes | no |',
    '',
    '## 5 things most likely to cost points',
    '1. Forgetting that a new arrival joins the back of the queue.',
  ].join('\n'),
  draw: ['The ready queue at t = 0 (mock):', '', '```mermaid', 'flowchart LR', '  P1["P1 (10 ms)"] --> P2["P2 (4 ms)"] --> P3["P3 (6 ms)"] --> CPU[CPU, q = 4 ms]', '```'].join('\n'),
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
  // Search by meaning (F-25): keeps the first three candidates, with a reason.
  meaning: (input: string) => {
    const ids = [...input.matchAll(/^\[(d\d+p\d+)\] ([^\n]*?), p\.(\d+):/gm)].slice(0, 3)
    return {
      results: ids.map((m, i) => ({ id: m[1], reason: `${i === 0 ? 'Explains this directly' : 'Related'}: ${m[2]} p. ${m[3]} covers it. (mock)` })),
      note: ids.length ? null : 'Try the names used on the slides. (mock)',
    }
  },
  // Step-through traces (F-24 code, F-37 a figure with a region per step).
  trace: (input: string) =>
    input.includes('the process shown in the')
      ? {
          title: 'The ready queue feeding the CPU (mock)',
          code: '',
          language: '',
          steps: [
            { label: 'Start', explain: 'Three processes wait in the **ready queue**. (mock)', state: [{ name: 'queue', value: 'P1, P2, P3' }, { name: 'CPU', value: 'idle' }], changed: [], line: null, region: [0, 0, 0.5, 1], question: null },
            {
              label: 'Dispatch',
              explain: 'The dispatcher gives the CPU to the head of the queue. (mock)',
              state: [{ name: 'queue', value: 'P2, P3' }, { name: 'CPU', value: 'P1' }],
              changed: ['queue', 'CPU'],
              line: null,
              region: [0.4, 0, 0.6, 1],
              question: { prompt: 'Who gets the CPU first?', choices: ['P1', 'P3', 'The shortest job'], answer: 0, why: 'Round robin serves the queue in arrival order.' },
            },
            { label: 'Quantum ends', explain: 'After q ms, P1 goes back to the end of the queue. (mock)', state: [{ name: 'queue', value: 'P2, P3, P1' }, { name: 'CPU', value: 'idle' }], changed: ['queue', 'CPU'], line: null, region: [0, 0, 1, 1], question: null },
          ],
        }
      : {
          title: 'Round robin, q = 2 (mock)',
          code: 'queue = deque(jobs)\nwhile queue:\n    pid, left = queue.popleft()\n    run(pid, min(q, left))\n    if left > q:\n        queue.append((pid, left - q))',
          language: 'python',
          steps: [
            { label: 't = 0', explain: 'The queue starts as A(3), B(2). (mock)', state: [{ name: 'queue', value: 'A(3), B(2)' }, { name: 't', value: '0' }], changed: ['queue'], line: 1, region: null, question: null },
            {
              label: 't = 0',
              explain: 'A is taken from the front of the queue. (mock)',
              state: [{ name: 'queue', value: 'B(2)' }, { name: 'pid, left', value: 'A, 3' }, { name: 't', value: '0' }],
              changed: ['queue', 'pid, left'],
              line: 3,
              region: null,
              question: { prompt: 'Which job runs first?', choices: ['A', 'B (it is shorter)'], answer: 0, why: 'Round robin takes the front of the queue, not the shortest job.' },
            },
            { label: 't = 2', explain: 'A runs for one quantum (2 ms). (mock)', state: [{ name: 'queue', value: 'B(2)' }, { name: 't', value: '2' }], changed: ['t'], line: 4, region: null, question: null },
            {
              label: 't = 2',
              explain: 'A still needs 1 ms, so it goes to the back of the queue. (mock)',
              state: [{ name: 'queue', value: 'B(2), A(1)' }, { name: 't', value: '2' }],
              changed: ['queue'],
              line: 6,
              region: null,
              question: { prompt: 'What is the queue now?', choices: ['A(1), B(2)', 'B(2), A(1)', 'B(2)'], answer: 1, why: 'A rejoins at the back, behind B.' },
            },
            { label: 't = 4', explain: 'B runs 2 ms and finishes. (mock)', state: [{ name: 'queue', value: 'A(1)' }, { name: 't', value: '4' }], changed: ['queue', 't'], line: 4, region: null, question: null },
          ],
        },
  // Final assessment (F-20): one question per numbered line of the plan.
  assessQuestions: (input: string) => {
    const skills = [...input.matchAll(/^\d+\. Subskill "([^"]+)"/gm)].map((m) => m[1])
    return {
      questions: skills.map((s, i) => ({
        question: `**Q${i + 1} (${s})**: with quantum q = 3 ms and jobs A(5), B(2), C(4) arriving together, when does B finish? (mock)`,
        expected: 'A runs 0-3, B 3-5 (finishes at 5), C 5-8, then A 8-10, C 10-11.',
        rubric: 'Arrival order, one quantum each; B finishes at 5 ms.',
      })),
    }
  },
  // Grades every answer by keyword, like the check grade; skipped answers are wrong.
  assessGrade: (input: string) => {
    const answers = [...input.matchAll(/User answer:\n"""\n([\s\S]*?)\n"""/g)].map((m) => m[1].toLowerCase())
    return {
      results: answers.map((a) =>
        a.includes('wrong') || a === '(skipped)'
          ? { verdict: 'wrong', misconception: 'thinks the shortest job runs first in round robin', feedback: 'Round robin serves jobs in arrival order. (mock)' }
          : a.includes('partial')
            ? { verdict: 'partial', feedback: 'Right order, wrong finish time. (mock)' }
            : { verdict: 'correct', feedback: 'Right. (mock)' },
      ),
      topGaps: ['Finish times in round robin (mock)', 'Choosing the quantum (mock)', 'Deadlock conditions (mock)'],
      examEstimate: input.includes('examEstimate": "<markdown') ? 'About **70%**: answers lose points for missing units. (mock)' : null,
    }
  },
  flashcards: {
    cards: [
      { front: 'What is a **time quantum**?', back: 'The longest a process runs before round robin preempts it. (mock)', skill: 'Round robin' },
      { front: 'Worst-case wait in round robin with $n$ processes?', back: '$(n-1)\\cdot q$ (mock)', skill: 'Round robin' },
      { front: 'Name the four Coffman conditions.', back: 'Mutual exclusion, hold and wait, no preemption, circular wait. (mock)', skill: 'Deadlock' },
      { front: 'מהו מצב "מוכן"?', back: 'התהליך מחכה למעבד (ready). (mock)', skill: 'Process states' },
    ],
  },
  practice: {
    problems: [
      { skill: 'Round robin', level: 2, problem: 'Trace round robin with q = 2 for A(3), B(4). When does each finish? (mock)', answer: 'A 0-2, B 2-4, A 4-5 (done at 5), B 5-7 (done at 7).' },
      { skill: 'Deadlock', level: 1, problem: 'Define deadlock in one sentence. (mock)', answer: 'A set of processes each waiting for a resource held by another in the set.' },
      { skill: 'Process states', level: 2, problem: 'A running process asks for disk I/O. Which state does it go to? (mock)', answer: 'Waiting (blocked) until the I/O completes.' },
    ],
  },
  // Mock grading: an answer containing wrong or partial gets that verdict.
  grade: (input: string) => {
    // Only the quoted answer (the JSON template after it also says "partial" and "wrong").
    const answer = (/User answer:\n"""\n([\s\S]*?)\n"""/.exec(input)?.[1] ?? '').toLowerCase()
    if (input.includes('photo of their hand-drawn work') && !answer.includes('wrong'))
      return { verdict: 'correct', feedback: 'I read your drawing: the Gantt chart is right, and P2 finishes at 8 ms. (mock)' }
    if (answer.includes('wrong'))
      return { verdict: 'wrong', misconception: 'thinks the shortest job runs first in round robin', feedback: 'Not quite: round robin serves processes in **arrival order**, one quantum each. (mock)' }
    if (answer.includes('partial')) return { verdict: 'partial', feedback: 'The order is right, but P2 finishes at 8 ms, not 4. (mock)' }
    return { verdict: 'correct', feedback: 'Right: arrival order decides the first round, and P2 finishes at 8 ms. (mock)' }
  },
}
