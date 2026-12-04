import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { api as defaultApi, ApiError, type Api, type JobAccess } from "./api";
import HowItWorks from "./components/HowItWorks";
import JobForm from "./components/JobForm";
import ResultView, { type RerankControls } from "./components/ResultView";
import type { Hotel, RouteControls, RoutePlan } from "./route";
import TastePanel from "./components/TastePanel";
import { createAuth, type AuthClient } from "./googleAuth";
import { importKey, meKey } from "./queryKeys";
import { clearJob, loadJob, saveJob, type StoredJob } from "./session";
import {
  TERMINAL_STATUSES,
  type CreateJobRequest,
  type GetJobResponse,
  type RerankRequest,
  type RouteRequest,
} from "./types";
import { useAuth } from "./useAuth";

const POLL_MS = 2000; // 진행 중 결과를 단계적으로 받는다(메모 답장 2번)
const MAX_WAIT_MS = 10 * 60 * 1000;

type View = "search" | "taste";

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
  const [view, setView] = useState<View>("search");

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
      // 방금 분석했거나 유튜브 단계가 실패했으면 그 결과를 내 취향 화면에서 바로 보여 준다
      if (res.imported || res.youtubeError) setView("taste");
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
      setView("search");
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

  // 로그인 작업이 끝나면 스타일·동행을 바꿔 순위만 다시 받을 수 있다(저장 안 함, AI 호출 없음)
  const [reranked, setReranked] = useState<{ jobId: string; data: GetJobResponse; version: number } | null>(null);
  const rerank = useMutation({
    mutationFn: (req: RerankRequest) => api.rerank(storedJob!.jobId, user!.idToken, req),
    onSuccess: (data) =>
      setReranked((cur) => ({ jobId: storedJob!.jobId, data, version: (cur?.version ?? 0) + 1 })),
    onError: (err) => {
      if (err instanceof ApiError && err.status === 401) expire();
    },
  });
  const canRerank = !!storedJob?.owner && !!user && user.sub === storedJob.owner && terminal;
  const rerankControls: RerankControls | undefined = canRerank
    ? {
        run: (req) => rerank.mutate(req),
        pending: rerank.isPending,
        error:
          rerank.error instanceof ApiError && rerank.error.status === 409
            ? "분석이 끝난 뒤에 바꿀 수 있어요."
            : rerank.error
              ? "순위를 다시 받지 못했어요. 잠시 후 다시 시도해 주세요."
              : null,
        version: reranked?.jobId === storedJob?.jobId ? reranked.version : 0,
      }
    : undefined;

  // 결정 0017: 동선. 저장하지 않고(이 화면 메모리), Google 요금·하루 횟수 제한이 있어 자동 재시도하지 않는다
  const routeInFlight = useRef(false);
  const routePlan = useMutation({
    mutationFn: async ({ req, hotels }: { req: RouteRequest; hotels: Hotel[] }): Promise<RoutePlan & { jobId: string }> => ({
      jobId: storedJob!.jobId,
      response: await api.planRoute(storedJob!.jobId, access!, req),
      hotels,
    }),
    retry: false,
    onError: (err) => {
      if (err instanceof ApiError && err.status === 401) expire();
    },
  });
  const routeControls: RouteControls | undefined =
    terminal && access
      ? {
          run: (req, hotels) => {
            // 연타해도 한 번만: isPending은 다음 렌더에야 바뀌어 같은 순간의 두 번째 클릭을 못 막는다
            if (routeInFlight.current) return;
            routeInFlight.current = true;
            routePlan.mutate({ req, hotels }, { onSettled: () => (routeInFlight.current = false) });
          },
          pending: routePlan.isPending,
          error: routePlan.error,
          plan: routePlan.data?.jobId === storedJob?.jobId ? (routePlan.data ?? null) : null,
        }
      : undefined;

  useEffect(() => {
    if (!storedJob || terminal || needsLogin) return;
    const t = setTimeout(() => setTimedOut(true), Math.max(0, startedAt + MAX_WAIT_MS - Date.now()));
    return () => clearTimeout(t);
  }, [storedJob, terminal, startedAt, needsLogin]);

  const reset = () => {
    clearJob();
    setStoredJob(null);
    setTimedOut(false);
    setReranked(null);
    create.reset();
    rerank.reset();
    routePlan.reset();
    setView("search");
  };

  const createError =
    create.error instanceof ApiError && create.error.status === 429
      ? "오늘 분석 요청이 많아요. 잠시 후 다시 시도해 주세요."
      : create.error
        ? "작업을 접수하지 못했습니다. 다시 시도해 주세요."
        : notFound
          ? "작업을 찾을 수 없습니다. 다시 검색해 주세요."
          : null;

  const result =
    reranked && reranked.jobId === storedJob?.jobId ? reranked.data.result : (job.data?.result ?? null);
  // 실패: 끝났는데 분석한 채널이 하나도 없음
  const failed = terminal && !(result && result.analyzedChannels > 0);
  const onHome = !storedJob || notFound;

  const navButton = (target: View, label: string) => (
    <button
      type="button"
      aria-current={view === target ? "page" : undefined}
      onClick={() => setView(target)}
      className={`min-h-9 rounded-md px-3 text-sm ${
        view === target ? "bg-stone-100 font-semibold text-ink" : "text-stone-600 hover:text-ink"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex h-dvh flex-col bg-white text-stone-900">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-white px-4 text-ink sm:px-6">
        <button type="button" onClick={reset} className="flex items-baseline gap-2 text-left">
          <h1 className="text-[17px] font-bold tracking-tight">
            tripvlog<span className="text-accent-strong">·</span>map
          </h1>
          <span className="hidden text-xs text-stone-600 sm:inline">여행 브이로그 근거 지도</span>
        </button>
        <div className="flex items-center gap-2">
          {api.mode === "mock" && <span className="text-xs font-semibold text-accent-strong">시연 모드</span>}
          {authClient &&
            (user ? (
              // key: 로그인 전 요소(Google 버튼)를 재사용하지 않게 한다
              <nav key="signed-in" className="flex items-center gap-1">
                {navButton("search", onHome ? "검색" : "지도")}
                {navButton("taste", "내 취향")}
                {user.picture && <img src={user.picture} alt="" referrerPolicy="no-referrer" className="ml-1 h-7 w-7 rounded-full" />}
                <button
                  type="button"
                  onClick={() => {
                    if (storedJob?.owner) reset(); // 로그인 작업은 로그아웃하면 볼 수 없다
                    setView("search");
                    signIn.reset();
                    signOut();
                  }}
                  className="min-h-9 px-2 text-xs text-stone-600 hover:text-ink"
                >
                  로그아웃
                </button>
              </nav>
            ) : (
              <button
                key="sign-in"
                type="button"
                onClick={() => startGoogle()}
                disabled={signIn.isPending}
                className="flex min-h-9 items-center gap-2 rounded-md border border-stone-300 bg-white px-3.5 text-sm font-semibold text-ink transition hover:border-stone-500 disabled:opacity-70"
              >
                <span aria-hidden="true" className="font-black text-[#4285F4]">
                  G
                </span>
                {signIn.isPending ? "로그인 중…" : "Google로 시작하기"}
              </button>
            ))}
        </div>
      </header>

      {view === "taste" && user && authClient ? (
        <main className="flex-1 overflow-y-auto px-4 py-8 sm:px-6">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            <div className="flex flex-col gap-1">
              <h2 className="text-3xl font-black text-ink">내 취향</h2>
              <p className="text-stone-700">유튜브 구독·좋아요에서 찾은 관심사예요. 끈 관심사는 영상 고르기에 쓰지 않아요.</p>
            </div>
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
          </div>
        </main>
      ) : onHome ? (
        <main className="flex flex-1 flex-col overflow-y-auto bg-white px-4 py-10 sm:py-20">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
            <div className="flex max-w-2xl flex-col gap-4">
              <p className="text-4xl leading-tight font-bold tracking-tight text-ink sm:text-5xl">브이로그 5편, 대신 봐 드릴게요.</p>
              <p className="text-lg leading-relaxed text-stone-700">
                여러 채널이 실제로 들른 곳만, 영상 몇 분에 나왔는지와 함께 지도에 모아요.
              </p>
            </div>
            {authClient && !user && signIn.isPending && (
              <p role="status" className="w-full max-w-2xl rounded-md border border-line px-5 py-4 text-sm text-stone-700">
                Google에서 로그인하고, 구독·좋아요를 분석하고 있어요. 처음에는 최대 30초쯤 걸려요…
              </p>
            )}
            {authClient && !user && signIn.isError && (
              <p role="alert" className="w-full max-w-2xl rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
                {signIn.error instanceof ApiError
                  ? "로그인하지 못했어요. 잠시 후 다시 시도해 주세요."
                  : "Google 창이 닫혔어요. 다시 눌러 주세요."}
              </p>
            )}
            <JobForm
              onSubmit={(req) => create.mutate(req)}
              submitting={create.isPending}
              error={createError}
              tasteSummary={
                user ? (
                  <>
                    로그인해 있어 <b className="text-ink">내 취향</b>(관심사·구독 여행 채널)도 영상 고르기에 반영해요.{" "}
                    <button type="button" onClick={() => setView("taste")} className="font-semibold text-fresh underline">
                      내 취향 보기
                    </button>
                  </>
                ) : undefined
              }
            />
            <div className="mt-6 w-full border-t border-line pt-8">
              <HowItWorks />
            </div>
            {authClient && !user && (
              <p className="max-w-2xl text-sm text-stone-700">
                지금은 체험 모드예요. Google로 시작하면 구독·좋아요에서 관심사(예: 건축, 역사)를 찾아 그에 맞는 여행
                영상을 골라 드려요.
              </p>
            )}
          </div>
        </main>
      ) : needsLogin ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
          <p className="text-lg font-bold text-ink">다시 로그인해 주세요</p>
          <p className="max-w-md text-center text-sm text-stone-700">
            로그인한 계정으로 요청한 분석이에요. 오른쪽 위에서 같은 계정으로 로그인하면 이어서 볼 수 있어요.
          </p>
          <button type="button" onClick={reset} className="min-h-11 rounded-md bg-accent px-5 font-bold text-white">
            새로 검색
          </button>
        </main>
      ) : failed ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
          <p className="text-lg font-bold text-ink">분석에 실패했습니다</p>
          <p className="max-w-md text-center text-sm text-stone-700">
            영상을 하나도 분석하지 못했어요
            {result?.failedVideos ? `(실패 ${result.failedVideos}편)` : ""}. AI 요청 한도에 걸렸을 수 있으니 잠시 후 다시
            시도해 주세요.
          </p>
          <button type="button" onClick={reset} className="min-h-11 rounded-md bg-accent px-5 font-bold text-white">
            새로 검색
          </button>
        </main>
      ) : (
        <ResultView
          // 진행 중에는 장소가 하나라도 생겨야 결과로 본다(빈 중간 결과로 진행 상황을 가리지 않게)
          result={result && (terminal || result.places.length > 0) ? result : null}
          stage={reranked && reranked.jobId === storedJob?.jobId ? "FINAL" : job.data?.resultStage}
          videos={job.data?.videos ?? []}
          job={job.data}
          timedOut={timedOut}
          demo={api.mode === "mock"}
          onReset={reset}
          rerank={rerankControls}
          route={routeControls}
        />
      )}
    </div>
  );
}
