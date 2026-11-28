import { describe, expect, it } from "vitest";
import { advancePlayhead, storyFrame } from "../src/landing/useStoryMotion";

describe("NUEThub cinematic playhead", () => {
  it("filters a mouse wheel jump in both directions instead of snapping", () => {
    const forward = advancePlayhead(0.04, 0.22, 1000 / 60);
    expect(forward).toBeGreaterThan(0.04);
    expect(forward).toBeLessThan(0.1);
    const backward = advancePlayhead(forward, 0, 1000 / 60);
    expect(backward).toBeGreaterThan(0);
    expect(backward).toBeLessThan(forward);
  });
  it("uses elapsed time rather than refresh rate", () => {
    function run(hz: number) {
      let p = 0;
      for (let i = 0; i < hz / 5; i++) p = advancePlayhead(p, 0.5, 1000 / hz);
      return p;
    }
    expect(run(60)).toBeCloseTo(run(120), 10);
    expect(run(60)).toBeCloseTo(run(5), 10);
  });
  it("settles exactly, never overshoots, and permits reversing", () => {
    let p = 0;
    for (let i = 0; i < 70; i++) {
      const next = advancePlayhead(p, 0.8, 1000 / 60);
      expect(next).toBeGreaterThanOrEqual(p);
      expect(next).toBeLessThanOrEqual(0.8);
      p = next;
    }
    expect(p).toBe(0.8);
    for (let i = 0; i < 70; i++) {
      const next = advancePlayhead(p, 0.1, 1000 / 60);
      expect(next).toBeLessThanOrEqual(p);
      expect(next).toBeGreaterThanOrEqual(0.1);
      p = next;
    }
    expect(p).toBe(0.1);
  });
  it("interpolates the intro and every transition continuously", () => {
    expect(storyFrame(0).intro).toBe(0);
    expect(storyFrame(0.15).intro).toBe(1);
    expect(storyFrame(0.075).intro).toBeCloseTo(0.5);
    for (let i = 0; i < 4; i++) {
      const start = 0.15 + (0.85 * i) / 4,
        end = 0.15 + (0.85 * (i + 1)) / 4;
      expect(storyFrame(start + 0.00001).blend).toBeCloseTo(0, 5);
      expect(storyFrame((start + end) / 2).blend).toBeCloseTo(0.5, 4);
      expect(storyFrame(end - 0.00001).blend).toBeCloseTo(1, 5);
    }
  });
});
