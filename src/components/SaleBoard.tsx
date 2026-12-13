import React from 'react';
import type { SaleTheme } from '../data/saleThemes';

const FONT = "Impact, 'Arial Black', 'Helvetica Neue', Arial, sans-serif";
const stroke = (w: number, color: string) => ({ WebkitTextStroke: `${w}cqw ${color}`, paintOrder: 'stroke fill' } as React.CSSProperties);

/**
 * The sale picture with the LIVE number drawn on it ("50%" + "OFF", or "999" + "ONLY").
 * Everything is sized in container units (cqw), so it scales with the picture on phones, tablets and computers.
 */
export const SaleBoard: React.FC<{
  theme: SaleTheme;
  big: string;
  small: string;
  line1?: string;
  decorate?: boolean;
  className?: string;
  style?: React.CSSProperties;
  boardProps?: React.HTMLAttributes<HTMLDivElement>;
  rootRef?: React.Ref<HTMLDivElement>;
}> = ({ theme, big, small, line1, decorate = true, className = '', style, boardProps, rootRef }) => {
  const b = theme.box;
  const avail = b.width * 0.88;
  const [aw, ah] = theme.aspect.split('/').map((x) => parseFloat(x) || 1);
  const heightCqw = b.height * (ah / aw); // the box height expressed in the same unit as the font sizes
  let bigSize = Math.min(b.width * 0.52, avail / (Math.max(1, big.length) * 0.56));
  let smallSize = Math.min(b.width * 0.4, avail / (Math.max(1, small.length) * 0.6));
  let lineSize = Math.min(b.width * 0.26, avail / (Math.max(1, (line1 || '').length) * 0.62));
  // the three lines must also fit the HEIGHT of the tag, not just its width
  const used = bigSize + smallSize + (theme.showLine1 && line1 ? lineSize : 0) + 1.2;
  const fit = Math.min(1, (heightCqw * 0.92) / used);
  bigSize *= fit; smallSize *= fit; lineSize *= fit;
  const sw = Math.max(0.35, b.width * 0.042);
  const shadow = '0 0.5cqw 0 rgba(0,0,0,.35)';

  const text = (
    <div className="flex flex-col items-center justify-center text-center select-none w-full h-full" style={{ fontFamily: FONT, fontStyle: 'italic', fontWeight: 900, lineHeight: 1 }}>
      {theme.showLine1 && line1 && <span style={{ fontSize: `${lineSize}cqw`, color: theme.line1Color, marginBottom: '0.5cqw', textShadow: shadow, ...stroke(sw * 0.8, theme.stroke) }}>{line1}</span>}
      <span className="sale-pop" style={{ fontSize: `${bigSize}cqw`, color: theme.bigColor, textShadow: shadow, ...stroke(sw, theme.stroke) }}>{big}</span>
      <span style={{ fontSize: `${smallSize}cqw`, color: theme.smallColor, marginTop: '0.5cqw', textShadow: shadow, ...stroke(sw, theme.stroke) }}>{small}</span>
    </div>
  );

  const boxStyle: React.CSSProperties = { position: 'absolute', left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, height: `${b.height}%`, transform: `rotate(${b.rotate}deg)` };

  return (
    <div
      ref={rootRef}
      {...boardProps}
      className={`relative w-full ${theme.transparent ? 'sale-board-clear' : 'rounded-xl overflow-hidden sale-board'} ${className}`}
      style={{ aspectRatio: theme.aspect, containerType: 'inline-size', ...style }}
    >
      <img loading="lazy" decoding="async" src={theme.src} alt="Sale" className="absolute inset-0 w-full h-full object-cover select-none" draggable={false} />

      {theme.kind === 'plate' && (
        <div style={{ position: 'absolute', left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, height: `${b.height}%`, borderRadius: '2.2cqw', background: 'linear-gradient(180deg,#ef2b2b 0%,#c20f1f 55%,#8e0b17 100%)', border: '0.7cqw solid #ffcf3d', boxShadow: '0 1.2cqw 0 #7a0a14, 0 2cqw 3cqw rgba(0,0,0,.45), inset 0 0.8cqw 0 rgba(255,255,255,.28)' }}>
          <div className="absolute inset-0 flex items-center justify-center gap-[3cqw]" style={{ fontFamily: FONT, fontStyle: 'italic', fontWeight: 900, lineHeight: 1 }}>
            <span className="sale-pop" style={{ fontSize: `${Math.min(15, 52 / (Math.max(1, big.length) * 0.58))}cqw`, color: theme.bigColor, textShadow: shadow, ...stroke(1.2, theme.stroke) }}>{big}</span>
            <span style={{ fontSize: '6.5cqw', color: theme.smallColor, textShadow: shadow, ...stroke(0.9, theme.stroke) }}>{small}</span>
          </div>
        </div>
      )}

      {theme.kind === 'sticker' && (
        <div style={{ ...boxStyle }}>
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg,#ff3b30 0%,#d0101c 70%)', clipPath: 'polygon(14% 0, 86% 0, 100% 16%, 100% 100%, 0 100%, 0 16%)', filter: 'drop-shadow(0 1cqw 1.4cqw rgba(0,0,0,.5))' }} />
          <div style={{ position: 'absolute', inset: '5%', border: '0.35cqw dashed rgba(255,255,255,.8)', clipPath: 'polygon(14% 0, 86% 0, 100% 16%, 100% 100%, 0 100%, 0 16%)' }} />
          <div style={{ position: 'absolute', inset: 0 }}>{text}</div>
        </div>
      )}

      {theme.kind === 'tag' && <div style={boxStyle}>{text}</div>}

      {decorate && (
        <>
          <div className="sale-sheen" aria-hidden="true" />
          <span className="sale-star" style={{ left: '40%', top: '8%' }} aria-hidden="true">✦</span>
          <span className="sale-star" style={{ left: '92%', top: '16%', animationDelay: '1.2s' }} aria-hidden="true">✦</span>
          <span className="sale-star" style={{ left: '8%', top: '56%', animationDelay: '1.8s' }} aria-hidden="true">✦</span>
        </>
      )}
    </div>
  );
};

