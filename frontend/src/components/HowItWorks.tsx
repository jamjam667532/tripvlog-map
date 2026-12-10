// 첫 화면의 "이렇게 찾아요". 왼쪽은 3단계 설명, 오른쪽은 장소 하나(글리코 사인)가 지도에 오르기까지를
// 시연 데이터 그대로 따라가는 예시. 지어낸 내용 없이 실제 공개 영상·실제 관찰 문장(mock/osakaDemo.ts)만 쓴다.
import { formatChannelSample, formatVideoPosition, thumbnailUrl } from "../format";
import { DEMO_VIDEOS } from "../mock/osakaDemo";

// 시연 데이터의 글리코 사인 근거(채널마다 한 장면). 채널 C 영상에는 나오지 않는다.
const SEEN: Record<string, { startSec: number; text: string }> = {
  ec6YBcndc4w: { startSec: 177, text: "도톤보리 글리코상 앞에서 셀프 카메라를 찍는 장면" },
  "drcqsb-G7yI": { startSec: 713, text: "사람 없는 틈을 타 글리코상이랑 사진 찍기" },
  cxC8L8ua3z4: { startSec: 19, text: "Glico" },
  j310ARBk0G4: { startSec: 150, text: "글리코상을 잠시 만납니다." },
};

const STEPS = [
  { title: "브이로그 5편 고르기", body: "같은 채널은 한 편만. 서로 다른 채널의 한국어 여행 브이로그를 골라요." },
  { title: "영상 속 말·자막 기록", body: "AI는 들린 말과 화면 글자를 재생 위치와 함께 원문 그대로 적기만 해요." },
  { title: "여러 채널이 들른 곳만 지도에", body: "지점이 하나로 확인된 곳만 핀을 찍고, 몇 개 채널이 갔는지 함께 보여 줘요." },
];

function Ring({ visited, total }: { visited: number; total: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative flex h-10 w-10 shrink-0 items-center justify-center">
      <svg width="40" height="40" viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" strokeWidth="3.5" className="stroke-white/25" />
        <circle cx="20" cy="20" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${(c * visited) / total} ${c}`} className="stroke-white" />
      </svg>
      <span className="text-xs font-bold tabular-nums">
        {visited}/{total}
      </span>
    </span>
  );
}

export default function HowItWorks() {
  const videos = DEMO_VIDEOS.slice(0, 5);
  const visited = videos.filter((v) => SEEN[v.videoId]).length;

  return (
    <section aria-labelledby="how" className="grid w-full grid-cols-1 gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
      <div className="flex flex-col gap-8 lg:pt-4">
        <h2 id="how" className="text-[28px] leading-tight font-extrabold tracking-[-0.03em] text-ink">
          이렇게 찾아요
        </h2>
        {/* 실제로 차례대로 일어나는 처리라 번호를 붙인다 */}
        <ol className="flex flex-col gap-6">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink text-sm font-bold text-ink">{i + 1}</span>
              <span className="flex flex-col gap-1">
                <span className="text-[17px] font-bold text-ink">{s.title}</span>
                <span className="text-[15px] leading-relaxed text-stone-600">{s.body}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      {/* 예시 패널: 영상 5편 → 그중 4편에서 확인된 장면 → 지도 1위. 장식이 아니라 실제 결과 한 건 */}
      <figure className="flex flex-col gap-3 rounded-[32px] bg-paper p-3 sm:p-4">
        <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-2xl bg-white">
          {videos.map((v) => {
            const seen = SEEN[v.videoId];
            return (
              <li key={v.videoId} className={`flex items-center gap-3.5 px-3.5 py-3 ${seen ? "" : "opacity-50"}`}>
                <img src={thumbnailUrl(v.videoId)} alt="" loading="lazy" className="aspect-video w-[84px] shrink-0 rounded-lg bg-paper object-cover" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-xs font-semibold text-stone-600">{v.channelTitle}</span>
                  <span className="truncate text-[15px] text-ink">{seen ? `“${seen.text}”` : "이 영상에는 나오지 않았어요"}</span>
                </span>
                {seen && (
                  <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-ink tabular-nums">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                    {formatVideoPosition(seen.startSec).replace(/^영상 | 지점$/g, "")}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-3.5 rounded-2xl bg-ink px-4 py-3.5 text-white">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-ink">1</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-bold">글리코 사인 · 도톤보리</span>
            <span className="text-sm text-white/75">{formatChannelSample(visited, videos.length)} → 지도 1위</span>
          </span>
          <Ring visited={visited} total={videos.length} />
        </div>
        <figcaption className="px-1 text-xs text-stone-600">오사카 결과 중 한 곳. 문장은 영상에서 옮긴 원문이에요.</figcaption>
      </figure>
    </section>
  );
}
