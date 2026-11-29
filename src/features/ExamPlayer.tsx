import { useCallback, useEffect, useRef, useState } from "react";
import { QuestionContent } from "../components/QuestionContent";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { bar, btn, header, icon, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { examQuestionAssetUrl } from "../services/supabase/content";
import { abandonExam, finalizeExam, jumpExam, readExamResult, readExamReview, resumeExam, saveExamChoice,
  saveExamFlag, startNextExamSection, submitExamSection, type ExamFilter, type ExamItem, type ExamSnapshot } from "../services/supabase/exam";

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

  if (exam.status === "completed") return <ExamResultView id={exam.id} onBack={onBack} />;
  if (exam.status === "abandoned" || exam.status === "revoked") return <div className="wrap">
    {header("Mock Tests",exam.title,"This attempt is " + exam.status + ".")}
    {btn("Return to Mock Tests",onBack,"outline")}
  </div>;

  return (
    <div className="wrap">
      {exam.status === "between" ? <>
        {header("Section complete","Ready for the next section?","The completed section is locked.",
          <span className={"timer" + (seconds < 60 ? " urgent" : "")}>{displayTime(seconds)}</span>)}
        {notices}
        <div className="card" style={{ maxWidth: "720px" }}>
          <div className="iconbox blue">{icon("check",25)}</div>
          <h2 style={{ margin: "15px 0" }}>{exam.upcoming?.title ?? "Next section"}</h2>
          {exam.upcoming && <p className="muted">{exam.upcoming.count} questions · {exam.upcoming.durationSeconds / 60} minutes</p>}
          <p className="muted">The next section starts automatically when the break ends.</p>
          <div className="line" />
          {btn(<>Start next section {icon("arrow",15)}</>,() => change("next"),"primary",{ disabled: blocked })}
        </div>
      </> : section ? <>
        {header("Timed exam · section " + (section.position + 1) + " of " + exam.sectionCount,section.title,exam.title,
          <div className="row wraprow"><span className={"timer" + (seconds < 300 ? " urgent" : "")} id="examTimer">
            {displayTime(seconds)}</span>
            {btn("Submit section",() => setConfirm("section"),"outline",{ disabled: blocked })}</div>)}
        {notices}
        <div className="main-split">
          <div className="card" aria-busy={busy}>
            <div className="row between wraprow">{tag("Question " + (section.index + 1) + " of " + section.items.length)}
              {btn(<>{icon("flag",15)} {item.flagged ? "Marked" : "Mark for review"}</>,flag,"outline smallbtn",{ disabled: blocked })}</div>
            {item.question ? <>
              <div className="question"><QuestionContent blocks={item.question.prompt} loadAsset={loadPrompt} /></div>
              <div className="answers">
                {item.question.options.map((option,index) => {
                  const selected = (pendingChoice?.id === item.id ? pendingChoice.choice : item.choice) === option.id;
                  return <button key={option.id} className={"answer " + (selected ? "selected" : "")} disabled={blocked}
                    aria-pressed={selected} onClick={() => choose(option.id)}>
                    <span className="letter">{String.fromCharCode(65 + index)}</span>
                    <span><QuestionContent blocks={option.content} loadAsset={loadOption} /></span>
                  </button>;
                })}
              </div>
            </> : <p className="notice">This question is unavailable.</p>}
            <div className="line" />
            <div className="row between wraprow">
              {btn("Previous",() => navigate(section.index-1),"outline",{ disabled: blocked || section.index === 0 })}
              <button className="textbtn" disabled={blocked || item.choice === null} onClick={() => choose(null)}>Clear answer</button>
              {section.index === section.items.length-1
                ? btn("Submit section",() => setConfirm("section"),"primary",{ disabled: blocked })
                : btn(<>Next {icon("arrow",13)}</>,() => navigate(section.index+1),"primary",{ disabled: blocked })}
            </div>
          </div>
          <div className="stack">
            <div className="card">
              <div className="row between"><h3>Question navigator</h3>
                {tag(section.items.filter((entry) => entry.choice !== null).length + " / " + section.items.length)}</div>
              <div style={{ margin: "14px 0" }}>{bar(section.items.filter((entry) => entry.choice !== null).length / section.items.length * 100)}</div>
              <div className="palette">
                {section.items.map((entry,index) => <button key={entry.id} disabled={blocked}
                  aria-label={"Question " + (index+1)} aria-current={index === section.index ? "step" : undefined}
                  className={"qnum " + (index === section.index ? "current " : entry.choice !== null ? "answered " : "") +
                    (entry.flagged ? "flagged" : "")} onClick={() => navigate(index)}>{index+1}</button>)}
              </div>
            </div>
          </div>
        </div>
      </> : <>{header("Timed exam",exam.title,"")}{notices}</>}
      <div className="section row wraprow">
        {btn("Return to Mock Tests",onBack,"outline",{ disabled: busy || Boolean(pendingChoice) })}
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
  return <article className="card stack">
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

function ExamResultView({ id,onBack }: { id: string; onBack: () => void }) {
  const [result,setResult] = useState<Awaited<ReturnType<typeof readExamResult>>>(null);
  const [review,setReview] = useState<Awaited<ReturnType<typeof readExamReview>>>(null);
  const [filter,setFilter] = useState<ExamFilter>("all");
  const [cursor,setCursor] = useState<number>(null);
  const [error,setError] = useState("");
  const [reload,setReload] = useState(0);
  useEffect(() => {
    const operation = new AbortController();
    Promise.all([readExamResult(id,operation.signal),readExamReview(id,filter,cursor ?? undefined,operation.signal)])
      .then(([score,page]) => { if (!operation.signal.aborted) { setResult(score); setReview(page); } })
      .catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); });
    return () => operation.abort();
  },[id,filter,cursor,reload]);
  return <div className="wrap">
    {header("Mock test complete","Your results","Review your raw scores and answers.",
      btn("Return to Mock Tests",onBack,"outline"))}
    {error && <p className="notice" role="alert">{error} {btn("Reload",() => { setError(""); setReload((key) => key+1); },"outline smallbtn")}</p>}
    {!result && !error && <p role="status">Loading results…</p>}
    {result && <>
      <div className="card">
        <div className="eyebrow">RAW TEST RESULT</div>
        <div className="metric" style={{ fontSize: "58px" }}>{result.correct} <small>/ {result.total}</small></div>
        {bar(result.correct / result.total * 100,true)}
        <p className="muted" style={{ margin: "20px 0" }}>{result.answered} answered · {result.skipped} unanswered</p>
      </div>
      <div className="section grid2">{result.sections.map((section) => <div className="card" key={section.title}>
        <div className="label">{section.title}</div>
        <div className="metric">{section.correct} <small>/ {section.total}</small></div>
        <p className="muted small">{section.answered} answered · {section.skipped} unanswered</p>
      </div>)}</div>
      <div className="section stack">
        <h2>Answer review</h2>
        <div className="chips">{([["all","All"],["wrong","Incorrect"],["flagged","Flagged"],["skipped","Unanswered"]] as const)
          .map(([value,label]) => <button key={value} className={"chip " + (filter === value ? "active" : "")}
            onClick={() => { if (filter !== value) { setReview(null);setCursor(null);setFilter(value); } }}>{label}</button>)}</div>
        {review ? review.items.length ? review.items.map((item) => <ReviewQuestion key={item.id} attemptId={id} item={item} />) :
          <p className="empty">No questions match this filter.</p> : <p role="status">Loading answers…</p>}
        <div className="row wraprow">
          {cursor !== null && btn("First page",() => { setReview(null);setCursor(null); },"outline")}
          {review?.next != null && btn("Next page",() => { setCursor(review.next);setReview(null); },"outline")}
        </div>
      </div>
    </>}
  </div>;
}