/** CSS used by the sale board (render once next to it). */
export const SaleBoardStyles: React.FC = React.memo(() => (
  <style>{`
    .sale-board { box-shadow: 0 4px 14px rgba(220,38,38,.20); animation: sale-glow 2.8s ease-in-out infinite; }
    .sale-board-clear img { filter: drop-shadow(0 4px 10px rgba(0,0,0,.22)); }
    .sale-pop { display: inline-block; animation: sale-pop 2.2s ease-in-out infinite; }
    .sale-sheen { position: absolute; inset: 0; pointer-events: none; background: linear-gradient(100deg, transparent 35%, rgba(255,255,255,.28) 50%, transparent 65%); transform: translateX(-120%); animation: sale-sheen 4s ease-in-out infinite; }
    .sale-board-clear .sale-sheen { display: none; }
    .sale-star { position: absolute; pointer-events: none; color: #fde047; font-size: clamp(9px, 3cqw, 16px); text-shadow: 0 0 6px rgba(253,224,71,.85); opacity: 0; animation: sale-twinkle 2.4s ease-in-out infinite; }
    .sale-arrow { display: inline-block; animation: sale-nudge 1.2s ease-in-out infinite; }
    .sale-cta { animation: sale-bounce 2.4s ease-in-out infinite; }
    @keyframes sale-glow { 0%,100% { box-shadow: 0 4px 12px rgba(220,38,38,.18); } 50% { box-shadow: 0 6px 18px rgba(220,38,38,.32), 0 0 0 2px rgba(251,191,36,.24); } }
    @keyframes sale-pop { 0%,100% { transform: scale(1); } 50% { transform: scale(1.04); } }
    @keyframes sale-sheen { 0%,55% { transform: translateX(-120%); } 100% { transform: translateX(120%); } }
    @keyframes sale-twinkle { 0%,100% { opacity: 0; transform: scale(.4) rotate(0deg); } 50% { opacity: 1; transform: scale(1.08) rotate(45deg); } }
    @keyframes sale-nudge { 0%,100% { transform: translateX(0); } 50% { transform: translateX(3px); } }
    @keyframes sale-bounce { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-1.5px); } }
  `}</style>
));
SaleBoardStyles.displayName = 'SaleBoardStyles';
