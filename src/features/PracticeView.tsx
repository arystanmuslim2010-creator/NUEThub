import type { ReactNode } from "react";
import { bar, btn, header, icon, tag } from "../components/ui";

interface PracticeViewProps {
  title: string;
  index: number;
  items: { id: string; tone: string }[];
  attempted: number;
  subject?: string;
  topic?: string;
  difficulty?: string;
  questionLabel?: string;
  prompt?: ReactNode;
  options?: { id: string; body: ReactNode }[];
  selected?: string | null;
  feedback?: { correct: boolean; optionId: string | null; explanation: ReactNode };
  busy?: boolean;
  readOnly?: boolean;
  marked?: boolean;
  onBack: () => void;
  onJump: (position: number) => void;
  onChoose?: (optionId: string) => void;
  onCheck?: () => void;
  onFinish?: () => void;
  onBookmark?: () => void;
  onReport?: () => void;
  status?: ReactNode;
}

export function PracticeView({ title, index, items, attempted, subject, topic, difficulty, questionLabel, prompt, options,
  selected, feedback, busy, readOnly, marked, onBack, onJump, onChoose, onCheck, onFinish, onBookmark, onReport, status,
}: PracticeViewProps) {
  const last = index === items.length - 1;
  return (
    <div className="wrap">
      {header("Practice session", title, readOnly ? "Review your checked answers." :
        "Choose an answer. Feedback is available immediately after checking.",
      btn(<>{icon("back", 14)} Back</>, onBack, "outline"))}
      {status}
      <div className="main-split">
        <div className="card" aria-busy={busy}>
          {options ? (
            <>
              <div className="row between wraprow">
                <div className="chips">
                  {subject && tag(subject)}
                  {topic && tag(topic)}
                  {difficulty && tag(difficulty)}
                </div>
                {onBookmark && btn(<>{icon("bookmark", 15)} {marked ? "Saved" : "Save"}</>,
                  onBookmark, "outline smallbtn", { disabled: busy })}
              </div>
              {onReport && <button className="textbtn" disabled={busy}
                style={{ marginTop: "12px" }} onClick={onReport}>Report an issue</button>}
              <p className="small muted" style={{ marginTop: "17px" }}>
                Question {index + 1} of {items.length}{questionLabel ? " · " + questionLabel : ""}
              </p>
              <div className="question">{prompt}</div>
              <div className="answers">
                {options.map((option, position) => {
                  const tone = feedback ? option.id === feedback.optionId ? "correct" : option.id === selected ? "wrong" : ""
                    : option.id === selected ? "selected" : "";
                  return (
                    <button key={option.id} className={"answer " + tone} disabled={busy || readOnly || Boolean(feedback)}
                      onClick={() => onChoose?.(option.id)} aria-pressed={option.id === selected}>
                      <span className="letter">{String.fromCharCode(65 + position)}</span>
                      <span>{option.body}</span>
                    </button>
                  );
                })}
              </div>
              {feedback && <div className={"explain " + (feedback.correct ? "" : "wrong")}>
                <b>{feedback.correct ? "Correct answer" : "Not quite — here’s why"}</b>
                <div style={{ marginTop: "5px" }}>{feedback.explanation}</div>
              </div>}
            </>
          ) : <p role="status">This question is unavailable.</p>}
          <div className="line" />
          <div className="row between wraprow">
            {btn("Previous", () => onJump(index - 1), "outline", { disabled: busy || index === 0 })}
            <div className="row wraprow">
              {onCheck && options && !readOnly && !feedback
                ? btn("Check answer", onCheck, "primary", { disabled: busy || !selected })
                : last && onFinish
                  ? btn("Finish practice", onFinish, "primary", { disabled: busy })
                  : btn(<>Next question {icon("arrow", 14)}</>, () => onJump(index + 1), "primary",
                    { disabled: busy || last })}
            </div>
          </div>
        </div>
        <div className="stack">
          <div className="card">
            <div className="row between">
              <h3>Session progress</h3>
              {tag(attempted + " / " + items.length)}
            </div>
            <div style={{ margin: "15px 0" }}>{bar(attempted / items.length * 100, true)}</div>
            <div className="palette">
              {items.map((item, position) => (
                <button key={item.id} className={"qnum " + (position === index ? "current" : item.tone)}
                  disabled={busy} aria-label={"Question " + (position + 1)}
                  aria-current={position === index ? "step" : undefined} onClick={() => onJump(position)}>
                  {position + 1}
                </button>
              ))}
            </div>
            {onFinish && <><div className="line" />{btn("Finish session", onFinish, "outline", {
              disabled: busy, style: { width: "100%" },
            })}</>}
          </div>
          <div className="notice">
            Learning mode · grading and explanations are immediate. Mock Tests use a separate timed mode.
          </div>
        </div>
      </div>
    </div>
  );
}

export function PracticeScoreView({ correct, total, answered, returnTo, stageNotice, onBack, onRetry, onReview }: {
  correct: number; total: number; answered: number; returnTo: string; stageNotice?: ReactNode;
  onBack: () => void; onRetry?: () => void; onReview?: () => void;
}) {
  return (
    <div className="wrap">
      {header("Session complete", "Your results", "Review your progress and continue preparing.")}
      <div className="card" style={{ maxWidth: "700px" }}>
        <div className="eyebrow">RAW PRACTICE RESULT</div>
        <div className="metric" style={{ fontSize: "58px" }}>{correct} <small>/ {total}</small></div>
        {bar(correct / total * 100, true)}
        <p className="muted" style={{ margin: "20px 0" }}>
          {answered} checked · {correct} correct · {total - answered} unanswered
        </p>
        {stageNotice && <div className="notice">{stageNotice}</div>}
        <div className="row wraprow" style={{ marginTop: "20px" }}>
          {btn("Return to " + returnTo, onBack, "primary")}
          {onRetry && btn("Retry", onRetry, "outline")}
          {onReview && btn("Review answers", onReview, "outline")}
        </div>
      </div>
    </div>
  );
}
