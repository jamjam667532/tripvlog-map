import { useEffect, useState } from "react";

const STEP_MS = 450;
const SETTLE_MS = 1400; // 첫 장소 뒤: 지도가 그 도시로 옮겨질 때까지
const MAX_TOTAL_MS = 5000; // 한 번에 많이 와도 이 안에 다 보인다

/** 동작 줄이기를 켰거나 알 수 없으면 false. */
export const motionOk = () => window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ?? false;

/** 이미 받은 장소를 순서대로 하나씩 보여 준다. enabled가 아니면 전부 바로. */
export function useReveal(ids: string[], enabled: boolean): (id: string) => boolean {
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const hidden = enabled ? ids.filter((id) => !shown.has(id)) : [];
  const next = hidden[0];
  const step = Math.min(STEP_MS, MAX_TOTAL_MS / Math.max(1, ids.length));
  const wait = shown.size === 0 ? 0 : shown.size === 1 ? SETTLE_MS : step;

  useEffect(() => {
    if (next === undefined) return;
    const t = setTimeout(() => setShown((s) => new Set(s).add(next)), wait);
    return () => clearTimeout(t);
  }, [next, wait]);

  return (id) => !enabled || shown.has(id);
}
