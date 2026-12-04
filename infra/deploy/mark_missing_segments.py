"""저장된 관찰에 빠진 구간을 표시한다 (결정 0016). AWS CloudShell(서울)에서 실행한다.

    python3 mark_missing_segments.py            # 미리 보기(아무것도 바꾸지 않음)
    python3 mark_missing_segments.py --apply --only <videoId>   # 한 편만(첫 시험)
    python3 mark_missing_segments.py --apply    # 백업한 뒤 모두 표시

claim·observe 새 코드를 배포한 뒤에 쓴다. 단서는 지우거나 고치지 않는다.
구간에 단서가 하나라도 있으면 건너뛴다. 백업: observation.backup-0016.json.
있는 백업은 덮어쓰지 않고, 백업이 원문과 같을 때만 원본을 바꾼다.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from typing import Any

BUCKET = "sgu-clicktotrip-data"
PREFIX = "v4-seg190"
VIDEOS = """
jo6JAlADDHY 1002-1169
lE3q63SCSiU 170-340
yHieEtPI45o 925-1110
CC7wauCIJEM 0-187,1309-1496
gOHX-JI-qsw 179-358,358-537,716-895,895-1074
VxQOdxHCNhs 724-905
Qwdg_iaIxM4 171-342,855-1026
3Uj_NEo6CYA 324-486
GxbnBwYsWJI 522-696
lPYSbwAd6qg 895-1074,1611-1788
9GbmQbG7Sho 1062-1234
txtz8E-ihv8 0-160
hXmHtOz8ups 875-1050
B462UvU8tnw 155-310,310-465,465-619
ub70CNCqnqc 875-1050
U31CIfA1R5E 161-322,322-483
Ezw8kCbT9Ew 184-368,368-552
7TiilRbQ--s 155-310,465-620
oLar6uh3XIQ 177-354,1416-1593,1593-1767
rekePXp0Jhg 519-692
6AdJDmlBfUk 531-708
8D0CmfMErOM 567-756
uKI62TeD8OU 692-865
"""


def aws(*args: str, stdin: str | None = None) -> str | None:
    r = subprocess.run(["aws", *args], input=stdin, capture_output=True, text=True, check=False)
    return r.stdout if r.returncode == 0 else None


def gaps(obs: dict[str, Any], wanted: list[list[int]]) -> list[list[int]]:
    starts = [c["start_sec"] for c in obs["clues"]]
    return [[a, b] for a, b in wanted if not any(a <= s < b for s in starts)]


def main() -> None:
    args = sys.argv[1:]
    apply = "--apply" in args
    if apply:
        args.remove("--apply")
    only = args[1] if len(args) == 2 and args[0] == "--only" else None
    if args and only is None:
        sys.exit(__doc__)
    ids = [row.split()[0] for row in VIDEOS.split("\n") if row.strip()]
    if only is not None and only not in ids:  # 빈 값·구간 문자열도 여기서 거절한다
        sys.exit(f"목록에 없는 영상입니다: {only!r}")
    marked = failed = 0
    for row in VIDEOS.split("\n"):
        if not row.strip():
            continue
        video, segs = row.split()
        if only is not None and video != only:
            continue
        base = f"s3://{BUCKET}/analysis/{video}/{PREFIX}/observation"
        # ETag를 본문보다 먼저 받는다: 그사이 바뀌면 ETag가 옛 것이라 쓰기가 거절된다
        head = aws(
            *("s3api", "head-object", "--bucket", BUCKET, "--output", "json"),
            *("--key", f"analysis/{video}/{PREFIX}/observation.json"),
        )
        etag = json.loads(head)["ETag"] if head else None
        raw = aws("s3", "cp", f"{base}.json", "-")
        if raw is None:
            print("읽기실패", video)
            failed += 1
            continue
        obs = json.loads(raw)
        if obs.get("missing_segments") or obs.get("fill_attempts"):
            print("이미표시", video, obs.get("missing_segments"))
            continue
        miss = gaps(obs, [[int(x) for x in s.split("-")] for s in segs.split(",")])
        if not miss:
            print("건너뜀", video, "구간에 단서가 있음")
            continue
        if not apply:
            print("표시예정", video, miss)
            marked += 1
            continue
        backup = f"{base}.backup-0016.json"
        # 없을 때만 쓴다(있으면 거절됨). 쓰기 결과와 상관없이 아래에서 내용을 확인한다
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="") as f:
            f.write(raw)
            f.flush()
            key = backup.removeprefix(f"s3://{BUCKET}/")
            aws(
                *("s3api", "put-object", "--bucket", BUCKET, "--key", key),
                *("--body", f.name, "--content-type", "application/json"),
                *("--if-none-match", "*"),
            )
        if aws("s3", "cp", backup, "-") != raw:
            print("백업실패", video, "→ 바꾸지 않음")
            failed += 1
            continue
        if etag is None:
            print("읽기실패", video, "ETag 없음 → 바꾸지 않음")
            failed += 1
            continue
        new = json.dumps({**obs, "missing_segments": miss}, ensure_ascii=False)
        # 읽은 뒤 다른 곳(observe)이 바꿨으면 쓰지 않는다
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="") as f:
            f.write(new)
            f.flush()
            done = aws(
                *("s3api", "put-object", "--bucket", BUCKET, "--body", f.name),
                *("--key", f"analysis/{video}/{PREFIX}/observation.json"),
                *("--content-type", "application/json", "--if-match", etag),
            )
        if done is None:
            print("쓰기실패", video)
            failed += 1
        else:
            print("표시함", video, miss)
            marked += 1
    print("완료" if apply else "미리 보기", marked, "/ 실패", failed)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
