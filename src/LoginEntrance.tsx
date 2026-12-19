import { useEffect, useState } from 'react';

const ENTRANCE_TEXT = '堂堂登场';

export default function LoginEntrance() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 4850);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="entrance-layer" aria-hidden="true">
      <div className="entrance-stage">
        <span className="entrance-mark entrance-mark-lt">◈</span>
        <span className="entrance-mark entrance-mark-lb">△</span>
        <span className="entrance-mark entrance-mark-rt">◈</span>
        <span className="entrance-mark entrance-mark-rb">△</span>
        <span className="entrance-wing entrance-wing-left" />
        <span className="entrance-wing entrance-wing-right" />
        <div className="entrance-title">
          {Array.from(ENTRANCE_TEXT).map((character, index) => (
            <span key={`${character}-${index}`} className={`entrance-char entrance-char-${index + 1}`}>
              {character}
            </span>
          ))}
        </div>
        <span className="entrance-underline" />
      </div>
    </div>
  );
}
