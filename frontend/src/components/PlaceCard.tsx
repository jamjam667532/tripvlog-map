// 장소 카드. 이 서비스의 근거는 "어느 채널이 영상 몇 분에 들렀나"라서 카드도 영상 썸네일이 주인공이다.
import { forwardRef, memo, useCallback, useMemo } from "react";

import {
  CATEGORY_SHORT,
  formatChannelSample,
  ASPECT_LABEL,
  formatTimeEvidence,
  formatVideoPosition,
  googleMapsLink,
  isNamedArea,
  KIND_LABEL,
  frameUrls,
  thumbnailUrl,
  youtubeLink,
} from "../format";
import { nameLabels, photosAvailable, usePlaceDetails, useSeenOnce } from "../placePhoto";
import { SUBSCRIBED_THEME, type EvidenceLink, type RatingAspect, type ResultPlace } from "../types";

interface Props {
  place: ResultPlace;
  selected: boolean; // 펼침 = 선택(지도 핀과 같이 움직인다)
  fresh: boolean; // 새로 나왔거나 평가가 막 붙은 장소
  live: boolean; // 진행 중 결과(분모가 아직 바뀜)
  /** 근거 영상의 출처 이름: 채널 이름(진행 응답 videos[]), 없으면 "영상 N". */
  sourceLabel: (videoId: string) => string;
  onSelect: (placeId: string) => void;
  /** 결정 0014: Google 장소 사진을 불러올지(시연 모드의 가짜 장소 ID에서는 끈다). */
  photos?: boolean;
  /** 새로 나올 때 튀어나오는 동작 */
  pop?: boolean;
}

const ASPECTS: RatingAspect[] = ["taste", "price", "wait", "service"];
const TONE_LABEL = { positive: "좋았어요", mixed: "엇갈려요", negative: "아쉬웠어요" } as const;
const MAX_FACES = 4; // 접힌 카드에 겹쳐 보여 줄 채널 썸네일 수

/** 재생 위치 배지용 짧은 표기(썸네일 위). 문장에는 formatVideoPosition("영상 … 지점")을 쓴다. */
const clock = (sec: number) => formatVideoPosition(sec).replace(/^영상 /, "").replace(/ 지점$/, "");

function PlayIcon() {
  return (
    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 24 24" className="shrink-0">
      <path d="M7 4v16l13-8z" fill="currentColor" />
    </svg>
  );
}

/** 방문 채널 수 고리(Beli의 점수 원처럼). 숫자는 옆 문장이 읽어 주므로 화면 읽기에서는 숨긴다. */
function ChannelRing({ visited, total, live }: { visited: number; total: number; live: boolean }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const ratio = total ? Math.min(1, visited / total) : 0;
  return (
    <span aria-hidden="true" className="relative flex h-11 w-11 shrink-0 items-center justify-center">
      <svg width="44" height="44" viewBox="0 0 44 44" className="absolute inset-0 -rotate-90">
        <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" className="stroke-stone-200" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${c * ratio} ${c}`}
          className={live ? "stroke-stone-400" : visited >= 2 ? "stroke-ink" : "stroke-stone-400"}
        />
      </svg>
      <span className="text-[13px] leading-none font-bold text-ink tabular-nums">
        {visited}
        <span className="text-[10px] font-semibold text-stone-600">/{total}</span>
      </span>
    </span>
  );
}

/** 근거를 영상별로 묶는다(나온 순서 유지). */
function byVideo(evidence: EvidenceLink[]): { videoId: string; channelId: string; items: EvidenceLink[] }[] {
  const groups = new Map<string, { videoId: string; channelId: string; items: EvidenceLink[] }>();
  for (const e of evidence) {
    const g = groups.get(e.videoId) ?? { videoId: e.videoId, channelId: e.channelId, items: [] };
    g.items.push(e);
    groups.set(e.videoId, g);
  }
  return [...groups.values()];
}

