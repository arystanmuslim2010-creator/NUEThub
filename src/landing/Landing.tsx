import { useLayoutEffect, useRef, useState } from "react";
import type { Page } from "../domain/types";
import { SCENES, useStoryMotion } from "./useStoryMotion";
import {
  DashboardPreview,
  PathPreview,
  PracticePreview,
  ExamPreview,
  AnalyticsPreview,
} from "./PreviewScreens";
import { VocabularyPreview } from "./VocabularyPreview";
import { BrandImage } from "../components/BrandImage";
import { PublicAppearance } from "../app/PublicAppearance";
import "./landing.css";

type LandingProps = { onOpenWorkspace: (page?: Page) => void };
const NAV_LABELS = [
  "Dashboard",
  "Practice path",
  "Question bank",
  "Mock tests",
  "Analytics",
  "Vocabulary",
];

function Brand() {
  return (
    <a className="brand" href="#top" aria-label="NUEThub home">
      <BrandImage />
    </a>
  );
}

export function Landing({ onOpenWorkspace }: LandingProps) {
  useLayoutEffect(() => {
    document.documentElement.classList.add("nh-marketing");
    return () => document.documentElement.classList.remove("nh-marketing");
  }, []);
  const { story, scene, autoAdaptive, reduced, jump } = useStoryMotion();
  const [manualAdaptive, setManualAdaptive] = useState<boolean | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const adaptive = manualAdaptive ?? autoAdaptive;
  const close = () => dialog.current?.close();
  const show = () => dialog.current?.showModal();
  const goTo = (index: number) => {
    close();
    jump(index);
  };
  const goVocabulary = () => {
    close();
    document
      .getElementById("vocabulary")
      ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
  };
  const open = (page?: Page) => {
    close();
    onOpenWorkspace(page);
  };
  return (
    <div className="nh-landing">
      <header className="site-nav">
        <div className="wrap nav-inner">
          <Brand />
          <nav className="nav-links" aria-label="Page">
            <a
              href="#story"
              onClick={(e) => {
                e.preventDefault();
                goTo(1);
              }}
            >
              Practice
            </a>
            <a
              href="#story"
              onClick={(e) => {
                e.preventDefault();
                goTo(3);
              }}
            >
              Mock tests
            </a>
            <a
              href="#story"
              onClick={(e) => {
                e.preventDefault();
                goTo(4);
              }}
            >
              Analytics
            </a>
            <a href="#vocabulary">Vocabulary</a>
          </nav>
          <PublicAppearance />
          <button className="pill landing-signin" onClick={() => open()}>Sign in</button>
        </div>
      </header>
      <main id="top">
        <section className="landing-lead" aria-labelledby="landing-title">
          <div className="landing-field" aria-hidden="true" />
          <div className="landing-lead-copy">
            <h1 id="landing-title">Your next move<span> matters.</span></h1>
            <p>Build your reasoning. Prepare for the NUET.</p>
            <button className="pill" onClick={() => open()}>Open the workspace</button>
          </div>
        </section>
        <section
          ref={story}
          className="story"
          id="story"
          aria-label="Interactive product walkthrough"
        >
          <div className="stage">
            <div className="stage-tone" aria-hidden="true" />
            <div className="stage-top">
              <h2 className="hero-title">A practice space for the way you think.</h2>
              <div className="hero-side">
                <p>Mathematics and Thinking Skills, from your first question to your final mock.</p>
                <button className="pill" onClick={show}>
                  Try the preview
                </button>
              </div>
            </div>
            <div className="scene-headings">
              {SCENES.map((item, index) => (
                <div
                  className="scene-heading"
                  key={item.label}
                  aria-hidden={index !== scene}
                >
                  <div>
                    <span className="scene-label">{item.label}</span>
                    <h2>{item.title}</h2>
                  </div>
                  <p>{item.description}</p>
                </div>
              ))}
            </div>
            <div className="app-shell">
              <div className="app-chrome">
                <span className="app-brand">NUEThub</span>
                <div className="app-nav" aria-label="Preview app navigation">
                  {NAV_LABELS.map((label, i) => (
                    <span
                      key={label}
                      className={i === scene ? "active" : undefined}
                    >
                      {label}
                    </span>
                  ))}
                </div>
                <span className="avatar" title="Sample learner">
                  S
                </span>
              </div>
              <div className="screen-area">
                <DashboardPreview
                  active={scene === 0}
                  reduced={reduced}
                  jump={goTo}
                />
                <PathPreview
                  active={scene === 1}
                  reduced={reduced}
                  jump={goTo}
                  adaptive={adaptive}
                  onAdaptive={setManualAdaptive}
                />
                <PracticePreview
                  active={scene === 2}
                  reduced={reduced}
                  jump={goTo}
                />
                <ExamPreview
                  active={scene === 3}
                  reduced={reduced}
                  jump={goTo}
                />
                <AnalyticsPreview active={scene === 4} reduced={reduced} />
              </div>
            </div>
            <div className="floating-chip float-left" id="floatLeft">
              <i>✓</i> Practice
            </div>
            <div className="floating-chip float-right" id="floatRight">
              <i>◷</i> Mock tests
            </div>
            <div className="stage-footer">
              <span className="scroll-label" id="scrollHint">
                Scroll to follow the product
              </span>
              <div className="scene-dots" aria-label="Jump to scene">
                {SCENES.map((item, i) => (
                  <button
                    key={item.label}
                    className={i === scene ? "current" : undefined}
                    aria-label={item.label}
                    aria-pressed={i === scene}
                    onClick={() => goTo(i)}
                  />
                ))}
              </div>
              <div className="progress-track" aria-hidden="true">
                <div className="progress-fill" />
              </div>
            </div>
          </div>
        </section>
        <VocabularyPreview />
        <section className="closeout">
          <div className="wrap">
            <div className="close-inner">
              <h2>
                Ready for
                <br />
                your next move?
              </h2>
              <button className="pill" onClick={() => open()}>
                Explore NUEThub
              </button>
            </div>
            <div className="footer">
              <span className="brand">
                NUET<em>hub</em>
              </span>
              <span>Independent NUET preparation platform · No affiliation with NU</span>
              <a href="#top">Back to top</a>
            </div>
          </div>
        </section>
      </main>
      <dialog
        ref={dialog}
        className="demo-dialog"
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className="dialog-top">
          <span className="eyebrow">Product preview</span>
          <button
            className="dialog-close"
            aria-label="Close preview"
            onClick={close}
          >
            ×
          </button>
        </div>
        <h2>Explore NUEThub.</h2>
        <p style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.5 }}>
          Select a screen to try the interactive prototype. No account required.
        </p>
        <div className="demo-links">
          {SCENES.map((item, i) => (
            <button key={item.label} onClick={() => goTo(i)}>
              {item.label}
            </button>
          ))}
          <button onClick={goVocabulary}>Vocabulary</button>
        </div>
        <button
          className="pill"
          style={{ marginTop: 20 }}
          onClick={() => open()}
        >
          Open the workspace
        </button>
      </dialog>
    </div>
  );
}
