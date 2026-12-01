// 결과가 아직 없을 때 결과 패널 자리에 들어가는 진행 상황. 지도는 뒤에 그대로 깔려 있다.
import { thumbnailUrl, VIDEO_STATE_LABEL } from "../format";
import type { GetJobResponse, VideoProgress, VideoState } from "../types";

interface Props {
  job: GetJobResponse | undefined;
  timedOut: boolean;
}

const BADGE: Record<VideoState, string> = {
  PENDING: "bg-stone-100 text-stone-700",
  ANALYZING: "bg-amber-100 text-amber-900",
  DONE: "bg-emerald-100 text-emerald-900",
  FAILED: "bg-red-100 text-red-800",
  SKIPPED: "bg-stone-100 text-stone-600",
};

/** 구간 진행 칸 (done/total). 구간은 동시에 분석되므로 위치 대신 끝난 칸 수만 보여 준다(가짜 API 제안 필드). */
export function SegmentCells({ segments }: { segments: NonNullable<VideoProgress["segments"]> }) {
  return (
    <div className="flex gap-1" role="img" aria-label={`구간 ${segments.total}개 중 ${segments.done}개 분석`}>
      {Array.from({ length: segments.total }, (_, i) => (
        <span
          key={i}
          className={`h-1 flex-1 rounded-full transition-colors duration-500 ${i < segments.done ? "bg-accent" : "bg-stone-200"}`}
        />
      ))}
    </div>
  );
}

/** 영상 한 줄: 썸네일 + 제목·채널(없으면 "영상 N") + 상태. */
export function VideoRow({ video, index }: { video: VideoProgress; index: number }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <img src={thumbnailUrl(video.videoId)} alt="" loading="lazy" className="h-[63px] w-28 shrink-0 rounded-lg bg-stone-200 object-cover" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="truncate text-sm text-stone-900">{video.title ?? `영상 ${index + 1}`}</p>
        {video.channelTitle && <p className="truncate text-xs text-stone-600">{video.channelTitle}</p>}
        {video.segments && <SegmentCells segments={video.segments} />}
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[video.state]}`}>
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
      <p className="rounded-xl bg-accent-soft px-3.5 py-2.5 text-sm leading-relaxed text-stone-800">
        처음 보는 도시는 영상을 새로 보느라 <b>몇 분</b> 걸릴 수 있어요. 장소가 확인되는 대로 지도에 바로 찍어 드려요.
      </p>

      <div className="flex flex-col gap-1.5">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="영상 분석 진행"
          className="h-2 overflow-hidden rounded-full bg-stone-100"
        >
          <div className="h-full rounded-full bg-accent transition-all duration-700" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-sm text-stone-700">
          {total ? `영상 ${total}편 중 ${done}편 완료` : "서로 다른 채널의 한국어 브이로그를 고르는 중"}
          {job?.progress.failed ? ` · 실패 ${job.progress.failed}편` : ""}
        </p>
      </div>

      {videos.length > 0 && (
        <ul className="flex flex-col divide-y divide-stone-100">
          {videos.map((v, i) => (
            <VideoRow key={v.videoId} video={v} index={i} />
          ))}
        </ul>
      )}

      {timedOut && (
        <p role="status" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          분석이 예상보다 오래 걸리고 있어요(10분 초과). 잠시 후 다시 확인하거나 새로 검색해 주세요.
        </p>
      )}
      <p className="text-xs text-stone-600">새로고침해도 이 탭에서 이어서 볼 수 있어요.</p>
    </div>
  );
}
