// backend/shared/schemas/api.py, result.py와 같은 형식 (spec §3, §6.4)

// backend shared/schemas/common.py Style. 뒤 6개와 쇼핑은 영상 근거로 붙은 장소 태그로 판단한다
export const STYLES = [
  "맛집",
  "카페·포토스팟",
  "관광·역사",
  "쇼핑",
  "가성비",
  "시장·길거리",
  "디저트",
  "술집·바",
  "자연·공원",
  "체험",
  "야경",
] as const;
export type Style = (typeof STYLES)[number];

export const COMPANIONS = ["혼자", "커플", "친구", "가족"] as const;
export type Companion = (typeof COMPANIONS)[number];

export const MAX_STYLES = 3;

export type JobStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED";
export type VideoState = "PENDING" | "ANALYZING" | "DONE" | "FAILED" | "SKIPPED";

export const TERMINAL_STATUSES: readonly JobStatus[] = ["SUCCEEDED", "PARTIAL", "FAILED"];

export type Category = "RESTAURANT" | "CAFE" | "ATTRACTION" | "OTHER";
export type MatchStatus = "CONFIRMED" | "UNCONFIRMED";
export type RatingAspect = "taste" | "price" | "wait" | "service";
export type TimeEvidenceKind = "SCENE" | "STATED_TIME" | "WAIT_EXPERIENCE" | "CREATOR_TIP";
export type Situation =
  | "OPENING"
  | "MORNING"
  | "LUNCH_PEAK"
  | "AFTERNOON"
  | "EVENING"
  | "NIGHT"
  | "SUNSET"
  | "DAY"
  | "OTHER";

export interface CreateJobRequest {
  requestId: string;
  destination: string;
  styles: Style[];
  companion: Companion | null;
}

/** POST /jobs/{jobId}/rerank 본문. 순위만 다시 계산하고 저장하지 않는다. */
export interface RerankRequest {
  styles: Style[];
  companion: Companion | null;
}

export interface CreateJobResponse {
  jobId: string;
  guestAccessToken?: string; // 게스트(/public/jobs) 응답에만 있다. 로그인 작업은 ID 토큰으로 조회
  status: JobStatus;
}

export interface Progress {
  total: number;
  analyzed: number;
  failed: number;
}

// 아래 선택 필드는 단계적 결과 화면용 제안(docs/memo-frontend-progressive-ui-reply.md).
// 백엔드가 아직 보내지 않으므로 모두 선택이다.
export type VideoQuality = "PREVIEW" | "FULL";
export type ResultStage = "PARTIAL_LIVE" | "FINAL";

export interface VideoProgress {
  videoId: string;
  state: VideoState;
  title?: string;
  channelTitle?: string;
  segments?: { total: number; done: number };
  previewNames?: string[]; // 확인 전 이름(Gemini 원문). 지도·장소 카드에 쓰지 않는다
  quality?: VideoQuality;
}

export interface RatingCount {
  positive: number;
  negative: number;
  mixed: number;
}

export interface TimeEvidenceSummary {
  kind: TimeEvidenceKind;
  situation: Situation;
  channels: number;
  recommend: boolean;
}

export interface EvidenceLink {
  channelId: string;
  videoId: string;
  startSec: number; // 영상 재생 위치. 방문 시각이 아니다
  text: string;
}

/** 결정 0015: 카드 한 줄 평. 영상 속 한 사람의 말을 지우기만 해서 줄인 것(장소 전체의 결론이 아님). */
export interface PlaceHighlight {
  text: string; // 60자 이내
  channelId: string;
  videoId: string;
  startSec: number; // 재생 위치
}

export interface ResultPlace {
  placeId: string;
  name: string; // 영상 기반 표기 (결정 0002-4)
  category: Category;
  lat: number;
  lng: number;
  areaGroup: string | null;
  rank: number;
  matchStatus: MatchStatus;
  channels: { visited: number; denominator: number };
  ratings: Partial<Record<RatingAspect, RatingCount>>;
  timeEvidence: TimeEvidenceSummary[];
  evidence: EvidenceLink[];
  tags?: string[]; // 영상 근거로 붙은 장소 태그(시장·길거리, 야경, 커플 …). 예전 분석에는 없다
  themes?: string[]; // 결정 0011: 이 장소를 찾게 한 관심사 이름(로그인 작업만). "구독 채널" 포함
  highlight?: PlaceHighlight; // 없을 수 있다(평가 발화 없음, 예전 결과, 진행 중)
  pendingEnrichment?: boolean; // 평가 보강 중(미리보기 근거만 있음)
  revision?: number; // 근거·평가가 바뀔 때마다 증가
}

