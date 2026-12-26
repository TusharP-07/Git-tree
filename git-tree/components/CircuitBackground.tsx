"use client";

import { useEffect, useRef } from "react";
import styles from "./CircuitBackground.module.css";

// A repeating board on a 24px grid. Parallel runs leave room for the pad arrays.
const traces = [
  "M24 48 H144 L216 120 H336 L384 72 H456",
  "M48 24 H168 L240 96 H312 L360 48 H432",
  "M24 72 H120 L192 144 H360 L408 96 H480",
  "M24 96 H96 L168 168 H384 L432 120 H504 L552 72 V24",
  "M24 120 H72 L144 192 V288 L96 336 H24",
  "M24 144 H48 L120 216 V264 L72 312 H24",
  "M24 168 L96 240 L48 288 H24",
  "M24 216 L48 240 L24 264",
  "M168 216 V312 L120 360 H24",
  "M192 240 V336 L144 384 H48",
  "M216 264 V360 L168 408 H72",
  "M240 288 V384 L192 432 H96",
  "M264 312 V408 L216 456",
  "M288 336 V432",
  "M312 456 V336 L456 192 H552 L624 120 V24",
  "M336 456 V360 L480 216 H576 L648 144 V48",
  "M360 456 V384 L504 240 H600 L672 168 V72",
  "M384 456 V408 L528 264 H624 L696 192 V96",
  "M408 456 V432 L552 288 H648 L696 240",
  "M288 288 L408 168 H528 L600 96 V24",
  "M264 264 L360 168",
  "M504 456 V384 L576 312 H696",
  "M528 456 V408 L600 336 H696",
  "M552 456 V432 L624 360 H696",
  "M432 24 H504 V72",
  "M240 48 H288",
  "M24 408 V456",
  "M624 432 H696",
];

export default function CircuitBackground() {
  const highlight = useRef<SVGRectElement>(null);
  useEffect(() => {
    const layer = highlight.current;
    if (!layer) return;
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (hover: hover)");
    function move(event: PointerEvent) {
      if (!motion.matches || event.pointerType !== "mouse") return;
      layer?.style.setProperty("--spot", event.pageX + "px " + event.pageY + "px");
    }
    function reset() { layer?.style.removeProperty("--spot"); }
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", reset);
    return () => {
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", reset);
    };
  }, []);

  return (
    <svg aria-hidden="true" focusable="false" width="100%" height="100%"
      className={styles.board + " pointer-events-none absolute inset-0 text-slate-500 dark:text-indigo-300"}>
      <defs>
        <marker id="board-pad" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="5" refY="5">
          <circle cx="5" cy="5" r="3.2" fill="var(--pad)" stroke="currentColor" />
        </marker>
        <g id="board-traces" fill="none" stroke="currentColor" strokeLinejoin="round">
          {traces.map(d => <path key={d} d={d} markerStart="url(#board-pad)" markerEnd="url(#board-pad)" />)}
          {Array.from({ length: 7 }, (_, i) =>
            <circle key={i} cx={216 + i * 24} cy="24" r="3.2" />)}
          {Array.from({ length: 9 }, (_, i) =>
            <circle key={i} cx={432 + (i % 3) * 24} cy={456 - Math.floor(i / 3) * 24} r="3.2" />)}
          <circle cx="216" cy="216" r="3.2"/><circle cx="312" cy="216" r="3.2"/>
          <circle cx="648" cy="396" r="3.2"/><circle cx="600" cy="456" r="3.2"/>
        </g>
        <pattern id="board-grid" width="720" height="480" patternUnits="userSpaceOnUse">
          <use href="#board-traces"/>
        </pattern>
        <pattern id="board-active" width="720" height="480" patternUnits="userSpaceOnUse">
          <use href="#board-traces" style={{ color: "var(--pulse)" }}/>
        </pattern>
        <pattern id="board-depth" width="1080" height="720" patternUnits="userSpaceOnUse" patternTransform="translate(106 68)">
          <use href="#board-traces" transform="scale(1.5)" strokeWidth="2"/>
        </pattern>
        <pattern id="board-signals" width="720" height="480" patternUnits="userSpaceOnUse">
          {[0, 3, 5, 10, 14, 17, 19, 22].map((index, i) =>
            <path key={index} d={traces[index]} fill="none" pathLength="100" className={styles.signal}
              style={{ animationDelay: -i * 1.71 + "s", animationDuration: 5 + (i % 4) + "s" }} />)}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#board-depth)" opacity=".075"/>
      <rect width="100%" height="100%" fill="url(#board-grid)" opacity=".34"/>
      <rect ref={highlight} width="100%" height="100%" fill="url(#board-active)" className={styles.highlight}/>
      <rect width="100%" height="100%" fill="url(#board-signals)"/>
    </svg>
  );
}
