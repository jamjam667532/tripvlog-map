// API 호출은 여기에만. VITE_API_BASE가 있으면 실제 API, 없으면 시연용 가짜 API.
//   게스트:  /public/jobs, /public/jobs/{id}/route  (X-Guest-Access-Token)
//   로그인:  /public/auth/google (일회용 코드 → ID 토큰, 결정 0012)
//            /jobs, /me/*        (Authorization: Bearer <Google ID 토큰>, M8)
import { createMockApi } from "./mock/mockApi";
import type {
  ApiErrorBody,
  AuthResponse,
  CreateJobRequest,
  CreateJobResponse,
  GetJobResponse,
  MeResponse,
  RerankRequest,
  RouteRequest,
  RouteResponse,
  UserPreferences,
  YoutubeImportResponse,
} from "./types";

/** 작업을 조회할 자격: 게스트 토큰 또는 로그인 ID 토큰. */
export type JobAccess = { guestAccessToken: string } | { idToken: string };

export interface Api {
  readonly mode: "http" | "mock";
  /** Google 일회용 코드 → ID 토큰. 유튜브 연결이 없거나 만료(또는 reimport)면 서버가 바로 분석한다. */
  signIn(code: string, reimport?: boolean): Promise<AuthResponse>;
  /** idToken이 있으면 로그인 작업(POST /jobs), 없으면 게스트 작업(POST /public/jobs). */
  createJob(req: CreateJobRequest, idToken?: string): Promise<CreateJobResponse>;
  getJob(jobId: string, access: JobAccess): Promise<GetJobResponse>;
  /** 로그인 작업의 순위만 다시 계산한다(저장 안 함, AI 호출 없음). 끝나지 않은 작업은 409 NOT_FINISHED. */
  rerank(jobId: string, idToken: string, req: RerankRequest): Promise<GetJobResponse>;
  /** 결정 0017: 끝난 작업의 동선(저장 안 함). 최대 약 25초 걸리고 Google 요금이 들어 자동 재시도하지 않는다. */
  planRoute(jobId: string, access: JobAccess, req: RouteRequest): Promise<RouteResponse>;
  getMe(idToken: string): Promise<MeResponse>;
  updatePreferences(idToken: string, prefs: UserPreferences): Promise<MeResponse>;
  /** googleAccessToken은 이 요청에만 쓰고 버린다(확정 결정 3). */
  importYoutube(idToken: string, googleAccessToken: string): Promise<YoutubeImportResponse>;
  disconnectYoutube(idToken: string): Promise<MeResponse>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly jobId?: string,
  ) {
    super(message);
  }
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as ApiErrorBody;
    return new ApiError(res.status, body.error.code, body.error.message, body.jobId);
  } catch {
    // JWT Authorizer의 401은 {"message":"Unauthorized"} 형식이다
    return new ApiError(res.status, res.status === 401 ? "UNAUTHORIZED" : "HTTP_ERROR", `요청 실패 (${res.status})`);
  }
}

export function createHttpApi(base: string): Api {
  const root = base.replace(/\/+$/, "");

  async function call<T>(path: string, init: RequestInit, ok: (status: number) => boolean = (s) => s < 300): Promise<T> {
    const res = await fetch(`${root}${path}`, init);
    if (!ok(res.status)) throw await parseError(res);
    return (await res.json()) as T;
  }

  const bearer = (idToken: string) => ({ Authorization: `Bearer ${idToken}` });
  const json = { "Content-Type": "application/json" };

  return {
    mode: "http",
    signIn(code, reimport = false) {
      return call<AuthResponse>("/public/auth/google", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ code, reimport }),
      });
    },
    createJob(req, idToken) {
      return call<CreateJobResponse>(
        idToken ? "/jobs" : "/public/jobs",
        { method: "POST", headers: { ...json, ...(idToken ? bearer(idToken) : {}) }, body: JSON.stringify(req) },
        (s) => s === 202,
      );
    },
    getJob(jobId, access) {
      const id = encodeURIComponent(jobId);
      return "idToken" in access
        ? call<GetJobResponse>(`/jobs/${id}`, { headers: bearer(access.idToken) })
        : call<GetJobResponse>(`/public/jobs/${id}`, { headers: { "X-Guest-Access-Token": access.guestAccessToken } });
    },
    rerank(jobId, idToken, req) {
      return call<GetJobResponse>(`/jobs/${encodeURIComponent(jobId)}/rerank`, {
        method: "POST",
        headers: { ...json, ...bearer(idToken) },
        body: JSON.stringify(req),
      });
    },
    planRoute(jobId, access, req) {
      const id = encodeURIComponent(jobId);
      const body = JSON.stringify(req);
      return "idToken" in access
        ? call<RouteResponse>(`/jobs/${id}/route`, { method: "POST", headers: { ...json, ...bearer(access.idToken) }, body })
        : call<RouteResponse>(`/public/jobs/${id}/route`, {
            method: "POST",
            headers: { ...json, "X-Guest-Access-Token": access.guestAccessToken },
            body,
          });
    },
    getMe(idToken) {
      return call<MeResponse>("/me/preferences", { headers: bearer(idToken) });
    },
    updatePreferences(idToken, prefs) {
      return call<MeResponse>("/me/preferences", {
        method: "PATCH",
        headers: { ...json, ...bearer(idToken) },
        body: JSON.stringify(prefs),
      });
    },
    importYoutube(idToken, googleAccessToken) {
      return call<YoutubeImportResponse>("/me/youtube/import", {
        method: "POST",
        headers: { ...bearer(idToken), "X-Google-Access-Token": googleAccessToken },
      });
    },
    disconnectYoutube(idToken) {
      return call<MeResponse>("/me/youtube/connection", { method: "DELETE", headers: bearer(idToken) });
    },
  };
}

const base = import.meta.env.VITE_API_BASE as string | undefined;

export const api: Api = base ? createHttpApi(base) : createMockApi();
