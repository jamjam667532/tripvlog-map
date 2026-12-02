// 작업 화면: 지도가 화면 대부분, 결과는 접을 수 있는 패널(데스크톱) / 아래 시트(모바일).
// 장소가 생기기 전에는 같은 패널에 진행 상황을 보여 준다(중간 결과는 생기는 대로 지도에).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CATEGORY_SHORT, isNamedArea, KIND_FILTERS, thumbnailUrl } from "../format";
import { acknowledge, advanceLive, initLive, needsAdvance, rankOrder, sortByRank, type LiveState } from "../liveResult";
import type {
  Category,
  Companion,
  GetJobResponse,
  JobResult,
  RerankRequest,
  ResultStage,
  Style,
  VideoProgress,
} from "../types";
import { chipClass } from "../ui";
import { PreferenceFields } from "./JobForm";
import JobProgress from "./JobProgress";
import MapPanel from "./MapPanel";
import PlaceCard from "./PlaceCard";
import WaitingStage from "./WaitingStage";

/** 로그인 작업이 끝났을 때만: 스타일·동행을 바꿔 순위만 다시 받는다(저장 안 함). */
export interface RerankControls {
  run: (req: RerankRequest) => void;
  pending: boolean;
  error: string | null;
  version: number; // 다시 받을 때마다 증가 → 목록을 새 순위대로
}

interface Props {
  result: JobResult | null;
  stage: ResultStage | undefined; // 없으면 최종 결과로 본다
  videos: VideoProgress[];
  job?: GetJobResponse; // 장소가 생기기 전 진행 상황용
  timedOut?: boolean;
  demo: boolean;
  onReset: () => void;
  rerank?: RerankControls;
}

function RerankBox({ rerank }: { rerank: RerankControls }) {
  const [styles, setStyles] = useState<Style[]>([]);
  const [companion, setCompanion] = useState<Companion | null>(null);
  return (
    <details className="group rounded-xl bg-paper">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-ink">
        조건 바꿔 순위 다시 보기
        <span className="text-xs font-normal text-stone-600">AI 호출 없이 순위만</span>
      </summary>
      <div className="flex flex-col gap-4 px-3 pb-3">
        <PreferenceFields styles={styles} companion={companion} onStyles={setStyles} onCompanion={setCompanion} />
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={rerank.pending}
            onClick={() => rerank.run({ styles, companion })}
            className="min-h-10 rounded-md bg-ink px-4 text-sm font-bold text-white disabled:opacity-60"
          >
            {rerank.pending ? "다시 계산 중…" : "이 조건으로 순위 보기"}
          </button>
          <span className="text-xs text-stone-600">저장되지 않아요</span>
        </div>
        {rerank.error && (
          <p role="alert" className="text-sm text-red-700">
            {rerank.error}
          </p>
        )}
      </div>
    </details>
  );
}

