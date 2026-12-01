import { forwardRef, memo } from "react";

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
import { SUBSCRIBED_THEME, type RatingAspect, type ResultPlace } from "../types";

interface Props {
  place: ResultPlace;
  selected: boolean; // 펼침 = 선택(지도 핀과 같이 움직인다)
  fresh: boolean; // 새로 나왔거나 평가가 막 붙은 장소
  live: boolean; // 진행 중 결과(분모가 아직 바뀜)
  /** 근거 영상의 출처 이름: 채널 이름(진행 응답 videos[]), 없으면 "영상 N". */
  sourceLabel: (videoId: string) => string;
  onSelect: (placeId: string) => void;
}

const ASPECTS: RatingAspect[] = ["taste", "price", "wait", "service"];

const PlaceCard = forwardRef<HTMLLIElement, Props>(function PlaceCard(
  { place, selected, fresh, live, sourceLabel, onSelect },
  ref,
) {
  const ratings = ASPECTS.map((a) => (place.ratings[a] ? formatRating(a, place.ratings[a]) : null)).filter(
    (x): x is string => x !== null,
  );
  const meta = [CATEGORY_SHORT[place.category], isNamedArea(place.areaGroup) ? place.areaGroup : null].filter(Boolean);
  const detailsId = `place-${place.placeId}`;

  return (
    <li
      ref={ref}
      className={`border-l-4 transition-colors ${
        selected ? "border-accent bg-white" : fresh ? "border-fresh bg-sky-50/60" : "border-transparent hover:bg-white/70"
      }`}
    >
      <button
        type="button"
        aria-expanded={selected}
        aria-controls={detailsId}
        onClick={() => onSelect(place.placeId)}
        className="flex w-full items-start gap-3 px-4 py-3.5 text-left"
      >
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
            selected ? "bg-accent" : "bg-ink"
          }`}
        >
          {place.rank}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="font-bold text-ink">{place.name}</span>
            <span className="shrink-0 text-xs text-stone-600">{meta.join(" · ")}</span>
          </span>
          <span className="text-sm font-semibold text-accent-strong">
            {formatChannelSample(place.channels.visited, place.channels.denominator, live)}
          </span>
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
        <div id={detailsId} className="flex flex-col gap-4 pr-4 pb-4 pl-14 text-sm">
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
                  <li key={i} className="flex flex-wrap items-center gap-2">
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

          <section className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold text-stone-600">근거 영상</h4>
            <ul className="flex flex-col gap-2.5">
              {place.evidence.map((e) => (
                <li key={`${e.videoId}-${e.startSec}`}>
                  <a href={youtubeLink(e.videoId, e.startSec)} target="_blank" rel="noreferrer" className="group flex gap-3">
                    <img src={thumbnailUrl(e.videoId)} alt="" loading="lazy" className="h-10 w-[72px] shrink-0 rounded bg-stone-200 object-cover" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-xs font-semibold text-fresh group-hover:underline">
                        {sourceLabel(e.videoId)} · {formatVideoPosition(e.startSec)} ▶
                      </span>
                      <q className="text-stone-700">{e.text}</q>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>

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
