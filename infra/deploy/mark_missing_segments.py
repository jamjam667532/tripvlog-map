"""저장된 관찰에 빠진 구간을 표시한다 (결정 0016). AWS CloudShell(서울)에서 실행한다.

    python3 mark_missing_segments.py            # 미리 보기(아무것도 바꾸지 않음)
    python3 mark_missing_segments.py --apply    # 백업한 뒤 표시

claim·observe 새 코드를 배포한 뒤에 쓴다. 단서는 지우거나 고치지 않는다.
구간에 단서가 하나라도 있으면 건너뛴다. 백업: observation.backup-0016.json(이미 있으면 그대로 둔다).
"""

from __future__ import annotations

import json
import subprocess
import sys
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
    apply = sys.argv[1:] == ["--apply"]
    if sys.argv[1:] and not apply:
        sys.exit(__doc__)
    marked = failed = 0
    for row in VIDEOS.split("\n"):
        if not row.strip():
            continue
        video, segs = row.split()
        base = f"s3://{BUCKET}/analysis/{video}/{PREFIX}/observation"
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
        if aws("s3", "cp", backup, "-") is None:
            aws("s3", "cp", "-", backup, "--content-type", "application/json", stdin=raw)
        if aws("s3", "cp", backup, "-") != raw:
            print("백업실패", video, "→ 바꾸지 않음")
            failed += 1
            continue
        new = json.dumps({**obs, "missing_segments": miss}, ensure_ascii=False)
        done = aws("s3", "cp", "-", f"{base}.json", "--content-type", "application/json", stdin=new)
        if done is None:
            print("쓰기실패", video)
            failed += 1
        else:
            print("표시함", video, miss)
            marked += 1
    print("완료" if apply else "미리 보기", marked, "/ 실패", failed)


if __name__ == "__main__":
    main()
