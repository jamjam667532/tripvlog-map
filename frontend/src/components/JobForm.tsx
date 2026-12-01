import { useState, type ReactNode } from "react";

import { COMPANIONS, MAX_STYLES, STYLES, type Companion, type CreateJobRequest, type Style } from "../types";
import { chipClass } from "../ui";

interface Props {
  onSubmit: (req: Omit<CreateJobRequest, "requestId">) => void;
  submitting: boolean;
  error: string | null;
  /** 세부 조건 아래에 붙는 내 취향 요약(로그인 때만). */
  tasteSummary?: ReactNode;
}

/** 스타일(최대 3개)·동행 칩. 검색 폼과 결과 화면의 "순위 다시 보기"가 같이 쓴다. */
export function PreferenceFields({
  styles,
  companion,
  onStyles,
  onCompanion,
}: {
  styles: Style[];
  companion: Companion | null;
  onStyles: (next: Style[]) => void;
  onCompanion: (next: Companion | null) => void;
}) {
  const toggle = (s: Style) =>
    onStyles(styles.includes(s) ? styles.filter((x) => x !== s) : styles.length < MAX_STYLES ? [...styles, s] : styles);
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold text-stone-700">
          스타일 <span className="font-normal text-stone-600">최대 {MAX_STYLES}개</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {STYLES.map((s) => (
            <button key={s} type="button" aria-pressed={styles.includes(s)} className={chipClass(styles.includes(s))} onClick={() => toggle(s)}>
              {s}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-semibold text-stone-700">동행</legend>
        <div className="flex flex-wrap gap-2">
          {COMPANIONS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={companion === c}
              className={chipClass(companion === c)}
              onClick={() => onCompanion(companion === c ? null : c)}
            >
              {c}
            </button>
          ))}
        </div>
      </fieldset>
    </>
  );
}

// 눌러서 검색창을 채우는 예시 도시(분석 결과가 있다는 뜻은 아니다)
const SUGGESTIONS = ["오사카", "도쿄", "교토", "타이베이", "방콕"];

export default function JobForm({ onSubmit, submitting, error, tasteSummary }: Props) {
  const [destination, setDestination] = useState("");
  const [styles, setStyles] = useState<Style[]>([]);
  const [companion, setCompanion] = useState<Companion | null>(null);
  const [open, setOpen] = useState(false);
  const trimmed = destination.trim();
  const picked = [...styles, ...(companion ? [companion] : [])];

  return (
    <form
      className="flex w-full max-w-2xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed) onSubmit({ destination: trimmed, styles, companion });
      }}
    >
      <label htmlFor="destination" className="sr-only">
        어디로 가시나요?
      </label>
      <div className="flex items-center gap-2 rounded-full border-2 border-ink bg-white py-2 pr-2 pl-5 shadow-[0_8px_24px_rgba(20,33,61,0.10)] focus-within:ring-4 focus-within:ring-accent/25">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-stone-500">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          id="destination"
          value={destination}
          maxLength={50}
          onChange={(e) => setDestination(e.target.value)}
          placeholder="도시 이름 (예: 오사카)"
          className="h-12 min-w-0 flex-1 bg-transparent text-xl outline-none placeholder:text-stone-400"
        />
        <button
          type="submit"
          disabled={!trimmed || submitting}
          className="min-h-13 rounded-full bg-accent px-7 text-lg font-bold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? "접수 중…" : "찾기"}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="conditions"
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-11 items-center gap-2 text-sm font-bold text-ink"
        >
          세부 조건
          <span className="font-normal text-stone-600">{picked.length ? picked.join(" · ") : "스타일 · 동행 (선택)"}</span>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={open ? "rotate-180" : ""}>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <span className="flex flex-wrap items-center gap-1.5 text-sm text-stone-600">
          예:
          {SUGGESTIONS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setDestination(c)}
              className="min-h-9 rounded-full px-2 text-stone-800 underline decoration-stone-300 underline-offset-4 hover:decoration-accent"
            >
              {c}
            </button>
          ))}
        </span>
      </div>

      {open && (
        <section id="conditions" className="flex flex-col gap-5 rounded-2xl border border-stone-200 bg-white p-5">
          <PreferenceFields styles={styles} companion={companion} onStyles={setStyles} onCompanion={setCompanion} />
          {tasteSummary && <div className="border-t border-stone-100 pt-4 text-sm text-stone-600">{tasteSummary}</div>}
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}
