import { useCallback, useLayoutEffect, useRef, useState } from "react";

export const SCENES = [
  {
    label: "Dashboard",
    title: "One clear path.",
    description: "All your preparation, in one place.",
    page: "dashboard",
  },
  {
    label: "Practice path",
    title: "Two ways. One goal.",
    description: "Fixed milestones or adaptive practice.",
    page: "path",
  },
  {
    label: "Question bank",
    title: "Solve. Understand.",
    description: "A question, an answer, an explanation.",
    page: "bank",
  },
  {
    label: "Mock tests",
    title: "Think under pressure.",
    description: "Timed practice in exam mode.",
    page: "mocks",
  },
  {
    label: "Analytics",
    title: "See what changes.",
    description: "Know what needs your attention.",
    page: "analytics",
  },
] as const;

export const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const smooth = (n: number) => {
  const t = clamp(n);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const SETTLE_EPSILON = 0.00015;

/** Time-based damping. The same elapsed time produces the same result at 60 or 120Hz.
 * Native page scroll is never intercepted; only the story playhead catches up.
 */
export function advancePlayhead(
  current: number,
  target: number,
  milliseconds: number,
  timeConstant = 92,
) {
  const gap = target - current;
  if (Math.abs(gap) <= SETTLE_EPSILON) return target;
  const next =
    current + gap * -Math.expm1(-Math.max(0, milliseconds) / timeConstant);
  return Math.abs(target - next) <= SETTLE_EPSILON ? target : next;
}

export function storyFrame(progress: number) {
  const p = clamp(progress);
  const phase = clamp((p - 0.15) / 0.85) * 4;
  const from = Math.floor(phase);
  return {
    p,
    phase,
    intro: smooth(p / 0.15),
    index: Math.min(4, Math.round(phase)),
    from,
    to: Math.min(4, from + 1),
    blend: smooth((phase - from - 0.08) / 0.84),
    adaptive: phase > 1.05,
    dark: smooth((phase - 2.25) / 0.65) * (1 - smooth((phase - 3.35) / 0.55)),
  };
}

const query = <T extends HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector<T>(selector)!;
const mix = (a: number[], b: number[], t: number) =>
  `rgb(${a.map((v, i) => Math.round(lerp(v, b[i], t))).join(",")})`;
const motionPreference = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;
function bounds(story: HTMLElement, stage: HTMLElement) {
  const offset = parseFloat(getComputedStyle(stage).top) || 0;
  return {
    start: story.getBoundingClientRect().top + window.scrollY - offset,
    distance: Math.max(1, story.offsetHeight - stage.offsetHeight),
  };
}
function centerIn(element: HTMLElement, ancestor: HTMLElement) {
  // Untransformed layout coordinates, without measuring any animated bounding boxes.
  let x = element.offsetWidth / 2,
    y = element.offsetHeight / 2;
  let el: HTMLElement | null = element;
  while (el && el !== ancestor) {
    x += el.offsetLeft;
    y += el.offsetTop;
    el = el.offsetParent as HTMLElement | null;
  }
  return { x, y };
}

type Geometry = {
  start: number;
  distance: number;
  stageHeight: number;
  mobile: boolean;
  startTop: number;
  endTop: number;
  endScale: number;
  appWidth: number;
  appCenter: number;
  chips: {
    targetX: number;
    targetY: number;
    originX: number;
    originY: number;
  }[];
};

/** Schedule only while input changes or the visual playhead is settling.
 * Read geometry separately, then write transforms/opacity without reading layout
 * on every frame. React state changes only when a scene or toggle boundary changes.
 */
export function useStoryMotion() {
  const story = useRef<HTMLElement>(null);
  const [scene, setScene] = useState(0);
  const [autoAdaptive, setAutoAdaptive] = useState(false);
  const [reduced, setReduced] = useState(motionPreference);

  useLayoutEffect(() => {
    const root = story.current;
    if (!root) return;
    const stage = query<HTMLElement>(root, ".stage");
    const app = query<HTMLElement>(root, ".app-shell");
    const hero = query<HTMLElement>(root, ".stage-top");
    const headingGroup = query<HTMLElement>(root, ".scene-headings");
    const headings = [...root.querySelectorAll<HTMLElement>(".scene-heading")];
    const tone = query<HTMLElement>(root, ".stage-tone");
    const nav = [...root.querySelectorAll<HTMLElement>(".app-nav span")];
    const screens = [...root.querySelectorAll<HTMLElement>(".screen")];
    const progress = query<HTMLElement>(root, ".progress-fill");
    const hint = query<HTMLElement>(root, "#scrollHint");
    const chart = root.querySelector<SVGPathElement>(".chartline");
    const chips = [
      query<HTMLElement>(root, "#floatLeft"),
      query<HTMLElement>(root, "#floatRight"),
    ];
    const media =
      typeof matchMedia === "function"
        ? matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let frame: number | null = null,
      lastTime: number | null = null,
      playhead: number | null = null;
    let geometry: Geometry | null = null,
      dirty = true,
      disposed = false;
    let lastScene = -1,
      lastAdaptive: boolean | null = null,
      lastDark = -1,
      lastHeroInteractivity: boolean | null = null;
    let lastHint = "";
    let lastPainted: number | null = null;

    function measure(): Geometry {
      const mobile = innerWidth <= 760,
        stageHeight = stage.clientHeight;
      const endTop = Math.max(
        mobile ? 139 : 150,
        headingGroup.offsetTop + headingGroup.offsetHeight + (mobile ? 16 : 25),
      );
      const fit = Math.min(
        mobile ? 1 : 1.035,
        (stageHeight - endTop - 45) / Math.max(1, app.offsetHeight),
      );
      return {
        ...bounds(root, stage),
        mobile,
        stageHeight,
        startTop: Math.min(
          stageHeight - 120,
          hero.offsetTop + hero.offsetHeight + (mobile ? 23 : 33),
        ),
        endTop,
        endScale: Math.max(0.7, fit),
        appWidth: app.offsetWidth,
        appCenter: app.offsetLeft,
        chips: mobile
          ? []
          : chips.map((chip, i) => {
              const target = centerIn(nav[i === 0 ? 1 : 3], app);
              return {
                targetX: target.x,
                targetY: target.y,
                originX: chip.offsetLeft + chip.offsetWidth / 2,
                originY: chip.offsetTop + chip.offsetHeight / 2,
              };
            }),
      };
    }
    function resetMotion() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      playhead = null;
      lastTime = null;
      dirty = true;
      lastScene = -1;
      lastAdaptive = null;
      lastDark = -1;
      lastPainted = null;
      lastHint = "";
      lastHeroInteractivity = null;
      for (const element of [
        stage,
        app,
        hero,
        headingGroup,
        tone,
        progress,
        ...chips,
        ...headings,
        ...screens,
      ])
        element.removeAttribute("style");
      hero.inert = false;
      chart?.style.removeProperty("stroke-dashoffset");
    }
    function paint(p: number, g: Geometry) {
      const { phase, intro, index, from, to, blend, adaptive, dark } =
        storyFrame(p);
      if (index !== lastScene) {
        lastScene = index;
        setScene(index);
      }
      if (adaptive !== lastAdaptive) {
        lastAdaptive = adaptive;
        setAutoAdaptive(adaptive);
      }
      const top = lerp(g.startTop, g.endTop, intro);
      const scale = lerp(g.mobile ? 0.88 : 0.91, g.endScale, intro);
      app.style.transform = `translate3d(-50%,${top}px,0) scale(${scale})`;
      hero.style.opacity = String(1 - smooth(p / 0.105));
      hero.style.transform = `translate3d(0,${-65 * intro}px,0)`;
      const heroInteractive = p < 0.07;
      if (heroInteractive !== lastHeroInteractivity) {
        hero.style.pointerEvents = heroInteractive ? "auto" : "none";
        hero.inert = !heroInteractive;
        lastHeroInteractivity = heroInteractive;
      }
      headingGroup.style.opacity = String(smooth((p - 0.09) / 0.06));
      headingGroup.style.transform = `translate3d(0,${lerp(20, 0, intro)}px,0)`;
      // Cross-fade all titles in a fixed-size grid; no text replacement or height jump.
      headings.forEach((element, j) => {
        const alpha =
          j === from ? (from === to ? 1 : 1 - blend) : j === to ? blend : 0;
        element.style.opacity = String(alpha);
        element.style.visibility = alpha > 0 ? "visible" : "hidden";
        element.style.transform = `translate3d(0,${j === from ? -10 * blend : j === to ? 10 * (1 - blend) : 0}px,0)`;
      });
      // A true alpha dissolve: incoming overlays an opaque outgoing screen.
      // The two surfaces never simultaneously expose their backing layer.
      screens.forEach((element, j) => {
        const isFrom = j === from,
          isTo = j === to;
        const visible =
          (isFrom && (from === to || blend < 1)) || (isTo && blend > 0);
        const alpha = isFrom ? 1 : isTo ? blend : 0;
        element.style.visibility = visible ? "visible" : "hidden";
        element.style.opacity = String(alpha);
        element.style.transform = `translate3d(${isFrom ? -22 * blend : isTo ? 22 * (1 - blend) : 0}px,0,0)`;
        element.style.zIndex = isTo ? "2" : "1";
        element.style.willChange = visible ? "transform, opacity" : "auto";
      });
      const floatFade = 1 - smooth((intro - 0.6) / 0.4);
      if (!g.mobile)
        for (let i = 0; i < chips.length; i++) {
          const point = g.chips[i];
          const dx =
            g.appCenter +
            (point.targetX - g.appWidth / 2) * scale -
            point.originX;
          const dy = top + point.targetY * scale - point.originY;
          chips[i].style.opacity = String(floatFade);
          chips[i].style.transform =
            `translate3d(${dx * intro}px,${dy * intro}px,0) rotate(${(i === 0 ? -7 : 6) * (1 - intro)}deg) scale(${lerp(1, 0.35, intro)})`;
        }
      if (dark !== lastDark) {
        lastDark = dark;
        tone.style.opacity = String(dark);
        stage.style.setProperty(
          "--backdrop-strength",
          String(0.8 * (1 - dark)),
        );
        stage.style.setProperty(
          "--scene-ink",
          mix([24, 36, 30], [248, 249, 239], dark),
        );
        stage.style.setProperty(
          "--scene-muted",
          mix([105, 115, 106], [211, 226, 204], dark),
        );
        stage.style.setProperty(
          "--scene-label",
          mix([36, 77, 60], [184, 207, 175], dark),
        );
        stage.style.setProperty(
          "--foot-color",
          mix([105, 115, 106], [218, 230, 211], dark),
        );
        stage.style.setProperty(
          "--dot-color",
          mix([194, 205, 189], [104, 130, 107], dark),
        );
        stage.style.setProperty(
          "--dot-active",
          mix([36, 77, 60], [218, 233, 204], dark),
        );
      }
      if (chart)
        chart.style.strokeDashoffset = String(
          700 * (1 - smooth((phase - 3.1) / 0.9)),
        );
      progress.style.transform = `scaleX(${p})`;
      const text =
        p < 0.11
          ? "Scroll to follow the product"
          : `${SCENES[index].label} · ${index + 1} / 5`;
      if (text !== lastHint) {
        hint.textContent = text;
        lastHint = text;
      }
    }

    function render(time: number) {
      frame = null;
      if (disposed || media?.matches) return;
      const remeasured = dirty || !geometry;
      if (remeasured) {
        geometry = measure();
        dirty = false;
      }
      const g = geometry!;
      const raw = (window.scrollY - g.start) / g.distance;
      const target = clamp(raw);
      const dt =
        lastTime === null
          ? 1000 / 60
          : Math.min(250, Math.max(0, time - lastTime));
      lastTime = time;
      if (playhead === null) playhead = target;
      else {
        // When completely offscreen, don't animate in the background.
        const beyond =
          raw > 1 + g.stageHeight / g.distance ||
          raw < -g.stageHeight / g.distance;
        const tau = raw >= 1 || raw <= 0 ? 65 : 92;
        playhead = beyond ? target : advancePlayhead(playhead, target, dt, tau);
      }
      if (playhead !== lastPainted || remeasured) {
        paint(playhead, g);
        lastPainted = playhead;
      }
      if (playhead !== target) request();
      else lastTime = null;
    }
    function request() {
      if (!disposed && !media?.matches && frame === null)
        frame = requestAnimationFrame(render);
    }
    function invalidate() {
      dirty = true;
      request();
    }
    function preferenceChanged() {
      resetMotion();
      setReduced(Boolean(media?.matches));
      if (media?.matches) {
        setScene(0);
        setAutoAdaptive(false);
      } else request();
    }
    if (!media?.matches) render(performance.now());
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", invalidate);
    media?.addEventListener("change", preferenceChanged);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(invalidate)
        : null;
    for (const el of [stage, hero, headingGroup, app]) observer?.observe(el);
    document.fonts?.ready.then(() => {
      if (!disposed) invalidate();
    });
    return () => {
      disposed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", invalidate);
      media?.removeEventListener("change", preferenceChanged);
    };
  }, []);

  const jump = useCallback((index: number) => {
    const root = story.current;
    if (!root) return;
    if (motionPreference()) {
      root
        .querySelector(`#screen${index}`)
        ?.scrollIntoView({ behavior: "auto", block: "start" });
      return;
    }
    const { start, distance } = bounds(
      root,
      query<HTMLElement>(root, ".stage"),
    );
    const p = index === 0 ? 0 : 0.15 + (0.85 * index) / 4;
    window.scrollTo({ top: start + p * distance, behavior: "smooth" });
  }, []);
  return { story, scene, autoAdaptive, reduced, jump };
}
