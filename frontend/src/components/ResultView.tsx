// 작업 화면: 지도가 화면 대부분, 결과는 접을 수 있는 패널(데스크톱) / 아래 시트(모바일).
// 장소가 생기기 전에는 같은 패널에 진행 상황을 보여 준다(중간 결과는 생기는 대로 지도에).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CATEGORY_SHORT, isNamedArea, KIND_FILTERS } from "../format";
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
import { motionOk, useReveal } from "../useReveal";
import FilmBand from "./FilmBand";
import { PreferenceFields } from "./JobForm";
import JobProgress from "./JobProgress";
import MapPanel from "./MapPanel";
import MapsProvider from "./MapsProvider";
import PlaceCard from "./PlaceCard";
import type { RouteControls } from "../route";
import RoutePanel from "./RoutePanel";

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
  /** 결정 0017: 끝난 작업에서만 동선을 만들 수 있다. */
  route?: RouteControls;
}

function RerankBox({ rerank }: { rerank: RerankControls }) {
  const [styles, setStyles] = useState<Style[]>([]);
  const [companion, setCompanion] = useState<Companion | null>(null);
  return (
    <details className="group rounded-2xl bg-paper">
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
            className="min-h-10 rounded-full bg-ink px-5 text-sm font-bold text-white disabled:opacity-60"
          >
            {rerank.pending ? "다시 계산 중…" : "이 조건으로 순위 보기"}
          </button>
          <span className="text-xs text-stone-600">저장되지 않아요</span>
        </div>
        {rerank.error && (
          <p role="alert" className="text-sm text-accent-strong">
            {rerank.error}
          </p>
        )}
      </div>
    </details>
  );
}

export default function ResultView(props: Props) {
  return (
    <MapsProvider>
      <ResultScreen {...props} />
    </MapsProvider>
  );
}

