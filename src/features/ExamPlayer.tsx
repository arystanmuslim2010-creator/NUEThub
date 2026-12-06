import { useCallback, useEffect, useRef, useState } from "react";
import { QuestionContent } from "../components/QuestionContent";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { DiamondField } from "../landing/DiamondField";
import { bar, btn, header, icon, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { examQuestionAssetUrl } from "../services/supabase/content";
import { abandonExam, finalizeExam, jumpExam, readExamResult, readExamReview, resumeExam, saveExamChoice,
  saveExamFlag, startNextExamSection, submitExamSection, type ExamFilter, type ExamItem, type ExamSnapshot } from "../services/supabase/exam";
import "./exam-room.css";

function displayTime(seconds: number) {
  const mins = Math.floor(seconds / 60);
  return String(mins).padStart(2,"0") + ":" + String(seconds % 60).padStart(2,"0");
}
function clockLeft(deadline: string | null, serverNow: string, anchor: number) {
  if (!deadline) return 0;
  return Math.max(0, Math.ceil((Date.parse(deadline) - Date.parse(serverNow) - (performance.now() - anchor)) / 1000));
}
const message = (cause: unknown) => cause instanceof Error ? cause.message : "The exam request failed.";

export function ExamPlayer({ initial, onBack }: { initial: ExamSnapshot; onBack: () => void }) {
  const [exam,setExam] = useState(initial);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [pendingChoice,setPendingChoice] = useState<{ id: string; choice: string | null }>(null);
  const [confirm,setConfirm] = useState<"section" | "finalize" | "abandon">(null);
  const [online,setOnline] = useState(navigator.onLine);
  const deadline = exam.section?.deadline ?? exam.nextStartAt;
  const anchor = useRef(performance.now());
  const [seconds,setSeconds] = useState(() => clockLeft(deadline,exam.serverNow,anchor.current));
  const pending = useRef(false);
  const retry = useRef<() => void>(null);
  const section = exam.section;
  const item = section?.items[section.index];
  const itemId = item?.id;
  const loadPrompt = useCallback((asset: string,signal: AbortSignal) =>
    examQuestionAssetUrl(asset,exam.id,itemId,"prompt",signal),[exam.id,itemId]);
  const loadOption = useCallback((asset: string,signal: AbortSignal) =>
    examQuestionAssetUrl(asset,exam.id,itemId,"option",signal),[exam.id,itemId]);

  const accept = useCallback((snapshot: ExamSnapshot) => {
    if (!snapshot) throw new ApiError("NOT_FOUND");
    anchor.current = performance.now();
    setSeconds(clockLeft(snapshot.section?.deadline ?? snapshot.nextStartAt,snapshot.serverNow,anchor.current));
    setExam(snapshot);
  },[]);

  function run(operation: () => Promise<void>, isItemSave = false) {
    if (pending.current || !navigator.onLine) return;
    pending.current = true;
    setBusy(true);
    setError("");
    retry.current = null;
    void operation().catch((cause) => {
      if (cause instanceof ApiError && cause.retryable) retry.current = () => run(operation,isItemSave);
      else if (isItemSave) setPendingChoice(null);
      setError(message(cause));
    }).finally(() => { pending.current = false; setBusy(false); });
  }

  useEffect(() => {
    function connection() { setOnline(navigator.onLine); }
    window.addEventListener("online",connection);
    window.addEventListener("offline",connection);
    return () => { window.removeEventListener("online",connection); window.removeEventListener("offline",connection); };
  },[]);

  useEffect(() => {
    if (exam.status !== "active" && exam.status !== "between") return;
    let lastSync = performance.now();
    const operation = new AbortController();
    const timer = window.setInterval(async () => {
      const remaining = clockLeft(deadline,exam.serverNow,anchor.current);
      setSeconds(remaining);
      if (pending.current || retry.current || !navigator.onLine ||
        performance.now()-lastSync < (remaining === 0 ? 1500 : 20000)) return;
      pending.current = true;
      lastSync = performance.now();
      try {
        const snapshot = await resumeExam(exam.id,operation.signal);
        if (!operation.signal.aborted) accept(snapshot);
      } catch {
        if (!operation.signal.aborted) setError("The exam could not sync with the server. Reload to verify the current section.");
      } finally { pending.current = false; }
    },250);
    return () => { window.clearInterval(timer); operation.abort(); };
  },[accept,deadline,exam.id,exam.serverNow,exam.status]);

  function reload() {
    run(async () => {
      accept(await resumeExam(exam.id));
      setPendingChoice(null);
      setConfirm(null);
    });
  }
  function applyReceipt(receipt: Pick<ExamItem,"id" | "revision" | "choice" | "flagged">) {
    setExam((current) => ({ ...current, section: { ...current.section,
      items: current.section.items.map((entry) => entry.id === receipt.id ? { ...entry,...receipt } : entry) } }));
    setPendingChoice(null);
  }
  function choose(choice: string | null) {
    const request = crypto.randomUUID();
    run(async () => {
      setPendingChoice({ id: item.id,choice });
      applyReceipt(await saveExamChoice(exam,item,choice,request));
    },true);
  }
  function flag() {
    const request = crypto.randomUUID();
    run(async () => applyReceipt(await saveExamFlag(exam,item,request)),true);
  }
  function navigate(index: number) {
    const request = crypto.randomUUID();
    run(async () => accept(await jumpExam(exam,index,request)));
  }
  function change(operation: "section" | "next" | "finalize" | "abandon") {
    const request = crypto.randomUUID();
    run(async () => {
      const actions = { section: submitExamSection,next: startNextExamSection,finalize: finalizeExam,abandon: abandonExam };
      accept(await actions[operation](exam,request));
      setConfirm(null);
      window.scrollTo(0,0);
    });
  }

  const blocked = busy || !online || Boolean(error) || seconds === 0;
  const notices = <div className="stack">
    {!online && <p className="notice" role="alert">You’re offline. The exam clock continues. Reconnect to save or submit.</p>}
    {pendingChoice && <p className="notice" role="status">{busy ? "Saving your answer…" : "This change has no saved confirmation."}</p>}
    {error && <div className="notice" role="alert">{error} <div className="row wraprow">
      {retry.current && btn("Retry request",retry.current,"outline smallbtn",{ disabled: busy || !online })}
      {btn("Reload saved exam",reload,"outline smallbtn",{ disabled: busy || !online })}
    </div></div>}
    {!error && seconds === 0 && (exam.status === "active" || exam.status === "between") &&
      <p className="notice" role="status">Waiting for the server to confirm the section state.</p>}
  </div>;

  if (exam.status === "completed") return <ExamResultView id={exam.id} title={exam.title} onBack={onBack} />;
  if (exam.status === "abandoned" || exam.status === "revoked") return <div className="wrap">
    {header("Mock Tests",exam.title,"This attempt is " + exam.status + ".")}
    {btn("Return to Mock Tests",onBack,"outline")}
  </div>;

  return (
    <div className="wrap exam-interior">
      {exam.status === "between" ? <>
        {notices}
        <div className="between-surface">
          <h1>Section complete.</h1>
          {exam.upcoming && <p>Next: {exam.upcoming.title} · {exam.upcoming.count} questions · {exam.upcoming.durationSeconds / 60} minutes.</p>}
          <p>The next section starts automatically when the break ends.</p>
          <div role="timer" className="timer-value" data-low={seconds < 60}>{displayTime(seconds)}</div>
          {btn(<>Start next section {icon("arrow",15)}</>,() => change("next"),"primary",{ disabled: blocked })}
        </div>
      </> : section ? <>
        <header className="exam-head">
          <div><h1>{section.title}</h1><p>Section {section.position + 1} of {exam.sectionCount} · {exam.title}</p></div>
          <div className="exam-clock"><div><span className="timer-value" role="timer" id="examTimer" data-low={seconds < 300}>
            {displayTime(seconds)}</span><small>Time remaining</small></div>
            {btn("Save & exit",onBack,"outline",{ disabled: busy || Boolean(pendingChoice) })}</div>
        </header>
        {notices}
        <div className="exam-room">
          <div className="quiz-sheet" aria-busy={busy}>
            <p className="quiz-count">Question {section.index + 1} of {section.items.length}</p>
            {item.question ? <>
              <div className="question quiz-question"><QuestionContent blocks={item.question.prompt} loadAsset={loadPrompt} /></div>
              <div className="answers">
                {item.question.options.map((option,index) => {
                  const selected = (pendingChoice?.id === item.id ? pendingChoice.choice : item.choice) === option.id;
                  return <button key={option.id} className={"answer answer-option " + (selected ? "selected" : "")} disabled={blocked}
                    aria-pressed={selected} onClick={() => choose(option.id)}>
                    <span className="letter">{String.fromCharCode(65 + index)}</span>
                    <span><QuestionContent blocks={option.content} loadAsset={loadOption} /></span>
                  </button>;
                })}
              </div>
            </> : <p className="notice">This question is unavailable.</p>}
            <div className="exam-tools">
              <button aria-pressed={item.flagged} disabled={blocked} onClick={flag}>{icon("flag",15)} {item.flagged ? "Marked" : "Mark for review"}</button>
              <button disabled={blocked || item.choice === null} onClick={() => choose(null)}>{icon("x",15)} Clear answer</button>
            </div>
            <div className="exam-advance">
              {btn("← Previous",() => navigate(section.index-1),"outline",{ disabled: blocked || section.index === 0 })}
              {section.index === section.items.length-1
                ? btn("Submit section",() => setConfirm("section"),"outline",{ disabled: blocked })
                : btn(<>Next question {icon("arrow",13)}</>,() => navigate(section.index+1),"primary",{ disabled: blocked })}
            </div>
          </div>
          <aside className="exam-progress">
            <h2>Questions</h2>
            <div className="exam-number-grid">
              {section.items.map((entry,index) => <button key={entry.id} disabled={blocked}
                aria-label={"Question " + (index+1) + (entry.choice !== null ? ", answered" : "") + (entry.flagged ? ", marked" : "")}
                aria-current={index === section.index ? "step" : undefined}
                data-current={index === section.index} data-answered={entry.choice !== null} data-flagged={entry.flagged}
                onClick={() => navigate(index)}>{index+1}</button>)}
            </div>
            <div className="exam-mini-legend"><span>● Answered</span><span>◆ Marked</span></div>
            <p>{section.items.filter((entry) => entry.choice !== null).length} / {section.items.length} answered</p>
            {bar(section.items.filter((entry) => entry.choice !== null).length / section.items.length * 100)}
            {btn("Submit section",() => setConfirm("section"),"primary",{ disabled: blocked })}
          </aside>
        </div>
      </> : <>{header("Timed exam",exam.title,"")}{notices}</>}
      <div className="section row wraprow">
        {!section && btn("Return to Mock Tests",onBack,"outline",{ disabled: busy || Boolean(pendingChoice) })}
        {btn("Finish entire test",() => setConfirm("finalize"),"outline",{ disabled: blocked })}
        {btn("Abandon test",() => setConfirm("abandon"),"danger",{ disabled: blocked })}
      </div>
      {confirm && <WorkspaceDialog title={{ section: "Submit this section?",finalize: "Finish the entire test?",
        abandon: "Abandon this test?" }[confirm]} onClose={() => setConfirm(null)} busy={busy}>
        <p className="muted">{confirm === "section" ? "This section will close. Blank answers count toward the raw total." :
          confirm === "finalize" ? "Every remaining question without a saved answer will count as unanswered." :
            "Abandoned attempts do not provide a result or answer review."}</p>
        {notices}
        <div className="row between">{btn("Cancel",() => setConfirm(null),"outline",{ disabled: busy })}
          {btn("Confirm",() => change(confirm),"primary",{ disabled: blocked })}</div>
      </WorkspaceDialog>}
    </div>
  );
}

function ReviewQuestion({ attemptId,item }: {
  attemptId: string; item: Awaited<ReturnType<typeof readExamReview>>["items"][number];
}) {
  const loadPrompt = useCallback((asset: string,signal: AbortSignal) =>
    examQuestionAssetUrl(asset,attemptId,item.id,"prompt",signal),[attemptId,item.id]);
  const loadOption = useCallback((asset: string,signal: AbortSignal) =>
    examQuestionAssetUrl(asset,attemptId,item.id,"option",signal),[attemptId,item.id]);
  const loadExplanation = useCallback((asset: string,signal: AbortSignal) =>
    examQuestionAssetUrl(asset,attemptId,item.id,"explanation",signal),[attemptId,item.id]);
  return <article className="mock-review-detail stack">
    <div className="row wraprow">{tag(item.title)}
      {tag(item.choice === null ? "Unanswered" : item.correct ? "Correct" : "Incorrect",item.correct ? "good" : "bad")}
      {item.flagged && tag("Flagged")}</div>
    {item.correction && <p className="notice">{item.correction}</p>}
    {!item.question ? <p>This question is unavailable.</p> : <>
      <div className="question"><QuestionContent blocks={item.question.prompt} loadAsset={loadPrompt} /></div>
      <div className="answers">{item.question.options.map((option,index) => <div key={option.id}
        className={"answer " + (option.id === item.correctChoice ? "correct" : option.id === item.choice ? "wrong" : "")}>
        <span className="letter">{String.fromCharCode(65 + index)}</span>
        <span><QuestionContent blocks={option.content} loadAsset={loadOption} /></span>
      </div>)}</div>
      <div className="explain"><QuestionContent blocks={item.explanation} loadAsset={loadExplanation} /></div>
    </>}
  </article>;
}

function ExamResultView({ id,title,onBack }: { id: string; title: string; onBack: () => void }) {
  const [result,setResult] = useState<Awaited<ReturnType<typeof readExamResult>>>(null);
  const [review,setReview] = useState<Awaited<ReturnType<typeof readExamReview>>>(null);
  const [filter,setFilter] = useState<ExamFilter>("all");
  const [section,setSection] = useState("");
  const [selection,setSelection] = useState<string | null>(null);
  const [error,setError] = useState("");
  const [reload,setReload] = useState(0);
  useEffect(() => {
    const operation = new AbortController();
    Promise.all([readExamResult(id,operation.signal),readExamReview(id,"all",undefined,operation.signal,60)])
      .then(([score,page]) => { if (!operation.signal.aborted) { setResult(score); setReview(page); } })
      .catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); });
    return () => operation.abort();
  },[id,reload]);
  const selectedSection = section || result?.sections[0]?.title;
  const filtered = (review?.items ?? []).filter((item) => item.title === selectedSection).map((item, index) => ({ item, index }))
    .filter(({ item }) => filter === "all" || filter === "wrong" && item.choice !== null && !item.correct ||
      filter === "flagged" && item.flagged || filter === "skipped" && item.choice === null);
  const selected = filtered.find(({ item }) => item.id === selection)?.item ?? filtered[0]?.item;
  return <div className="wrap exam-interior exam-review">
    <div className="page-head"><h1>Mock Tests</h1></div>
    <h2 className="exam-review-title">Your results</h2>
    {error && <p className="notice" role="alert">{error} {btn("Reload",() => { setError(""); setReload((key) => key+1); },"outline smallbtn")}</p>}
    {!result && !error && <p role="status">Loading results…</p>}
    {result && <>
      <div className="mock-result-lead">
        <div className="mock-feature-art" aria-hidden="true"><DiamondField still /></div>
        <h2>{title}</h2>
        <div className="result-number">{result.correct} <small>/ {result.total}</small></div>
        <p>{result.answered} answered · {result.skipped} unanswered</p><p>Raw score</p>
        <div className="result-actions">{btn("Return to Mock Tests",onBack,"primary")}</div>
      </div>
      <div className="mock-result-sections">{result.sections.map((section) => <div key={section.title}>
        <h3>{section.title}</h3>
        <div className="mock-score">{section.correct} <small>/ {section.total}</small></div>
        {bar(section.correct / section.total * 100)}
        <p>{section.answered} answered · {section.skipped} unanswered</p>
      </div>)}</div>
      <section>
        <div className="mock-review-head"><h2>Review answers</h2>
          <div className="row wraprow">
            <select aria-label="Review section" value={selectedSection} onChange={(event) => {
              setSection(event.target.value); setSelection(null);
            }}>{result.sections.map(({ title }) => <option key={title} value={title}>{title}</option>)}</select>
            <select aria-label="Review filter" value={filter} onChange={(event) => {
              setFilter(event.target.value as ExamFilter); setSelection(null);
            }}>
              <option value="all">All questions</option><option value="wrong">Incorrect</option>
              <option value="flagged">Flagged</option><option value="skipped">Unanswered</option>
            </select>
          </div>
        </div>
        <div className="mock-review-grid">{filtered.map(({ item, index }) => <button key={item.id}
          data-status={item.correct ? "first_correct" : item.choice === null ? "unseen" : "incorrect"}
          aria-current={item.id === selected?.id ? "step" : undefined}
          aria-label={"Question " + (index + 1) + (item.flagged ? ", flagged" : "")}
          onClick={() => setSelection(item.id)}>{index + 1}{item.flagged && <span aria-hidden="true">◆</span>}</button>)}</div>
        {selected ? <ReviewQuestion key={selected.id} attemptId={id} item={selected} /> :
          review ? <p className="empty">No questions match this filter.</p> : <p role="status">Loading answers…</p>}
      </section>
    </>}
  </div>;
}
