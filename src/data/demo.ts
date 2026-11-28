import type { Question, Stage, MockPaper, Word } from "../domain/types";
import { remaining } from "../features/mocks";
import { store } from "../app/store";

export const subjects = ["Mathematics", "Critical Thinking", "Problem Solving"];

export const short = ["Math", "CT", "PS"];

export const topicLists = [
  [
    "Algebra",
    "Functions",
    "Geometry",
    "Percentages",
    "Probability",
    "Sequences",
  ],
  [
    "Assumptions",
    "Conclusions",
    "Flaws",
    "Strengthen / weaken",
    "Logical inference",
    "Argument structure",
  ],
  [
    "Data interpretation",
    "Rates",
    "Cost comparison",
    "Scheduling",
    "Ratios",
    "Optimization",
  ],
];

export const mk = (
  id: string,
  s: number,
  t: string,
  d: string,
  p: string,
  o: string[],
  a: number,
  e: string,
): Question => ({
  id,
  subject: s,
  topic: t,
  difficulty: d,
  prompt: p,
  options: o,
  answer: a,
  explanation: e,
  published: true,
});

export function numq(id, s, t, d, p, a, wrong, e) {
  let opts = [a, ...wrong].map(String);
  opts = [...new Set(opts)];
  let k = 1;
  while (opts.length < 5) {
    const v = String(Number(a) + k++);
    if (!opts.includes(v)) opts.push(v);
  }
  opts = opts.slice(0, 5);
  let r = id.split("").reduce((n, c) => n + c.charCodeAt(0), 0) % 5;
  opts = opts.slice(r).concat(opts.slice(0, r));
  return mk(id, s, t, d, p, opts, opts.indexOf(String(a)), e);
}

export function math(n, id) {
  let t = n % 6,
    k = 2 + n,
    d = ["Easy", "Medium", "Hard"][Math.floor(n / 6) % 3];
  if (t === 0) {
    let a = k + 1,
      b = 3 + (n % 5),
      v = a * k + b;
    return numq(
      id,
      0,
      "Algebra",
      d,
      "Find x if " + a + "x + " + b + " = " + v + ".",
      k,
      [k - 1, k + 1, k + 2, k + 3],
      "Subtract " +
        b +
        " from both sides, then divide by " +
        a +
        ". x = " +
        k +
        ".",
    );
  }
  if (t === 1) {
    let a = k,
      b = (n % 5) + 2,
      x = (n % 4) + 2,
      v = a * x + b;
    return numq(
      id,
      0,
      "Functions",
      d,
      "If f(x) = " + a + "x + " + b + ", find f(" + x + ").",
      v,
      [v - a, v + b, v + 1, v + 5],
      "Substitute x = " +
        x +
        ": " +
        a +
        " × " +
        x +
        " + " +
        b +
        " = " +
        v +
        ".",
    );
  }
  if (t === 2) {
    let a = k + 3,
      b = k + 6,
      v = a * b;
    return numq(
      id,
      0,
      "Geometry",
      d,
      "A rectangle is " +
        a +
        " cm long and " +
        b +
        " cm wide. What is its area in cm²?",
      v,
      [a + b, 2 * (a + b), v - a, v + b],
      "Area equals length × width = " + v + ".",
    );
  }
  if (t === 3) {
    let a = (k + 1) * 1000,
      b = [10, 20, 25][n % 3],
      v = (a * (100 - b)) / 100;
    return numq(
      id,
      0,
      "Percentages",
      d,
      "An item priced at " +
        a +
        " KZT is discounted by " +
        b +
        "%. What is the sale price?",
      v,
      [a, a - v, v + 200, v - 100],
      a + " × (1 − " + b + "/100) = " + v + " KZT.",
    );
  }
  if (t === 4) {
    let a = k,
      b = k + 2,
      v = a + 1;
    return mk(
      id,
      0,
      "Probability",
      d,
      "A bag contains " +
        a +
        " red and " +
        b +
        " blue counters. One counter is chosen at random. What is the probability it is red?",
      [
        a + "/" + b,
        b + "/" + (a + b),
        a + "/" + (a + b),
        "1/" + (a + b),
        v + "/" + (a + b),
      ],
      2,
      "There are " +
        (a + b) +
        " counters in total, of which " +
        a +
        " are red.",
    );
  }
  let a = k,
    b = (n % 4) + 2,
    v = a + 7 * b;
  return numq(
    id,
    0,
    "Sequences",
    d,
    "An arithmetic sequence starts " +
      a +
      ", " +
      (a + b) +
      ", " +
      (a + 2 * b) +
      ". What is the 8th term?",
    v,
    [v - b, v + b, v + 2 * b, a + 8],
    "The eighth term is " + a + " + 7 × " + b + " = " + v + ".",
  );
}

