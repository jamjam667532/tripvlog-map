// 여러 화면이 같이 쓰는 클래스 묶음. 색은 index.css 토큰만 쓴다.

/** 켜고 끄는 알약 칩(스타일·동행·종류 필터). */
export const chipClass = (on: boolean) =>
  `min-h-9 shrink-0 rounded-full border px-3.5 text-sm transition ${
    on ? "border-ink bg-ink font-semibold text-white" : "border-transparent bg-paper text-ink hover:bg-paper-strong"
  }`;

/** 동선 날짜 색(index.css --day-N). DOM에는 var(), 지도 선(캔버스)에는 실제 색 값을 넘긴다. */
export const dayVar = (day: number) => `var(--day-${((day - 1) % 7) + 1})`;
export function dayColor(day: number): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--day-${((day - 1) % 7) + 1}`).trim();
  return v || "black"; // 테스트(jsdom)처럼 CSS가 없을 때
}
