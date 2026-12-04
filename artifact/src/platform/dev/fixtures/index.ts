// Scripted replies for the dev mock platform (A-03). No network, no model.
// Shapes follow SPEC.md section 7.2; later phases add fixtures as calls land.

export const TEXT_FIXTURES: Record<string, string> = {
  default: [
    '## Round-robin scheduling (mock answer)',
    '',
    'This is a **scripted reply** from the dev platform. On claude.ai the tutor writes this. [p.1]',
    '',
    '- Each process gets a time slice $q$.',
    '- When the slice ends, it goes to the back of the ready queue. [p.2]',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[Ready queue] --> B[CPU for q ms] --> A',
    '```',
  ].join('\n'),
  pong: 'pong',
}

export const JSON_FIXTURES: Record<string, unknown> = {
  default: { ok: true },
  vision: {
    summary: 'A slide with one diagram of a ready queue feeding the CPU.',
    figures: [
      {
        id: 'f1',
        kind: 'diagram',
        bbox: [0.1, 0.3, 0.8, 0.4],
        caption: 'Round-robin ready queue',
        whatItShows: 'Processes cycling between the ready queue and the CPU.',
        explanation: 'Each arrow is one scheduling step; a process returns to the queue when its slice ends.',
        keyTerms: ['time slice', 'ready queue', 'preemption'],
      },
    ],
  },
  skillMap: {
    subskills: [
      { name: 'Process states', pages: [1, 2] },
      { name: 'Round robin', parent: 'Scheduling', pages: [3, 4] },
    ],
  },
  question: {
    question: 'With q = 4 ms, in what order do P1(10), P2(4), P3(6) first get the CPU?',
    kind: 'trace',
    targetLevel: 2,
    expected: 'P1, P2, P3',
    rubric: 'Correct order of first dispatch.',
  },
  grade: {
    verdict: 'correct',
    hintLevelUsed: 0,
    sameKindAsLastFail: false,
    feedback: 'Right: arrival order decides the first round.',
  },
}
