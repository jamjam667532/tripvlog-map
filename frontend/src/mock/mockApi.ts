// 백엔드 배포 전 시연용 가짜 API. 단계적 결과 화면(docs/memo-frontend-progressive-ui-reply.md)을 흉내 낸다.
//
// 논리 시각(초) 기준 단계. 실제 시간은 secondMs배(기본 250ms → 150초가 약 38초).
//   0~3   영상 고르는 중 (videos 없음)
//   3~30  영상마다 구간 6개 분석, 찾은 이름 칩이 쌓임
//   30    1차 결과(PARTIAL_LIVE). 영상 1·2는 FULL, 3~5는 미리보기 → 그 장소는 "평가 보강 중"
//   60    영상 3·4 보강, 120 영상 5 보강
//   150   FINAL (순위 확정)
import { ApiError, type Api } from "../api";
import { fakeIdToken } from "../googleAuth";
import {
  SUBSCRIBED_THEME,
  type GetJobResponse,
  type InterestView,
  type JobResult,
  type MeResponse,
  type ResultPlace,
  type Style,
  type UserPreferences,
  type VideoProgress,
  type VideoQuality,
  type YoutubeImportResponse,
} from "../types";
import { mockRoute } from "./mockRoute";
import { DEMO_VIDEOS, osakaDemoResult } from "./osakaDemo";

export const STAGE = { pick: 3, firstResult: 30, final: 150 } as const;
const SEGMENTS = 6;

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const shortName = (name: string) => name.split(" · ")[0];

function qualityAt(videoIndex: number, t: number): VideoQuality {
  return t >= DEMO_VIDEOS[videoIndex].fullAt ? "FULL" : "PREVIEW";
}

function videosAt(full: JobResult, t: number): VideoProgress[] {
  if (t < STAGE.pick) return [];
  return DEMO_VIDEOS.map((v, i) => {
    const names = full.places
      .filter((p) => p.evidence.some((e) => e.videoId === v.videoId))
      .map((p) => shortName(p.name));
    // 영상마다 속도를 조금씩 다르게
    const span = (STAGE.firstResult - STAGE.pick) * (0.7 + 0.075 * i);
    const ratio = Math.min(1, Math.max(0, (t - STAGE.pick) / span));
    const done = t >= STAGE.firstResult ? SEGMENTS : Math.floor(ratio * SEGMENTS);
    const finished = t >= STAGE.firstResult;
    return {
      videoId: v.videoId,
      title: v.title,
      channelTitle: v.channelTitle,
      state: finished ? "DONE" : "ANALYZING",
      segments: { total: SEGMENTS, done },
      previewNames: names.slice(0, Math.ceil((done / SEGMENTS) * names.length)),
      quality: finished ? qualityAt(i, t) : undefined,
    };
  });
}

/** 진행 중 결과: 근거 영상이 모두 FULL이 된 장소만 평가를 보여 준다. */
function resultAt(full: JobResult, t: number): JobResult {
  const fullVideos = new Set(DEMO_VIDEOS.filter((_, i) => qualityAt(i, t) === "FULL").map((v) => v.videoId));
  const places: ResultPlace[] = full.places.map((p) => {
    const pending = p.evidence.some((e) => !fullVideos.has(e.videoId));
    return pending
      ? { ...p, highlight: undefined, ratings: {}, timeEvidence: [], pendingEnrichment: true, revision: 0 }
      : { ...p, pendingEnrichment: false, revision: 1 };
  });
  return { ...full, places };
}

// 로그인 시연: 유튜브 연결 결과(관심사)와 그 관심사로 찾은 장소
const DEMO_INTERESTS: InterestView[] = [
  {
    label: "건축",
    weight: 0.7,
    searchTerms: ["건축 투어", "건축물"],
    evidenceTitles: ["건축가의 도시 산책", "안도 다다오 건축 투어"],
    hidden: false,
  },
  { label: "역사", weight: 0.5, searchTerms: ["역사 여행", "성"], evidenceTitles: ["일본사 이야기"], hidden: false },
  { label: "애니메이션", weight: 0.3, searchTerms: ["애니 성지순례"], evidenceTitles: ["애니 리뷰 채널"], hidden: false },
];
const DEMO_THEMES: Record<string, string[]> = {
  "오사카성": ["역사"],
  "모토커피 · 기타하마": ["건축"],
  "겟토타니마치 · 타니마치": [SUBSCRIBED_THEME],
};
const DEMO_LINK_DAYS = 25;

function withThemes(result: JobResult, interests: InterestView[]): JobResult {
  const on = new Set([SUBSCRIBED_THEME, ...interests.filter((i) => !i.hidden).map((i) => i.label)]);
  return {
    ...result,
    places: result.places.map((p) => {
      const themes = (DEMO_THEMES[p.name] ?? []).filter((t) => on.has(t));
      return themes.length ? { ...p, themes } : p;
    }),
  };
}

