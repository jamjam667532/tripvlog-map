// 진행 중인 작업을 sessionStorage에 (spec §6.2). 저장소가 막혀도 동작해야 한다.
//   게스트 작업: jobId + guestAccessToken
//   로그인 작업: jobId만(조회는 ID 토큰으로, owner = 로그인 사용자 sub)

export interface StoredJob {
  jobId: string;
  guestAccessToken?: string;
  owner?: string; // 로그인 작업의 사용자 sub. 다른 계정으로 바뀌면 버린다
}

const KEY = "tripvlog.guestJob";

export function loadJob(): StoredJob | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { jobId, guestAccessToken, owner } = parsed as Record<string, unknown>;
    if (typeof jobId !== "string") return null;
    if (typeof guestAccessToken === "string") return { jobId, guestAccessToken };
    if (typeof owner === "string") return { jobId, owner };
  } catch {
    // 저장소 접근 불가·형식 오류는 무시한다
  }
  return null;
}

export function saveJob(job: StoredJob): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(job));
  } catch {
    // 무시
  }
}

export function clearJob(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // 무시
  }
}
