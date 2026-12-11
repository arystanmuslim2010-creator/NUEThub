import { useState, type ReactNode } from "react";
import { bar, btn, icon } from "../components/ui";
import { DiamondField } from "../landing/DiamondField";
import "./practice-interior.css";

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
  const [progressOpen, setProgressOpen] = useState(false);
  return (
    <div className="wrap practice-interior">
      <header className="quiz-header"><div><h1>{questionLabel || title}</h1>
        <p>{[subject, topic, difficulty].filter(Boolean).join(" · ") || title}</p></div>
        {btn(readOnly ? "Back" : "Save & exit", onBack, "outline")}</header>
      {status}
      <div className="quiz-layout">
        <div className="quiz-sheet" aria-busy={busy}>
          {options ? (
            <>
              <p className="quiz-count">Question {index + 1} of {items.length}</p>
              <div className="question quiz-question">{prompt}</div>
              <div className="answers">
                {options.map((option, position) => {
                  const tone = feedback ? option.id === feedback.optionId ? "correct" : option.id === selected ? "wrong" : ""
                    : option.id === selected ? "selected" : "";
                  return (
                    <button key={option.id} className={"answer answer-option " + tone} disabled={busy || readOnly || Boolean(feedback)}
                      onClick={() => onChoose?.(option.id)} aria-pressed={option.id === selected}>
                      <span className="letter">{String.fromCharCode(65 + position)}</span>
                      <span>{option.body}</span>
                    </button>
                  );
                })}
              </div>
              {feedback && <div className={"explain quiz-feedback " + (feedback.correct ? "" : "wrong")}>
                <b>{feedback.correct ? "Correct answer" : "Not quite — here’s why"}</b>
                <div style={{ marginTop: "5px" }}>{feedback.explanation}</div>
              </div>}
            </>
          ) : <p role="status">This question is unavailable.</p>}
          <div className="quiz-actions row between wraprow">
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
          {(onBookmark || onReport) && <div className="bank-quiz-actions">
            {onBookmark && <button aria-pressed={marked} disabled={busy} onClick={onBookmark}>
              {icon("bookmark", 15)} {marked ? "Saved" : "Save"}</button>}
            {onReport && <button disabled={busy} onClick={onReport}>{icon("flag", 15)} Report an issue</button>}
          </div>}
        </div>
        <aside className="quiz-aside" data-expanded={progressOpen}>
            <h2>Session progress</h2>
            <button type="button" className="quiz-progress-toggle" aria-expanded={progressOpen}
              aria-controls="practice-progress-grid" onClick={() => setProgressOpen(!progressOpen)}>
              <span>{attempted} / {items.length} checked</span><span>{progressOpen ? "Hide questions" : "Show questions"}</span>
            </button>
            <div className="quiz-progress-grid" id="practice-progress-grid">
            <div className="q-numbers">
              {items.map((item, position) => (
                <button key={item.id} className={"qnum " + (position === index ? "current" : item.tone)}
                  disabled={busy} aria-label={"Question " + (position + 1)}
                  aria-current={position === index ? "step" : undefined} onClick={() => { onJump(position); setProgressOpen(false); }}>
                  {position + 1}
                </button>
              ))}
            </div>
            <p>{attempted} / {items.length} checked</p>
            {bar(attempted / items.length * 100, true)}
            </div>
            {onFinish && btn("Finish session", onFinish, "ghost finish", { disabled: busy })}
        </aside>
      </div>
    </div>
  );
}

export function PracticeScoreView({ correct, total, answered, returnTo, stageNotice, onBack, onRetry, onReview }: {
  correct: number; total: number; answered: number; returnTo: string; stageNotice?: ReactNode;
  onBack: () => void; onRetry?: () => void; onReview?: () => void;
}) {
  return (
    <div className="wrap practice-interior">
      <div className="practice-result-lead">
        <div className="practice-result-art" aria-hidden="true"><DiamondField still /></div>
        <h1>Your results</h1>
        <div className="result-number">{correct} <small>/ {total}</small></div>
        {bar(correct / total * 100, true)}
        <p className="muted" style={{ margin: "20px 0" }}>
          {answered} checked · {correct} correct · {total - answered} unanswered · Raw score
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
