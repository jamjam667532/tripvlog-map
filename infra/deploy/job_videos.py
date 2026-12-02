"""최근 작업이 고른 영상과 고른 이유를 보여 준다. AWS CloudShell(서울)에서 실행한다.

    python3 job_videos.py            # 가장 최근 작업
    python3 job_videos.py 타이베이   # 그 목적지의 가장 최근 작업

Jobs 테이블의 videoRefs(고른 영상, 관심사·점수)·spareVideos(예비)와
YouTube 캐시(제목·채널)를 합친다.
사용자 ID·토큰은 출력하지 않는다(로그인 여부만). boto3 없이 AWS CLI만 쓴다.
"""

from __future__ import annotations

import json
import subprocess
import sys
from typing import Any

P = "sgu-clicktotrip"
REGION = "ap-northeast-2"


def aws(*args: str) -> Any:
    out = subprocess.run(
        ["aws", *args, "--region", REGION, "--output", "json"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    return json.loads(out or "{}")


def plain(v: Any) -> Any:
    """DynamoDB JSON → 파이썬 값."""
    if isinstance(v, dict) and len(v) == 1:
        ((t, x),) = v.items()
        if t == "S":
            return x
        if t == "N":
            return float(x)
        if t == "BOOL":
            return x
        if t == "NULL":
            return None
        if t == "L":
            return [plain(i) for i in x]
        if t == "M":
            return {k: plain(i) for k, i in x.items()}
    return v


def latest_job(destination: str | None) -> dict[str, Any]:
    names = {"#r": "request", "#s": "status"}
    items: list[dict[str, Any]] = []
    start: Any = None
    while True:
        args = [
            "dynamodb",
            "scan",
            "--table-name",
            f"{P}-jobs",
            "--projection-expression",
            "jobId,createdAt,#r,#s,videoRefs,spareVideos,userId",
            "--expression-attribute-names",
            json.dumps(names),
        ]
        if start:
            args += ["--exclusive-start-key", json.dumps(start)]
        page = aws(*args)
        items += [{k: plain(v) for k, v in i.items()} for i in page.get("Items", [])]
        start = page.get("LastEvaluatedKey")
        if not start:
            break
    if destination:
        items = [i for i in items if (i.get("request") or {}).get("destination") == destination]
    if not items:
        sys.exit("작업이 없습니다.")
    return max(items, key=lambda i: i.get("createdAt", ""))


def video_meta(ids: list[str]) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for i in range(0, len(ids), 100):
        keys = [{"pk": {"S": f"VIDEO#{v}"}, "sk": {"S": "META"}} for v in ids[i : i + 100]]
        resp = aws(
            "dynamodb",
            "batch-get-item",
            "--request-items",
            json.dumps({f"{P}-youtube-cache": {"Keys": keys}}),
        )
        for raw in resp.get("Responses", {}).get(f"{P}-youtube-cache", []):
            item = {k: plain(v) for k, v in raw.items()}
            found[item["pk"].removeprefix("VIDEO#")] = item
    return found


def main() -> None:
    job = latest_job(sys.argv[1] if len(sys.argv) > 1 else None)
    req = job.get("request") or {}
    refs = job.get("videoRefs") or []
    spares = job.get("spareVideos") or []
    meta = video_meta([r["videoId"] for r in refs] + [s["videoId"] for s in spares])

    print(
        f"목적지 {req.get('destination')} | {'로그인' if job.get('userId') else '게스트'} | "
        f"스타일 {req.get('styles') or '-'} | 동행 {req.get('companion') or '-'} | "
        f"상태 {job.get('status')} | {job.get('createdAt', '')[:19]}"
    )
    print("\n고른 영상 (자리: 구독 채널 → 관심사 → 일반)")
    for n, r in enumerate(refs, 1):
        m = meta.get(r["videoId"], {})
        if r.get("theme") == "구독 채널":
            why = "구독 여행 채널 영상"
        elif r.get("theme"):
            why = f"관심사 '{r['theme']}' 유사도 {r.get('themeScore', 0):.2f}"
        else:
            why = "일반(검색 결과, 스타일·채널당 1개)"
        if r.get("replaces"):
            why += f" · 실패한 {r['replaces']} 대신"
        mins = int(m.get("durationSec", 0)) // 60
        print(f"{n}. [{r.get('state')}] {m.get('title', '(제목 캐시 없음)')[:50]}")
        print(
            f"   {m.get('channelTitle') or r.get('channelId')} · {mins}분 · "
            f"https://youtu.be/{r['videoId']}\n   이유: {why}"
        )
    if spares:
        print("\n예비 영상 (분석 실패 시 대체)")
        for s in spares:
            m = meta.get(s["videoId"], {})
            print(
                f"- {m.get('title', s['videoId'])[:50]} · {m.get('channelTitle') or s['channelId']}"
            )


if __name__ == "__main__":
    main()
