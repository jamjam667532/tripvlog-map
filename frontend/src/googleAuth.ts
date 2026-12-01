// [M8] Google 로그인(결정 0007-2, 0012). Google Identity Services(GIS)만 쓴다.
//
// - "Google로 시작하기": GIS 코드 클라이언트(popup) 한 창에서 프로필 + youtube.readonly를 함께 받는다.
//   일회용 코드를 서버(/public/auth/google)로 보내면 서버가 ID 토큰을 돌려주고, 필요하면 바로 유튜브를 분석한다.
// - 이후 API 요청마다 ID 토큰(JWT, 1시간)을 Authorization: Bearer로 붙이고 JWT Authorizer가 검사한다.
//   만료 전에는 GIS(One Tap, auto_select)로 조용히 새 ID 토큰을 받는다.
// - 브라우저에는 ID 토큰만 sessionStorage에 둔다(탭을 닫으면 사라짐). 액세스 토큰은 브라우저에 오지 않는다.
//
// VITE_GOOGLE_CLIENT_ID가 없으면: 시연 모드(가짜 API)에서는 가짜 로그인, 실제 API에서는 로그인 없음(게스트만).

export const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const SIGN_IN_SCOPES = `openid email profile ${YOUTUBE_SCOPE}`;
const GIS_SRC = "https://accounts.google.com/gsi/client";
const TOKEN_KEY = "tripvlog.idToken";
const EXPIRY_MARGIN_SEC = 60; // 만료 1분 전부터 만료로 본다

export interface SignedInUser {
  idToken: string;
  sub: string;
  name: string | null;
  picture: string | null;
  exp: number; // 초
}

export interface AuthClient {
  readonly mode: "google" | "mock";
  /** 조용한 재로그인 결과(ID 토큰)를 받을 함수를 등록한다. 한 번만 부른다. */
  init(onCredential: (idToken: string) => void): Promise<void>;
  /** 전에 로그인한 사용자를 조용히 다시 로그인시킨다(ID 토큰 갱신). 안 되면 아무 일 없음. */
  promptSilently(): void;
  /** Google 창 한 번: 프로필 + 유튜브 읽기 동의 → 일회용 코드(서버가 교환). 반드시 클릭에서 부른다.
   *  loginHint(로그인한 계정의 sub)가 있으면 그 계정으로 진행한다. 창을 닫으면 reject. */
  requestCode(loginHint?: string): Promise<string>;
  signOut(): void;
}

// ── ID 토큰 해석(표시용). 검증은 서버(JWT Authorizer)가 한다 ──

function base64UrlDecode(part: string): string {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeIdToken(idToken: string): SignedInUser | null {
  try {
    const payload: unknown = JSON.parse(base64UrlDecode(idToken.split(".")[1] ?? ""));
    if (typeof payload !== "object" || payload === null) return null;
    const p = payload as Record<string, unknown>;
    if (typeof p.sub !== "string" || typeof p.exp !== "number") return null;
    return {
      idToken,
      sub: p.sub,
      name: typeof p.name === "string" ? p.name : null,
      picture: typeof p.picture === "string" ? p.picture : null,
      exp: p.exp,
    };
  } catch {
    return null;
  }
}

export function isFresh(user: SignedInUser, nowMs = Date.now()): boolean {
  return user.exp - EXPIRY_MARGIN_SEC > nowMs / 1000;
}

// ── sessionStorage (막혀도 동작해야 한다) ──

export function loadSignedIn(nowMs = Date.now()): SignedInUser | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    const user = raw ? decodeIdToken(raw) : null;
    return user && isFresh(user, nowMs) ? user : null;
  } catch {
    return null;
  }
}

export function saveSignedIn(user: SignedInUser | null): void {
  try {
    if (user) sessionStorage.setItem(TOKEN_KEY, user.idToken);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // 무시
  }
}

// ── 실제 Google ──

interface GoogleIdApi {
  initialize(config: Record<string, unknown>): void;
  renderButton(el: HTMLElement, options: Record<string, unknown>): void;
  prompt(): void;
  disableAutoSelect(): void;
}

interface CodeResponse {
  code?: string;
  error?: string;
}

interface GoogleOAuthApi {
  initCodeClient(config: {
    client_id: string;
    scope: string;
    ux_mode: "popup";
    login_hint?: string;
    callback: (r: CodeResponse) => void;
    error_callback?: (e: { type?: string }) => void;
  }): { requestCode(): void };
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi; oauth2: GoogleOAuthApi } };
  }
}

let gisLoading: Promise<void> | null = null;

function loadGis(): Promise<void> {
  if (window.google?.accounts) return Promise.resolve();
  gisLoading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoading = null;
      reject(new Error("Google 로그인 스크립트를 불러오지 못했습니다"));
    };
    document.head.appendChild(script);
  });
  return gisLoading;
}

export function createGoogleAuth(clientId: string): AuthClient {
  const gis = () => window.google!.accounts;
  return {
    mode: "google",
    async init(onCredential) {
      await loadGis();
      gis().id.initialize({
        client_id: clientId,
        callback: (r: { credential?: string }) => r.credential && onCredential(r.credential),
        auto_select: true, // 전에 고른 계정이면 조용히 다시 로그인
        use_fedcm_for_prompt: true,
        cancel_on_tap_outside: true,
      });
    },
    promptSilently() {
      if (window.google?.accounts) gis().id.prompt();
    },
    async requestCode(loginHint) {
      // 스크립트는 init에서 미리 받아 둔다. 여기서 await하면 클릭과 창 사이가 끊겨 팝업이 막힐 수 있다
      if (!window.google?.accounts) throw new Error("gis_not_loaded");
      return new Promise<string>((resolve, reject) => {
        const client = gis().oauth2.initCodeClient({
          client_id: clientId,
          scope: SIGN_IN_SCOPES,
          ux_mode: "popup",
          login_hint: loginHint, // 로그인한 계정으로 바로 진행(계정 선택 창을 건너뜀)
          callback: (r) => (r.code ? resolve(r.code) : reject(new Error(r.error ?? "denied"))),
          error_callback: (e) => reject(new Error(e.type ?? "popup_closed")),
        });
        client.requestCode();
      });
    },
    signOut() {
      if (window.google?.accounts) gis().id.disableAutoSelect();
    },
  };
}

// ── 시연용 가짜 로그인 (VITE_GOOGLE_CLIENT_ID 없음 + 가짜 API) ──

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function fakeIdToken(nowMs = Date.now()): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "none", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({ sub: "demo-user", name: "시연 사용자", exp: Math.floor(nowMs / 1000) + 3600 }),
  );
  return `${header}.${payload}.demo`;
}

export function createMockAuth(): AuthClient {
  return {
    mode: "mock",
    async init() {},
    promptSilently() {},
    async requestCode() {
      return "demo-code";
    },
    signOut() {},
  };
}

export function createAuth(mode: "http" | "mock"): AuthClient | null {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
  if (clientId) return createGoogleAuth(clientId);
  return mode === "mock" ? createMockAuth() : null;
}
