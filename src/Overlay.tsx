import { useEffect, useRef, useState } from 'react';
import type { OverlayPayload } from './types';

export default function Overlay() {
  const [payload, setPayload] = useState<OverlayPayload | null>(null);
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    window.reminder.getOverlayPayload().then(async (next) => {
      if (!active || !next) return;
      setPayload(next);
      if (next.soundUrl) {
        try {
          const audio = new Audio(next.soundUrl);
          audio.volume = next.kind === 'strong' ? 1 : 0.75;
          await audio.play();
          if (active) window.reminder.reportOverlayEvent({ type: 'audio', detail: 'playing' });
        } catch (error) {
          if (active) {
            window.reminder.reportOverlayEvent({
              type: 'audio',
              detail: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const card = cardRef.current;
    if (!payload || !card) return;
    const shell = card.parentElement;
    let frame = 0;
    const reportSize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const style = shell ? getComputedStyle(shell) : null;
        const horizontalPadding = style
          ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
          : 24;
        const verticalPadding = style
          ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
          : 24;
        window.reminder.resizeOverlay(
          Math.ceil(card.offsetWidth + horizontalPadding),
          Math.ceil(card.offsetHeight + verticalPadding),
        );
      });
    };
    reportSize();
    const observer = new ResizeObserver(reportSize);
    observer.observe(card);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [payload]);

  if (!payload) return null;

  return (
    <div className="overlay-shell">
      <section ref={cardRef} className={`overlay-card ${payload.kind}`} role="status" aria-live="polite">
        <div className="overlay-body">
          <div className="overlay-kicker">{payload.title}</div>
          <p className="overlay-tip">{payload.tip}</p>
        </div>
      </section>
    </div>
  );
}
