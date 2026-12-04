// Google 지도 JS를 한 번만 불러 지도(MapPanel)와 숙소 찾기(HotelPicker)가 같이 쓴다. 키가 없으면 그냥 자식만.
import { APIProvider } from "@vis.gl/react-google-maps";
import type { ReactNode } from "react";

export const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

export default function MapsProvider({ children }: { children: ReactNode }) {
  if (!MAPS_KEY) return <>{children}</>;
  return (
    <APIProvider apiKey={MAPS_KEY} language="ko" region="KR">
      {children}
    </APIProvider>
  );
}