function ResultScreen({ result, stage, videos, job, timedOut = false, demo, onReset, rerank, route }: Props) {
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
  const [tab, setTab] = useState<"places" | "route">("places");
  const [routeDay, setRouteDay] = useState<number | null>(1);
  const [routeFocus, setRouteFocus] = useState<string | null>(null);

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
  const canRoute = !!route && hasPlaces && !live;
  const routing = canRoute && tab === "route";
  const plan = route?.plan ?? null;
  // 새 동선을 받으면 1일차부터
  const [planSeen, setPlanSeen] = useState(plan);
  if (plan !== planSeen) {
    setPlanSeen(plan);
    setRouteDay(1);
    setRouteFocus(null);
  }
  // 강조(파란 핀·카드)를 끄는 안내. 평가가 붙은 장소가 있으면 그 수를, 아니면 새로 확인된 장소 수를
  const notice =
    state.newRatings > 0
      ? `새 평가 ${state.newRatings}개가 반영됐어요`
      : state.fresh.length > 0
        ? `새로 확인된 장소 ${state.fresh.length}곳`
        : null;
  const videosDone = videos.filter((v) => v.state === "DONE" || v.state === "FAILED" || v.state === "SKIPPED").length;

  // 기다리던 사용자에게만 장소를 하나씩 보여 준다(저장된 결과는 바로 전부)
  const [reveal] = useState(() => !hasPlaces && motionOk());
  const isShown = useReveal(state.order, reveal);
  const shown = visible.filter((p) => isShown(p.placeId));

  // 다른 탭을 보다가도 알 수 있게 탭 제목에 실제 진행을 적는다
  const tabTitle = hasPlaces
    ? `장소 ${places.length}곳${live ? " · 분석 중" : ""}`
    : result && !live
      ? "분석 완료"
      : videos.length
        ? `${videosDone}/${videos.length}편 분석`
        : "영상 고르는 중";
  useEffect(() => {
    const before = document.title;
    document.title = `${tabTitle} | clicktotrip`;
    return () => {
      document.title = before;
    };
  }, [tabTitle]);

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      {/* 지도는 패널·시트가 가리지 않는 자리에만 둔다(Google 로고·약관 표시가 보이게) */}
      {/* 데스크톱: 지도는 여백 안쪽 둥근 판. 모바일: 화면 위쪽 전체 */}
      <div
        className={`absolute inset-x-0 top-0 bottom-[46%] overflow-hidden bg-map lg:top-3 lg:right-3 lg:bottom-3 lg:rounded-2xl ${
          collapsed ? "lg:left-3" : "lg:left-[452px]"
        }`}
      >
        <MapPanel
          places={shown}
          fitPlaces={routing ? places : visible}
          easeIn={reveal}
          selectedId={selectedId}
          freshIds={freshIds}
          fitKey={`${kind}|${tag}|${area}`}
          onSelect={select}
          route={routing && plan ? { plan, day: routeDay, focusId: routeFocus } : null}
        />
      </div>

      {collapsed && (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="absolute top-6 left-6 z-10 hidden min-h-11 items-center gap-2 rounded-full border border-line bg-white px-5 text-sm font-semibold text-ink shadow-float lg:flex"
        >
          목록 열기 · 장소 {places.length}곳
        </button>
      )}

      <aside
        aria-label={hasPlaces ? "결과 목록" : "분석 진행"}
        className={`absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-[32px] border-t border-line bg-white shadow-float transition-[height] ${
          sheetFull ? "h-[88%]" : "h-[46%]"
        } lg:inset-x-auto lg:inset-y-0 lg:left-0 lg:h-auto lg:w-[440px] lg:rounded-none lg:border-t-0 lg:shadow-none ${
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

        <div className="flex shrink-0 flex-col gap-1.5 border-b border-line px-5 pb-2 lg:gap-3 lg:pt-5 lg:pb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-baseline gap-2 text-xl font-bold tracking-tight text-ink lg:text-2xl">
              {result?.destination ?? "영상을 분석하고 있어요"}
              {result && (
                live ? (
                  <span className="flex items-center gap-1.5 self-center rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent-strong">
                    <span aria-hidden="true" className="rec-dot h-1.5 w-1.5 rounded-full bg-accent" />
                    분석 중
                  </span>
                ) : (
                  <span className="self-center rounded-full bg-paper px-2.5 py-0.5 text-xs font-semibold text-stone-700">완료</span>
                )
              )}
            </h2>
            <div className="flex items-center gap-1">
              <button type="button" onClick={onReset} className="min-h-10 px-2 text-sm text-stone-600 underline hover:text-ink">
                새로 검색
              </button>
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="결과 패널 접기"
                className="hidden h-10 w-10 items-center justify-center rounded-full border border-line hover:bg-paper lg:flex"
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

          {canRoute && (
            <div role="tablist" aria-label="보기" className="flex gap-6 border-b border-line">
              {(["places", "route"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  className={`-mb-px min-h-11 border-b-2 text-[15px] transition ${tab === t ? "border-ink font-semibold text-ink" : "border-transparent text-stone-600 hover:border-line hover:text-ink"}`}
                >
                  {t === "places" ? `장소 ${places.length}곳` : "동선 만들기"}
                </button>
              ))}
            </div>
          )}

          {result && live && videos.length > 0 && (
            <div className="flex items-center gap-3" aria-label="영상별 진행">
              <ul className="flex gap-1">
                {videos.map((v) => (
                  <li key={v.videoId}>
                    <FilmBand video={v} paused={timedOut} className="h-5 w-12" />
                  </li>
                ))}
              </ul>
              <span className="text-xs text-stone-700">
                영상 {videos.length}편 중 {videosDone}편 완료
              </span>
            </div>
          )}


          {hasPlaces && !routing && (
            <>
              {/* 칩은 한 줄 가로 스크롤(오른쪽 흐림으로 뒤에 더 있음을 알림), 동네 선택은 오른쪽에 고정 */}
              <div role="group" aria-label="장소 거르기" className="-mx-5 flex items-center gap-1.5 pr-5 lg:mx-0 lg:pr-0">
                <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pl-5 pb-0.5 [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none] lg:pl-0">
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
                </div>
                {areas.length > 1 && (
                  <span className="relative shrink-0">
                    <label htmlFor="area" className="sr-only">
                      동네
                    </label>
                    {/* 다른 칩과 같은 모양의 알약 선택. 고르면 칩처럼 검게 켜진다 */}
                    <select
                      id="area"
                      value={area}
                      onChange={(e) => setArea(e.target.value)}
                      className={`${chipClass(area !== "")} cursor-pointer appearance-none pr-8`}
                    >
                      <option value="">동네 전체</option>
                      {areas.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                    <svg aria-hidden="true" viewBox="0 0 20 20" className={`pointer-events-none absolute top-1/2 right-3 h-3.5 w-3.5 -translate-y-1/2 ${area ? "fill-white" : "fill-stone-600"}`}>
                      <path d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4Z" />
                    </svg>
                  </span>
                )}
              </div>
            </>
          )}

          {rerank && hasPlaces && !routing && <RerankBox rerank={rerank} />}
        </div>

        {(notice || outOfRank) && hasPlaces && !routing && (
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

        {/* 동선 탭은 숨겨도 남겨 둔다: 탭을 오가도 입력·결과가 그대로(저장은 하지 않는다) */}
        {canRoute && (
          <div className={`min-h-0 flex-1 overflow-y-auto bg-white ${routing ? "" : "hidden"}`}>
            <RoutePanel places={places} route={route} demo={demo} day={routeDay} onDay={setRouteDay} onFocus={setRouteFocus} />
          </div>
        )}
        <div className={`min-h-0 flex-1 overflow-y-auto bg-white ${routing ? "hidden" : ""}`}>
          {!hasPlaces && result && !live ? (
            <p className="p-6 text-center text-sm text-stone-700">
              영상은 분석했지만 지점을 확정한 장소가 없어요. 다른 도시로 찾아 보세요.
            </p>
          ) : !hasPlaces ? (
            <div className="pt-4">
              <JobProgress job={job} timedOut={timedOut} />
            </div>
          ) : (
            <ol className="flex flex-col divide-y divide-line">
              {shown.map((p) => (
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
                  pop={reveal}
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
                  className="min-h-11 w-full rounded-full border border-dashed border-stone-300 text-sm text-stone-700"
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