export interface UnconfirmedPlace {
  names: string[];
  reason: "MULTIPLE_BRANCHES";
}

export interface JobResult {
  jobId: string;
  destination: string;
  analyzedChannels: number;
  failedVideos: number;
  places: ResultPlace[];
  unconfirmed: UnconfirmedPlace[];
}

export interface GetJobResponse {
  jobId: string;
  status: JobStatus;
  progress: Progress;
  videos: VideoProgress[];
  result: JobResult | null;
  resultStage?: ResultStage;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
  jobId?: string;
}

// ── 로그인(M8): backend/shared/schemas/items.py UserPreferences, taste.py와 같은 형식 ──
// 서버가 null 필드를 빼고 보내므로(exclude_none) 선택 필드는 없을 수 있다.

export const SUBSCRIBED_THEME = "구독 채널"; // backend rules/interests.py SUBSCRIBED_THEME

export type TravelLabel = "YES" | "NO" | "UNKNOWN";

export interface UserPreferences {
  styles: Style[];
  companion?: Companion | null;
  referenceChannelIds: string[];
  hiddenInterests: string[]; // 사용자가 끈 관심사 이름
}

export interface InterestView {
  label: string;
  weight: number; // 0~1, 근거 수로 정한 비중
  searchTerms: string[];
  evidenceTitles: string[]; // 연결 직후 응답에만 있다(서버는 제목을 저장하지 않는다)
  hidden: boolean;
}

export interface MeResponse {
  preferences: UserPreferences;
  youtubeLinked: boolean;
  youtubeExpired: boolean; // 연결 후 25일이 지나 다시 연결해야 함
  syncedAt?: string;
  resyncDueAt?: string;
  travelChannelIds: string[];
  styleProfileCandidate: Partial<Record<Style, number>>;
  interests: InterestView[];
}

export interface TasteChannelCandidate {
  channelId: string;
  title: string;
  travel: TravelLabel;
  styles: Style[];
  evidence?: string;
  applied: boolean;
}

export interface YoutubeImportResponse {
  channels: TasteChannelCandidate[];
  styleProfile: Partial<Record<Style, number>>;
  interests: InterestView[];
  subscriptionsChecked: number;
  likedChecked: number;
}

export interface AuthResponse {
  idToken: string;
  me: MeResponse;
  imported?: YoutubeImportResponse; // 이번에 유튜브를 분석했으면
  youtubeError?: string; // 로그인은 됐고 유튜브 단계만 실패: YOUTUBE_NOT_GRANTED, YOUTUBE_API_DISABLED …
}

// ── 동선 추천 (결정 0017). 저장하지 않는다: 요청 안에서만 쓰고 화면 메모리에만 둔다 ──
export type TravelMode = "TRANSIT" | "WALK" | "DRIVE";
export type RouteSlot = "EARLY" | "LATE"; // 영상 시간대 근거: 아침·오픈 직후 / 저녁·밤

export interface RouteRequest {
  days: number; // 1~7
  hotelPlaceIds: string[]; // 1개(매일 같은 숙소) 또는 days개(날짜별)
  placeIds?: string[]; // 최대 30. 없으면 서버가 순위 상위부터 하루 상한(6곳)까지
  travelMode?: TravelMode;
}

export interface RouteStop {
  placeId: string;
  name: string;
  areaGroup?: string;
  slot?: RouteSlot;
}

/** 앞 지점 → 다음 지점. 첫 구간은 숙소에서(fromPlaceId 없음), 마지막은 숙소로(toPlaceId 없음). */
export interface RouteLeg {
  fromPlaceId?: string;
  toPlaceId?: string;
  durationSec?: number;
  distanceM?: number;
  estimated: boolean; // true: Google 경로가 없어 직선거리로 어림(경로 선 없음)
  // 실제로 받은 경로의 수단. 대중교통 경로가 없으면(일본 등) 도보·차일 수 있다. 어림이면 없음
  travelMode?: TravelMode;
  encodedPolyline?: string;
}

export interface RouteDay {
  day: number;
  hotelIndex: number;
  areas: string[];
  stops: RouteStop[];
  legs: RouteLeg[];
  totalSec: number;
  summary?: string; // Bedrock 날짜별 설명(없을 수 있다)
}

export interface RouteResponse {
  jobId: string;
  travelMode: TravelMode;
  days: RouteDay[];
  skippedPlaceIds: string[]; // 하루 상한 초과·결과에 없음
  farPlaceIds?: string[]; // 숙소에서 너무 멀어(직선 15km, 도보 4km 넘게) 뺀 장소. 예전 서버는 없음
}
