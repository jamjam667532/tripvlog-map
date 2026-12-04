// 화면 표현 규칙 (spec §6.3). 순수 함수만 둔다.
import type {
  Category,
  RatingAspect,
  RatingCount,
  Situation,
  TimeEvidenceKind,
  TimeEvidenceSummary,
  TravelMode,
  VideoState,
} from "./types";

export const CATEGORY_LABEL: Record<Category, string> = {
  RESTAURANT: "식당",
  CAFE: "카페",
  ATTRACTION: "관광지",
  OTHER: "기타",
};

export const ASPECT_LABEL: Record<RatingAspect, string> = {
  taste: "맛",
  price: "가격",
  wait: "대기",
  service: "서비스",
};

export const KIND_LABEL: Record<TimeEvidenceKind, string> = {
  SCENE: "장면",
  STATED_TIME: "방문 시각 언급",
  WAIT_EXPERIENCE: "대기 경험",
  CREATOR_TIP: "제작자 추천",
};

export const SITUATION_LABEL: Record<Situation, string> = {
  OPENING: "오픈 직후",
  MORNING: "오전",
  LUNCH_PEAK: "점심 피크",
  AFTERNOON: "오후",
  EVENING: "저녁",
  NIGHT: "밤",
  SUNSET: "해 질 무렵",
  DAY: "낮",
  OTHER: "기타 시간",
};

export const VIDEO_STATE_LABEL: Record<VideoState, string> = {
  PENDING: "대기",
  ANALYZING: "분석 중",
  DONE: "완료",
  FAILED: "실패",
  SKIPPED: "건너뜀",
};

/** 재생 위치를 "영상 12:30 지점"으로. 방문 시각처럼 보이지 않게 항상 "영상 … 지점"을 붙인다. */
export function formatVideoPosition(startSec: number): string {
  const s = Math.max(0, Math.floor(startSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  const clock = h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  return `영상 ${clock} 지점`;
}

export function youtubeLink(videoId: string, startSec: number): string {
  return `https://youtu.be/${encodeURIComponent(videoId)}?t=${Math.max(0, Math.floor(startSec))}`;
}

/** 표본 수를 항상 함께: "분석 성공 5개 채널 중 4개 방문". 진행 중에는 분모가 바뀌므로 "지금까지". */
export function formatChannelSample(visited: number, denominator: number, live = false): string {
  return live
    ? `지금까지 분석한 ${denominator}개 채널 중 ${visited}개 방문`
    : `분석 성공 ${denominator}개 채널 중 ${visited}개 방문`;
}

/** "추천"은 aggregate가 recommend를 준 경우만. 그 외는 "영상 속 경험" / "영상 속 … 장면". */
export function formatTimeEvidence(t: TimeEvidenceSummary): string {
  const situation = SITUATION_LABEL[t.situation];
  const count = `채널 ${t.channels}곳`;
  if (t.recommend) return `${situation} 추천 · ${count}`;
  if (t.kind === "SCENE") return `영상 속 ${situation} 방문 장면 · ${count}`;
  return `영상 속 경험: ${situation} · ${count}`;
}

/** "맛 긍정 2 · 혼합 1". 집계가 0뿐이면 null. */
export function formatRating(aspect: RatingAspect, r: RatingCount): string | null {
  const parts: string[] = [];
  if (r.positive) parts.push(`긍정 ${r.positive}`);
  if (r.negative) parts.push(`부정 ${r.negative}`);
  if (r.mixed) parts.push(`혼합 ${r.mixed}`);
  return parts.length ? `${ASPECT_LABEL[aspect]} ${parts.join(" · ")}` : null;
}

/** YouTube 썸네일. 영상 ID로 만들 수 있어 응답 필드가 필요 없다. */
export const thumbnailUrl = (videoId: string) => `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;

/** 유튜브가 영상마다 뽑아 둔 실제 장면들(대표 이미지 + 자동 장면 3장). */
export const frameUrls = (videoId: string) => [
  thumbnailUrl(videoId),
  ...[1, 2, 3].map((n) => `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hq${n}.jpg`),
];

/** 필터 칩용 짧은 종류 이름. "기타"는 칩으로 두지 않는다(전체에만 포함). */
export const KIND_FILTERS: readonly Category[] = ["RESTAURANT", "CAFE", "ATTRACTION"];
export const CATEGORY_SHORT: Record<Category, string> = {
  RESTAURANT: "식당",
  CAFE: "카페",
  ATTRACTION: "관광",
  OTHER: "기타",
};

/** 영상 표기에서 동네 이름을 못 찾은 묶음("지역 N")인지. 이름 있는 지역만 필터로 보여 준다. */
const UNNAMED_AREA = /^지역 \d+$/;
export const isNamedArea = (area: string | null | undefined): area is string => !!area && !UNNAMED_AREA.test(area);

/** 관심사 근거 제목: #해시태그를 지우고 공백을 정리한다. 한 줄 말줄임은 화면(CSS)에서. */
export function cleanTitle(title: string): string {
  return title.replace(/#[^\s#]+/g, " ").replace(/\s+/g, " ").trim();
}

/** 장소 ID로 여는 Google 지도 링크(이름·주소는 저장하지 않으므로 ID로만). */
export const googleMapsLink = (placeId: string) =>
  `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}`;

// ── 동선(결정 0017): 이동 시간·거리만. 몇 시에 어디(시각표)는 만들지 않는다 ──
export const TRAVEL_MODE_LABEL: Record<TravelMode, string> = {
  TRANSIT: "대중교통",
  WALK: "도보",
  DRIVE: "차",
};

/** 이동 시간: "12분", "1시간 5분". 1분이 안 되면 "1분". */
export function formatDuration(sec: number): string {
  const min = Math.max(1, Math.round(sec / 60));
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h}시간 ${m}분` : `${h}시간`) : `${m}분`;
}

/** 거리: "650m", "1.2km". */
export const formatDistance = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`);
