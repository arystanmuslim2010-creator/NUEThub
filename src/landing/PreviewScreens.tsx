import { useEffect, useState } from "react";
type ScreenProps = {
  active: boolean;
  reduced: boolean;
  jump: (scene: number) => void;
};
function QuestionNumbers({
  total,
  answered,
  flagged = false,
}: {
  total: number;
  answered: number;
  flagged?: boolean;
}) {
  return (
    <>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={i < answered ? "done" : i === answered ? "now" : ""}
          style={
            flagged && i === answered
              ? { outline: "2px solid #ba975c" }
              : undefined
          }
        >
          {i + 1}
        </span>
      ))}
    </>
  );
}

export function DashboardPreview({ active, reduced, jump }: ScreenProps) {
  return (
    <article
      className={"screen" + (active ? " active" : "")}
      id="screen0"
      inert={!active && !reduced}
    >
      <div className="app-dashboard-hero">
        <div>
          <div
            className="eyebrow"
            style={{ color: "rgb(190, 209, 188)", fontSize: "9px" }}
          >
            Your preparation
          </div>
          <h3>Prepare with purpose.</h3>
          <div className="s-muted">Your next study session starts here.</div>
        </div>
        <div className="day-box">
          <div className="s-muted">Exam countdown</div>
          <b>42 days</b>
          <div className="s-muted">Illustrative date</div>
        </div>
      </div>
      <div className="metrics">
        <div className="metric-card">
          <div className="s-label">Questions solved</div>
          <b>128</b>
          <div className="s-muted">Demo attempts</div>
        </div>
        <div className="metric-card">
          <div className="s-label">Accuracy</div>
          <b>76%</b>
          <div className="s-muted">First attempts</div>
        </div>
        <div className="metric-card">
          <div className="s-label">Best mock</div>
          <b>42 / 60</b>
          <div className="s-muted">Sample raw score</div>
        </div>
        <div className="metric-card">
          <div className="s-label">Stages done</div>
          <b>8 / 24</b>
          <div className="s-muted">Study path</div>
        </div>
      </div>
      <div className="dash-bottom">
        <div className="panel">
          <div className="panel-title">Your preparation by subject</div>
          <div className="subject-line">
            <span>Mathematics</span>
            <div className="microbar">
              <i style={{ width: "74%" }}></i>
            </div>
            <b>74%</b>
          </div>
          <div className="subject-line">
            <span>Critical thinking</span>
            <div className="microbar">
              <i style={{ width: "61%" }}></i>
            </div>
            <b>61%</b>
          </div>
          <div className="subject-line">
            <span>Problem solving</span>
            <div className="microbar">
              <i style={{ width: "50%" }}></i>
            </div>
            <b>50%</b>
          </div>
        </div>
        <div className="panel">
          <div className="panel-title">Today's focus</div>
          <div className="s-muted">Practice Path · Mathematics</div>
          <h3
            style={{
              fontSize: "18px",
              letterSpacing: "-0.04em",
              marginTop: "8px",
              marginRight: "0px",
              marginBottom: "11px",
              marginLeft: "0px",
            }}
          >
            Algebra &amp; functions
          </h3>
          <button className="small-button" onClick={() => jump(1)}>
            Continue practice
          </button>
        </div>
      </div>
    </article>
  );
}

