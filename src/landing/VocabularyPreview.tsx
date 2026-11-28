import { useState } from "react";

const WORDS = [
  [
    "Infer",
    "Draw a conclusion",
    "Infer the author’s argument from the evidence.",
  ],
  ["Constraint", "A restriction", "The budget is a constraint on the project."],
  ["Evaluate", "Judge or assess", "Evaluate the strength of the conclusion."],
] as const;

export function VocabularyPreview() {
  const [minutes, setMinutes] = useState(5);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [word, meaning, context] = WORDS[index];
  function chooseTime(n: number) {
    setMinutes(n);
    setIndex(0);
    setFlipped(false);
  }
  function advance() {
    setFlipped(false);
    setIndex((i) => (i + 1) % WORDS.length);
  }
  return (
    <section className="vocab" id="vocabulary">
      <div className="wrap vocab-inner">
        <div>
          <div
            className="eyebrow"
            style={{ color: "#3c5a3e", marginBottom: 28 }}
          >
            Vocabulary · On the go
          </div>
          <h2>
            5–10<small>minutes. Anywhere.</small>
          </h2>
          <p>Recall a word. Use it in context.</p>
          <div className="time-toggle" aria-label="Choose a session length">
            {[5, 10].map((n) => (
              <button
                key={n}
                aria-pressed={minutes === n}
                onClick={() => chooseTime(n)}
              >
                {n} min
              </button>
            ))}
          </div>
        </div>
        <div className="vocab-demo">
          <div className="stacked-card">
            <span className="tiny">Context practice</span>
            <b>Infer</b>
            <p>Draw a conclusion from evidence.</p>
          </div>
          <div className="phone">
            <div className="phone-top">
              <span>NUEThub</span>
              <span>Vocabulary</span>
            </div>
            <div className="phone-stats">
              <span>{minutes}-minute session</span>
              <span>{index + 1} / 3</span>
            </div>
            <div className="microbar" style={{ flex: "none" }}>
              <i style={{ width: `${((index + 1) / 3) * 100}%` }} />
            </div>
            <div className="flash-wrap">
              <button
                className={"flash" + (flipped ? " flipped" : "")}
                aria-pressed={flipped}
                aria-label="Flip vocabulary card"
                onClick={() => setFlipped((v) => !v)}
              >
                <span className="flash-face">
                  <span>RECALL</span>
                  <b>{word}</b>
                  <span>Tap to reveal</span>
                </span>
                <span className="flash-face flash-back">
                  <b>{meaning}</b>
                  <span>{context}</span>
                </span>
              </button>
            </div>
            <div className="ratings">
              <button onClick={() => setFlipped(false)}>Review again</button>
              <button onClick={advance}>Got it</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
