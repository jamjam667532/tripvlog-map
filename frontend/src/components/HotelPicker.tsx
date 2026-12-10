// 숙소 고르기(결정 0017). Maps JS Places 자동완성(화면 키)으로 장소 ID와 좌표를 받는다.
// 숙소는 이 화면의 메모리에만 둔다: 저장·로그하지 않는다. 좌표는 지도 핀에만 쓴다(서버는 장소 ID만 받는다).
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import { useEffect, useId, useRef, useState } from "react";

import { DEMO_HOTELS } from "../mock/mockRoute";
import type { Hotel } from "../route";
import { MAPS_KEY } from "./MapsProvider";

interface Props {
  label: string;
  hotel: Hotel | null;
  onChange: (hotel: Hotel | null) => void;
  /** 결과 장소 근처를 먼저 보여 준다 */
  near: google.maps.LatLngLiteral | null;
  demo: boolean;
}

interface Suggestion {
  key: string;
  main: string;
  secondary: string;
  prediction: google.maps.places.PlacePrediction;
}

const DEBOUNCE_MS = 250;
const NEAR_RADIUS_M = 30_000;

function Search({ label, onChange, near }: Omit<Props, "hotel" | "demo">) {
  const places = useMapsLibrary("places");
  const [text, setText] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [failed, setFailed] = useState(false);
  const token = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const listId = useId();

  useEffect(() => {
    const input = text.trim();
    if (!places || input.length < 2) return;
    let stale = false;
    const t = setTimeout(async () => {
      token.current ??= new places.AutocompleteSessionToken();
      try {
        const { suggestions } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input,
          sessionToken: token.current,
          language: "ko",
          ...(near ? { locationBias: { center: near, radius: NEAR_RADIUS_M } } : {}),
        });
        if (stale) return;
        setFailed(false);
        setItems(
          suggestions
            .map((s) => s.placePrediction)
            .filter((p): p is google.maps.places.PlacePrediction => !!p)
            .slice(0, 5)
            .map((p) => ({ key: p.placeId, main: p.mainText?.text ?? p.text.text, secondary: p.secondaryText?.text ?? "", prediction: p })),
        );
      } catch {
        if (!stale) setFailed(true);
      }
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [places, text, near]);

  const pick = async (s: Suggestion) => {
    const place = s.prediction.toPlace();
    try {
      await place.fetchFields({ fields: ["location", "displayName"] });
    } catch {
      setFailed(true);
      return;
    }
    token.current = null; // 고르면 자동완성 세션이 끝난다(요금 단위)
    const at = place.location;
    if (!at) return setFailed(true);
    onChange({ placeId: place.id, name: place.displayName ?? s.main, lat: at.lat(), lng: at.lng() });
    setText("");
    setItems([]);
  };

  const open = text.trim().length >= 2 && items.length > 0;
  return (
    <div className="relative">
      <input
        type="search"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && open) {
            e.preventDefault();
            void pick(items[0]);
          }
        }}
        placeholder="숙소 이름이나 주소"
        className="min-h-11 w-full rounded-full border border-line bg-white px-4 text-sm focus:border-ink focus:outline-none"
      />
      {open && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-2xl border border-line bg-white shadow-float">
          {items.map((s) => (
            <li key={s.key} role="option" aria-selected={false}>
              <button type="button" onClick={() => void pick(s)} className="flex w-full flex-col px-3 py-2 text-left hover:bg-paper">
                <span className="text-sm font-semibold text-ink">{s.main}</span>
                {s.secondary && <span className="text-xs text-stone-600">{s.secondary}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="mt-1 text-xs text-accent-strong">숙소를 찾지 못했어요. 다른 이름으로 찾아 보세요.</p>}
    </div>
  );
}

export default function HotelPicker({ label, hotel, onChange, near, demo }: Props) {
  if (hotel) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-2 rounded-full border border-ink bg-white px-4">
        <span className="flex items-center gap-2 text-sm font-semibold text-ink">
          <HouseIcon />
          {hotel.name}
        </span>
        <button type="button" onClick={() => onChange(null)} aria-label={`${label} 바꾸기`} className="min-h-9 px-1 text-xs text-stone-600 underline">
          바꾸기
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {MAPS_KEY ? (
        <Search label={label} onChange={onChange} near={near} />
      ) : (
        !demo && <p className="text-sm text-stone-700">지도 키가 없어 숙소를 찾을 수 없어요.</p>
      )}
      {demo && (
        <div className="flex flex-wrap gap-1.5">
          {DEMO_HOTELS.map((h) => (
            <button key={h.placeId} type="button" onClick={() => onChange(h)} className="min-h-9 rounded-full border border-dashed border-stone-400 px-3 text-xs text-stone-700 hover:border-ink">
              {h.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function HouseIcon({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 3 2 11h3v9h5v-6h4v6h5v-9h3z" />
    </svg>
  );
}
