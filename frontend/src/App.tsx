import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { api as defaultApi, ApiError, type Api, type JobAccess } from "./api";
import JobForm from "./components/JobForm";
import JobProgress from "./components/JobProgress";
import ResultView from "./components/ResultView";
import TastePanel from "./components/TastePanel";
import { createAuth, type AuthClient } from "./googleAuth";
import { importKey, meKey } from "./queryKeys";
import { clearJob, loadJob, saveJob, type StoredJob } from "./session";
import { TERMINAL_STATUSES, type CreateJobRequest } from "./types";
import { useAuth } from "./useAuth";

const POLL_MS = 2000; // 진행 중 결과를 단계적으로 받는다(메모 답장 2번)
const MAX_WAIT_MS = 10 * 60 * 1000;

interface Props {
  api?: Api;
  /** 테스트에서 바꾼다. 없으면 환경에 맞게 만든다(VITE_GOOGLE_CLIENT_ID, 시연 모드). null이면 로그인 없음. */
  auth?: AuthClient | null;
}

export default function App({ api = defaultApi, auth: authOverride }: Props) {
  const authClient = useMemo(
    () => (authOverride === undefined ? createAuth(api.mode) : authOverride),
    [authOverride, api.mode],
  );
  const { user, accept, signOut, expire } = useAuth(authClient);
  const queryClient = useQueryClient();

  // 결정 0012: "Google로 시작하기" 한 번 → Google 창 하나(프로필 + 유튜브) → 서버가 로그인 + 필요하면 바로 분석
  const signIn = useMutation({
    mutationFn: async (reimport: boolean) => {
      const code = await authClient!.requestCode(user?.sub);
      return api.signIn(code, reimport);
    },
    onSuccess: (res) => {
      const signedIn = accept(res.idToken);
      if (!signedIn) return;
      queryClient.setQueryData(meKey(signedIn.sub), res.me);
      if (res.imported) queryClient.setQueryData(importKey(signedIn.sub), res.imported);
    },
  });
  const startGoogle = (reimport = false) => signIn.mutate(reimport);
  const [storedJob, setStoredJob] = useState<StoredJob | null>(() => loadJob());
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [timedOut, setTimedOut] = useState(false);

  const create = useMutation({
    // 로그인했으면 로그인 작업(내 취향 반영), 아니면 게스트 작업
    mutationFn: (req: Omit<CreateJobRequest, "requestId">) =>
      api.createJob({ ...req, requestId: crypto.randomUUID() }, user?.idToken),
    onSuccess: (res) => {
      const job: StoredJob = res.guestAccessToken
        ? { jobId: res.jobId, guestAccessToken: res.guestAccessToken }
        : { jobId: res.jobId, owner: user?.sub };
      saveJob(job);
      setStoredJob(job);
      setStartedAt(Date.now());
      setTimedOut(false);
    },
  });

  // 게스트 작업은 게스트 토큰으로, 로그인 작업은 같은 계정의 ID 토큰으로만 조회한다
  const access: JobAccess | null = storedJob?.guestAccessToken
    ? { guestAccessToken: storedJob.guestAccessToken }
    : storedJob && user && user.sub === storedJob.owner
      ? { idToken: user.idToken }
      : null;
  const needsLogin = !!storedJob && !access;

  const job = useQuery({
    queryKey: ["job", storedJob?.jobId],
    enabled: !!storedJob && !!access,
    queryFn: async () => {
      try {
        return await api.getJob(storedJob!.jobId, access!);
      } catch (err) {
        // 토큰 불일치·만료(404)면 저장된 작업을 버린다
        if (err instanceof ApiError && err.status === 404) clearJob();
        // 로그인 만료(401)면 토큰을 버리고 다시 로그인한다. 작업은 남겨 두었다가 이어서 조회
        if (err instanceof ApiError && err.status === 401) expire();
        throw err;
      }
    },
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      if (status && TERMINAL_STATUSES.includes(status)) return false;
      return timedOut ? false : POLL_MS;
    },
    retry: (count, err) => !(err instanceof ApiError && [401, 404].includes(err.status)) && count < 2,
  });

  const notFound = job.error instanceof ApiError && job.error.status === 404;
  const status = job.data?.status;
  const terminal = !!status && TERMINAL_STATUSES.includes(status);

  useEffect(() => {
    if (!storedJob || terminal || needsLogin) return;
    const t = setTimeout(() => setTimedOut(true), Math.max(0, startedAt + MAX_WAIT_MS - Date.now()));
    return () => clearTimeout(t);
  }, [storedJob, terminal, startedAt, needsLogin]);

  const reset = () => {
    clearJob();
    setStoredJob(null);
    setTimedOut(false);
    create.reset();
  };

  const createError =
    create.error instanceof ApiError && create.error.status === 429
      ? "오늘 분석 요청이 많아요. 잠시 후 다시 시도해 주세요."
      : create.error
        ? "작업을 접수하지 못했습니다. 다시 시도해 주세요."
        : notFound
          ? "작업을 찾을 수 없습니다. 다시 검색해 주세요."
          : null;

  const result = job.data?.result;
  // 진행 중에는 장소가 하나라도 생겨야 결과 화면으로 넘어간다(빈 중간 결과로 진행 화면을 가리지 않게)
  const showResult = !!result && (terminal ? result.analyzedChannels > 0 : result.places.length > 0);

  return (
    <div className="flex h-dvh flex-col bg-[#F7F5F0] text-stone-900">
      <header className="flex items-center justify-between border-b border-stone-200 bg-[#14213D] px-4 py-3 text-white sm:px-6">
        <button type="button" onClick={reset} className="flex items-baseline gap-2 text-left">
          <h1 className="text-lg font-black tracking-tight">tripvlog-map</h1>
          <span className="hidden text-xs text-[#C9D1E0] sm:inline">여행 브이로그 근거 지도</span>
        </button>
        <div className="flex items-center gap-3">
          {api.mode === "mock" && <span className="rounded bg-[#E2703A] px-2 py-0.5 text-xs font-bold">시연 모드</span>}
          {authClient &&
            (user ? (
              // key: 로그인 전 div(Google 버튼이 들어 있음)를 재사용하지 않게 한다
              <div key="signed-in" className="flex items-center gap-2">
                {user.picture && <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full" />}
                <span className="hidden text-sm sm:inline">{user.name ?? "로그인됨"}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (storedJob?.owner) reset(); // 로그인 작업은 로그아웃하면 볼 수 없다
                    signIn.reset();
                    signOut();
                  }}
                  className="rounded-full border border-white/40 px-3 py-1 text-xs hover:bg-white/10"
                >
                  로그아웃
                </button>
              </div>
            ) : (
              <button
                key="sign-in"
                type="button"
                onClick={() => startGoogle()}
                disabled={signIn.isPending}
                className="flex items-center gap-2 rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-[#14213D] transition hover:bg-stone-100 disabled:opacity-70"
              >
                <span aria-hidden className="font-black text-[#4285F4]">G</span>
                {signIn.isPending ? "로그인 중…" : "Google로 시작하기"}
              </button>
            ))}
        </div>
      </header>

      {!storedJob || notFound ? (
        <main className="flex flex-1 flex-col overflow-y-auto px-4 py-10">
          <div className="m-auto flex w-full flex-col items-center gap-6">
            <div className="max-w-xl text-center">
              <p className="text-2xl font-black text-[#14213D] sm:text-3xl">목적지만 입력하세요</p>
              <p className="mt-2 text-stone-600">
                한국어 여행 브이로그를 자동으로 골라, 여러 채널이 실제로 방문한 장소를 근거와 함께 지도에 보여드려요.
              </p>
            </div>
            {authClient && user && (
              <TastePanel
                key={user.sub}
                api={api}
                user={user}
                onUnauthorized={expire}
                onConnect={startGoogle}
                connecting={signIn.isPending}
                connectError={signIn.error}
                youtubeError={signIn.data?.youtubeError}
              />
            )}
            {authClient && !user && signIn.isPending && (
              <p role="status" className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white px-6 py-5 text-sm text-stone-600 shadow-sm">
                Google에서 로그인하고, 구독·좋아요를 분석하고 있어요. 처음에는 최대 30초쯤 걸려요…
              </p>
            )}
            {authClient && !user && signIn.isError && (
              <p role="alert" className="w-full max-w-xl rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
                {signIn.error instanceof ApiError
                  ? "로그인하지 못했어요. 잠시 후 다시 시도해 주세요."
                  : "Google 창이 닫혔어요. 다시 눌러 주세요."}
              </p>
            )}
            <JobForm onSubmit={(req) => create.mutate(req)} submitting={create.isPending} error={createError} />
            {authClient && !user && (
              <p className="max-w-xl text-center text-sm text-stone-500">
                지금은 체험 모드예요. Google로 시작하면 구독·좋아요에서 관심사(예: 건축, 역사)를 찾아 그에 맞는 여행
                영상을 골라 드려요.
              </p>
            )}
          </div>
        </main>
      ) : needsLogin ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
          <p className="text-lg font-bold text-[#14213D]">다시 로그인해 주세요</p>
          <p className="max-w-md text-center text-sm text-stone-600">
            로그인한 계정으로 요청한 분석이에요. 오른쪽 위에서 같은 계정으로 로그인하면 이어서 볼 수 있어요.
          </p>
          <button type="button" onClick={reset} className="rounded-xl bg-[#E2703A] px-5 py-2 font-bold text-white">
            새로 검색
          </button>
        </main>
      ) : showResult ? (
        <ResultView
          result={result!}
          stage={job.data?.resultStage}
          videos={job.data?.videos ?? []}
          demo={api.mode === "mock"}
          onReset={reset}
        />
      ) : terminal ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
          <p className="text-lg font-bold text-[#14213D]">분석에 실패했습니다</p>
          <p className="max-w-md text-center text-sm text-stone-600">
            영상을 하나도 분석하지 못했어요
            {result?.failedVideos ? `(실패 ${result.failedVideos}개)` : ""}. AI 요청 한도에 걸렸을 수 있으니 잠시 후 다시
            시도해 주세요.
          </p>
          <button type="button" onClick={reset} className="rounded-xl bg-[#E2703A] px-5 py-2 font-bold text-white">
            새로 검색
          </button>
        </main>
      ) : (
        <main className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10">
          <JobProgress job={job.data} timedOut={timedOut} onReset={reset} />
        </main>
      )}
    </div>
  );
}