const PlaceCard = forwardRef<HTMLLIElement, Props>(function PlaceCard(
  { place, selected, fresh, live, sourceLabel, onSelect, photos = false, pop = false },
  ref,
) {
  // 카드가 화면에 들어왔을 때만 사진 1장을 부른다(비용)
  const [watch, seen] = useSeenOnce<HTMLLIElement>();
  const setRef = useCallback(
    (el: HTMLLIElement | null) => {
      watch(el);
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [watch, ref],
  );
  const details = usePlaceDetails(place.placeId, photos && photosAvailable() && seen);
  const photo = details?.photo ?? null;
  const label = nameLabels(place.name, details?.name);
  // 리뷰 키워드처럼 "맛 좋았어요 3" 칩으로 보여 준다. 숫자는 그렇게 말한 근거 수
  const ratingChips = ASPECTS.flatMap((a) => {
    const r = place.ratings[a];
    if (!r) return [];
    return (["positive", "mixed", "negative"] as const)
      .filter((k) => r[k] > 0)
      .map((k) => ({ key: `${a}-${k}`, label: `${ASPECT_LABEL[a]} ${TONE_LABEL[k]}`, count: r[k], tone: k }));
  });
  const videos = useMemo(() => byVideo(place.evidence), [place.evidence]);
  // 채널마다 영상 하나(같은 채널은 1표)
  const faces = useMemo(() => {
    const seen = new Set<string>();
    return videos.filter((v) => !seen.has(v.channelId) && seen.add(v.channelId));
  }, [videos]);
  const meta = [CATEGORY_SHORT[place.category], isNamedArea(place.areaGroup) ? place.areaGroup : null].filter(Boolean);
  const detailsId = `place-${place.placeId}`;

  return (
    <li
      ref={setRef}
      className={`transition-colors ${pop ? "card-pop" : ""} ${
        selected ? "bg-paper" : fresh ? "bg-fresh/5" : "bg-white hover:bg-paper/60"
      }`}
    >
      <button
        type="button"
        aria-expanded={selected}
        aria-controls={detailsId}
        onClick={() => onSelect(place.placeId)}
        className="flex w-full items-start gap-3.5 px-5 py-4 text-left"
      >
        <span className="relative shrink-0">
          {/* 장소 사진(없으면 첫 근거 영상의 중간 장면: 대표 썸네일은 얼굴 위주라 장소가 잘 안 보인다). 근거가 아니라 알아보는 용도 */}
          <img
            src={photo?.src ?? (videos[0] ? frameUrls(videos[0].videoId)[2] : undefined)}
            alt=""
            loading="lazy"
            className="h-[88px] w-[88px] rounded-lg bg-stone-200 object-cover"
          />
          <span
            className={`absolute top-1.5 left-1.5 flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold shadow ${
              selected ? "bg-ink text-white" : fresh ? "bg-fresh text-white" : "bg-white text-ink"
            }`}
          >
            {place.rank}
          </span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex items-start justify-between gap-3">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-base leading-snug font-semibold text-ink">{label.title}</span>
              {label.vlog && <span className="text-xs text-stone-600">영상 표기: {label.vlog}</span>}
              <span className="text-xs text-stone-600">{meta.join(", ")}</span>
              {photo?.author && <span className="text-[11px] text-stone-600">사진 {photo.author.name} · Google</span>}
            </span>
            <ChannelRing visited={place.channels.visited} total={place.channels.denominator} live={live} />
          </span>

          {/* 이 서비스의 핵심 근거: 몇 개 채널이 실제로 갔나. 채널(영상) 얼굴을 겹쳐 보여 준다 */}
          <span className="flex items-center gap-2.5">
            <span className="flex shrink-0" aria-hidden="true">
              {faces.slice(0, MAX_FACES).map((v, i) => (
                <img
                  key={v.videoId}
                  src={thumbnailUrl(v.videoId)}
                  alt=""
                  loading="lazy"
                  className={`h-7 w-7 rounded-full bg-stone-200 object-cover ring-2 ring-white ${i ? "-ml-2" : ""}`}
                />
              ))}
            </span>
            <span className={`text-sm leading-tight ${place.channels.visited >= 2 ? "font-semibold text-ink" : "text-stone-600"}`}>
              {formatChannelSample(place.channels.visited, place.channels.denominator, live)}
            </span>
          </span>

          {/* 한 사람의 말이라 따옴표와 출처 칩을 붙인다. 카드 전체가 버튼이라 링크는 펼친 근거에 둔다 */}
          {place.highlight && (
            <span className="flex flex-col items-start gap-1.5 text-sm leading-snug text-ink">
              <q>{place.highlight.text}</q>
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2 py-0.5 text-xs text-stone-600">
                <PlayIcon />
                {sourceLabel(place.highlight.videoId)} · {formatVideoPosition(place.highlight.startSec)}
              </span>
            </span>
          )}

          {(place.themes?.length || place.tags?.length || place.pendingEnrichment) && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {place.themes?.map((t) => (
                <span key={t} className="rounded-full bg-theme-soft px-2 py-0.5 font-semibold text-theme">
                  {t === SUBSCRIBED_THEME ? "구독 채널 영상에서 찾음" : `${t} 관심사로 찾음`}
                </span>
              ))}
              {place.tags?.map((t) => (
                <span key={t} className="text-stone-600">
                  #{t}
                </span>
              ))}
              {place.pendingEnrichment && <span className="font-semibold text-fresh">평가 보강 중</span>}
            </span>
          )}
        </span>
      </button>

      {selected && (
        <div id={detailsId} className="flex flex-col gap-5 pr-5 pb-5 pl-[122px] text-sm">
          {photo && (
            <figure className="flex flex-col gap-1">
              <img src={photo.src} alt={`${label.title} 사진`} loading="lazy" className="aspect-[16/9] w-full rounded-2xl bg-stone-200 object-cover" />
              {photo.author && (
                <figcaption className="text-[11px] text-stone-600">
                  사진{" "}
                  {photo.author.uri ? (
                    <a href={photo.author.uri} target="_blank" rel="noreferrer" className="underline">
                      {photo.author.name}
                    </a>
                  ) : (
                    photo.author.name
                  )}{" "}
                  · Google · 영상 근거가 아닌 참고 사진
                </figcaption>
              )}
            </figure>
          )}
          {/* 출처(영상)를 먼저 한 줄로, 그 아래 원문 문장마다 출처 번호 칩. 칩은 그 재생 위치로 연다 */}
          <section className="flex flex-col gap-2" aria-label="근거 영상">
            <h4 className="text-xs font-semibold text-stone-600">출처 영상 {videos.length}편</h4>
            <ol className="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
              {videos.map((v, i) => (
                <li key={v.videoId} className="w-36 shrink-0">
                  <a
                    href={youtubeLink(v.videoId, v.items[0].startSec)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${sourceLabel(v.videoId)} 영상 열기`}
                    className="group flex flex-col gap-1.5"
                  >
                    <span className="relative block aspect-video overflow-hidden rounded-lg bg-stone-200">
                      <img src={thumbnailUrl(v.videoId)} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
                      <span aria-hidden="true" className="absolute top-1.5 left-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[11px] font-bold text-ink shadow">
                        {i + 1}
                      </span>
                      <span aria-hidden="true" className="absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1 text-[11px] font-semibold text-white tabular-nums">
                        {clock(v.items[0].startSec)}
                      </span>
                    </span>
                    <span className="truncate text-xs font-semibold text-ink group-hover:underline">{sourceLabel(v.videoId)}</span>
                  </a>
                </li>
              ))}
            </ol>
            <ul className="mt-1 flex flex-col gap-2.5">
              {videos.flatMap((v, i) =>
                v.items.map((e) => (
                  <li key={`${e.videoId}-${e.startSec}`} className="leading-relaxed text-ink">
                    <q>{e.text}</q>{" "}
                    <a
                      href={youtubeLink(e.videoId, e.startSec)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${sourceLabel(e.videoId)} · ${formatVideoPosition(e.startSec)}에서 재생`}
                      className="ml-0.5 inline-flex translate-y-[-1px] items-center gap-1 rounded-full border border-line bg-white py-0.5 pr-2 pl-0.5 align-middle text-[11px] font-semibold text-stone-600 tabular-nums hover:border-ink hover:bg-ink hover:text-white"
                    >
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-ink text-[10px] text-white">{i + 1}</span>
                      {clock(e.startSec)}
                    </a>
                  </li>
                )),
              )}
            </ul>
          </section>

          <div className="flex flex-col gap-4 border-t border-line pt-4">
            <section className="flex flex-col gap-2">
              <h4 className="text-xs font-semibold text-stone-600">영상 속 평가</h4>
              {ratingChips.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {ratingChips.map((c) => (
                    <li
                      key={c.key}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm ${
                        c.tone === "positive" ? "bg-paper text-ink" : "border border-line bg-white text-stone-700"
                      }`}
                    >
                      {c.label}
                      <span className="font-bold tabular-nums">{c.count}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-stone-600">{place.pendingEnrichment ? "평가를 분석하고 있어요" : "평가 없음"}</p>
              )}
            </section>
            <section className="flex flex-col gap-2">
              <h4 className="text-xs font-semibold text-stone-600">방문 시간대 근거</h4>
              {place.timeEvidence.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {place.timeEvidence.map((t, i) => (
                    <li
                      key={i}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm ${
                        t.recommend ? "bg-ink text-white" : "bg-paper text-ink"
                      }`}
                    >
                      <span className="font-semibold">{KIND_LABEL[t.kind]}</span>
                      <span>{formatTimeEvidence(t)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-stone-600">{place.pendingEnrichment ? "분석하고 있어요" : "시간 정보 없음"}</p>
              )}
            </section>
          </div>

          <a href={googleMapsLink(place.placeId)} target="_blank" rel="noreferrer" className="self-start text-xs font-semibold text-fresh hover:underline">
            Google 지도에서 보기 ↗
          </a>
        </div>
      )}
    </li>
  );
});

// 진행 중 결과를 2초마다 받아도 바뀐 카드만 다시 그린다
export default memo(PlaceCard);
