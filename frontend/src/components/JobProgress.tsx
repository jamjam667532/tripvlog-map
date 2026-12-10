// 결과가 아직 없을 때 결과 패널 자리에 들어가는 진행 상황. 지도는 뒤에 그대로 깔려 있다.
import { thumbnailUrl, VIDEO_STATE_LABEL } from "../format";
import FilmBand from "./FilmBand";
import type { GetJobResponse, VideoProgress, VideoState } from "../types";

interface Props {
  job: GetJobResponse | undefined;
  timedOut: boolean;
}

const BADGE: Record<VideoState, string> = {
  PENDING: "border border-line bg-white text-stone-600",
  ANALYZING: "border border-ink bg-white text-ink",
  DONE: "bg-ink text-white",
  FAILED: "bg-accent-soft text-accent-strong",
  SKIPPED: "border border-line bg-white text-stone-600",
};

/** 영상 한 줄: 썸네일 + 제목·채널(없으면 "영상 N") + 상태. */
export function VideoRow({ video, index, paused }: { video: VideoProgress; index: number; paused: boolean }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <img src={thumbnailUrl(video.videoId)} alt="" loading="lazy" className="h-[63px] w-28 shrink-0 rounded-lg bg-paper object-cover" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-sm text-ink">{video.title ?? `영상 ${index + 1}`}</p>
        {video.channelTitle && <p className="truncate text-xs text-stone-600">{video.channelTitle}</p>}
        <FilmBand video={video} paused={paused} className="mt-0.5 h-3 w-full" />
      </div>
      <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[video.state]}`}>
        {video.state === "ANALYZING" && <span aria-hidden className="rec-dot h-1.5 w-1.5 rounded-full bg-accent" />}
        {VIDEO_STATE_LABEL[video.state]}
      </span>
    </li>
  );
}

export default function JobProgress({ job, timedOut }: Props) {
  const videos = job?.videos ?? [];
  const total = job?.progress.total ?? 0;
  const done = (job?.progress.analyzed ?? 0) + (job?.progress.failed ?? 0);
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-4 px-5 pb-5">
      <p className="rounded-2xl bg-paper px-4 py-3 text-sm leading-relaxed text-ink">
        처음 보는 도시는 영상을 새로 보느라 <b>몇 분</b> 걸릴 수 있어요. 장소가 확인되는 대로 지도에 바로 찍어 드려요.
      </p>

      <div className="flex flex-col gap-1.5">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="영상 분석 진행"
          className="h-1.5 overflow-hidden rounded-full bg-paper"
        >
          <div className="h-full rounded-full bg-ink transition-all duration-700" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-sm text-stone-700">
          {total ? `영상 ${total}편 중 ${done}편 완료` : "서로 다른 채널의 한국어 브이로그를 고르는 중"}
          {job?.progress.failed ? ` · 실패 ${job.progress.failed}편` : ""}
        </p>
      </div>

      {videos.length > 0 && (
        <ul className="flex flex-col divide-y divide-line">
          {videos.map((v, i) => (
            <VideoRow key={v.videoId} video={v} index={i} paused={timedOut} />
          ))}
        </ul>
      )}

      {timedOut && (
        <p role="status" className="rounded-2xl border border-line bg-white px-4 py-3 text-sm text-ink">
          분석이 예상보다 오래 걸리고 있어요(10분 초과). 잠시 후 다시 확인하거나 새로 검색해 주세요.
        </p>
      )}
      <p className="text-xs text-stone-600">새로고침해도 이 탭에서 이어서 볼 수 있어요.</p>
    </div>
  );
}
