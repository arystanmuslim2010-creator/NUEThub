import { short } from "../data/demo";
import { allWords, accuracy, pct } from "../domain/selectors";
import { go } from "../app/navigation";
import {
  safe,
  keyed,
  tag,
  btn,
  bar,
  metric,
  header,
  icon,
} from "../components/ui";
import { store, ui, save, render, toast } from "../app/store";

export function wordStats() {
  let pool = allWords().filter((w) => w.published),
    mastered = pool.filter(
      (w) => store.db.words[w.id]?.known && store.db.words[w.id]?.context,
    ).length,
    due = pool.filter(
      (w) =>
        store.db.words[w.id] &&
        (!store.db.words[w.id].known ||
          !store.db.words[w.id].context ||
          store.db.words[w.id].due <= Date.now()),
    ).length;
  return {
    total: pool.length,
    mastered,
    due,
    new: pool.filter((w) => !store.db.words[w.id]).length,
  };
}

export function Vocabulary() {
  let st = wordStats();
  return (
    <>
      <div className={"wrap"}>
        {header(
          "5–10 minute learning",
          "Vocabulary",
          "Learn high-value academic words, then practice using them in context.",
        )}
        <div className={"main-split"}>
          <div className={"darkcard"} style={{ padding: "30px" }}>
            <div className={"eyebrow"} style={{ color: "#c4d2c0" }}>
              {"Quick study"}
            </div>
            <h2 style={{ fontSize: "35px", margin: "15px 0 8px" }}>
              {"Make every minute count."}
            </h2>
            <p className={"muted"} style={{ marginBottom: "21px" }}>
              {
                "A short session combines flashcards and context questions. Progress is saved automatically."
              }
            </p>
            <div className={"row wraprow"}>
              {btn(
                <>
                  {"5-minute session "}
                  {icon("arrow", 14)}
                </>,
                (event: any) => {
                  startVocab("mixed", 5);
                },
                "light",
                {},
              )}
              {btn(
                "10 minutes",
                (event: any) => {
                  startVocab("mixed", 10);
                },
                "",
                { style: { background: "#354b39", color: "white" } },
              )}
            </div>
          </div>
          <div className={"card"}>
            <div className={"row between"}>
              <h3>{"Vocabulary progress"}</h3>
              {tag(st.mastered + " mastered", "good")}
            </div>
            <div className={"metric"}>
              {st.mastered}{" "}
              <small>
                {"/ "}
                {st.total}
              </small>
            </div>
            {bar(pct(st.mastered, st.total), true)}
            <div className={"line"}></div>
            <div className={"row between"}>
              <span className={"muted"}>{"New words"}</span>
              <b>{st.new}</b>
            </div>
            <div className={"row between"} style={{ marginTop: "10px" }}>
              <span className={"muted"}>{"Needs review"}</span>
              <b>{st.due}</b>
            </div>
          </div>
        </div>
        <div className={"section"}>
          <div className={"sectionhead"}>
            <h2>{"Practice your way"}</h2>
          </div>
          <div className={"grid3"}>
            {keyed(
              (
                [
                  [
                    "book",
                    "Flashcards",
                    "Recall the meaning, then flip to reveal the explanation.",
                    () => startVocab("cards", 10),
                  ],
                  [
                    "target",
                    "Context Practice",
                    "Choose the word that best completes a real sentence.",
                    () => startVocab("context", 10),
                  ],
                  [
                    "refresh",
                    "Smart Review",
                    "Revisit words you forgot or could not use correctly.",
                    () => startVocab("review", 10),
                  ],
                ] as [string, string, string, () => void][]
              ).map(([ic, t, p, c]) => (
                <>
                  <div className={"card"}>
                    <div className={"iconbox"}>{icon(ic, 22)}</div>
                    <h3 style={{ margin: "16px 0 9px" }}>{t}</h3>
                    <p
                      className={"muted small"}
                      style={{ minHeight: "44px", marginBottom: "18px" }}
                    >
                      {p}
                    </p>
                    {btn(
                      <>
                        {"Start "}
                        {icon("arrow", 14)}
                      </>,
                      c,
                      "outline",
                      {},
                    )}
                  </div>
                </>
              )),
            )}
          </div>
        </div>
        <div className={"section"}>
          <div className={"sectionhead"}>
            <h2>{"Word library"}</h2>
          </div>
          <div className={"card tablewrap"}>
            <table>
              <thead>
                <tr>
                  <th>{"Word"}</th>
                  <th>{"Meaning"}</th>
                  <th>{"Progress"}</th>
                </tr>
              </thead>
              <tbody>
                {keyed(
                  allWords()
                    .filter((w) => w.published)
                    .map((w) => (
                      <>
                        <tr>
                          <td>
                            <b>{safe(w.word)}</b>
                          </td>
                          <td>{safe(w.translation)}</td>
                          <td>
                            {tag(
                              store.db.words[w.id]?.known &&
                                store.db.words[w.id]?.context
                                ? "Mastered"
                                : store.db.words[w.id]
                                  ? "Learning"
                                  : "New",
                              store.db.words[w.id]?.known &&
                                store.db.words[w.id]?.context
                                ? "good"
                                : "",
                            )}
                          </td>
                        </tr>
                      </>
                    )),
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

export function getWordState(w) {
  return (
    store.db.words[w.id] ||
    (store.db.words[w.id] = { known: false, context: false, due: 0, seen: 0 })
  );
}

export function startVocab(mode, minutes) {
  let pool = allWords().filter((w) => w.published);
  if (mode === "review")
    pool = pool.filter(
      (w) =>
        store.db.words[w.id] &&
        (!store.db.words[w.id].known ||
          !store.db.words[w.id].context ||
          store.db.words[w.id].due <= Date.now()),
    );
  pool.sort(
    (a, b) =>
      (store.db.words[a.id]?.due || 0) - (store.db.words[b.id]?.due || 0),
  );
  if (!pool.length) return toast("Nothing due for review. Try Flashcards.");
  let selected = pool.slice(0, minutes === 5 ? 5 : 10);
  ui.vsession = {
    mode,
    minutes,
    words: structuredClone(selected),
    index: 0,
    flipped: false,
    answer: null,
    checked: false,
    count: 0,
    right: 0,
    cardDone: 0,
    deadline: Date.now() + minutes * 60000,
    phase: mode === "context" ? "context" : "cards",
    finished: false,
  };
  ui.admin = false;
  ui.practice = null;
  ui.view = "vsession";
  render();
  window.scrollTo(0, 0);
}

export function advanceVocab() {
  let v = ui.vsession;
  v.index++;
  v.flipped = false;
  v.answer = null;
  v.checked = false;
  if (v.index >= v.words.length) {
    if (v.phase === "cards" && (v.mode === "mixed" || v.mode === "review")) {
      v.phase = "context";
      v.index = 0;
    } else v.finished = true;
  }
  render();
}

export function cardFlip() {
  ui.vsession.flipped = !ui.vsession.flipped;
  render();
}

export function cardRate(known) {
  let v = ui.vsession,
    w = v.words[v.index],
    st = getWordState(w);
  st.known = known;
  st.seen++;
  st.due = Date.now() + (known ? 86400000 : 0);
  v.cardDone++;
  save();
  advanceVocab();
}

export function vPick(i) {
  if (!ui.vsession.checked) {
    ui.vsession.answer = i;
    render();
  }
}

export function vCheck() {
  let v = ui.vsession;
  if (v.answer === null || v.checked) return;
  let w = v.words[v.index],
    st = getWordState(w);
  v.checked = true;
  let correct = w.options[v.answer].toLowerCase() === w.answer.toLowerCase();
  st.context = correct;
  st.seen++;
  st.due = Date.now() + (correct && st.known ? 86400000 * 3 : 0);
  v.count++;
  v.right += correct ? 1 : 0;
  save();
  render();
}

export function endVocab() {
  ui.vsession.finished = true;
  render();
}

export function VocabularySessionPage() {
  let v = ui.vsession;
  if (!v) return Vocabulary();
  if (v.finished)
    return (
      <>
        <div className={"wrap"}>
          {header(
            "Quick learning",
            "Session complete",
            "A little progress every day adds up.",
          )}
          <div className={"card"} style={{ maxWidth: "700px" }}>
            <div className={"grid2"}>
              {metric("Flashcards reviewed", v.cardDone)}
              {metric(
                "Context accuracy",
                v.count ? pct(v.right, v.count) + "%" : "—",
                v.right + " / " + v.count + " questions",
              )}
            </div>
            <div className={"line"}></div>
            <p className={"muted"}>
              {"Your progress and review schedule have been saved."}
            </p>
            <div className={"row wraprow"} style={{ marginTop: "19px" }}>
              {btn(
                "Back to Vocabulary",
                (event: any) => {
                  go("vocab");
                },
                "primary",
                {},
              )}
              {btn(
                "Another session",
                (event: any) => {
                  startVocab("mixed", 5);
                },
                "outline",
                {},
              )}
            </div>
          </div>
        </div>
      </>
    );
  let w = v.words[v.index],
    correct =
      v.checked && w.options[v.answer].toLowerCase() === w.answer.toLowerCase();
  return (
    <>
      <div className={"wrap"}>
        {header(
          "Vocabulary session",
          v.phase === "cards" ? "Flashcards" : "Context practice",
          String(v.minutes) +
            "-minute session · " +
            (v.index + 1) +
            " of " +
            v.words.length,
          btn(
            "Finish session",
            (event: any) => {
              endVocab();
            },
            "outline",
            {},
          ),
        )}
        <div style={{ maxWidth: "720px", margin: "0 auto" }}>
          <div className={"row between"} style={{ marginBottom: "12px" }}>
            <span className={"small muted"}>
              {v.phase === "cards" ? "Recall the meaning" : "Apply the word"}
            </span>
            {tag(v.index + 1 + " / " + v.words.length)}
          </div>
          <div style={{ marginBottom: "20px" }}>
            {bar(pct(v.index, v.words.length))}
          </div>
          {v.phase === "cards" ? (
            <>
              <button
                className={"flashcard"}
                onClick={(event: any) => {
                  cardFlip();
                }}
                aria-label={"Flip vocabulary card"}
              >
                <div>
                  <div className={"eyebrow"}>
                    {v.flipped ? "Meaning" : "Academic vocabulary"}
                  </div>
                  <strong style={{ marginTop: "17px" }}>
                    {safe(v.flipped ? w.translation : w.word)}
                  </strong>
                  <p>
                    {safe(
                      v.flipped ? w.definition : "Try to recall the meaning",
                    )}
                  </p>
                  <p style={{ color: "#a5b4a1", fontSize: "12px" }}>
                    {v.flipped
                      ? safe(w.sentence.replace("___", w.word.toLowerCase()))
                      : "Tap to flip"}
                  </p>
                </div>
              </button>
              <div className={"grid2"} style={{ marginTop: "16px" }}>
                {btn(
                  "Still learning",
                  (event: any) => {
                    cardRate(false);
                  },
                  "outline",
                  v.flipped ? {} : { disabled: true },
                )}
                {btn(
                  "I knew it",
                  (event: any) => {
                    cardRate(true);
                  },
                  "primary",
                  v.flipped ? {} : { disabled: true },
                )}
              </div>
            </>
          ) : (
            <>
              <div className={"card"}>
                <div className={"eyebrow"}>{"FILL IN THE BLANK"}</div>
                <div className={"question"}>{safe(w.sentence)}</div>
                <div className={"answers"}>
                  {keyed(
                    w.options.map((o, i) => (
                      <>
                        <button
                          className={
                            "answer " +
                            (v.checked
                              ? o.toLowerCase() === w.answer.toLowerCase()
                                ? "correct"
                                : v.answer === i
                                  ? "wrong"
                                  : ""
                              : v.answer === i
                                ? "selected"
                                : "")
                          }
                          onClick={(event: any) => {
                            vPick(i);
                          }}
                          {...(v.checked ? { disabled: true } : {})}
                        >
                          <span className={"letter"}>
                            {String.fromCharCode(65 + i)}
                          </span>
                          {safe(o)}
                        </button>
                      </>
                    )),
                  )}
                </div>
                {v.checked ? (
                  <>
                    <div className={"explain " + (correct ? "" : "wrong")}>
                      <b>
                        {correct
                          ? "Correct!"
                          : "Correct word: " + safe(w.answer)}
                      </b>
                      <p>{safe(w.definition)}</p>
                    </div>
                  </>
                ) : (
                  ""
                )}
                <div className={"line"}></div>
                {btn(
                  v.checked ? (
                    <>
                      {"Continue "}
                      {icon("arrow", 15)}
                    </>
                  ) : (
                    "Check answer"
                  ),
                  v.checked
                    ? (event: any) => {
                        advanceVocab();
                      }
                    : (event: any) => {
                        vCheck();
                      },
                  "primary",
                  v.answer === null ? { disabled: true } : {},
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
