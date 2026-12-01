#!/usr/bin/env bash
# 결정 0012: "Google로 시작하기" 한 번에 로그인 + 유튜브 분석. AWS CloudShell(서울)에서 실행한다.
#   1) CloudShell에 새 backend.zip과 이 파일을 올린다(올리기 전에 rm -f backend.zip m8_signin.sh)
#   2) bash m8_signin.sh
#      → Client secret을 물으면 붙여 넣는다(화면에 보이지 않는다). 이미 넣었으면 그냥 Enter.
# 하는 일: keys.json에 google_client_secret 추가 → api-me 새 코드 + GOOGLE_CLIENT_ID →
#          공개 경로 POST /public/auth/google(JWT 없음) → 확인.
# 여러 번 실행해도 된다.

P=sgu-clicktotrip
export AWS_DEFAULT_REGION=ap-northeast-2
API_ID=${API_ID:-dp4nohrcak}
ZIP=${ZIP:-backend.zip}
CLIENT_ID=${CLIENT_ID:-1093196926075-918nuiptie53fgdookiqhmn9q1vps879.apps.googleusercontent.com}
FN=$P-api-me
ROUTE="POST /public/auth/google"

[ -f "$ZIP" ] || { echo "$ZIP이 없습니다." >&2; exit 1; }
ACCOUNT=$(aws sts get-caller-identity --query Account --output text) || exit 1

echo "── 1. keys.json에 Client secret"
read -rsp "  Client secret (이미 넣었으면 Enter): " SECRET; echo
if [ -n "$SECRET" ]; then
  umask 077
  aws s3 cp --only-show-errors "s3://$P-config/keys.json" /tmp/keys.json || exit 1
  SECRET="$SECRET" python3 - <<'PY' || { rm -f /tmp/keys.json; exit 1; }
import json, os
p = "/tmp/keys.json"
keys = json.load(open(p))
keys["google_client_secret"] = os.environ["SECRET"].strip()
json.dump(keys, open(p, "w"))
print("  키 이름:", ", ".join(keys))  # 값은 출력하지 않는다
PY
  aws s3 cp --only-show-errors /tmp/keys.json "s3://$P-config/keys.json" && echo "  ✓ 올림"
  rm -f /tmp/keys.json
  unset SECRET
else
  echo "  · 건너뜀"
fi

echo "── 2. api-me 새 코드 + GOOGLE_CLIENT_ID"
aws lambda update-function-code --function-name "$FN" --zip-file "fileb://$ZIP" --query CodeSize --output text >/dev/null &&
  aws lambda wait function-updated-v2 --function-name "$FN" || { echo "  ✗ 코드"; exit 1; }
ENV=$(aws lambda get-function-configuration --function-name "$FN" --query Environment --output json |
  python3 -c "import json,sys;e=json.load(sys.stdin) or {};v=e.setdefault('Variables',{});v['GOOGLE_CLIENT_ID']=sys.argv[1];print(json.dumps({'Variables':v}))" "$CLIENT_ID")
aws lambda update-function-configuration --function-name "$FN" --environment "$ENV" --query LastUpdateStatus --output text >/dev/null &&
  aws lambda wait function-updated-v2 --function-name "$FN" && echo "  ✓ $FN" || { echo "  ✗ 환경 변수"; exit 1; }

echo "── 3. 공개 경로 $ROUTE"
URI=arn:aws:lambda:ap-northeast-2:$ACCOUNT:function:$FN
INTEG=$(aws apigatewayv2 get-integrations --api-id "$API_ID" --query "Items[?IntegrationUri=='$URI'].IntegrationId | [0]" --output text)
[ -n "$INTEG" ] && [ "$INTEG" != None ] || { echo "  ✗ api-me 통합이 없습니다(m8_setup.sh 먼저)"; exit 1; }
if aws apigatewayv2 get-routes --api-id "$API_ID" --query 'Items[].RouteKey' --output text | tr '\t' '\n' | grep -qx "$ROUTE"; then
  echo "  · 이미 있음"
else
  aws apigatewayv2 create-route --api-id "$API_ID" --route-key "$ROUTE" --target "integrations/$INTEG" \
    --authorization-type NONE --query RouteKey --output text >/dev/null && echo "  ✓ 만듦(JWT 없음)" || { echo "  ✗ 경로"; exit 1; }
fi

echo "── 확인"
API=https://$API_ID.execute-api.ap-northeast-2.amazonaws.com
sleep 3
printf '  가짜 코드로 로그인 → '
curl -s -o /tmp/auth.out -w '%{http_code}' -X POST "$API/public/auth/google" -H 'content-type: application/json' -d '{"code":"fake"}'
echo " $(python3 -c "import json;print(json.load(open('/tmp/auth.out'))['error']['code'])" 2>/dev/null)"
echo "  (401 INVALID_CODE면 정상: Google까지 갔다가 가짜 코드라 거절됨. 501이면 secret 없음)"
rm -f /tmp/auth.out
