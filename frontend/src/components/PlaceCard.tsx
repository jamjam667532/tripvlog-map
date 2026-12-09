// 장소 카드. 이 서비스의 근거는 "어느 채널이 영상 몇 분에 들렀나"라서 카드도 영상 썸네일이 주인공이다.
import { forwardRef, memo, useCallback, useMemo } from "react";

import {
  CATEGORY_SHORT,
  formatChannelSample,
  formatRating,
  formatTimeEvidence,
  formatVideoPosition,
  googleMapsLink,
  isNamedArea,
  KIND_LABEL,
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
const MAX_FACES = 4; // 접힌 카드에 겹쳐 보여 줄 채널 썸네일 수

/** 재생 위치 배지용 짧은 표기(썸네일 위). 문장에는 formatVideoPosition("영상 … 지점")을 쓴다. */
const clock = (sec: number) => formatVideoPosition(sec).replace(/^영상 /, "").replace(/ 지점$/, "");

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
  const ratings = ASPECTS.map((a) => (place.ratings[a] ? formatRating(a, place.ratings[a]) : null)).filter(
    (x): x is string => x !== null,
  );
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
      className={`border-l-4 transition-colors ${pop ? "card-pop" : ""} ${
        selected ? "border-l-accent bg-white" : fresh ? "border-l-fresh bg-sky-50/70" : "border-l-transparent bg-white hover:bg-stone-50"
      }`}
    >
      <button
        type="button"
        aria-expanded={selected}
        aria-controls={detailsId}
        onClick={() => onSelect(place.placeId)}
        className="flex w-full items-start gap-3 px-4 py-4 text-left"
      >
        <span className="relative shrink-0">
          {/* 장소 사진(없으면 첫 근거 영상 썸네일). 사진은 근거가 아니라 어떤 곳인지 알아보는 용도 */}
          <img
            src={photo?.src ?? (videos[0] ? thumbnailUrl(videos[0].videoId) : undefined)}
            alt=""
            loading="lazy"
            className="h-[72px] w-[72px] rounded-md bg-stone-200 object-cover"
          />
          <span
            className={`absolute top-1 left-1 flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-bold text-white ${
              selected ? "bg-accent" : "bg-ink"
            }`}
          >
            {place.rank}
          </span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-[17px] leading-snug font-semibold text-ink">{label.title}</span>
            <span className="shrink-0 text-xs text-stone-600">{meta.join(" · ")}</span>
          </span>
          {label.vlog && <span className="-mt-1.5 text-xs text-stone-600">영상 표기: {label.vlog}</span>}
          {photo?.author && <span className="-mt-1.5 text-[11px] text-stone-500">사진 {photo.author.name} · Google</span>}

          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="flex shrink-0" aria-hidden="true">
              {faces.slice(0, MAX_FACES).map((v, i) => (
                <img
                  key={v.videoId}
                  src={thumbnailUrl(v.videoId)}
                  alt=""
                  loading="lazy"
                  className={`h-[23px] w-10 rounded-sm bg-stone-200 object-cover ring-2 ring-white ${i ? "-ml-2" : ""}`}
                />
              ))}
            </span>
            {/* 여러 채널이 간 곳이 이 서비스의 핵심 근거라 그때만 강조한다. 1개 채널은 표본 수만 담담하게 */}
            <span
              className={`text-sm leading-tight whitespace-nowrap ${
                place.channels.visited >= 2 ? "font-bold text-accent-strong" : "text-stone-600"
              }`}
            >
              {formatChannelSample(place.channels.visited, place.channels.denominator, live)}
            </span>
          </span>

          {/* 한 사람의 말이라 따옴표와 출처를 붙인다. 카드 전체가 버튼이라 링크는 펼친 근거 목록에 둔다 */}
          {place.highlight && (
            <span className="text-sm leading-snug text-stone-800">
              <q>{place.highlight.text}</q>
              <span className="mt-0.5 block text-xs text-stone-600">
                {sourceLabel(place.highlight.videoId)} · {formatVideoPosition(place.highlight.startSec)}
              </span>
            </span>
          )}

          {(place.themes?.length || place.tags?.length || place.pendingEnrichment) && (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              {place.themes?.map((t) => (
                <span key={t} className="rounded bg-theme-soft px-1.5 py-0.5 font-semibold text-theme">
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
        <div id={detailsId} className="flex flex-col gap-5 pr-4 pb-5 pl-[92px] text-sm">
          {photo && (
            <figure className="flex flex-col gap-1">
              <img src={photo.src} alt={`${label.title} 사진`} loading="lazy" className="aspect-[16/9] w-full rounded-md bg-stone-200 object-cover" />
              {photo.author && (
                <figcaption className="text-[11px] text-stone-500">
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
          <section className="flex flex-col gap-3" aria-label="근거 영상">
            {videos.map((v) => (
              <div key={v.videoId} className="flex gap-3">
                <a
                  href={youtubeLink(v.videoId, v.items[0].startSec)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${sourceLabel(v.videoId)} 영상 열기`}
                  className="group relative h-[72px] w-32 shrink-0 overflow-hidden rounded-md bg-stone-200"
                >
                  <img src={thumbnailUrl(v.videoId)} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
                  <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center bg-black/10 group-hover:bg-black/25">
                    <svg width="22" height="22" viewBox="0 0 24 24" className="drop-shadow">
                      <path d="M8 5v14l11-7z" fill="white" />
                    </svg>
                  </span>
                  <span aria-hidden="true" className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[11px] font-semibold text-white tabular-nums">
                    {clock(v.items[0].startSec)}
                  </span>
                </a>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <p className="truncate text-xs font-semibold text-stone-800">{sourceLabel(v.videoId)}</p>
                  <ul className="flex flex-col gap-1.5">
                    {v.items.map((e) => (
                      <li key={e.startSec} className="flex flex-col">
                        <a
                          href={youtubeLink(e.videoId, e.startSec)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-semibold text-fresh tabular-nums hover:underline"
                        >
                          {sourceLabel(e.videoId)} · {formatVideoPosition(e.startSec)} ▶
                        </a>
                        <q className="leading-snug text-stone-800">{e.text}</q>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
          </section>

          <div className="grid grid-cols-1 gap-4 border-t border-stone-100 pt-4 sm:grid-cols-2">
            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-semibold text-stone-600">평가</h4>
              <p className="text-stone-800">
                {ratings.length ? ratings.join(" · ") : place.pendingEnrichment ? "평가를 분석하고 있어요" : "평가 없음"}
              </p>
            </section>
            <section className="flex flex-col gap-1">
              <h4 className="text-xs font-semibold text-stone-600">방문 시간대 근거</h4>
              {place.timeEvidence.length ? (
                <ul className="flex flex-col gap-1">
                  {place.timeEvidence.map((t, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-semibold ${
                          t.recommend ? "bg-accent-soft text-accent-strong" : "bg-stone-100 text-stone-700"
                        }`}
                      >
                        {KIND_LABEL[t.kind]}
                      </span>
                      <span className="text-stone-800">{formatTimeEvidence(t)}</span>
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
