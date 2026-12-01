// [M8] 로그인 사용자의 유튜브 취향 (결정 0010, 0011, 0012).
// 보통은 "Google로 시작하기" 한 번에 분석까지 끝나 바로 "이렇게 분석했어요"가 보인다.
// 연결이 안 됐을 때(YouTube 체크를 껐거나 실패): 안내 → 같은 Google 흐름으로 다시 연결. 관심사 끄기.
// 25일이 지나면 서버가 youtubeExpired를 주고 데이터를 쓰지 않는다 → 다시 연결 안내.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, type Api } from "../api";
import type { SignedInUser } from "../googleAuth";
import { cleanTitle } from "../format";
import { importKey, meKey } from "../queryKeys";
import { STYLES, type InterestView, type MeResponse, type YoutubeImportResponse } from "../types";

interface Props {
  api: Api;
  user: SignedInUser;
  onUnauthorized: () => void;
  /** Google 창을 다시 열어 연결·분석한다(App의 "Google로 시작하기"와 같은 흐름). 클릭에서만 부른다. */
  onConnect: (reimport: boolean) => void;
  connecting: boolean;
  connectError: unknown;
  youtubeError?: string; // 로그인 응답의 유튜브 단계 오류 코드
}


const date = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric" }) : "";

function youtubeErrorMessage(code: string): string {
  if (code === "YOUTUBE_NOT_GRANTED") return "동의 창에서 YouTube 항목이 꺼져 있었어요. 다시 연결할 때 YouTube도 체크해 주세요.";
  return importErrorMessage(new ApiError(0, code, code));
}

function importErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "YOUTUBE_API_DISABLED") return "서버 설정 문제로 유튜브를 읽지 못했어요(YouTube API 꺼짐). 관리자에게 알려 주세요.";
    if (err.code === "YOUTUBE_NO_CHANNEL") return "이 Google 계정에는 유튜브 채널이 없어 구독·좋아요를 읽을 수 없어요.";
    if (err.code === "YOUTUBE_TOKEN_REJECTED") return "유튜브 읽기 권한이 허용되지 않았어요. 다시 연결할 때 권한을 허용해 주세요.";
    if (err.status === 503 || err.status === 504) return "분석이 30초를 넘겨 끊겼어요. 잠시 후 다시 시도해 주세요.";
    return "유튜브를 분석하지 못했어요. 잠시 후 다시 시도해 주세요.";
  }
  return "Google 창이 닫혔어요. 다시 눌러 주세요.";
}

function Notice() {
  return (
    <p className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs leading-relaxed text-stone-700">
      관심사를 분석하려고 <b>구독 채널과 좋아요한 영상의 제목·설명</b>을 학교 AI 게이트웨이(AWS Bedrock)로 보냅니다.
      이름·이메일·토큰은 보내지 않아요. 원본 목록은 저장하지 않고, 분석 결과(관심사·채널 ID)만 25일 보관한 뒤 지웁니다.
    </p>
  );
}

function InterestRow({
  interest,
  busy,
  onToggle,
}: {
  interest: InterestView;
  busy: boolean;
  onToggle: () => void;
}) {
  const on = !interest.hidden;
  return (
    <li className={`flex flex-col gap-2 border-b border-stone-200 py-4 last:border-b-0 ${on ? "" : "opacity-70"}`}>
      <div className="flex items-center justify-between gap-3">
        <span className={`text-lg font-bold ${on ? "text-ink" : "text-stone-500 line-through"}`}>{interest.label}</span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${interest.label} 관심사 추천에 반영`}
          disabled={busy}
          onClick={onToggle}
          className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${on ? "bg-accent" : "bg-stone-400"}`}
        >
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-6" : "left-1"}`} />
        </button>
      </div>
      <div className="flex items-center gap-2" title="근거가 된 채널·영상 수로 정한 비중">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100">
          <span className="block h-full rounded-full bg-ink" style={{ width: `${Math.round(interest.weight * 100)}%` }} />
        </span>
        <span className="w-9 text-right text-xs tabular-nums text-stone-600">{Math.round(interest.weight * 100)}%</span>
      </div>
      <p className="text-xs text-stone-600">테마 검색: {interest.searchTerms.join(", ")}</p>
      {interest.evidenceTitles.length > 0 && (
        <p className="truncate text-xs text-stone-600" title={interest.evidenceTitles.map(cleanTitle).join(" · ")}>
          근거: {interest.evidenceTitles.map(cleanTitle).join(" · ")}
        </p>
      )}
    </li>
  );
}

