import { useEffect, useRef, useState } from "react";
import { DiamondField } from "../landing/DiamondField";
import { QuestionContent } from "../components/QuestionContent";
import { bar, btn, header, icon, metric, tag } from "../components/ui";
import { ApiError } from "../services/supabase/apiError";
import { getVocabulary, getVocabularyPracticeCounts, listWords, openVocabulary, resumeVocabulary, updateVocabulary,
  vocabularyPracticeStates, type VocabularyAction, type VocabularyMinutes, type VocabularyMode,
  type VocabularyPracticeState, type VocabularySession } from "../services/supabase/vocabulary";
import "./vocab-session.css";

const message = (error: unknown) => error instanceof Error ? error.message : "Vocabulary could not be loaded.";
const modes = [
  ["mixed", "Cards + test"],
  ["cards", "Flashcards"],
  ["context", "Practice"],
  ["review", "Review due"],
] as const;
const practiceLabels = { new: "New", still_learning: "Learning", known: "Known", learned: "Learned", needs_review: "Needs review" };
const percent = (n: number, total: number) => total ? Math.round(n * 100 / total) : 0;
const timerLabel = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

export function Vocabulary({ resumeId, quickStart, practiceStates, onPracticeStates, onSession, onReturn }: {
  resumeId?: string; quickStart?: boolean; onSession: (id: string) => void; onReturn: () => void;
  practiceStates: VocabularyPracticeState[] | null; onPracticeStates: (states: VocabularyPracticeState[] | null) => void;
}) {
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof getVocabulary>>>(null);
  const [library, setLibrary] = useState<Awaited<ReturnType<typeof listWords>>>(null);
  const [session, setSession] = useState<VocabularySession>(null);
  const [search, setSearch] = useState("");
  const [dueOnly, setDueOnly] = useState(false);
  const [mode, setMode] = useState<VocabularyMode>("mixed");
  const [minutes, setMinutes] = useState<VocabularyMinutes>(5);
  const [practiceCounts, setPracticeCounts] = useState<Awaited<ReturnType<typeof getVocabularyPracticeCounts>>>(null);
  const [practiceCountsError, setPracticeCountsError] = useState(false);
  const premium = summary?.access.plan === "premium";
  const [more, setMore] = useState(false);
  const [choice, setChoice] = useState<string>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const request = useRef<{ action: string; id: string }>(null);
  const firstEntry = useRef({ resumeId, quickStart, id: crypto.randomUUID() });
  const anchor = useRef(0);
  const options = useRef({ search, dueOnly });
  options.current = { search, dueOnly };
  const listGeneration = useRef(0);

  function accept(value: VocabularySession) {
    anchor.current = performance.now();
    if (value) setSeconds(Math.max(0, Math.ceil((Date.parse(value.deadline) - Date.parse(value.now)) / 1000)));
    setSession(value);
  }

  useEffect(() => {
    const state = () => setOnline(navigator.onLine);
    window.addEventListener("online", state);
    window.addEventListener("offline", state);
    return () => { window.removeEventListener("online", state); window.removeEventListener("offline", state); };
  }, []);

  useEffect(() => {
    const operation = new AbortController();
    const entry = firstEntry.current;
    getVocabulary(operation.signal).then(async (data) => {
      if (operation.signal.aborted) return;
      setSummary(data);
      if (entry.resumeId || (entry.quickStart && data.active)) {
        const value = await resumeVocabulary(entry.resumeId ?? data.active, operation.signal);
        if (!operation.signal.aborted) {
          if (!value) throw new ApiError("NOT_FOUND");
          accept(value);
          if (!entry.resumeId) onSession(value.id);
        }
        entry.resumeId = undefined;
        entry.quickStart = false;
      } else if (entry.quickStart) {
        const value = await openVocabulary("mixed", 5, entry.id);
        if (!operation.signal.aborted) {
          accept(value);
          onSession(value.id);
        }
        entry.quickStart = false;
      }
    }).catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
      .finally(() => { if (!operation.signal.aborted) setLoading(false); });
    return () => operation.abort();
  }, [reload]);

  useEffect(() => {
    if (session) return;
    const operation = new AbortController();
    listGeneration.current += 1;
    setLibrary(null);
    setLibraryError("");
    setMore(false);
    listWords(search, dueOnly, undefined, operation.signal)
      .then((data) => { if (!operation.signal.aborted) setLibrary(data); })
      .catch((cause) => { if (!operation.signal.aborted) setLibraryError(message(cause)); });
    return () => operation.abort();
  }, [search, dueOnly, reload, session]);

  useEffect(() => {
    if (session || mode !== "context" || !premium) return;
    const operation = new AbortController();
    setPracticeCounts(null);
    setPracticeCountsError(false);
    getVocabularyPracticeCounts(operation.signal).then((data) => {
      if (!operation.signal.aborted) setPracticeCounts(data);
    }).catch(() => { if (!operation.signal.aborted) setPracticeCountsError(true); });
    return () => operation.abort();
  }, [mode, premium, reload, session]);

  useEffect(() => {
    if (!session || session.status !== "open") return;
    const operation = new AbortController();
    const allowance = Date.parse(session.deadline) - Date.parse(session.now);
    let syncing = false;
    let lastSync = performance.now();
    const tick = () => {
      const current = performance.now();
      const left = Math.max(0, Math.ceil((allowance - (current - anchor.current)) / 1000));
      setSeconds(left);
      if (!online || syncing || pending.current || current - lastSync < (left ? 20000 : 1500)) return;
      lastSync = current;
      syncing = true;
      resumeVocabulary(session.id, operation.signal).then((value) => {
        if (!operation.signal.aborted && !pending.current) accept(value);
      }).catch((cause) => { if (!operation.signal.aborted) setError(message(cause)); })
        .finally(() => { syncing = false; });
    };
    tick();
    const interval = window.setInterval(tick, 250);
    return () => { operation.abort(); window.clearInterval(interval); };
  }, [session, online]);

  async function execute(key: string, run: (id: string) => Promise<VocabularySession>) {
    if (pending.current || !online) return;
    pending.current = true;
    setBusy(true);
    setError("");
    if (request.current?.action !== key) request.current = { action: key, id: crypto.randomUUID() };
    try {
      const result = await run(request.current.id);
      if (result?.position !== session?.position || result?.phase !== session?.phase) setChoice(null);
      accept(result);
      if (result && !session) onSession(result.id);
      request.current = null;
    } catch (cause) {
      if (cause instanceof ApiError && ["REVISION_CONFLICT", "SESSION_CLOSED", "ALREADY_CHECKED", "ACTIVE_SESSION"].includes(cause.code)) {
        try {
          const refreshed = await resumeVocabulary(session?.id);
          setChoice(null);
          accept(refreshed);
          if (refreshed && !session) onSession(refreshed.id);
          request.current = null;
        } catch (refreshError) { setError(message(refreshError)); }
      } else setError(message(cause));
    } finally { pending.current = false; setBusy(false); }
  }

  function start(mode: VocabularyMode, minutes: VocabularyMinutes) {
    const filters = mode === "context" && practiceStates !== null ? [...practiceStates].sort() : undefined;
    return execute(JSON.stringify(["start", mode, minutes, filters]), (key) => openVocabulary(mode, minutes, key, filters));
  }
  function act(action: VocabularyAction) {
    return execute(session.id + ":" + session.position + ":" + JSON.stringify(action), (key) => updateVocabulary(session, action, key));
  }
  function back() {
    onReturn();
  }
  async function loadMore() {
    if (!library?.next || more) return;
    setMore(true);
    const generation = listGeneration.current;
    try {
      const next = await listWords(search, dueOnly, library.next);
      if (generation === listGeneration.current && options.current.search === search && options.current.dueOnly === dueOnly) {
        setLibrary({ items: [...library.items, ...next.items], next: next.next });
      }
    } catch (cause) { if (generation === listGeneration.current) setLibraryError(message(cause)); }
    finally { if (generation === listGeneration.current) setMore(false); }
  }

  const alert = error && <p role="alert">{error}</p>;
  if (session && session.status !== "open") {
    const result = session.result;
    return <div className="wrap vocab-interior">
      <div className="vocab-result-surface">
        <div className="vocab-card-art" aria-hidden="true"><DiamondField still /></div>
        <h1>{session.status === "expired" ? "Session time is up" :
          session.status === "revoked" ? "Session closed" : "Session complete"}</h1>
        <div className="grid2">
          {metric("Flashcards reviewed", result.recallReviewed, result.recallKnown + " recalled")}
          {session.flow !== "recall" && metric("Context accuracy", result.contextAnswered ? percent(result.contextCorrect, result.contextAnswered) + "%" : "—",
            result.contextCorrect + " / " + result.contextAnswered + " questions")}
        </div>
        <p className="muted">Your acknowledged progress has been saved.</p>
        {result.nextDue && <p className="small muted">Next review {new Date(result.nextDue).toLocaleString()}</p>}
        {alert}
        {btn("Back to Vocabulary", back, "primary")}
      </div>
      {result.outcomes.length > 0 && <ul className="vocab-result-list">{result.outcomes.map((word, index) =>
        <li className="vocab-result-row" key={index}><strong>{word.term}</strong>
          {tag(word.status, word.status === "Known" || word.status === "Learned" ? "good" : "")}
        </li>)}</ul>}
    </div>;
  }

  if (session) {
    const item = session.items[session.position];
    const showCard = session.flow === "legacy" ? session.mode !== "context" && item.known === null : session.phase === "recall";
    const disabled = busy || !online || seconds === 0;
    const next = () => act({ type: session.position + 1 >= session.items.length ? "finish" : "advance" });
    return <div className="wrap vocab-interior">
      <header className="vocab-session-head"><div>
        <h1>{showCard ? "Flashcards" : session.flow === "phased" ? "Vocabulary test" : "Context practice"}</h1>
        <p>{session.minutes}-minute session · {session.position + 1} of {session.items.length}
          {session.flow === "phased" ? showCard ? " · Study 1 of 2" : " · Test 2 of 2" : ""}</p>
      </div><div className="vocab-session-timing">
        <span role="timer" className="timer-value" aria-label="Time remaining">{timerLabel(seconds)}</span>
        {btn("Finish session", () => act({ type: "finish" }), "outline", { disabled })}
      </div></header>
      <div className="vocab-session-track" aria-hidden="true">{session.items.map((entry, index) =>
        <span key={entry.id} data-complete={index < session.position} data-current={index === session.position} />)}</div>
      <div className={showCard ? "vocab-card-area" : "vocab-quiz-area"}>
        {!online && <p role="status">You’re offline. The session clock continues.</p>}
        {alert}
        {showCard ? <>
          <button className="flashcard vocab-card" data-revealed={Boolean(item.meaning)}
            aria-label={item.meaning ? "Word meaning" : "Flip vocabulary card"}
            aria-disabled={disabled || Boolean(item.meaning)}
            onClick={() => { if (!disabled && !item.meaning) act({ type: "reveal" }); }}>
            <span className="vocab-card-art" aria-hidden="true"><DiamondField still /></span>
            <strong className="card-word">{item.term}</strong>
            {item.meaning ? <>
              <span className="definition">{item.meaning.definition}</span>
              <span className="translation">{item.meaning.translation}</span>
              <span className="example"><QuestionContent blocks={item.meaning.examples} /></span>
            </> : <span className="reveal-hint">Try to recall the meaning · Tap to flip</span>}
          </button>
          <div className="vocab-recall-actions">
            {btn("Still learning", () => act({ type: "recall", known: false }), "outline", { disabled: disabled || !item.meaning })}
            {btn("Known", () => act({ type: "recall", known: true }), "primary", { disabled: disabled || !item.meaning })}
          </div>
        </> : item.context ? <div className="quiz-sheet">
          <div className="question quiz-question"><QuestionContent blocks={item.context.prompt} /></div>
          <div className="answers">
            {item.context.options.map((option, index) => <button key={option.id}
              className={"answer " + (item.answer ? option.id === item.answer.key ? "correct" :
                option.id === item.answer.selected ? "wrong" : "" : choice === option.id ? "selected" : "")}
              aria-pressed={(item.answer?.selected ?? choice) === option.id}
              disabled={disabled || Boolean(item.answer)} onClick={() => setChoice(option.id)}>
              <span className="letter">{String.fromCharCode(65 + index)}</span>
              <QuestionContent blocks={option.content} />
            </button>)}
          </div>
          {item.answer && <div className={"explain " + (item.answer.correct ? "" : "wrong")}>
            <b>{item.answer.correct ? "Correct!" : "Incorrect"}</b>
            <QuestionContent blocks={item.answer.explanation} />
          </div>}
          <div className="line" />
          {btn(item.answer ? <>Continue {icon("arrow", 15)}</> : "Check answer",
            item.answer ? next : () => act({ type: "check", option: choice }),
            "primary", { disabled: disabled || (!item.answer && !choice) })}
        </div> : <div className="card">
          <h3>{item.term}</h3><p>{item.known ? "Recall saved" : "Scheduled for review"}</p>
          {btn(<>Continue {icon("arrow", 15)}</>, next, "primary", { disabled })}
        </div>}
      </div>
    </div>;
  }

  const rule = summary?.access.features.find((feature) => feature.code === "vocab");
  const outOfQuota = rule?.limit != null && rule.used >= rule.limit;
  const limited = busy || !online || !summary || Boolean(summary.active) || outOfQuota || !rule?.enabled;
  const selectedStates: readonly VocabularyPracticeState[] = practiceStates ?? vocabularyPracticeStates;
  const eligible = practiceCounts && selectedStates.reduce((total, state) => total + practiceCounts[state], 0);
  const noPracticeMatches = mode === "context" && (eligible === 0 ||
    (!practiceCounts && !practiceCountsError) ||
    (practiceStates !== null && (!practiceCounts || practiceStates.length === 0)));
  return <div className="wrap vocabulary-deck">
    <div className="page-head"><h1>Vocabulary</h1></div>
    {alert}
    {!online && <p role="status">You’re offline. Connect to start or resume a session.</p>}
    {loading && <p role="status">Loading Vocabulary…</p>}
    {!loading && !summary && btn("Retry", () => { setError(""); setReload((value) => value + 1); }, "outline")}
    <section className="vocab-deck-feature vocab-feature">
      <div className="vocab-feature-art" aria-hidden="true"><DiamondField still /></div>
      <div className="stack daily-deck">
        <h2>Build your <span>vocabulary.</span></h2>
        <p className="muted">Learn the meaning, then put it into context.</p>
        {summary?.active ? <>
          <p className="muted">Continue your saved session.</p>
          {btn("Resume session", () => execute("resume:" + summary.active, () => resumeVocabulary(summary.active)),
            "primary", { disabled: busy || !online })}
        </> : <>
          <fieldset className="deck-time-field">
            <legend>Session length</legend>
            <div className="deck-options">
              {([5, 10] as const).map((value) => <label key={value} className="deck-option">
                <input type="radio" name="deck-length" checked={(premium ? minutes : 5) === value}
                  onChange={() => setMinutes(value)} disabled={busy || (value === 10 && !premium)} />{value} minutes
              </label>)}
            </div>
          </fieldset>
          <fieldset className="deck-mode-field">
            <legend>Study mode</legend>
            <div className="deck-options">
              {modes.map(([value, title]) => <label key={value} className="deck-option">
                <input type="radio" name="deck-mode" checked={mode === value} onChange={() => setMode(value)}
                  disabled={busy || (!premium && value === "context")} />{title}
              </label>)}
            </div>
          </fieldset>
          {mode === "context" && premium && <fieldset>
            <legend>Word progress</legend>
            {practiceCounts && <div className="deck-options">
              <label className="deck-option"><input type="checkbox" checked={practiceStates === null} disabled={busy}
                onChange={(event) => onPracticeStates(event.target.checked ? null : [])} />All
                ({Object.values(practiceCounts).reduce((sum, count) => sum + count, 0)})</label>
              {vocabularyPracticeStates.map((state) => <label key={state} className="deck-option">
                <input type="checkbox" checked={practiceStates?.includes(state) ?? false} disabled={busy}
                  onChange={(event) => onPracticeStates(event.target.checked ? [...(practiceStates ?? []), state] :
                    (practiceStates ?? []).filter((selected) => selected !== state))} />
                {practiceLabels[state]} ({practiceCounts[state]})
              </label>)}
            </div>}
            {practiceCountsError && <div className="row wraprow">
              <p role="alert">Word filters could not be loaded.</p>
              {btn("Retry filters", () => setReload((value) => value + 1), "outline smallbtn")}
              {practiceStates !== null && btn("Use all words", () => onPracticeStates(null), "outline smallbtn")}
            </div>}
            {!practiceCounts && !practiceCountsError && <p role="status">Loading word counts…</p>}
            {practiceCounts && <p role="status" className="small muted">{eligible} eligible words
              {eligible === 0 && ". Choose another progress filter."}</p>}
          </fieldset>}
          {mode === "mixed" && <p className="muted">{premium ? "Study every flashcard before taking the context test." :
            "Study flashcards and rate your recall."}</p>}
          {mode === "review" && <p className="muted">Revisit words due for review.</p>}
          {summary?.access.plan === "free" && <p className="small muted">Free sessions use flashcards. Practice and 10-minute sessions require Premium.</p>}
          {btn("Start session", () => start(mode, premium ? minutes : 5), "primary", {
            disabled: limited || (!premium && mode === "context") || (mode === "review" && summary?.due === 0) || noPracticeMatches,
          })}
        </>}
        {outOfQuota && !summary?.active && <p className="small muted">Daily session used. {rule.resetAt ?
          "Resets " + new Date(rule.resetAt).toLocaleString() : ""}</p>}
      </div>
      <div className="vocab-deck-art" aria-hidden="true"><div className="deck-preview">
        <span className="deck-diamond">◆</span><strong>{library?.items[0]?.term ?? "Vocabulary"}</strong>
        <small>One word at a time.</small>
      </div></div>
    </section>
    <section className="vocab-figures" aria-labelledby="vocab-progress">
      <div>
        <h2 id="vocab-progress">Vocabulary progress</h2>
        <div className="metric">{summary ? summary.learned : "—"} <small>/ {summary ? summary.available : "—"} known or learned</small></div>
        {summary && bar(percent(summary.learned, summary.available), true)}
      </div>
      <div><span className="muted">New words</span><b>{summary?.newWords ?? "—"}</b></div>
      <div><span className="muted">Needs review</span><b>{summary?.due ?? "—"}</b></div>
      <div><span className="muted">Mastered</span><b>{summary?.mastered ?? "—"}</b></div>
    </section>
    <section className="section">
      <div className="sectionhead"><h2>Word library</h2></div>
      <div className="card tablewrap">
        <div className="row wraprow">
          <label>Search <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} /></label>
          <label><input type="checkbox" checked={dueOnly} onChange={(event) => setDueOnly(event.target.checked)} /> Needs review</label>
        </div>
        {libraryError && <p role="alert">{libraryError} {btn("Reload library", () => setReload((n) => n + 1), "outline smallbtn")}</p>}
        {library?.items.length ? <table><thead><tr><th>Word</th><th>Level</th><th>Progress</th></tr></thead>
          <tbody>{library.items.map((word) => <tr key={word.id}>
            <td><b>{word.term}</b></td><td>{word.level}</td><td>{tag(word.state, word.state === "Known" || word.state === "Learned" ? "good" : "")}
              {word.mastered && tag("Mastered", "good")}</td>
          </tr>)}</tbody></table> :
          !libraryError && <p className="muted" role="status">{library ? "No accessible words match these filters." : "Loading words…"}</p>}
        {library?.next && btn("Load more", loadMore, "outline", { disabled: more })}
      </div>
    </section>
  </div>;
}
