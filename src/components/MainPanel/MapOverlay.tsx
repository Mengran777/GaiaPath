"use client";

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface MapOverlayProps {
  /** e.g. "Day II, 3 stops" or "Whole trip" */
  label: string;
  /** Google Maps directions for the day shown, when there is one */
  directionsUrl?: string | null;
  onClose: () => void;
  children: React.ReactNode;
}

/** The map full screen: from "Larger map" on wide screens, the map bar on phones. Esc closes it. */
const MapOverlay: React.FC<MapOverlayProps> = ({ label, directionsUrl, onClose, children }) => {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Map, ${label}`}
      className="fixed inset-0 z-[90] bg-white grid grid-rows-[60px_minmax(0,1fr)] px-5 pb-5 md:px-12 md:pb-7 animate-card-enter"
    >
      <div className="flex items-center justify-between gap-6">
        <span className="font-display text-[20px] md:text-[21px] text-ink truncate">{label}</span>
        <span className="flex items-center gap-6 flex-shrink-0 text-[14px]">
          {directionsUrl && (
            <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="link-quiet">
              Directions
            </a>
          )}
          <button ref={closeRef} type="button" onClick={onClose} className="link-quiet">
            Close
          </button>
        </span>
      </div>
      <div className="min-h-0 bg-surface-dim">{children}</div>
    </div>,
    document.body
  );
};

export default MapOverlay;
