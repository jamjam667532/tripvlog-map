#!/usr/bin/env bash
# 동선 추천 경로 (결정 0017). AWS CloudShell(서울)에서 실행한다.
#   먼저 api-public·api-jobs에 새 코드(CI lambda-<sha>의 backend.zip)를 평소 순서대로 올린다.
#   그다음 bash route_setup.sh
# 하는 일: 두 함수 제한 시간 30초 확인(통합 제한 29~30초. 동선 계산은 20초 마감이라 그 전에 끝난다) → 경로 2개(게스트는 인증 없음, 로그인은 JWT).
# 여러 번 실행해도 된다(있는 경로는 건너뛴다). 비밀값은 넣지 않는다.

P=sgu-clicktotrip
export AWS_DEFAULT_REGION=ap-northeast-2
API_ID=${API_ID:-dp4nohrcak}  # 실제 API 이름은 sgu-clikctotrip-api(오타)
fail=0

echo "── 1. 제한 시간(동선 계산 마감 20초, API Gateway 통합 제한 29초)"
for f in api-public api-jobs; do
  fn=$P-$f
  t=$(aws lambda get-function-configuration --function-name "$fn" --query Timeout --output text) || { fail=$((fail+1)); continue; }
  if [ "$t" -ge 30 ]; then
    echo "  · $fn: ${t}초"
  elif aws lambda update-function-configuration --function-name "$fn" --timeout 30 --query Timeout --output text >/dev/null &&
       aws lambda wait function-updated-v2 --function-name "$fn"; then
    echo "  ✓ $fn: ${t}초 → 30초"
  else
    echo "  ✗ $fn"; fail=$((fail+1))
  fi
done

echo "── 2. 경로"
# 통합·authorizer가 여러 개라(2026-12-04 확인) 아무거나 고르지 않고, 지금 쓰는 경로에서 그대로 읽는다.
#   게스트: POST /public/jobs 의 통합 / 로그인: GET /jobs/{jobId} 의 통합과 authorizer
route_field() {  # route_field "<RouteKey>" <Target|AuthorizerId>
  aws apigatewayv2 get-routes --api-id "$API_ID" \
    --query "Items[?RouteKey=='$1'].$2 | [0]" --output text
}
PUBLIC=$(route_field "POST /public/jobs" Target); PUBLIC=${PUBLIC#integrations/}
JOBS=$(route_field "GET /jobs/{jobId}" Target); JOBS=${JOBS#integrations/}
AUTH=$(route_field "GET /jobs/{jobId}" AuthorizerId)
for v in PUBLIC JOBS AUTH; do
  val=${!v}
  if [ -z "$val" ] || [ "$val" = None ]; then echo "  ✗ $v를 찾지 못했습니다" >&2; exit 1; fi
done
echo "  · 게스트 통합 $PUBLIC, 로그인 통합 $JOBS, authorizer $AUTH (기존 경로와 같은 것)"
EXISTING=$(aws apigatewayv2 get-routes --api-id "$API_ID" --query 'Items[].RouteKey' --output json)
has_route() { python3 -c "import json,sys;sys.exit(0 if sys.argv[2] in json.loads(sys.argv[1]) else 1)" "$EXISTING" "$1"; }

key="POST /public/jobs/{jobId}/route"
if has_route "$key"; then echo "  · $key: 이미 있음"
elif aws apigatewayv2 create-route --api-id "$API_ID" --route-key "$key" --target "integrations/$PUBLIC" \
     --query RouteKey --output text >/dev/null; then echo "  ✓ $key"
else echo "  ✗ $key"; fail=$((fail+1)); fi

key="POST /jobs/{jobId}/route"
if has_route "$key"; then echo "  · $key: 이미 있음"
elif aws apigatewayv2 create-route --api-id "$API_ID" --route-key "$key" --target "integrations/$JOBS" \
     --authorization-type JWT --authorizer-id "$AUTH" --query RouteKey --output text >/dev/null; then echo "  ✓ $key"
else echo "  ✗ $key"; fail=$((fail+1)); fi

echo "── 확인"
API=https://$API_ID.execute-api.ap-northeast-2.amazonaws.com
printf '  게스트(토큰 틀림) → '; curl -s -o /dev/null -w '%{http_code} (404면 정상)\n' -X POST \
  "$API/public/jobs/00000000-0000-4000-8000-000000000000/route" -H 'x-guest-access-token: t' -d '{}'
printf '  로그인(토큰 없음) → '; curl -s -o /dev/null -w '%{http_code} (401이면 정상)\n' -X POST \
  "$API/jobs/00000000-0000-4000-8000-000000000000/route" -d '{}'
echo "완료: 실패 $fail"