export default function ResultView({ result, stage, videos, job, timedOut = false, demo, onReset, rerank }: Props) {
  const places = useMemo(() => result?.places ?? [], [result]);
  const live = stage === "PARTIAL_LIVE" || !result;
  const [kind, setKind] = useState<Category | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [area, setArea] = useState("");
  const [showUnconfirmed, setShowUnconfirmed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false); // 데스크톱 패널 접기
  const [sheetFull, setSheetFull] = useState(false); // 모바일 시트 높이
  const cardRefs = useRef(new Map<string, HTMLLIElement>());

  // 새 응답이 오면 보던 순서를 지키면서 반영한다(렌더 중 파생 상태 갱신). 순위를 다시 받으면 그 순서로.
  const version = rerank?.version ?? 0;
  // 결과 전(진행 중)은 진행 중 결과로 본다: 그래야 최종 결과가 왔을 때 한 번 순위대로 정렬된다.
  // (결과가 없을 때 비어 있는 stage를 최종으로 읽으면 그 한 번을 미리 써 버린다)
  const liveStage = result ? stage : "PARTIAL_LIVE";
  const [live$, setLive] = useState<{ s: LiveState; version: number }>(() => ({
    s: initLive(places, liveStage),
    version,
  }));
  if (needsAdvance(live$.s, places, liveStage) || live$.version !== version) {
    const advanced = needsAdvance(live$.s, places, liveStage) ? advanceLive(live$.s, places, liveStage) : live$.s;
    setLive({ s: live$.version !== version ? sortByRank(advanced) : advanced, version });
  }
  const state = live$.s;

  const byId = useMemo(() => new Map(places.map((p) => [p.placeId, p])), [places]);
  const ordered = useMemo(() => state.order.map((id) => byId.get(id)).filter((p) => p !== undefined), [state.order, byId]);
  const kindCounts = useMemo(() => {
    const c = new Map<Category, number>();
    ordered.forEach((p) => c.set(p.category, (c.get(p.category) ?? 0) + 1));
    return c;
  }, [ordered]);
  // 태그는 많이 붙은 순으로
  const tags = useMemo(() => {
    const c = new Map<string, number>();
    ordered.forEach((p) => p.tags?.forEach((t) => c.set(t, (c.get(t) ?? 0) + 1)));
    return [...c.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }, [ordered]);
  const areas = useMemo(() => [...new Set(ordered.map((p) => p.areaGroup).filter(isNamedArea))], [ordered]);
  const visible = useMemo(
    () =>
      ordered.filter(
        (p) =>
          (!kind || p.category === kind) && (!tag || p.tags?.includes(tag)) && (!area || p.areaGroup === area),
      ),
    [ordered, kind, tag, area],
  );
  const freshIds = useMemo(() => new Set(state.fresh), [state.fresh]);
  const outOfRank = state.order.join() !== rankOrder(places).join();

  // 근거 영상 출처: 채널 이름(진행 응답에 있으면), 없으면 "영상 N"
  const sourceLabel = useMemo(() => {
    const index = new Map(videos.map((v, i) => [v.videoId, i]));
    const names = new Map(videos.filter((v) => v.channelTitle).map((v) => [v.videoId, v.channelTitle!]));
    return (videoId: string) =>
      names.get(videoId) ?? (index.has(videoId) ? `영상 ${index.get(videoId)! + 1}` : "영상");
  }, [videos]);

  useEffect(() => {
    if (selectedId) cardRefs.current.get(selectedId)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selectedId]);

  const select = useCallback((id: string) => {
    setSelectedId((cur) => (cur === id ? null : id));
    setCollapsed(false);
  }, []);

  const hasPlaces = places.length > 0;
  // 강조(파란 핀·카드)를 끄는 안내. 평가가 붙은 장소가 있으면 그 수를, 아니면 새로 확인된 장소 수를
  const notice =
    state.newRatings > 0
      ? `새 평가 ${state.newRatings}개가 반영됐어요`
      : state.fresh.length > 0
        ? `새로 확인된 장소 ${state.fresh.length}곳`
        : null;
  const videosDone = videos.filter((v) => v.state === "DONE" || v.state === "FAILED" || v.state === "SKIPPED").length;

  // 기다리는 화면: 장소가 나오면 지도가 뜰 틈을 덮었다가(delay) 흐려지고, 다 사라지면 뗀다
  const waiting = !hasPlaces && !(result && !live);
  const [stageOn, setStageOn] = useState(waiting);

  // 다른 탭을 보다가도 알 수 있게 탭 제목에 실제 진행을 적는다
  const tabTitle = hasPlaces
    ? `장소 ${places.length}곳${live ? " · 분석 중" : ""}`
    : !waiting
      ? "분석 완료"
      : videos.length
        ? `${videosDone}/${videos.length}편 분석`
        : "영상 고르는 중";
  useEffect(() => {
    const before = document.title;
    document.title = `${tabTitle} | tripvlog-map`;
    return () => {
      document.title = before;
    };
  }, [tabTitle]);

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <div className="absolute inset-0 bg-map">
        <MapPanel places={visible} selectedId={selectedId} freshIds={freshIds} fitKey={`${kind}|${tag}|${area}`} onSelect={select} />
      </div>

      {stageOn && (
        <div
          data-testid="waiting-stage"
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && !waiting) setStageOn(false);
          }}
          className={`pointer-events-none absolute inset-x-0 top-0 bottom-[46%] transition-[opacity,visibility] duration-700 motion-reduce:transition-none lg:bottom-0 ${
            collapsed ? "" : "lg:left-[452px]"
          } ${waiting ? "" : "invisible opacity-0 delay-700"}`}
        >
          <WaitingStage videos={videos} paused={timedOut || !waiting} />
        </div>
      )}

      {collapsed && (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="absolute top-4 left-4 hidden min-h-11 items-center gap-2 rounded-md border border-line bg-white px-4 text-sm font-bold text-ink shadow-lg lg:flex"
        >
          목록 열기 · 장소 {places.length}곳
        </button>
      )}

      <aside
        aria-label={hasPlaces ? "결과 목록" : "분석 진행"}
        className={`absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-xl border-t border-line bg-white shadow-[0_-4px_12px_rgba(20,33,61,0.08)] transition-[height] ${
          sheetFull ? "h-[88%]" : "h-[46%]"
        } lg:inset-x-auto lg:top-4 lg:bottom-4 lg:left-4 lg:h-auto lg:w-[420px] lg:rounded-lg lg:border lg:border-line lg:shadow-[0_2px_8px_rgba(20,33,61,0.08)] ${
          collapsed ? "lg:hidden" : ""
        }`}
      >
        <button
          type="button"
          onClick={() => setSheetFull((v) => !v)}
          aria-label={sheetFull ? "목록 작게 보기" : "목록 크게 보기"}
          className="flex h-7 shrink-0 items-center justify-center lg:hidden"
        >
          <span aria-hidden="true" className="h-1.5 w-10 rounded-full bg-stone-300" />
        </button>

        <div className="flex shrink-0 flex-col gap-3 border-b border-stone-100 px-5 pt-1 pb-3 lg:pt-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-baseline gap-2 text-2xl font-bold tracking-tight text-ink">
              {result?.destination ?? "영상을 분석하고 있어요"}
              {result && (
                <span className={`text-sm font-bold ${live ? "text-amber-800" : "text-emerald-800"}`}>{live ? "분석 중" : "완료"}</span>
              )}
            </h2>
            <div className="flex items-center gap-1">
              <button type="button" onClick={onReset} className="min-h-10 px-2 text-sm text-stone-600 underline hover:text-stone-900">
                새로 검색
              </button>
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="결과 패널 접기"
                className="hidden h-10 w-10 items-center justify-center rounded-xl border border-stone-200 lg:flex"
              >
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            </div>
          </div>

          {result && (
            <p className="text-sm text-stone-700">
              {live ? "지금까지" : "분석 성공"} {result.analyzedChannels}개 채널 · 장소 {result.places.length}곳
              {result.failedVideos ? ` · 분석 실패 영상 ${result.failedVideos}편` : ""}
            </p>
          )}

          {result && live && videos.length > 0 && (
            <div className="flex items-center gap-3" aria-label="영상별 진행">
              <ul className="flex gap-1">
                {videos.map((v) => (
                  <li key={v.videoId}>
                    <img
                      src={thumbnailUrl(v.videoId)}
                      alt=""
                      className={`h-[27px] w-12 rounded bg-stone-200 object-cover ${v.state === "DONE" ? "" : "opacity-40"}`}
                    />
                  </li>
                ))}
              </ul>
              <span className="text-xs text-stone-700">
                영상 {videos.length}편 중 {videosDone}편 완료
              </span>
            </div>
          )}

          {demo && <p className="hidden text-xs text-stone-600 lg:block">시연 데이터: 실제 관찰 문장을 옮겨 만든 오사카 예시예요. 좌표는 근사값.</p>}

          {hasPlaces && (
            <>
              {/* 데스크톱은 줄바꿈으로 칩을 모두 보이고, 모바일은 가로 스크롤 + 오른쪽 흐림으로 뒤에 더 있음을 알린다 */}
              <div
                role="group"
                aria-label="장소 거르기"
                className="-mx-5 flex gap-1.5 overflow-x-auto px-5 pb-0.5 [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:[mask-image:none]"
              >
                <button type="button" aria-pressed={!kind && !tag} className={chipClass(!kind && !tag)} onClick={() => { setKind(null); setTag(null); }}>
                  전체 {places.length}
                </button>
                {KIND_FILTERS.filter((k) => kindCounts.has(k)).map((k) => (
                  <button key={k} type="button" aria-pressed={kind === k} className={chipClass(kind === k)} onClick={() => setKind(kind === k ? null : k)}>
                    {CATEGORY_SHORT[k]} {kindCounts.get(k)}
                  </button>
                ))}
                {tags.map((t) => (
                  <button key={t} type="button" aria-pressed={tag === t} className={chipClass(tag === t)} onClick={() => setTag(tag === t ? null : t)}>
                    #{t}
                  </button>
                ))}
                {areas.length > 1 && (
                  <span className="flex shrink-0 items-center gap-1.5 pl-1">
                    <label htmlFor="area" className="text-sm text-stone-700">
                      동네
                    </label>
                    <select
                      id="area"
                      value={area}
                      onChange={(e) => setArea(e.target.value)}
                      className="min-h-9 rounded-md border border-stone-300 bg-white px-2.5 text-sm"
                    >
                      <option value="">전체</option>
                      {areas.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </span>
                )}
              </div>
            </>
          )}

          {rerank && hasPlaces && <RerankBox rerank={rerank} />}
        </div>

        {(notice || outOfRank) && hasPlaces && (
          <div className="flex shrink-0 items-center justify-between gap-2 bg-fresh px-5 py-2 text-sm text-white">
            {notice ? (
              <button type="button" onClick={() => setLive((l) => ({ ...l, s: acknowledge(l.s) }))} className="text-left font-semibold">
                {notice} · 확인
              </button>
            ) : (
              <span>새로 확인된 장소는 아래에 붙여 뒀어요</span>
            )}
            {outOfRank && (
              <button type="button" onClick={() => setLive((l) => ({ ...l, s: sortByRank(l.s) }))} className="shrink-0 underline">
                순위대로 정렬
              </button>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto bg-white">
          {!hasPlaces && result && !live ? (
            <p className="p-6 text-center text-sm text-stone-700">
              영상은 분석했지만 지점을 확정한 장소가 없어요. 다른 도시로 찾아 보세요.
            </p>
          ) : !hasPlaces ? (
            <div className="pt-4">
              <JobProgress job={job} timedOut={timedOut} />
            </div>
          ) : (
            <ol className="flex flex-col divide-y divide-stone-100">
              {visible.map((p) => (
                <PlaceCard
                  key={p.placeId}
                  ref={(el) => {
                    if (el) cardRefs.current.set(p.placeId, el);
                    else cardRefs.current.delete(p.placeId);
                  }}
                  place={p}
                  selected={p.placeId === selectedId}
                  fresh={freshIds.has(p.placeId)}
                  live={live}
                  sourceLabel={sourceLabel}
                  onSelect={select}
                  photos={!demo}
                />
              ))}
              {visible.length === 0 && <li className="p-6 text-center text-sm text-stone-600">이 조건에 맞는 장소가 없어요</li>}
              <li className="p-4">
                <button
                  type="button"
                  aria-expanded={showUnconfirmed}
                  onClick={() => setShowUnconfirmed((v) => !v)}
                  className="min-h-11 w-full rounded-xl border border-dashed border-stone-300 text-sm text-stone-700"
                >
                  지점을 못 정한 후보 {result?.unconfirmed.length ?? 0}곳 {showUnconfirmed ? "접기" : "보기"} (지도에는 없음)
                </button>
                {showUnconfirmed && (
                  <ul className="mt-2 flex flex-col gap-1 px-1 text-sm text-stone-700">
                    {result?.unconfirmed.map((u) => (
                      <li key={u.names.join("|")}>{u.names.join(" / ")} · 여러 지점</li>
                    ))}
                    {!result?.unconfirmed.length && <li>없음</li>}
                  </ul>
                )}
              </li>
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
