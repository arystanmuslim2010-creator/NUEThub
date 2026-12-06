import { useLayoutEffect, useState } from "react";
import type { Page } from "../domain/types";
import { BrandImage } from "../components/BrandImage";
import { PublicAppearance } from "../app/PublicAppearance";
import { DiamondField } from "./DiamondField";
import "./landing.css";

const sections = [
  ["path", "Practice Path"], ["bank", "Question Bank"], ["mocks", "Mock Tests"],
  ["vocab", "Vocabulary"], ["analytics", "Analytics"],
] as const;

export function Landing({ onOpenWorkspace }: { onOpenWorkspace: (page?: Page) => void }) {
  const [paused, setPaused] = useState(false);

  useLayoutEffect(() => {
    document.documentElement.classList.add("nh-marketing");
    return () => document.documentElement.classList.remove("nh-marketing");
  }, []);

  return <div className="nh-landing">
    <main>
      <section className="hero-stage" id="home" aria-labelledby="landing-title">
        <DiamondField paused={paused} ripples />
        <div className="hero-shade" aria-hidden="true" />
        <header className="masthead">
          <a href="#home" className="hero-brand" aria-label="NUEThub home"><BrandImage /></a>
          <nav aria-label="Landing navigation">
            <a href="#approach">Our approach</a>
            <button type="button" onClick={() => onOpenWorkspace()}>Platform</button>
          </nav>
          <div className="header-actions">
            <PublicAppearance />
            <button className="sign-in" type="button" onClick={() => onOpenWorkspace()}>Sign in <span aria-hidden="true">↗</span></button>
          </div>
        </header>
        <div className="hero-copy">
          <h1 id="landing-title">Your next<br />{" "}move matters.</h1>
          <p>Build your reasoning. Prepare for the NUET.</p>
          <button className="landing-primary" type="button" onClick={() => onOpenWorkspace()}>Start preparing <span aria-hidden="true">↗</span></button>
        </div>
        <div className="hero-footer">
          <a href="#approach" className="scroll-cue">Explore the approach<span aria-hidden="true">↓</span></a>
          <button type="button" className="motion-button" aria-label={paused ? "Resume motion" : "Pause motion"}
            aria-pressed={paused} onClick={() => setPaused(!paused)}>
            <span aria-hidden="true">{paused ? "▷" : "Ⅱ"}</span> Motion
          </button>
        </div>
      </section>
      <section className="landing-approach" id="approach" aria-labelledby="approach-title">
        <div>
          <h2 id="approach-title">A practice space for the way you think.</h2>
          <p>Prepare for Mathematics and Thinking Skills, from your first question to your final mock.</p>
          <nav aria-label="Open a section of the workspace">
            {sections.map(([page, label]) => <button key={page} type="button" onClick={() => onOpenWorkspace(page)}>{label}</button>)}
          </nav>
        </div>
        <figure className="landing-route-preview">
          <div className="landing-route-map" aria-hidden="true">
            <svg viewBox="0 0 600 350" preserveAspectRatio="none"><path d="M0 310 C120 310 94 225 200 225 S252 123 367 123 470 52 600 52" /></svg>
            <ol><li>Foundations</li><li>Core skills</li><li>Exam practice</li></ol>
          </div>
          <figcaption>Practice Path preview</figcaption>
        </figure>
      </section>
    </main>
    <footer className="landing-footer">
      <a href="#home" aria-label="NUEThub home"><BrandImage /></a>
      <span>Independent NUET preparation · No affiliation with NU</span>
      <button type="button" onClick={() => onOpenWorkspace()}>Start preparing</button>
    </footer>
  </div>;
}
