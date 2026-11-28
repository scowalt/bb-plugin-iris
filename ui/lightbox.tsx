// Full-screen image lightbox rendered in a portal so Gallery and Screens share one accessible overlay.
import { useCallback, useEffect, useId, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { type GalleryImage, wrapIndex } from "../core/media";
import { usePortalScopeProps } from "../lib/portal-scope";
import type { ImageState } from "./files";
import { Glyph, Shimmer, cn } from "./views/kit";

export function Lightbox({ images, states, index, onIndex, onClose }: { images: GalleryImage[]; states: ImageState[]; index: number; onIndex: (k: number) => void; onClose: () => void }) {
  const scope = usePortalScopeProps();
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const many = images.length > 1;
  const step = useCallback((d: number) => onIndex(wrapIndex(index, d, images.length)), [index, images.length, onIndex]);
  useEffect(() => {
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    } else if (many && e.key === "ArrowRight") step(1);
    else if (many && e.key === "ArrowLeft") step(-1);
    else if (e.key === "Tab") {
      // Keep focus inside the lightbox.
      const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : at === items.length - 1 ? 0 : at + 1;
      items[next]?.focus();
      e.preventDefault();
    }
  };
  const im = images[index];
  const s = states[index];
  return createPortal(
    <div {...scope} data-iris-root="" role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby={titleId} onKeyDown={onKey} className="fixed inset-0 z-[1000] flex flex-col bg-background/95 text-foreground outline-none backdrop-blur-sm" onClick={onClose}>
      <div className="flex shrink-0 items-center gap-3 px-4 py-3" onClick={(e) => e.stopPropagation()}>
        <div id={titleId} className="min-w-0 flex-1 truncate text-[13.5px]">
          {im.caption ?? im.alt}
        </div>
        {many ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {index + 1} of {images.length}
          </span>
        ) : null}
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50">
          <Glyph name="x" size={17} />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 pb-6 sm:px-16">
        {s.status === "ok" ? (
          <img src={s.url} alt={im.alt} onClick={(e) => e.stopPropagation()} className="max-h-full max-w-full rounded-lg object-contain shadow-[0_20px_60px_-30px_rgb(0_0_0/0.6)]" />
        ) : s.status === "loading" ? (
          <Shimmer className="aspect-video w-[min(720px,90%)]" />
        ) : (
          <div className="text-xs text-muted-foreground">{s.error}</div>
        )}
        {many ? (
          <>
            <LightboxArrow side="left" onClick={() => step(-1)} />
            <LightboxArrow side="right" onClick={() => step(1)} />
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

function LightboxArrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={side === "left" ? "Previous image" : "Next image"}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        "absolute top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-card/90 shadow-[0_0_0_1px_var(--border)] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/50",
        side === "left" ? "left-2 sm:left-4" : "right-2 sm:right-4",
      )}
    >
      <Glyph name={side === "left" ? "chevron-left" : "chevron-right"} size={18} />
    </button>
  );
}