export function PathPreview({
  active,
  reduced,
  jump,
  adaptive,
  onAdaptive,
}: ScreenProps & { adaptive: boolean; onAdaptive: (value: boolean) => void }) {
  return (
    <article
      className={"screen" + (active ? " active" : "")}
      id="screen1"
      inert={!active && !reduced}
    >
      <div className="screen-top">
        <div>
          <div className="s-muted">Practice Path</div>
          <h3 className="screen-title">Your study route</h3>
        </div>
        <button
          className="switch-demo"
          id="adaptive"
          aria-pressed={adaptive}
          onClick={() => onAdaptive(!adaptive)}
        >
          <i></i> Adaptive
        </button>
      </div>
      <div className="screen-path">
        <div className="path-map">
          <div className="s-label" id="pathMode">
            {adaptive ? "Adaptive practice route" : "Fixed milestones"}
          </div>
          <svg
            className="path-track"
            viewBox="0 0 400 168"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M28 77 C145 77 106 31 190 31 S268 77 370 77 M190 31 V133"></path>
            <path
              className="adaptive-line"
              id="adaptiveLine"
              style={{ opacity: adaptive ? 1 : 0 }}
              d="M28 77 Q116 77 190 133 T370 77"
            ></path>
          </svg>
          <div className="path-node node-a">
            <b>Algebra ✓</b>
            <span>Completed</span>
          </div>
          <div
            className={"path-node node-b" + (!adaptive ? " current" : "")}
            style={{
              transform: adaptive ? "translateY(-7px) scale(.94)" : "none",
            }}
          >
            <b>Functions</b>
            <span>Stage 2</span>
          </div>
          <div className="path-node node-c">
            <b>Geometry</b>
            <span>Stage 3</span>
          </div>
          <div
            className={"path-node node-d" + (adaptive ? " current" : "")}
            style={{
              transform: adaptive ? "translateY(-13px) scale(1.07)" : "none",
            }}
            id="adaptiveNode"
          >
            <b>Percentages</b>
            <span>Review</span>
          </div>
        </div>
        <div className="route-info">
          <div>
            <span className="eyebrow">Next up</span>
            <h3 id="nextTopic">{adaptive ? "Percentages" : "Functions"}</h3>
            <p className="s-muted" id="routeNote">
              {adaptive
                ? "Review a weaker skill before moving forward."
                : "Follow the fixed sequence of topics."}
            </p>
          </div>
          <button className="small-button" onClick={() => jump(2)}>
            Start practice
          </button>
        </div>
      </div>
    </article>
  );
}

export function PracticePreview({ active, reduced, jump }: ScreenProps) {
  const [answer, setAnswer] = useState<number | null>(null);
  return (
    <article
      className={"screen" + (active ? " active" : "")}
      id="screen2"
      inert={!active && !reduced}
    >
      <div className="screen-top">
        <div>
          <div className="s-muted">Mathematics · Algebra</div>
          <h3 className="screen-title">Daily practice</h3>
        </div>
        <span className="demo-label">Preview question</span>
      </div>
      <div className="question-grid">
        <div className="q-card">
          <div className="row">
            <span className="s-label">Question 4 of 12</span>
            <span className="s-muted">Medium</span>
          </div>
          <div className="q-text">If 3x + 7 = 22, what is x?</div>
          <div className="options" id="options">
            <button
              className={"option" + (answer === 4 ? " wrong" : "")}
              data-answer="4"
              aria-pressed={answer === 4}
              onClick={() => setAnswer(4)}
            >
              <b>A</b> 4
            </button>
            <button
              className={"option" + (answer === 5 ? " selected" : "")}
              data-answer="5"
              aria-pressed={answer === 5}
              onClick={() => setAnswer(5)}
            >
              <b>B</b> 5
            </button>
            <button
              className={"option" + (answer === 6 ? " wrong" : "")}
              data-answer="6"
              aria-pressed={answer === 6}
              onClick={() => setAnswer(6)}
            >
              <b>C</b> 6
            </button>
            <button
              className={"option" + (answer === 7 ? " wrong" : "")}
              data-answer="7"
              aria-pressed={answer === 7}
              onClick={() => setAnswer(7)}
            >
              <b>D</b> 7
            </button>
          </div>
          <div
            className="explanation"
            id="answerExplanation"
            aria-live="polite"
          >
            {answer === null
              ? "Select an answer for instant feedback."
              : answer === 5
                ? "Correct. Subtract 7, then divide 15 by 3. x = 5."
                : "Not quite. Subtract 7 from both sides, then divide by 3."}
          </div>
        </div>
        <div className="side-box">
          <div className="row">
            <h3>Session progress</h3>
            <strong>3/12</strong>
          </div>
          <div className="microbar">
            <i style={{ width: "25%" }}></i>
          </div>
          <div className="symbol-grid" id="practiceNumbers">
            <QuestionNumbers total={12} answered={3} />
          </div>
          <div className="s-muted">
            Work through questions at your own pace.
          </div>
          <button
            className="small-button secondary-btn"
            onClick={() => jump(3)}
          >
            Explore mock tests
          </button>
        </div>
      </div>
    </article>
  );
}

