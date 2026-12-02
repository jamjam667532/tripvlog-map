// 영상 한 편의 진행을 나타내는 작은 색 띠. 장면의 얇은 가로줄을 세로로 늘려 색만 남긴다(얼굴·형체 없음).
// 상태만 따른다: 분석 중 = 흐르며 선 왼쪽만 컬러, 완료 = 컬러로 멈춤, 그 밖 = 흑백. 재생 위치나 진행률이 아니다.
import { frameUrls } from "../format";
import type { VideoProgress } from "../types";

const COPIES = [0, 1, 2, 3]; // 한 벌(-25%)만 움직여 이어 붙인다

export default function FilmBand({ video, paused = false, className }: { video: VideoProgress; paused?: boolean; className: string }) {
  const scanning = video.state === "ANALYZING";
  const veil = video.state === "DONE" ? "left-full" : scanning ? "left-1/2" : "left-0";
  const frames = frameUrls(video.videoId);
  return (
    <span aria-hidden="true" className={`relative block overflow-hidden rounded-sm bg-stone-200 ${className}`}>
      <span
        className="film-strip flex h-full w-[400%]"
        style={{ animationPlayState: scanning && !paused ? "running" : "paused" }}
      >
        {COPIES.map((c) =>
          frames.map((src, i) => (
            <svg key={`${c}-${i}`} className="h-full min-w-0 flex-1 saturate-125" viewBox="0 116 320 3" preserveAspectRatio="none">
              <image href={src} width="320" height="180" preserveAspectRatio="xMidYMid slice" />
            </svg>
          )),
        )}
      </span>
      <span className={`absolute inset-y-0 right-0 bg-white/40 backdrop-grayscale transition-[left] duration-1000 ease-out ${veil}`} />
      {scanning && <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent" />}
    </span>
  );
}
