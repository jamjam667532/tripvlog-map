#!/usr/bin/env bash
# 동선 추천 경로 (결정 0017). AWS CloudShell(서울)에서 실행한다.
#   먼저 api-public·api-jobs에 새 코드(CI lambda-<sha>의 backend.zip)를 평소 순서대로 올린다.
#   그다음 bash route_setup.sh
# 하는 일: 두 함수 제한 시간 30초 확인(API Gateway가 29초에 끊으므로 그보다 길게) → 경로 2개(게스트는 인증 없음, 로그인은 JWT).
# 여러 번 실행해도 된다(있는 경로는 건너뛴다). 비밀값은 넣지 않는다.

P=sgu-clicktotrip
export AWS_DEFAULT_REGION=ap-northeast-2
API_ID=${API_ID:-dp4nohrcak}  # 실제 API 이름은 sgu-clikctotrip-api(오타)
ACCOUNT=$(aws sts get-caller-identity --query Account --output text) || exit 1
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
integration_of() {
  local uri=arn:aws:lambda:ap-northeast-2:$ACCOUNT:function:$P-$1
  aws apigatewayv2 get-integrations --api-id "$API_ID" \
    --query "Items[?IntegrationUri=='$uri'].IntegrationId | [0]" --output text
}
PUBLIC=$(integration_of api-public); JOBS=$(integration_of api-jobs)
AUTH=$(aws apigatewayv2 get-authorizers --api-id "$API_ID" \
  --query "Items[?AuthorizerType=='JWT'].AuthorizerId | [0]" --output text)
for v in PUBLIC JOBS AUTH; do
  val=${!v}
  if [ -z "$val" ] || [ "$val" = None ]; then echo "  ✗ $v를 찾지 못했습니다" >&2; exit 1; fi
done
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