export const ctBase = [
  [
    "Assumptions",
    "A school argues that extending library hours will improve exam results because students will spend more time studying. Which assumption is required?",
    [
      "Every student prefers the library",
      "Additional study time can improve results",
      "The library has more books than other schools",
      "Exam results depend only on reading",
      "All students study at night",
    ],
    1,
    "The claim connects extra study time to better results. That connection requires study time to be beneficial.",
  ],
  [
    "Conclusions",
    "All students who passed the selection test received an email. Dana passed the selection test. Which statement follows?",
    [
      "Dana received an email",
      "Dana is the only student who passed",
      "Everyone who got an email passed",
      "Dana applied late",
      "No other student received an email",
    ],
    0,
    "Passing implies receiving an email; Dana passed, so she received one.",
  ],
  [
    "Flaws",
    "A company introduces flexible hours and its sales rise. The manager concludes that flexible hours caused the increase. What is the flaw?",
    [
      "The argument measures sales",
      "It confuses correlation with causation",
      "It uses too many explanations",
      "It assumes employees dislike flexibility",
      "It proves its conclusion",
    ],
    1,
    "The increase may be due to other factors. The sequence alone does not demonstrate causation.",
  ],
  [
    "Strengthen / weaken",
    "A city claims a new bus route will reduce car journeys. Which evidence most strengthens the claim?",
    [
      "Buses are painted blue",
      "Many drivers on that route say they would switch to buses",
      "The city has several parks",
      "Fuel was cheaper last year",
      "The bus company hired a designer",
    ],
    1,
    "Evidence that existing drivers would switch to buses supports a reduction in car journeys.",
  ],
  [
    "Logical inference",
    "Every ceramic item in a shop is handmade. Some handmade items are imported. What must be true?",
    [
      "All ceramic items are imported",
      "No handmade items are ceramic",
      "All imported items are ceramic",
      "Every ceramic item is handmade",
      "Some ceramic items must be imported",
    ],
    3,
    "The first statement is guaranteed; the overlap between ceramic and imported items is unknown.",
  ],
  [
    "Argument structure",
    "Regular exercise improves concentration. Students who concentrate learn more efficiently. Therefore, exercise may improve learning efficiency. What is the conclusion?",
    [
      "Students are always efficient",
      "Exercise may improve learning efficiency",
      "Exercise improves concentration",
      "All students exercise",
      "Concentration is unnecessary",
    ],
    1,
    "The conclusion is the claim supported by the two premises.",
  ],
  [
    "Assumptions",
    "A store decides to reduce prices because it expects total revenue to increase. Which assumption is necessary?",
    [
      "Selling more units will sufficiently offset the lower price",
      "All customers have the same income",
      "The store sells only one product",
      "Competitors will raise prices",
      "Costs never change",
    ],
    0,
    "Revenue equals price times quantity. A sufficient increase in volume is needed to offset the lower price.",
  ],
  [
    "Flaws",
    'A student says, "No one I know uses public transport, so nobody in our city uses it." What is the main weakness?',
    [
      "The conclusion is based on a small, unrepresentative sample",
      "The sample is too large",
      "Public transport cannot be measured",
      "The conclusion is true by definition",
      "The argument includes a contradiction",
    ],
    0,
    "A small personal sample cannot reliably represent the entire city.",
  ],
  [
    "Strengthen / weaken",
    "A researcher claims quiet classrooms increase test scores. Which result would weaken this?",
    [
      "Quiet classrooms have fewer distractions",
      "Students prefer comfortable chairs",
      "A controlled study finds no score difference between quiet and ordinary rooms",
      "Some classrooms have windows",
      "The school uses textbooks",
    ],
    2,
    "A controlled study finding no improvement directly challenges the claimed effect.",
  ],
  [
    "Logical inference",
    "If a document is approved, it is archived. A document was not archived. What follows?",
    [
      "It was approved",
      "It was not approved",
      "It was deleted",
      "It was printed",
      "It was received yesterday",
    ],
    1,
    "If approved then archived. Not archived implies not approved by contraposition.",
  ],
  [
    "Conclusions",
    "A team can enter an event only if it registers by Friday. Team K registered on Saturday. What follows?",
    [
      "Team K entered the event",
      "Team K cannot enter under this rule",
      "All teams registered late",
      "Registration is optional",
      "The event is cancelled",
    ],
    1,
    "The team missed a necessary condition for entry.",
  ],
  [
    "Argument structure",
    "Local vegetables require less transport than imported vegetables. Transport uses energy. Therefore buying local vegetables can reduce transport energy. Which statement is a premise?",
    [
      "Buying local vegetables can reduce transport energy",
      "Transport uses energy",
      "Buying imported vegetables is illegal",
      "All vegetables are local",
      "Energy is free",
    ],
    1,
    "The claim that transport uses energy is a premise that supports the conclusion.",
  ],
];

