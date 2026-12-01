// [M8] 로그인 상태. ID 토큰은 1시간짜리라 만료 5분 전에 GIS로 조용히 다시 받는다(결정 0007-2).
// 다시 받지 못하면 만료 1분 전에 로그아웃 상태로 돌아가고, 로그인 버튼이 다시 보인다.
import { useCallback, useEffect, useState } from "react";

import { decodeIdToken, loadSignedIn, saveSignedIn, type AuthClient, type SignedInUser } from "./googleAuth";

const REFRESH_BEFORE_SEC = 300;
const EXPIRE_BEFORE_SEC = 60;
const RETURNING_KEY = "tripvlog.signedInBefore"; // 전에 로그인한 브라우저만 조용한 재로그인을 시도한다

function returning(): boolean {
  try {
    return localStorage.getItem(RETURNING_KEY) === "1";
  } catch {
    return false;
  }
}

function setReturning(on: boolean): void {
  try {
    if (on) localStorage.setItem(RETURNING_KEY, "1");
    else localStorage.removeItem(RETURNING_KEY);
  } catch {
    // 무시
  }
}

export interface Auth {
  user: SignedInUser | null;
  /** 서버(/public/auth/google)가 준 ID 토큰으로 로그인 상태가 된다. 형식이 깨졌으면 null. */
  accept(idToken: string): SignedInUser | null;
  signOut(): void;
  /** 서버가 401을 주면 부른다: 토큰을 버리고 조용한 재로그인을 시도한다. */
  expire(): void;
}

export function useAuth(client: AuthClient | null): Auth {
  const [user, setUser] = useState<SignedInUser | null>(() => (client ? loadSignedIn() : null));
  const accept = useCallback((token: string) => {
    const next = decodeIdToken(token);
    if (!next) return null;
    saveSignedIn(next);
    setReturning(true);
    setUser(next);
    return next;
  }, []);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    client
      .init((token) => void accept(token))
      .then(() => {
        if (alive && !loadSignedIn() && returning()) client.promptSilently();
      })
      .catch(() => {
        // 스크립트를 못 불러오면 게스트로만 쓴다
      });
    return () => {
      alive = false;
    };
  }, [client, accept]);

  useEffect(() => {
    if (!client || !user) return;
    const now = Date.now();
    const refresh = setTimeout(() => client.promptSilently(), Math.max(0, (user.exp - REFRESH_BEFORE_SEC) * 1000 - now));
    const expire = setTimeout(
      () => {
        saveSignedIn(null);
        setUser((cur) => (cur === user ? null : cur));
      },
      Math.max(0, (user.exp - EXPIRE_BEFORE_SEC) * 1000 - now),
    );
    return () => {
      clearTimeout(refresh);
      clearTimeout(expire);
    };
  }, [client, user]);

  const signOut = useCallback(() => {
    client?.signOut();
    saveSignedIn(null);
    setReturning(false);
    setUser(null);
  }, [client]);

  const expire = useCallback(() => {
    saveSignedIn(null);
    setUser(null);
    client?.promptSilently();
  }, [client]);

  return { user, accept, signOut, expire };
}
