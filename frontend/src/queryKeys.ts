// TanStack Query 키. 로그인 응답을 받은 App과 취향 패널이 같은 캐시를 본다.
export const meKey = (sub: string) => ["me", sub];
/** 로그인 때 방금 분석한 결과(근거 제목 포함). 서버는 제목을 저장하지 않아 이때만 있다. */
export const importKey = (sub: string) => ["youtubeImport", sub];