export function ct(n, id) {
  const contexts = [
    "school",
    "public library",
    "sports club",
    "training centre",
    "university society",
    "museum",
    "community centre",
    "study group",
    "research team",
    "local council",
    "workshop",
    "science club",
    "debate society",
    "language centre",
    "volunteer group",
    "book club",
    "arts centre",
    "student council",
    "charity",
    "college",
    "theatre",
    "technology club",
    "youth centre",
    "business club",
    "music society",
    "design team",
    "environment club",
    "student association",
    "history club",
    "exam centre",
    "drama club",
    "youth council",
  ];
  let place = contexts[Math.floor(n / 6) % contexts.length],
    t = n % 6,
    d = ["Easy", "Medium", "Hard"][Math.floor(n / 6) % 3],
    round = Math.floor(n / 6) + 1;
  let x;
  if (t === 0)
    x = [
      "A " +
        place +
        " considers extending its opening hours, expecting exam results to improve because visitors can study longer. Which assumption is required?",
      [
        "Visitors may use additional opening time for effective study",
        "All visitors have identical schedules",
        "The building is the largest in town",
        "Exam grades depend only on library access",
        "Every visitor studies at night",
      ],
      0,
      "The argument depends on additional study time being useful, not merely available.",
    ];
  else if (t === 1)
    x = [
      "All participants who complete workshop " +
        round +
        " at the " +
        place +
        " receive a certificate. Mira completed the workshop. Which conclusion follows?",
      [
        "Mira received a certificate",
        "Everyone who received a certificate completed the workshop",
        "Mira was the only participant",
        "Mira led the workshop",
        "No one else completed it",
      ],
      0,
      "Completion is sufficient for receiving a certificate.",
    ];
  else if (t === 2)
    x = [
      "Membership at a " +
        place +
        " increased after an advertising campaign. Its manager claims the campaign alone caused the increase. What is the flaw?",
      [
        "It proves causation",
        "It overlooks other possible causes",
        "It assumes membership fell",
        "It uses a representative sample",
        "It ignores membership entirely",
      ],
      1,
      "A change after an intervention does not establish that the intervention alone caused it.",
    ];
  else if (t === 3)
    x = [
      "The " +
        place +
        " predicts that replacing paper sign-ups with an online form will reduce queues. Which evidence strengthens this prediction?",
      [
        "The form is difficult to find",
        "Many people can complete the form before arriving",
        "The building has large windows",
        "The centre opens on weekends",
        "Paper remains available",
      ],
      1,
      "Completing registration before arrival directly reduces the work and waiting at the desk.",
    ];
  else if (t === 4)
    x = [
      "Every registered member of the " +
        place +
        " has an access card. Arman does not have an access card. What must follow?",
      [
        "Arman is registered",
        "Arman is not registered",
        "Arman is a staff member",
        "Arman never visited the building",
        "All visitors have access cards",
      ],
      1,
      "If registered implies card, not having a card implies not registered (contraposition).",
    ];
  else
    x = [
      "A " +
        place +
        " has limited seats. Online workshops do not require physical seats. Therefore online workshops can help more participants attend. Which statement is a premise?",
      [
        "Online workshops can help more participants attend",
        "Online workshops do not require physical seats",
        "Every participant prefers online meetings",
        "Seats are unlimited",
        "All workshops must be online",
      ],
      1,
      "The statement about physical seats is supporting evidence, not the conclusion.",
    ];
  return mk(id, 1, topicLists[1][t], d, x[0], x[1], x[2], x[3]);
}

