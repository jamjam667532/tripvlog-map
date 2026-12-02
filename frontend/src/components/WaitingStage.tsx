// 장소가 나오기 전 지도 자리: 고른 영상들의 색감이 편집기 타임라인처럼 흐른다.
// 장면을 그대로 크게 보이면 출연자 얼굴이 부담스러워, 장면의 얇은 가로줄을 세로로 늘린 색 띠만 쓴다.
// 움직임은 영상 상태만 따른다. 분석 중인 줄만 흐르고, 끝난 줄은 컬러로 멈춘다(진행률·재생 위치를 꾸며내지 않는다).
// 진행 안내는 옆 패널(JobProgress)이 읽어 주므로 여기는 장식으로 숨긴다.
import { frameUrls, VIDEO_STATE_LABEL } from "../format";
import type { VideoProgress, VideoState } from "../types";

interface Props {
  videos: VideoProgress[];
  /** 멈춤: 시간 초과 등 더 기다려도 화면이 움직이면 안 될 때 */
  paused: boolean;
}

const COPIES = 4; // 한 벌(-25%)만 움직여 이어 붙인다. 넓은 화면도 채울 만큼
const EMPTY_ROWS = [0, 1, 2, 3, 4];
const EMPTY_FRAMES = [0, 1, 2, 3];

// 흑백 막이 덮는 범위: 대기 = 전체, 분석 중 = 재생선 오른쪽, 완료 = 없음
const VEIL: Record<VideoState, string> = {
  PENDING: "left-0",
  ANALYZING: "left-1/2",
  DONE: "left-full",
  FAILED: "left-0",
  SKIPPED: "left-0",
};

function Strip({ frames, moving, row }: { frames: (string | null)[]; moving: boolean; row: number }) {
  return (
    <div
      className="film-strip flex h-full w-max"
      style={{ animationPlayState: moving ? "running" : "paused", animationDuration: `${26 + row * 3}s`, animationDelay: `${-row * 5}s` }}
    >
      {Array.from({ length: COPIES }, (_, c) =>
        frames.map((src, i) => (
          <span
            key={`${c}-${i}`}
            className={`relative block aspect-video h-full overflow-hidden ${src ? "" : "border-r-4 border-map bg-stone-300/50"}`}
          >
            {src && (
              // 장면(320×180)에서 높이 3짜리 가로줄만 칸에 꽉 차게 늘린다 → 형체 없이 색만 남는다
              <svg className="absolute inset-0 h-full w-full saturate-125" viewBox="0 116 320 3" preserveAspectRatio="none">
                <image href={src} width="320" height="180" preserveAspectRatio="xMidYMid slice" />
              </svg>
            )}
          </span>
        )),
      )}
    </div>
  );
}

export default function WaitingStage({ videos, paused }: Props) {
  const picking = videos.length === 0;
  const scanning = !paused && (picking || videos.some((v) => v.state === "ANALYZING"));

  return (
    <div aria-hidden="true" className="relative flex h-full flex-col justify-center gap-1.5 overflow-hidden bg-map py-3 lg:gap-2.5 lg:py-4">
      {picking
        ? EMPTY_ROWS.map((r) => (
            <div key={r} className="max-h-40 min-h-0 flex-1 overflow-hidden">
              <Strip frames={EMPTY_FRAMES.map(() => null)} moving={!paused} row={r} />
            </div>
          ))
        : videos.map((v, r) => (
            <div
              key={v.videoId}
              data-state={v.state}
              className={`film-row-in relative max-h-40 min-h-0 flex-1 overflow-hidden rounded-sm transition-opacity duration-700 ${
                v.state === "FAILED" || v.state === "SKIPPED" ? "opacity-30" : ""
              }`}
              style={{ animationDelay: `${r * 90}ms` }}
            >
              <Strip frames={frameUrls(v.videoId)} moving={!paused && v.state === "ANALYZING"} row={r} />
              <span className={`absolute inset-y-0 right-0 bg-map/35 backdrop-grayscale transition-[left] duration-1000 ease-out ${VEIL[v.state]}`} />
              <span className="absolute bottom-1.5 left-2 flex max-w-[calc(50%-1.5rem)] items-center gap-2 rounded bg-ink px-2 py-1 text-xs text-white">
                <span className="shrink-0 font-bold">{VIDEO_STATE_LABEL[v.state]}</span>
                <span className="truncate">{v.channelTitle ?? v.title ?? `영상 ${r + 1}`}</span>
              </span>
            </div>
          ))}

      {scanning && !picking && <span className="film-playhead absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent" />}
    </div>
  );
}
