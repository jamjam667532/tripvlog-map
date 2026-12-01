// 여러 화면이 같이 쓰는 클래스 묶음. 색은 index.css 토큰만 쓴다.

/** 켜고 끄는 알약 칩(스타일·동행·종류 필터). */
export const chipClass = (on: boolean) =>
  `min-h-10 shrink-0 rounded-full border px-3.5 text-sm transition ${
    on ? "border-ink bg-ink text-white" : "border-stone-300 bg-white text-stone-700 hover:border-stone-500"
  }`;
