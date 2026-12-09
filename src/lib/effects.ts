// Pointer-driven effects: one listener for the whole app, no per-component cost.

/** Feeds --mx/--my to whichever .pl-panel the pointer is over (spotlight), and --rx/--ry to .pl-tilt. */
export function installPointerEffects() {
  if (typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let frame = 0;
  let last: PointerEvent | null = null;
  let tilted: HTMLElement | null = null;
  const apply = () => {
    frame = 0;
    const e = last;
    if (!e) return;
    const target = e.target instanceof Element ? e.target : null;
    const panel = target?.closest<HTMLElement>(".pl-panel");
    if (panel) {
      const r = panel.getBoundingClientRect();
      panel.style.setProperty("--mx", `${e.clientX - r.left}px`);
      panel.style.setProperty("--my", `${e.clientY - r.top}px`);
    }
    const tilt = target?.closest<HTMLElement>(".pl-tilt") ?? null;
    if (tilted && tilted !== tilt) {
      tilted.style.setProperty("--rx", "0deg");
      tilted.style.setProperty("--ry", "0deg");
    }
    tilted = tilt;
    if (tilt) {
      const r = tilt.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      tilt.style.setProperty("--rx", `${(-y * 6).toFixed(2)}deg`);
      tilt.style.setProperty("--ry", `${(x * 8).toFixed(2)}deg`);
    }
  };
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse") return;
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    },
    { passive: true },
  );
}
