import { useEffect, useRef } from "react";
import shader from "./diamonds/fragment.glsl?raw";

const vertex = `#version 300 es
void main() {
  vec2 position = vec2(float((gl_VertexID & 1) * 2 - 1), float((gl_VertexID >> 1) * 2 - 1));
  gl_Position = vec4(position, 0.0, 1.0);
}`;

function makeProgram(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, "#version 300 es\n" + shader]] as const) {
    const part = gl.createShader(type);
    if (!part) { gl.deleteProgram(program); return null; }
    gl.shaderSource(part, source);
    gl.compileShader(part);
    gl.attachShader(program, part);
    gl.deleteShader(part);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  gl.deleteProgram(program);
  return null;
}

export function DiamondField({ paused = false, still = false, ripples = false }: {
  paused?: boolean; still?: boolean; ripples?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const update = useRef<() => void>(null);
  const pause = useRef(paused);
  pause.current = paused;

  useEffect(() => {
    const canvas = ref.current;
    const surface = canvas.parentElement;
    if (typeof window.matchMedia !== "function") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const gl = canvas.getContext("webgl2", {
      alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "low-power",
    });
    if (!gl) { canvas.dataset.renderer = "unavailable"; return; }
    const positions = new Float32Array(20).fill(-1);
    const times = new Float32Array(10);
    let nextRipple = 0;
    let program: WebGLProgram = null;
    let uniforms: Record<string, WebGLUniformLocation>;
    let frame = 0;
    let visible = true;
    let elapsed = still ? 16 : 4;
    let previous = 0;
    let lastPaint = 0;
    let dirty = true;
    const running = () => visible && !document.hidden && !still && !pause.current && !reduced.matches;

    function request() {
      if (!frame && program && visible && !document.hidden) frame = requestAnimationFrame(draw);
    }
    function invalidate() {
      dirty = true;
      previous = 0;
      request();
    }
    function draw(now: number) {
      frame = 0;
      if (!visible || document.hidden || !program) return;
      const animate = running();
      if (animate && previous) elapsed += Math.min(80, now - previous) / 1000;
      previous = animate ? now : 0;
      if (dirty || (animate && now - lastPaint >= 28)) {
        const width = Math.max(1, canvas.clientWidth);
        const height = Math.max(1, canvas.clientHeight);
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          positions.fill(-1);
        }
        const dark = document.documentElement.matches(".dark, .redesign-public-dark");
        const color = dark ? [221, 175, 83] : [162, 122, 54];
        gl.viewport(0, 0, width, height);
        gl.uniform2f(uniforms.uResolution, width, height);
        gl.uniform1f(uniforms.uPixelSize, 3);
        gl.uniform1f(uniforms.uTime, elapsed);
        gl.uniform3f(uniforms.uColor, color[0] / 255, color[1] / 255, color[2] / 255);
        gl.uniform2fv(uniforms["uClickPos[0]"], positions);
        gl.uniform1fv(uniforms["uClickTimes[0]"], times);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        lastPaint = now;
        dirty = false;
      }
      if (animate) request();
    }
    function initialize() {
      program = makeProgram(gl);
      canvas.dataset.renderer = program ? "webgl2" : "compile-failed";
      if (!program) return;
      uniforms = Object.fromEntries(["uResolution", "uTime", "uColor", "uShapeType", "uPixelSize", "uClickPos[0]", "uClickTimes[0]"]
        .map((name) => [name, gl.getUniformLocation(program, name)]));
      gl.useProgram(program);
      gl.uniform1i(uniforms.uShapeType, 3);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      invalidate();
    }
    function suspend() {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = 0;
    }
    function contextLost(event: Event) {
      event.preventDefault();
      suspend();
      program = null;
      canvas.dataset.renderer = "context-lost";
    }
    function visibility() { if (document.hidden || !visible) suspend(); else invalidate(); }
    function ripple(event: PointerEvent) {
      if (!running() || (event.target instanceof Element && event.target.closest("a, button, input, select, textarea"))) return;
      const bounds = canvas.getBoundingClientRect();
      positions[nextRipple * 2] = (event.clientX - bounds.left) * canvas.width / bounds.width;
      positions[nextRipple * 2 + 1] = (bounds.bottom - event.clientY) * canvas.height / bounds.height;
      times[nextRipple] = elapsed;
      nextRipple = (nextRipple + 1) % times.length;
    }
    const size = new ResizeObserver(invalidate);
    const theme = new MutationObserver(invalidate);
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; visibility(); });
    size.observe(canvas);
    intersection.observe(canvas);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    reduced.addEventListener("change", invalidate);
    document.addEventListener("visibilitychange", visibility);
    canvas.addEventListener("webglcontextlost", contextLost);
    canvas.addEventListener("webglcontextrestored", initialize);
    if (ripples) surface.addEventListener("pointerdown", ripple);
    update.current = invalidate;
    initialize();
    return () => {
      update.current = null;
      suspend();
      size.disconnect();
      theme.disconnect();
      intersection.disconnect();
      reduced.removeEventListener("change", invalidate);
      document.removeEventListener("visibilitychange", visibility);
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", initialize);
      if (ripples) surface.removeEventListener("pointerdown", ripple);
      if (program) gl.deleteProgram(program);
    };
  }, [still, ripples]);
  useEffect(() => update.current?.(), [paused]);
  return <canvas className="diamond-field" ref={ref} aria-hidden="true" />;
}