export function ps(n, id) {
  let t = n % 6,
    k = 2 + n,
    d = ["Easy", "Medium", "Hard"][Math.floor(n / 6) % 3];
  if (t === 0) {
    let a = 40 + k * 10,
      b = a + 20;
    return numq(
      id,
      2,
      "Data interpretation",
      d,
      "A shop sold " +
        a +
        " books on Monday and " +
        b +
        " on Tuesday. How many more books were sold on Tuesday?",
      b - a,
      [a, b, 10, 30],
      "Subtract Monday from Tuesday: " + b + " − " + a + " = " + (b - a) + ".",
    );
  }
  if (t === 1) {
    let a = 45 + k * 5,
      b = 2 + (n % 3),
      v = a * b;
    return numq(
      id,
      2,
      "Rates",
      d,
      "A cyclist travels at " +
        a +
        " km/h for " +
        b +
        " hours. How far does the cyclist travel in kilometres?",
      v,
      [a + b, v - a, v + a, v + 10],
      "Distance = speed × time = " + v + " km.",
    );
  }
  if (t === 2) {
    let q = k + 3,
      a = 120 * q,
      b = 100 * q + 200,
      v = Math.min(a, b);
    return numq(
      id,
      2,
      "Cost comparison",
      d,
      "Store A charges 120 KZT per pencil. Store B charges 100 KZT per pencil plus 200 KZT delivery. What is the minimum total cost for " +
        q +
        " pencils?",
      v,
      [Math.max(a, b), 100 * q, 120 * q + 200, v + 100],
      "Compare " + a + " KZT with " + b + " KZT and choose the smaller.",
    );
  }
  if (t === 3) {
    let h = 8 + (k % 3),
      m = 10 + (n % 4) * 5,
      x = 35 + (n % 3) * 10,
      v = h * 60 + m + x;
    let time = (v) =>
      Math.floor(v / 60) + ":" + String(v % 60).padStart(2, "0");
    return mk(
      id,
      2,
      "Scheduling",
      d,
      "A meeting begins at " +
        time(h * 60 + m) +
        " and lasts " +
        x +
        " minutes. When does it end?",
      [time(v - 10), time(v), time(v + 10), time(v + 20), time(v - 20)],
      1,
      "Add " + x + " minutes to the starting time to obtain " + time(v) + ".",
    );
  }
  if (t === 4) {
    let a = k,
      b = k + 2,
      n2 = 3 + (n % 4),
      v = a * n2;
    return numq(
      id,
      2,
      "Ratios",
      d,
      "Red and blue tiles are in the ratio " +
        a +
        ":" +
        b +
        ". There are " +
        (a + b) * n2 +
        " tiles in total. How many are red?",
      v,
      [b * n2, a + b, v + 1, v + 3],
      "One ratio unit equals " +
        n2 +
        ", so red tiles = " +
        a +
        " × " +
        n2 +
        " = " +
        v +
        ".",
    );
  }
  let a = k + 5,
    b = k + 3,
    capacity = 4,
    v = Math.ceil((a + b) / capacity);
  return numq(
    id,
    2,
    "Optimization",
    d,
    "A group of " +
      a +
      " adults and " +
      b +
      " children needs taxis. Each taxi carries up to 4 passengers. What is the minimum number of taxis?",
    v,
    [v - 1, v + 1, v + 2, a + b],
    "Divide " + (a + b) + " by 4 and round up: " + v + ".",
  );
}

export const gen = [math, ct, ps];

export const bankSeed: Question[] = subjects.flatMap((_, s) =>
  Array.from({ length: 18 }, (_, i) =>
    gen[s](i, "B" + s + "-" + String(i + 1).padStart(2, "0")),
  ),
);

export const stages: Stage[] = subjects.flatMap((_, s) =>
  topicLists[s].map((topic, i) => ({
    id: "P" + s + "-" + i,
    subject: s,
    topic,
    title: topic,
    desc: [
      "Foundation",
      "Core practice",
      "Advanced practice",
      "Checkpoint",
      "Application",
      "Mastery",
    ][i],
    questions: Array.from({ length: 4 }, (_, j) =>
      gen[s](i + j * 6 + 24, "P" + s + "-" + i + "-" + j),
    ),
  })),
);

