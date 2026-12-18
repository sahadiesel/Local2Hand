import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { bannerPlacement } from '@local2hand/shared';
import { bannerFrameToJpeg } from '../lib/bannerJpeg';

export type LoginBannerHandle = {
  /** JPEG of a newly framed upload. Null when the admin did not pick a new file. */
  framedJpeg: () => Promise<Blob | null>;
  removed: () => boolean;
};

type Draft = {
  image: HTMLImageElement;
  zoom: number;
  panX: number;
  panY: number;
};

export function LoginBannerField({
  imageUrl,
  disabled,
  handle,
}: {
  imageUrl: string;
  disabled: boolean;
  handle: Ref<LoginBannerHandle>;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const objectUrl = useRef<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removed, setRemoved] = useState(false);
  const [view, setView] = useState({ width: 640, height: 200 });
  const [error, setError] = useState('');
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const latest = useRef({ draft, removed, view });
  latest.current = { draft, removed, view };

  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return undefined;
    const measure = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (width > 0 && height > 0) setView({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [draft]);

  useImperativeHandle(handle, () => ({
    framedJpeg: async () => {
      const current = latest.current;
      if (!current.draft) return null;
      const placed = bannerPlacement(
        current.draft.image.naturalWidth,
        current.draft.image.naturalHeight,
        current.view.width,
        current.view.height,
        current.draft.zoom,
        current.draft.panX,
        current.draft.panY,
      );
      if (!placed) throw new Error('จัดรูปแบนเนอร์ไม่สำเร็จ');
      return bannerFrameToJpeg(current.draft.image, placed.source);
    },
    removed: () => latest.current.removed && !latest.current.draft,
  }), []);

  function chooseFile(file: File | undefined) {
    setError('');
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('เลือกไฟล์รูป');
      return;
    }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    const url = URL.createObjectURL(file);
    objectUrl.current = url;
    const image = new Image();
    image.onload = () => {
      setRemoved(false);
      setDraft({ image, zoom: 1, panX: 0, panY: 0 });
    };
    image.onerror = () => setError('เปิดรูปนี้ไม่ได้');
    image.src = url;
  }

  const placed = draft
    ? bannerPlacement(draft.image.naturalWidth, draft.image.naturalHeight, view.width, view.height, draft.zoom, draft.panX, draft.panY)
    : null;
  const showCurrent = !draft && !removed && imageUrl.startsWith('https://');

  return (
    <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
      <div>
        <h2 className="font-bold">แบนเนอร์หน้าแรก</h2>
        <p className="mt-1 text-sm text-stone-600">แสดงใต้ข้อความ “ซื้อขายของมือสองใกล้บ้านคุณ” อัปโหลดรูป แล้วย่อ ขยาย หรือเลื่อนจัดเฟรม เมื่อกดบันทึก ระบบบีบอัดเป็น JPEG ไม่เกิน 500 KB</p>
      </div>
      <div
        ref={frameRef}
        className="relative w-full overflow-hidden rounded-2xl bg-stone-100"
        style={{ aspectRatio: '16 / 5', touchAction: 'none' }}
        onPointerDown={(event) => {
          if (!draft) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, panX: draft.panX, panY: draft.panY };
        }}
        onPointerMove={(event) => {
          if (!draft || !drag.current) return;
          setDraft({
            ...draft,
            panX: drag.current.panX + (event.clientX - drag.current.x),
            panY: drag.current.panY + (event.clientY - drag.current.y),
          });
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        {placed && draft ? (
          <img
            alt="ตัวอย่างแบนเนอร์"
            src={draft.image.src}
            draggable={false}
            className="absolute max-w-none select-none"
            style={{
              width: placed.width,
              height: placed.height,
              left: placed.left,
              top: placed.top,
            }}
          />
        ) : null}
        {showCurrent ? <img alt="แบนเนอร์ที่ใช้อยู่" src={imageUrl} className="h-full w-full object-cover" /> : null}
        {!draft && !showCurrent ? <p className="flex h-full items-center justify-center text-sm text-stone-500">ยังไม่มีแบนเนอร์</p> : null}
        <span className="absolute left-2 top-2 rounded-md bg-stone-900/70 px-1.5 py-0.5 text-[10px] font-bold text-white">โฆษณา</span>
      </div>
      {draft ? (
        <label className="block text-sm font-semibold">
          ย่อ / ขยาย
          <input
            className="mt-1 w-full"
            type="range"
            min={1}
            max={4}
            step={0.01}
            value={draft.zoom}
            disabled={disabled}
            onChange={(event) => setDraft({ ...draft, zoom: Number(event.target.value) })}
          />
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <label className={`rounded-xl bg-stone-800 px-3 py-2 text-sm font-semibold text-white ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
          อัปโหลดรูป
          <input
            className="hidden"
            type="file"
            accept="image/*"
            disabled={disabled}
            onChange={(event) => {
              chooseFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          disabled={disabled || (!draft && !showCurrent)}
          className="rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold disabled:opacity-50"
          onClick={() => {
            setDraft(null);
            setRemoved(true);
            setError('');
          }}
        >
          เอาแบนเนอร์ออก
        </button>
      </div>
      {draft ? <p className="text-xs text-stone-500">ลากรูปเพื่อเลื่อนซ้ายขวาและขึ้นลง แล้วกดบันทึกค่าตั้งค่า</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
