import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { pdfTask } from '../pdf-write/client';
import { baseName } from '../platform';
import { run, saveResult, SourcePicker, Thumbnail, useDispose, type Source } from './shared';

const WIDTH = 600;
const HEIGHT = 200;
const INK = '#10245c';

/** Crops to the inked area, so placement matches what is visible. */
function trim(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return null;
  const out = document.createElement('canvas');
  out.width = right - left + 1;
  out.height = bottom - top + 1;
  out.getContext('2d')!.drawImage(canvas, -left, -top);
  return { url: out.toDataURL('image/png'), aspect: out.width / out.height };
}

type Signature = NonNullable<ReturnType<typeof trim>>;

function SignaturePad({ onChange }: { onChange: (s: Signature | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const mode = useSignal<'draw' | 'type'>('draw');
  const name = useSignal('');
  const context = () => ref.current!.getContext('2d', { willReadFrequently: true })!;

  const clear = () => {
    context().clearRect(0, 0, WIDTH, HEIGHT);
    onChange(null);
  };

  const type = (value: string) => {
    name.value = value;
    const c = context();
    c.clearRect(0, 0, WIDTH, HEIGHT);
    c.font = "italic 72px 'Segoe Script', 'Brush Script MT', 'URW Chancery L', cursive";
    c.fillStyle = INK;
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.fillText(value, WIDTH / 2, HEIGHT / 2, WIDTH - 20);
    onChange(trim(ref.current!));
  };

  const draw = (e: PointerEvent) => {
    if (mode.value !== 'draw' || e.button !== 0) return;
    const canvas = ref.current!;
    canvas.setPointerCapture(e.pointerId);
    const c = context();
    c.lineWidth = 4;
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = INK;
    const point = (ev: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return [((ev.clientX - r.left) * WIDTH) / r.width, ((ev.clientY - r.top) * HEIGHT) / r.height] as const;
    };
    c.beginPath();
    c.moveTo(...point(e));
    const moveTo = (ev: PointerEvent) => {
      c.lineTo(...point(ev));
      c.stroke();
    };
    moveTo(e);
    canvas.onpointermove = moveTo;
    canvas.onpointerup = canvas.onpointercancel = () => {
      canvas.onpointermove = null;
      onChange(trim(canvas));
    };
  };

  return (
    <fieldset>
      <legend>Your signature</legend>
      <label>
        <input type="radio" name="sign-mode" checked={mode.value === 'draw'} onChange={() => ((mode.value = 'draw'), clear())} />
        Draw
      </label>
      <label>
        <input type="radio" name="sign-mode" checked={mode.value === 'type'} onChange={() => ((mode.value = 'type'), type(name.value))} />
        Type
      </label>
      {mode.value === 'type' && (
        <input type="text" aria-label="Name to sign with" value={name.value} onInput={(e) => type(e.currentTarget.value)} />
      )}
      <canvas ref={ref} class="signature-pad" width={WIDTH} height={HEIGHT} aria-label="Signature drawing area" onPointerDown={draw} />
      <button onClick={() => ((name.value = ''), clear())}>Clear</button>
    </fieldset>
  );
}

export function Sign() {
  const source = useSignal<Source | null>(null);
  const signature = useSignal<Signature | null>(null);
  const page = useSignal(1);
  const spot = useSignal({ x: 0.55, y: 0.8, width: 0.3 });
  const pageAspect = useSignal(1);
  const stage = useRef<HTMLDivElement>(null);
  useDispose(source.value);

  useEffect(() => {
    let current = true;
    void source.value?.pdf.getPage(page.value).then((p) => {
      const v = p.getViewport({ scale: 1 });
      if (current) pageAspect.value = v.width / v.height;
    });
    return () => void (current = false);
  }, [source.value, page.value]);

  const height = () => (signature.value ? (spot.value.width * pageAspect.value) / signature.value.aspect : 0);

  /** A tall, narrow signature must not outgrow the page. */
  const widest = () => (signature.value ? Math.min(1, (0.5 * signature.value.aspect) / pageAspect.value) : 1);

  const place = (x: number, y: number, width = spot.value.width) => {
    const w = Math.min(widest(), Math.max(0.01, width));
    const h = signature.value ? (w * pageAspect.value) / signature.value.aspect : 0;
    spot.value = { width: w, x: Math.min(1 - w, Math.max(0, x)), y: Math.min(Math.max(0, 1 - h), Math.max(0, y)) };
  };

  // A new signature or page shape may no longer fit where the box is.
  useEffect(() => place(spot.value.x, spot.value.y), [signature.value, pageAspect.value]);

  const startMove = (e: PointerEvent) => {
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const box = stage.current!.getBoundingClientRect();
    const from = { px: e.clientX, py: e.clientY, x: spot.value.x, y: spot.value.y };
    target.onpointermove = (ev) => place(from.x + (ev.clientX - from.px) / box.width, from.y + (ev.clientY - from.py) / box.height);
    target.onpointerup = target.onpointercancel = () => (target.onpointermove = null);
  };

  const keys = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    place(spot.value.x + move[0], spot.value.y + move[1]);
  };

  const save = () =>
    run(async () => {
      const { bytes, name } = source.value!;
      const png = new Uint8Array(await (await fetch(signature.value!.url)).arrayBuffer());
      const out = await pdfTask('signPdf', bytes, png, {
        page: page.value,
        x: spot.value.x,
        y: Math.min(spot.value.y, 1 - height()),
        width: spot.value.width,
        height: height(),
      });
      await saveResult(out, `${baseName(name)}-signed.pdf`, [source.value!.path]);
    });

  return (
    <>
      <p class="hint">
        This places a picture of your signature on the page. It is not a certificate-based digital signature.
        The signed copy keeps the PDF's highlights, comments and written notes pad.
      </p>
      <SourcePicker source={source.value} onPick={(s) => ((source.value = s), (page.value = 1))} />
      <SignaturePad onChange={(s) => (signature.value = s)} />
      {source.value && (
        <>
          <div class="row">
            <label>
              Page{' '}
              <input
                type="number"
                min={1}
                max={source.value.pdf.numPages}
                value={page.value}
                onChange={(e) => (page.value = Math.min(source.value!.pdf.numPages, Math.max(1, Math.round(Number(e.currentTarget.value)) || 1)))}
              />
            </label>
            <label>
              Size{' '}
              <input
                type="range"
                min={0.05}
                max={0.8}
                step={0.01}
                value={spot.value.width}
                onInput={(e) => place(spot.value.x, spot.value.y, Number(e.currentTarget.value))}
              />
            </label>
          </div>
          <div class="sign-stage" ref={stage}>
            <Thumbnail key={page.value} pdf={source.value.pdf} page={page.value} width={420} />
            {signature.value && (
              <div
                class="signature-box"
                tabIndex={0}
                role="group"
                aria-label="Signature position. Drag, or use the arrow keys."
                style={{ left: `${spot.value.x * 100}%`, top: `${Math.min(spot.value.y, 1 - height()) * 100}%`, width: `${spot.value.width * 100}%` }}
                onPointerDown={startMove}
                onKeyDown={keys}
              >
                <img src={signature.value.url} alt="Your signature" draggable={false} />
              </div>
            )}
          </div>
        </>
      )}
      <div class="row">
        <button class="primary" disabled={!source.value || !signature.value} onClick={save}>Save signed copy…</button>
      </div>
    </>
  );
}