export function ExamPreview({ active, reduced, jump }: ScreenProps) {
  const [seconds, setSeconds] = useState(39 * 60 + 58);
  const [selected, setSelected] = useState<string | null>(null);
  const [flagged, setFlagged] = useState(false);
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(
      () => setSeconds((s) => Math.max(0, s - 1)),
      1000,
    );
    return () => window.clearInterval(t);
  }, [active]);
  return (
    <article
      className={"screen" + (active ? " active" : "")}
      id="screen3"
      inert={!active && !reduced}
    >
      <div className="screen-top">
        <div>
          <div className="s-muted">Mock examination · Section 1</div>
          <h3 className="screen-title">Exam mode</h3>
        </div>
        <div className="timer" id="timer">
          {Math.floor(seconds / 60) +
            ":" +
            String(seconds % 60).padStart(2, "0")}
        </div>
      </div>
      <div className="mock-grid">
        <div className="q-card">
          <div className="row">
            <span className="s-label">Question 8 of 20</span>
            <button
              className="flag"
              aria-pressed={flagged}
              id="flag"
              onClick={() => setFlagged((f) => !f)}
            >
              {flagged ? "Flagged" : "Flag question"}
            </button>
          </div>
          <div className="q-text">
            A price of 240 is reduced by 15%. What is the new price?
          </div>
          <div className="options" id="mockOptions">
            <button
              className={"option" + (selected === "A" ? " selected" : "")}
              aria-pressed={selected === "A"}
              onClick={() => setSelected("A")}
            >
              <b>A</b> 204
            </button>
            <button
              className={"option" + (selected === "B" ? " selected" : "")}
              aria-pressed={selected === "B"}
              onClick={() => setSelected("B")}
            >
              <b>B</b> 216
            </button>
            <button
              className={"option" + (selected === "C" ? " selected" : "")}
              aria-pressed={selected === "C"}
              onClick={() => setSelected("C")}
            >
              <b>C</b> 225
            </button>
            <button
              className={"option" + (selected === "D" ? " selected" : "")}
              aria-pressed={selected === "D"}
              onClick={() => setSelected("D")}
            >
              <b>D</b> 196
            </button>
          </div>
          <div className="s-muted" style={{ marginTop: "12px" }}>
            Answers and explanations are hidden until the exam ends.
          </div>
        </div>
        <div className="side-box">
          <div className="row">
            <h3 style={{ fontSize: "14px" }}>Questions</h3>
            <span className="s-muted">7 answered</span>
          </div>
          <div className="symbol-grid" id="mockNumbers">
            <QuestionNumbers total={20} answered={7} flagged={flagged} />
          </div>
          <div className="s-muted">Timed sections · Flag and revisit</div>
          <button className="small-button" onClick={() => jump(4)}>
            View sample report
          </button>
        </div>
      </div>
    </article>
  );
}

export function AnalyticsPreview({
  active,
  reduced,
}: Pick<ScreenProps, "active" | "reduced">) {
  return (
    <article
      className={"screen" + (active ? " active" : "")}
      id="screen4"
      inert={!active && !reduced}
    >
      <div className="screen-top">
        <div>
          <div className="s-muted">Analytics</div>
          <h3 className="screen-title">Your progress, in focus.</h3>
        </div>
        <span className="demo-label">Example data</span>
      </div>
      <div className="analysis-grid">
        <div className="panel chart-panel">
          <div className="row">
            <div>
              <div className="s-label">First-attempt accuracy</div>
              <div className="big-score">76%</div>
            </div>
            <span className="demo-label">Last 7 sessions</span>
          </div>
          <svg
            viewBox="0 0 370 155"
            aria-label="Illustrative increasing practice accuracy"
          >
            <path
              className="gridline"
              d="M0 30H370M0 70H370M0 110H370M0 150H370"
            ></path>
            <path
              className="chartfill"
              d="M0 139L62 110L123 118L185 75L247 87L308 46L370 27V155H0Z"
            ></path>
            <path
              className="chartline"
              id="chartLine"
              d="M0 139L62 110L123 118L185 75L247 87L308 46L370 27"
            ></path>
          </svg>
          <div className="row s-muted">
            <span>Session 1</span>
            <span>Session 7</span>
          </div>
        </div>
        <div className="panel">
          <div className="panel-title">Topic breakdown</div>
          <div className="bar-list">
            <div>
              <div className="row">
                <span>Algebra</span>
                <strong>86%</strong>
              </div>
              <div className="microbar">
                <i style={{ width: "86%" }}></i>
              </div>
            </div>
            <div>
              <div className="row">
                <span>Functions</span>
                <strong>73%</strong>
              </div>
              <div className="microbar">
                <i style={{ width: "73%" }}></i>
              </div>
            </div>
            <div>
              <div className="row">
                <span>Logical inference</span>
                <strong>54%</strong>
              </div>
              <div className="microbar">
                <i style={{ width: "54%" }}></i>
              </div>
            </div>
          </div>
          <div className="explanation">Focus next: Logical inference.</div>
        </div>
      </div>
    </article>
  );
}
