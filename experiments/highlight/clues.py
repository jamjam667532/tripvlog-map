"""카드 한 줄 평 시험(결정 0015): 실제 Gemini 관찰 → Bedrock 해석 → 서비스 코드로 한 줄 평.

cd backend && PYTHONPATH=. uv run python ../experiments/highlight/clues.py <.env> <obs.json>...
키는 출력하지 않는다.
"""

import json
import sys
import time
from pathlib import Path

from shared.clients.bedrock import ChunkedInterpreter, GatewayChat, GatewayChatInterpreter
from shared.clients.highlight import GatewayHighlighter
from shared.rules.highlight import accept_highlights, highlight_tasks
from shared.schemas.interpretation import link_to_observation
from shared.schemas.observation import ObservationResult

env = dict(
    x.split("=", 1)
    for x in Path(sys.argv[1]).read_text().splitlines()
    if "=" in x and not x.startswith("#")
)
kw = {
    "api_key": env["LLM_API_KEY"].strip().strip("'\""),
    "base_url": env["LLM_BASE_URL"].strip().strip("'\""),
}
interp = ChunkedInterpreter(GatewayChatInterpreter("bedrock-haiku", **kw))
highlighter = GatewayHighlighter(GatewayChat("bedrock-haiku", **kw))
total = made = exact = 0
for path in sys.argv[2:]:
    raw = json.loads(Path(path).read_text())
    obs = ObservationResult.model_validate(raw.get("result", raw))
    tasks = highlight_tasks(link_to_observation(interp.interpret(obs, "exp").result, obs), obs)
    t0 = time.time()
    proposals = highlighter.propose(tasks) if tasks else []
    items = {h.evidence_start_sec: h for h in accept_highlights(tasks, proposals)}
    print(f"== {Path(path).name}: 대상 {len(tasks)}, {time.time() - t0:.1f}초")
    by_id = {p.id: p for p in proposals}
    for t in tasks:
        total += 1
        h, p = items.get(t.evidence_start_sec), by_id.get(t.id)
        made += h is not None
        exact += bool(h and p and h.text == " ".join((p.text or "").split()))
        print(f"- {t.name}: {h.text if h else '(없음)'}")
        if p and p.text and (not h or h.text != p.text):
            print(f"    AI 제안: {p.text}")
print(f"합계 {total}: 한 줄 평 {made}(AI 정리본 {exact}, 원문 {made - exact}), 없음 {total - made}")