export const mockSeed: MockPaper[] = [
  {
    id: "M1",
    title: "Full simulation 01",
    kind: "full",
    published: true,
    sections: [
      {
        title: "Mathematics",
        duration: 3600,
        questions: Array.from({ length: 30 }, (_, i) =>
          math(i + 60, "M1-A-" + i),
        ),
      },
      {
        title: "Critical Thinking & Problem Solving",
        duration: 3600,
        questions: Array.from({ length: 30 }, (_, i) =>
          gen[(i % 2) + 1](i + 60, "M1-B-" + i),
        ),
      },
    ],
  },
  {
    id: "M2",
    title: "Mathematics · Section 01",
    kind: "math",
    published: true,
    sections: [
      {
        title: "Mathematics",
        duration: 3600,
        questions: Array.from({ length: 30 }, (_, i) =>
          math(i + 105, "M2-" + i),
        ),
      },
    ],
  },
  {
    id: "M3",
    title: "Thinking skills · Section 01",
    kind: "thinking",
    published: true,
    sections: [
      {
        title: "Critical Thinking & Problem Solving",
        duration: 3600,
        questions: Array.from({ length: 30 }, (_, i) =>
          gen[(i % 2) + 1](i + 130, "M3-" + i),
        ),
      },
    ],
  },
];

export const wordsSeed: Word[] = (
  [
    [
      "Assumption",
      "предположение",
      "An idea accepted as true without proof.",
      "The argument rests on the ___ that prices will remain stable.",
      "Assumption",
      ["consequence", "assumption", "contradiction", "evidence"],
    ],
    [
      "Infer",
      "делать вывод",
      "To reach a conclusion from evidence.",
      "From the figures, we can ___ that demand has increased.",
      "Infer",
      ["dismiss", "infer", "prevent", "assume"],
    ],
    [
      "Consistent",
      "последовательный",
      "Not contradictory; remaining the same.",
      "The results are ___ with the original prediction.",
      "Consistent",
      ["random", "irrelevant", "consistent", "unlikely"],
    ],
    [
      "Flaw",
      "недостаток",
      "A weakness or mistake in reasoning.",
      "Identify the main ___ in the author’s argument.",
      "Flaw",
      ["flaw", "premise", "sample", "quantity"],
    ],
    [
      "Justify",
      "обосновывать",
      "To give reasons or evidence for a claim.",
      "The writer must ___ the proposed solution.",
      "Justify",
      ["oppose", "justify", "omit", "reduce"],
    ],
    [
      "Implication",
      "следствие",
      "A possible effect or consequence of something.",
      "A higher cost is one ___ of the new rule.",
      "Implication",
      ["premise", "implication", "assumption", "contrast"],
    ],
    [
      "Evidence",
      "доказательство",
      "Facts that support or challenge a claim.",
      "Strong ___ is needed to support this conclusion.",
      "Evidence",
      ["opinion", "evidence", "guess", "contrast"],
    ],
    [
      "Ambiguous",
      "двусмысленный",
      "Having more than one possible interpretation.",
      "The wording is ___, so two interpretations are possible.",
      "Ambiguous",
      ["precise", "ambiguous", "valid", "certain"],
    ],
    [
      "Sufficient",
      "достаточный",
      "Enough to meet a requirement.",
      "The evidence is not ___ to establish a cause.",
      "Sufficient",
      ["sufficient", "similar", "different", "frequent"],
    ],
    [
      "Deduce",
      "выводить логически",
      "To derive a conclusion through reasoning.",
      "Use the clues to ___ the correct answer.",
      "Deduce",
      ["deduce", "describe", "measure", "repeat"],
    ],
    [
      "Relevant",
      "относящийся к делу",
      "Directly connected with the issue being considered.",
      "Choose the most ___ fact for the argument.",
      "Relevant",
      ["minor", "irrelevant", "relevant", "unusual"],
    ],
    [
      "Contradict",
      "противоречить",
      "To be inconsistent with another statement.",
      "The new figures ___ the earlier claim.",
      "Contradict",
      ["confirm", "contradict", "explain", "repeat"],
    ],
  ] as [string, string, string, string, string, string[]][]
).map((w, i) => ({
  id: "V" + i,
  word: w[0],
  translation: w[1],
  definition: w[2],
  sentence: w[3],
  answer: w[4],
  options: w[5],
  published: true,
}));
