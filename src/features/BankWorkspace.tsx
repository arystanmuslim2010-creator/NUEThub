import { useCallback, useEffect, useRef, useState } from "react";
import { QuestionContent } from "../components/QuestionContent";
import { WorkspaceDialog } from "../components/WorkspaceDialog";
import { btn, header, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { practiceQuestionAssetUrl, uuid } from "../services/supabase/content";
import {
  checkPracticeChoice, finishPracticeSession, getBankPage, getBankTaxonomy, getPracticeHistory, reportPracticeQuestion,
  resumePracticeSession, saveBookmark, savePracticeChoice, setPracticePosition, startPracticeSession,
  type BankCursor, type BankFilters, type BankPage, type PracticeSession, type PracticeStart,
} from "../services/supabase/practice";
import { BankView, type BankFilter } from "./BankView";
import { PracticeScoreView, PracticeView } from "./PracticeView";
import type { PracticeEntry } from "./PathWorkspace";

const defaults: Record<BankFilter, string> = { subject: "all", topic: "all", difficulty: "all", status: "all", search: "" };
const tone = { unseen: "", first_correct: "good", incorrect: "bad", corrected: "mixed" };
const subjectNames = { math: "Mathematics", ct: "Critical Thinking", ps: "Problem Solving" };
const adaptiveLabels: Record<string, string> = {
  weak_topic: "Topic to strengthen", previously_wrong: "Previously missed", untested_question: "Untested question",
  new_topic: "New topic", spaced_review: "Spaced review", eligible_review: "Further practice",
};
const message = (cause: unknown) => cause instanceof Error ? cause.message : "Try again.";
type Taxonomy = Awaited<ReturnType<typeof getBankTaxonomy>>;
type History = Awaited<ReturnType<typeof getPracticeHistory>>;
type PendingStart = Omit<PracticeStart, "request_id">;
type Dialog = { kind: "generate" } | { kind: "replace"; sessionId: string; selection: PendingStart }
  | { kind: "smaller"; count: number; selection: PendingStart } | { kind: "finish" } | { kind: "report" };

function toFilters(state: Record<BankFilter, string>, bookmarksOnly: boolean): BankFilters {
  const term = state.search.trim();
  const number = /^\d{1,15}$/.test(term) && Number(term) > 0 ? Number(term) : undefined;
  return {
    subject_id: state.subject === "all" ? undefined : state.subject,
    topic_ids: state.topic === "all" ? undefined : [state.topic],
    difficulty: state.difficulty === "all" ? undefined : state.difficulty,
    status: state.status === "all" || state.status === "bookmarked" ? undefined : state.status,
    bookmarked: bookmarksOnly, bank_number: number, search: number === undefined && term ? term : undefined,
  };
}

export function BankWorkspace({ entry, fromPath = false, initialTopic, onClearTopic, onSession, onReturn }: {
  entry?: PracticeEntry; fromPath?: boolean; initialTopic?: string; onClearTopic?: () => void;
  onSession: (id: string) => void; onReturn: () => void;
}) {
  const [filters, setFilters] = useState(() => initialTopic ? { ...defaults, topic: initialTopic } : defaults);
  const [bookmarksOnly, setBookmarksOnly] = useState(false);
  const [cursorStack, setCursorStack] = useState<BankCursor[]>([]);
  const [data, setData] = useState<BankPage>(null);
  const [taxonomy, setTaxonomy] = useState<Taxonomy>(null);
  const [history, setHistory] = useState<History>([]);
  const [activeId, setActiveId] = useState<string>(null);
  const [session, setSession] = useState<PracticeSession>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadKey, setLoadKey] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>({});
  const pending = useRef(false);
  const launched = useRef<PracticeEntry>(null);
  const retry = useRef<() => void>(null);
  const cursor = cursorStack.at(-1);
  const sessionId = session?.id;
  const index = reviewing ? reviewIndex : session?.position ?? 0;
  const item = session?.items[index];
  const itemId = item?.id;
  const loadPrompt = useCallback((id: string, signal: AbortSignal) =>
    practiceQuestionAssetUrl(id, sessionId, itemId, "prompt", signal), [sessionId, itemId]);
  const loadOption = useCallback((id: string, signal: AbortSignal) =>
    practiceQuestionAssetUrl(id, sessionId, itemId, "option", signal), [sessionId, itemId]);
  const loadExplanation = useCallback((id: string, signal: AbortSignal) =>
    practiceQuestionAssetUrl(id, sessionId, itemId, "explanation", signal), [sessionId, itemId]);

  useEffect(() => {
    if (sessionId || entry) return;
    const operation = new AbortController();
    setLoading(true);
    getBankPage(toFilters(filters, bookmarksOnly), cursor, operation.signal).then((page) => {
      if (operation.signal.aborted) return;
      setData(page);
      setBookmarks((current) => ({ ...current, ...Object.fromEntries(page.items.map((item) => [item.id, item.bookmarked])) }));
    }).catch((cause) => {
      if (operation.signal.aborted) return;
      setData(null);
      setError(message(cause));
    }).finally(() => {
      if (!operation.signal.aborted) setLoading(false);
    });
    return () => operation.abort();
  }, [filters, bookmarksOnly, cursor, loadKey, sessionId, entry]);

  useEffect(() => {
    if (sessionId) return;
    const operation = new AbortController();
    const { signal } = operation;
    Promise.all([getBankTaxonomy(signal), resumePracticeSession(undefined, signal), getPracticeHistory(signal)])
      .then(([catalog, active, sessions]) => {
        if (signal.aborted) return;
        setTaxonomy(catalog);
        setActiveId(active?.status === "open" ? active.id : null);
        setHistory(sessions);
      }).catch((cause) => { if (!signal.aborted) setError(message(cause)); });
    return () => operation.abort();
  }, [sessionId, loadKey]);

  function run(operation: () => Promise<void>, onError?: (error: ApiError) => boolean) {
    if (pending.current) return;
    pending.current = true;
    retry.current = null;
    setBusy(true);
    setError("");
    setNotice("");
    void operation().catch((cause) => {
      if (cause instanceof ApiError) {
        if (onError?.(cause)) return;
        if (cause.retryable) retry.current = () => run(operation, onError);
      }
      setError(message(cause));
    }).finally(() => {
      pending.current = false;
      setBusy(false);
    });
  }

  function open(snapshot: PracticeSession) {
    setSession(snapshot);
    setReviewing(false);
    setDialog(null);
    onSession(snapshot.id);
    window.scrollTo(0, 0);
  }

  function start(selection: PendingStart) {
    const request = { ...selection, request_id: crypto.randomUUID() };
    run(async () => open((await startPracticeSession(request)).session), (cause) => {
      const openId = cause.details.sessionId;
      if (cause.code === "ACTIVE_SESSION" && typeof openId === "string" && uuid.test(openId)) {
        setDialog({ kind: "replace", sessionId: openId, selection });
        return true;
      }
      const count = cause.details.eligible_count;
      if (cause.code === "INSUFFICIENT_POOL" && typeof count === "number" && count > 0) {
        setDialog({ kind: "smaller", count, selection });
        return true;
      }
      return false;
    });
  }

  function reloadPractice() {
    run(async () => {
      const snapshot = await resumePracticeSession(session?.id);
      if (snapshot) open(snapshot);
    });
  }

  useEffect(() => {
    if (!entry || launched.current === entry) return;
    launched.current = entry;
    if ("start" in entry) start(entry.start);
    else run(async () => {
      const snapshot = await resumePracticeSession(entry.sessionId);
      if (!snapshot) throw new ApiError("NOT_FOUND");
      open(snapshot);
    });
  }, [entry]);

  function finish(confirm = false) {
    const request = crypto.randomUUID();
    run(async () => open(await finishPracticeSession(session, confirm, request)), (cause) => {
      if (cause.code !== "CONFIRM_UNANSWERED") return false;
      if (session.mode === "fixed") {
        setError("Check all answers before finishing this fixed stage.");
        return true;
      }
      setDialog({ kind: "finish" });
      return true;
    });
  }

  function back() {
    onReturn();
  }

  function changeFilter(filter: BankFilter, value: string) {
    setFilters((current) => ({ ...current, [filter]: value, ...(filter === "subject" ? { topic: "all" } : {}) }));
    setCursorStack([]);
    setData(null);
    setError("");
    setLoading(true);
  }

  const actionStatus = error ? (
    <div className="notice" role="alert">
      {error} {retry.current ? btn("Retry", retry.current, "outline smallbtn", { disabled: busy }) :
        session ? btn("Reload saved session", reloadPractice, "outline smallbtn", { disabled: busy }) : entry ? null :
        btn("Reload", () => { setError(""); setLoadKey((key) => key + 1); }, "outline smallbtn")}
    </div>
  ) : notice ? <div className="notice" role="status">{notice}</div> : null;
  const closeDialog = () => {
    if (entry && "start" in entry && !session) back();
    else setDialog(null);
  };
  const returnTo = fromPath ? "Practice Path" : "Question Bank";

  const visibleSubjects = taxonomy?.subjects ?? [];
  const visibleTopics = taxonomy?.topics.filter((topic) => filters.subject === "all" || topic.subjectId === filters.subject) ?? [];
  const bankAccess = data?.access.features.find((range) => range.code === "bank");
  const selectionReason = session?.adaptiveReasons.find((reason) => reason.questionId === item?.question?.id);

  return (
    <>
      {session ? session.status === "completed" && session.score && !reviewing ? (
        <PracticeScoreView {...session.score} returnTo={returnTo} onBack={back}
          stageNotice={session.mode === "fixed" ? session.score.stagePassed ? "Milestone completed." :
            (session.thresholdBp / 100).toLocaleString() + "% is required to complete this milestone." : undefined}
          onReview={() => { setReviewIndex(0); setReviewing(true); }} />
      ) : (
        <PracticeView title={{ bank: "Question Bank", generated: "Custom practice", fixed: session.stageTitle ?? "Fixed stage",
          adaptive: "Adaptive practice" }[session.mode]} index={index}
          status={actionStatus ?? (session.status !== "open" ?
            <div className="notice" role="status">This session is {session.status}. Checked answers remain in your history.</div> :
            selectionReason ? <div className="notice">{adaptiveLabels[selectionReason.reason] ?? "Adaptive practice"}
              {" · "}{selectionReason.evidence < 5 ? "Limited topic evidence" : selectionReason.evidence + " previous questions"}</div> : null)}
          onJump={(next) => {
            if (session.status !== "open" || reviewing) { setReviewing(true); setReviewIndex(next); }
            else {
              const request = crypto.randomUUID();
              run(async () => setSession(await setPracticePosition(session, next, request)));
            }
          }}
          onBack={back} busy={busy} readOnly={session.status !== "open"}
          onFinish={session.status === "open" ? () => finish() : undefined}
          attempted={session.items.filter((candidate) => candidate.feedback).length}
          items={session.items.map((candidate) => ({ id: candidate.id,
            tone: candidate.feedback ? candidate.feedback.correct ? "good" : "bad" : "" }))}
          subject={item.question && visibleSubjects.find((subject) => subject.code === item.question.subject)?.title
            || (item.question && subjectNames[item.question.subject])}
          topic={taxonomy?.topics.find((topic) => topic.id === item.question?.topicId)?.title}
          difficulty={item.question?.difficulty}
          prompt={item.question && <QuestionContent blocks={item.question.prompt} loadAsset={loadPrompt} />}
          options={item.question?.options.map((option) => ({
            id: option.id, body: <QuestionContent blocks={option.content} loadAsset={loadOption} />,
          }))}
          selected={item.selection} feedback={item.feedback && {
            correct: item.feedback.correct, optionId: item.feedback.correctOptionId,
            explanation: <QuestionContent blocks={item.feedback.explanation} loadAsset={loadExplanation} />,
          }}
          marked={item.question ? bookmarks[item.question.id] : false}
          onBookmark={item.question && ["bank", "generated", "adaptive"].includes(session.mode) ? () => {
            const id = item.question.id;
            const request = crypto.randomUUID();
            const desired = !bookmarks[id];
            run(async () => { const saved = await saveBookmark(id, desired, request);
              setBookmarks((current) => ({ ...current, [id]: saved })); });
          } : undefined}
          onReport={item.question ? () => setDialog({ kind: "report" }) : undefined}
          onChoose={(option) => {
            const request = crypto.randomUUID();
            run(async () => {
              const response = await savePracticeChoice(session.id, item, option, request);
              setSession((current) => ({ ...current, items: current.items.map((candidate) =>
                candidate.id === response.id ? { ...candidate, ...response } : candidate) }));
            });
          }}
          onCheck={() => {
            const request = crypto.randomUUID();
            run(async () => {
              const response = await checkPracticeChoice(session.id, item, request);
              setSession((current) => ({ ...current, items: current.items.map((candidate) =>
                candidate.id === response.id ? { ...candidate, ...response } : candidate) }));
            });
          }}
        />
      ) : entry ? (
        <div className="wrap">
          {header("Practice session", returnTo, "")}
          <div className="card stack">
            {actionStatus ?? <p role="status">{dialog ? "Choose how to continue." : "Loading your practice session…"}</p>}
            {btn("Return to " + returnTo, back, "outline", { disabled: busy })}
          </div>
        </div>
      ) : (
        <BankView filters={filters} onFilter={changeFilter} bookmarkedOnly={bookmarksOnly} onBookmarks={(enabled) => {
          setBookmarksOnly(enabled); setCursorStack([]); setError(""); setNotice("");
        }} onReset={() => {
          if (initialTopic && onClearTopic) { onClearTopic(); return; }
          setFilters(defaults); setBookmarksOnly(false); setCursorStack([]); setData(null); setError(""); setLoadKey((key) => key + 1);
        }} onQuestion={(id) => {
          const question = data?.items.find((candidate) => candidate.id === id);
          if (!question) return;
          if (!question.accessible) {
            setNotice(question.lockReason === "quota_exhausted" ?
              "Your question disclosure limit has been reached today." : "This question requires Premium.");
          } else start({ mode: "bank", ordered_question_ids: [id] });
        }}
          onSelection={(ids) => start({ mode: "bank", ordered_question_ids: ids })}
          onGenerate={() => setDialog({ kind: "generate" })} busy={busy || loading}
          empty={loading ? "Loading questions…" : error && !data ? "Questions are temporarily unavailable." : undefined}
          intro={<>{actionStatus}{activeId && <div className="notice row between wraprow">
            <span>You have a practice session in progress.</span>
            {btn("Resume practice", reloadPractice, "outline smallbtn", { disabled: busy })}
          </div>}</>}
          fields={[
            { label: "Subject", id: "subject", options: [["all", "All subjects"], ...visibleSubjects.map((subject): [string, string] => [subject.id, subject.title])] },
            { label: "Topic", id: "topic", options: [["all", "All topics"], ...visibleTopics.map((topic): [string, string] => [topic.id, topic.title])] },
            { label: "Difficulty", id: "difficulty", options: [["all", "All levels"], ["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"]] },
            { label: "Status", id: "status", options: [["all", "All statuses"], ["unseen", "Unsolved"], ["first_correct", "Correct first try"],
              ["incorrect", "Incorrect"], ["corrected", "Correct after retry"]] },
          ]}
          items={(data?.items ?? []).map((row) => ({
            id: row.id, number: row.bankNumber, tone: tone[row.status], bookmarked: row.bookmarked, locked: !row.accessible,
            subject: subjectNames[row.subject],
            title: "#" + row.bankNumber + " · " + subjectNames[row.subject] +
              (row.accessible ? "" : row.lockReason === "quota_exhausted" ? " · Daily limit reached" : " · Premium"),
          }))}
          total={data?.total ?? 0}
          pageControls={(cursorStack.length > 0 || data?.next) &&
            <div className="row between" style={{ marginTop: "16px" }}>
              {btn("Previous", () => setCursorStack((stack) => stack.slice(0, -1)), "outline smallbtn",
                { disabled: busy || loading || !cursor })}
              {btn("Next", () => setCursorStack((stack) => [...stack, data.next]), "outline smallbtn",
                { disabled: busy || loading || !data?.next })}
            </div>}
          footer={<div className="stack">
            {bankAccess?.limit != null && <div className="notice">
              {bankAccess.used ?? 0} / {bankAccess.limit} new questions disclosed today.
              {bankAccess.resetAt && " Resets " + new Date(bankAccess.resetAt).toLocaleString() + "."}
            </div>}
            {history.length > 0 && <div className="card">
              <h3>Practice history</h3>
              {history.map((entry) => <div className="row between wraprow" key={entry.id} style={{ marginTop: "12px" }}>
                <span>{new Date(entry.finishedAt).toLocaleDateString()} {tag(entry.status)}</span>
                <span>{entry.correct !== null && entry.correct + " / " + entry.total + " "}{btn("Review", () => {
                  run(async () => { const snapshot = await resumePracticeSession(entry.id); if (snapshot) open(snapshot); });
                }, "outline smallbtn", { disabled: busy })}</span>
              </div>)}
            </div>}
          </div>}
        />
      )}
      {dialog?.kind === "generate" && <WorkspaceDialog title="Generate practice" busy={busy} onClose={closeDialog}>
        <p className="muted">Choose a session length from the available questions.</p>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const chosen = new FormData(event.currentTarget);
          const options = toFilters(filters, bookmarksOnly);
          start({ mode: "generated", subject_id: options.subject_id, topic_ids: options.topic_ids,
            difficulty: options.difficulty, bank_status: options.status, bookmarked_only: options.bookmarked,
            search_text: options.search, exact_bank_number: options.bank_number, desired_count: Number(chosen.get("count")) });
        }}>
          <div className="field"><label htmlFor="bank-count">Questions</label>
            <input id="bank-count" name="count" type="number" min="1" max="50" defaultValue={Math.min(10, data?.total ?? 1)} required /></div>
          {actionStatus}
          <div className="row between">
            {btn("Cancel", closeDialog, "outline", { type: "button", disabled: busy })}
            {btn("Start practice", undefined, "primary", { type: "submit", disabled: busy })}
          </div>
        </form>
      </WorkspaceDialog>}
      {dialog?.kind === "replace" && <WorkspaceDialog title="Practice in progress" busy={busy} onClose={closeDialog}>
        <p className="muted">Replacing this session keeps answers that were already checked.</p>
        {actionStatus}
        <div className="row wraprow">
          {btn("Cancel", closeDialog, "outline", { disabled: busy })}
          {btn("Resume practice", reloadPractice, "outline", { disabled: busy })}
          {btn("Replace session", () => start({ ...dialog.selection, replace_open_session_id: dialog.sessionId }),
            "primary", { disabled: busy })}
        </div>
      </WorkspaceDialog>}
      {dialog?.kind === "smaller" && <WorkspaceDialog title="Fewer questions available" busy={busy} onClose={closeDialog}>
        <p className="muted">{dialog.count} questions meet these filters and your current access.</p>
        {actionStatus}
        <div className="row between">
          {btn("Cancel", closeDialog, "outline", { disabled: busy })}
          {btn("Start with " + dialog.count, () => start({ ...dialog.selection, accept_smaller_count: dialog.count }), "primary", { disabled: busy })}
        </div>
      </WorkspaceDialog>}
      {dialog?.kind === "finish" && <WorkspaceDialog title="Finish practice" busy={busy} onClose={closeDialog}>
        <p className="muted">Unanswered questions will count toward your raw total.</p>
        {actionStatus}
        <div className="row between">
          {btn("Continue practice", closeDialog, "outline", { disabled: busy })}
          {btn("Finish session", () => finish(true), "primary", { disabled: busy })}
        </div>
      </WorkspaceDialog>}
      {dialog?.kind === "report" && <WorkspaceDialog title="Report a question" busy={busy} onClose={closeDialog}>
        <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const request = crypto.randomUUID();
          run(async () => {
            await reportPracticeQuestion(item, String(values.get("reason")), String(values.get("detail")), request);
            closeDialog();
            setNotice("Your report was submitted.");
          });
        }}>
          <div className="field"><label htmlFor="issue-reason">Reason</label><select id="issue-reason" name="reason">
            <option value="incorrect_key">Incorrect answer key</option><option value="typo">Typo</option>
            <option value="unclear">Unclear question</option><option value="media">Image issue</option><option value="other">Other</option>
          </select></div>
          <div className="field"><label htmlFor="issue-details">Details</label><textarea id="issue-details" name="detail" maxLength={1000} /></div>
          {actionStatus}
          <div className="row between">
            {btn("Cancel", closeDialog, "outline", { type: "button", disabled: busy })}
            {btn("Submit report", undefined, "primary", { type: "submit", disabled: busy })}
          </div>
        </form>
      </WorkspaceDialog>}
    </>
  );
}