export default function TastePanel({ api, user, onUnauthorized, onConnect, connecting, connectError, youtubeError }: Props) {
  const queryClient = useQueryClient();
  const key = meKey(user.sub);
  // 로그인 응답에 담겨 온 방금 분석 결과(근거 제목 포함). 서버는 제목을 저장하지 않아 이때만 있다
  const lastImport = useQuery<YoutubeImportResponse | null>({
    queryKey: importKey(user.sub),
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
  }).data;

  const guard = <T,>(p: Promise<T>) =>
    p.catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 401 && !err.code.startsWith("YOUTUBE_")) onUnauthorized();
      throw err;
    });

  const me = useQuery({
    queryKey: key,
    queryFn: () => guard(api.getMe(user.idToken)),
    retry: (count, err) => !(err instanceof ApiError && err.status === 401) && count < 2,
  });

  const toggle = useMutation({
    mutationFn: (label: string) => {
      const prefs = me.data!.preferences;
      const hidden = prefs.hiddenInterests.includes(label)
        ? prefs.hiddenInterests.filter((h) => h !== label)
        : [...prefs.hiddenInterests, label];
      return guard(api.updatePreferences(user.idToken, { ...prefs, hiddenInterests: hidden }));
    },
    onSuccess: (res: MeResponse) => queryClient.setQueryData(key, res),
  });

  const disconnect = useMutation({
    mutationFn: () => guard(api.disconnectYoutube(user.idToken)),
    onSuccess: (res: MeResponse) => {
      queryClient.setQueryData(importKey(user.sub), null);
      queryClient.setQueryData(key, res);
    },
  });

  const data = me.data;
  const linked = !!data?.youtubeLinked && !data.youtubeExpired;
  // 연결 직후에는 근거 제목이 있는 응답을 보여 주고, 끄기 상태는 최신 선호를 따른다
  const hidden = new Set(data?.preferences.hiddenInterests ?? []);
  const interests = (lastImport?.interests ?? data?.interests ?? []).map((i) => ({ ...i, hidden: hidden.has(i.label) }));
  const styles = STYLES.map((s) => [s, data?.styleProfileCandidate[s] ?? 0] as const).filter(([, v]) => v > 0);

  const connectButton = (label: string) => (
    <button
      type="button"
      onClick={() => onConnect(false)}
      disabled={connecting}
      className="rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-white transition hover:bg-ink-soft disabled:opacity-60"
    >
      {connecting ? "구독·좋아요를 분석하고 있어요 (최대 30초)…" : label}
    </button>
  );

  return (
    <section aria-label="내 유튜브 취향" className="flex w-full flex-col gap-4">
      {me.isPending ? (
        <p className="text-sm text-stone-500">내 취향을 불러오는 중…</p>
      ) : me.isError ? (
        <p className="text-sm text-red-700">내 취향을 불러오지 못했어요.</p>
      ) : !linked ? (
        <>
          <div>
            <p className="font-bold text-ink">
              {data?.youtubeExpired ? "유튜브를 다시 연결해 주세요" : "유튜브로 내 취향 반영하기"}
            </p>
            <p className="mt-1 text-sm text-stone-600">
              {data?.youtubeExpired
                ? `연결한 지 25일이 지나(${date(data.resyncDueAt)} 만료) 취향 데이터를 더 이상 쓰지 않아요. 다시 연결하면 지금 구독·좋아요로 새로 분석해요.`
                : "구독 채널과 좋아요한 영상에서 관심사(예: 건축, 역사, 애니)를 찾아, 그 관심사에 맞는 여행 브이로그를 골라 드려요."}
            </p>
          </div>
          <Notice />
          {connectButton(data?.youtubeExpired ? "유튜브 다시 연결" : "유튜브 연결 (읽기 전용)")}
        </>
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <p className="font-bold text-ink">이렇게 분석했어요</p>
            <span className="text-xs text-stone-500">
              {date(data.syncedAt)} 연결 · {date(data.resyncDueAt)}까지 사용
            </span>
          </div>
          {lastImport && (
            <p className="text-xs text-stone-500">
              구독 {lastImport.subscriptionsChecked}개 · 좋아요 영상 {lastImport.likedChecked}개를 살펴봤어요.
            </p>
          )}

          {interests.length ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-stone-600">
                비중이 높은 관심사로 테마 영상을 찾아 <b>관심사 영상 3개 + 일반 영상 2개</b>를 분석해요. 끈 관심사는 쓰지
                않아요.
              </p>
              <ul className="flex flex-col gap-2">
                {interests.map((i) => (
                  <InterestRow
                    key={i.label}
                    interest={i}
                    busy={toggle.isPending}
                    onToggle={() => toggle.mutate(i.label)}
                  />
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-stone-600">뚜렷한 관심사를 찾지 못했어요. 구독한 여행 채널과 일반 추천으로 찾아요.</p>
          )}

          <div className="flex flex-col gap-1 text-sm text-stone-600">
            <p>
              구독 여행 채널 <b className="text-ink">{data.travelChannelIds.length}개</b>
              {data.travelChannelIds.length ? "의 영상을 먼저 분석하고 순위에 가산해요." : "를 찾지 못했어요."}
            </p>
            {styles.length > 0 && (
              <p>
                좋아하는 스타일: {styles.map(([s, v]) => `${s} ${Math.round(v * 100)}%`).join(" · ")}
              </p>
            )}
          </div>

          {toggle.isError && <p role="alert" className="text-sm text-red-700">설정을 저장하지 못했어요.</p>}

          <div className="flex flex-wrap gap-2 border-t border-stone-100 pt-4">
            <button
              type="button"
              onClick={() => onConnect(true)}
              disabled={connecting}
              className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm text-stone-700 hover:border-stone-500 disabled:opacity-60"
            >
              {connecting ? "다시 분석하는 중…" : "다시 분석"}
            </button>
            <button
              type="button"
              onClick={() => disconnect.mutate()}
              disabled={disconnect.isPending}
              className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm text-stone-700 hover:border-red-400 hover:text-red-700 disabled:opacity-60"
            >
              연결 해제
            </button>
          </div>
        </>
      )}

      {(connectError != null || youtubeError) && !connecting && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {youtubeError ? youtubeErrorMessage(youtubeError) : importErrorMessage(connectError)}
        </p>
      )}
    </section>
  );
}
