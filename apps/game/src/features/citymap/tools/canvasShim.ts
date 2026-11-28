/**
 * SHIM CANVAS 2D CHO TEST — chỉ dùng trong test, không ảnh hưởng app.
 *
 * Map dựng tay (Lý Thái Tổ) dựng vật liệu bằng `canvasTexture()` (`scene-kit.ts`) — jsdom không có
 * `getContext('2d')` nên gọi ba hàm dựng của map thật là nổ ngay ("Not implemented:
 * HTMLCanvasElement's getContext()"). Để **đo** được map thật (và vẽ nó ra PNG bằng công cụ mặt
 * bằng của thành phố), test cần một context 2D tối thiểu: đủ để `createImageData`/`putImageData`
 * chạy và mọi lệnh vẽ khác rơi vào hàm rỗng. Không có pixel nào ở đây được đưa lên ảnh — ảnh mặt
 * bằng được raster hoá từ **hình học**, nên shim chỉ cần không nổ.
 */

type AnyCtx = Record<string, unknown>;

const noop = () => undefined;

function makeContext(width: number, height: number): AnyCtx {
  const ctx: AnyCtx = {
    canvas: { width, height },
    fillStyle: "#000",
    strokeStyle: "#000",
    font: "10px sans-serif",
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
    createImageData: (w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    }),
    putImageData: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    measureText: (text: string) => ({ width: String(text).length * 8 }),
  };
  for (const name of [
    "fillRect", "strokeRect", "clearRect", "fillText", "strokeText", "beginPath", "closePath",
    "moveTo", "lineTo", "arc", "arcTo", "rect", "roundRect", "quadraticCurveTo", "bezierCurveTo",
    "fill", "stroke", "save", "restore", "translate", "scale", "rotate", "clip", "setTransform",
    "drawImage", "ellipse",
  ]) {
    ctx[name] = noop;
  }
  return ctx;
}

let installed = false;

/** Cài shim một lần; gọi ở đầu mọi test cần dựng map thật. */
export function installCanvasShim(): void {
  if (installed || typeof HTMLCanvasElement === "undefined") return;
  installed = true;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement, kind: string) {
      if (kind !== "2d") return null;
      const ctx = makeContext(this.width || 1, this.height || 1);
      (ctx.canvas as { width: number; height: number }) = { width: this.width || 1, height: this.height || 1 };
      return ctx as unknown as CanvasRenderingContext2D;
    },
  });
  // `THREE.CanvasTexture` cần `toDataURL` khi sao chép; jsdom để trống.
  if (!HTMLCanvasElement.prototype.toDataURL) {
    Object.defineProperty(HTMLCanvasElement.prototype, "toDataURL", {
      configurable: true,
      value: () => "data:image/png;base64,",
    });
  }
}