// 시연용 순위 다시 매기기: 고른 스타일에 맞는 장소(분류·태그)를 앞으로. 실제 규칙은 백엔드 rules/ranking.py
const STYLE_CATEGORY: Partial<Record<Style, ResultPlace["category"]>> = {
  맛집: "RESTAURANT",
  "카페·포토스팟": "CAFE",
  "관광·역사": "ATTRACTION",
};
function rerankDemo(result: JobResult, styles: Style[]): JobResult {
  const fits = (p: ResultPlace) =>
    styles.some((s) => STYLE_CATEGORY[s] === p.category || (p.tags ?? []).includes(s));
  const sorted = [...result.places].sort((a, b) => Number(fits(b)) - Number(fits(a)) || a.rank - b.rank);
  return { ...result, places: sorted.map((p, i) => ({ ...p, rank: i + 1 })) };
}

/** 단계적 가짜 API. now·secondMs는 테스트에서 바꾼다. */
export function createMockApi({ secondMs = 250, now = () => Date.now() } = {}): Api {
  const jobs = new Map<string, { at: number; user: boolean }>();
  let prefs: UserPreferences = { styles: [], referenceChannelIds: [], hiddenInterests: [] };
  let linkedAt: number | null = null;

  const interests = (titles: boolean): InterestView[] =>
    linkedAt === null
      ? []
      : DEMO_INTERESTS.map((i) => ({
          ...i,
          evidenceTitles: titles ? i.evidenceTitles : [], // 서버처럼 제목은 연결 직후에만
          hidden: prefs.hiddenInterests.includes(i.label),
        }));

  const me = (): MeResponse => {
    const due = linkedAt === null ? null : linkedAt + DEMO_LINK_DAYS * 86_400_000;
    return {
      preferences: prefs,
      youtubeLinked: linkedAt !== null,
      youtubeExpired: due !== null && now() >= due,
      syncedAt: linkedAt === null ? undefined : new Date(linkedAt).toISOString(),
      resyncDueAt: due === null ? undefined : new Date(due).toISOString(),
      travelChannelIds: linkedAt === null ? [] : ["UCdemoTravel1", "UCdemoTravel2"],
      styleProfileCandidate: linkedAt === null ? {} : { "관광·역사": 0.5, 맛집: 0.3, "카페·포토스팟": 0.2 },
      interests: interests(false),
    };
  };

  return {
    mode: "mock",
    async createJob(_req, idToken) {
      const jobId = crypto.randomUUID();
      jobs.set(jobId, { at: now(), user: !!idToken });
      return idToken ? { jobId, status: "QUEUED" } : { jobId, guestAccessToken: randomToken(), status: "QUEUED" };
    },
    async getMe() {
      return me();
    },
    async updatePreferences(_idToken, next) {
      prefs = next;
      return me();
    },
    async signIn(_code, reimport = false) {
      const m = me();
      const fresh = m.youtubeLinked && !m.youtubeExpired;
      const imported = reimport || !fresh ? await this.importYoutube("", "") : undefined;
      return { idToken: fakeIdToken(now()), me: me(), imported };
    },
    async importYoutube(): Promise<YoutubeImportResponse> {
      linkedAt = now();
      return {
        channels: [
          { channelId: "UCdemoTravel1", title: "여행하는 건축가", travel: "YES", styles: ["관광·역사"], applied: true },
          { channelId: "UCdemoTravel2", title: "먹으러 갑니다", travel: "YES", styles: ["맛집"], applied: true },
        ],
        styleProfile: me().styleProfileCandidate,
        interests: interests(true),
        subscriptionsChecked: 48,
        likedChecked: 120,
      };
    },
    async disconnectYoutube() {
      linkedAt = null;
      return me();
    },
    async rerank(jobId, idToken, req): Promise<GetJobResponse> {
      const job = await this.getJob(jobId, { idToken });
      if (!job.result || job.resultStage !== "FINAL") throw new ApiError(409, "NOT_FINISHED", "job is not finished");
      return { ...job, result: rerankDemo(job.result, req.styles) };
    },
    async planRoute(jobId, access, req) {
      const job = await this.getJob(jobId, access);
      if (!job.result || job.resultStage !== "FINAL") throw new ApiError(409, "NOT_FINISHED", "job is not finished");
      // 실제 서버는 Google 호출로 최대 약 25초 걸린다. 시연에서는 기다리는 화면을 볼 만큼만
      if (secondMs > 0) await new Promise((r) => setTimeout(r, secondMs * 8));
      return mockRoute(job.result, req);
    },
    async getJob(jobId): Promise<GetJobResponse> {
      // 새로고침으로 메모리가 비면 끝난 작업으로 본다
      const job = jobs.get(jobId);
      const createdAt = job?.at ?? -Infinity;
      const t = secondMs > 0 ? (now() - createdAt) / secondMs : Infinity;
      const demo = osakaDemoResult(jobId);
      const full = job?.user ? withThemes(demo, interests(false)) : demo;
      const videos = videosAt(full, t);
      const final = t >= STAGE.final;
      const live = t >= STAGE.firstResult;
      return {
        jobId,
        status: final ? "SUCCEEDED" : t < STAGE.pick ? "QUEUED" : "RUNNING",
        progress: {
          total: videos.length,
          analyzed: videos.filter((v) => v.state === "DONE").length,
          failed: 0,
        },
        videos,
        result: final ? resultAt(full, Infinity) : live ? resultAt(full, t) : null,
        resultStage: final ? "FINAL" : live ? "PARTIAL_LIVE" : undefined,
      };
    },
  };
}
