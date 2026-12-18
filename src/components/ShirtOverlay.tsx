import React from 'react';
import { createPortal } from 'react-dom';

// Small PNG T-shirt that fills with colour from the bottom while a save travels to the server
export const ShirtLoader: React.FC<{ done: boolean }> = ({ done }) => (
  <div className="flex flex-col items-center" role="img" aria-label={done ? 'Done' : 'Sending'}>
    <div style={{ position: 'relative', width: 'clamp(34px, 11vw, 48px)', aspectRatio: '120 / 110', animation: done ? 'none' : 'shirt-swing 1.4s ease-in-out infinite', transformOrigin: '50% 0' }}>
      <img loading="lazy" decoding="async" src="/assets/shirt-empty.png" alt="" draggable={false} className="absolute inset-0 w-full h-full" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <img loading="lazy" decoding="async"
        src={done ? '/assets/shirt-done.png' : '/assets/shirt-fill.png'}
        alt=""
        draggable={false}
        className="absolute inset-0 w-full h-full"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', animation: done ? 'none' : 'shirt-fill 1.6s ease-in-out infinite', clipPath: done ? 'inset(0 0 0 0)' : undefined }}
      />
    </div>
    <style>{`
      @keyframes shirt-fill { 0% { clip-path: inset(100% 0 0 0); } 70%,100% { clip-path: inset(0 0 0 0); } }
      @keyframes shirt-swing { 0%,100% { transform: rotate(-5deg); } 50% { transform: rotate(5deg); } }
    `}</style>
  </div>
);

// Full-screen, no white box: just the small shirt in the middle of the page over a soft dark dim
export const ShirtOverlay: React.FC<{ done: boolean; title: string; sub: string }> = ({ done, title, sub }) =>
  createPortal(
    <div role="status" className="fixed inset-0 z-[300] flex flex-col items-center justify-center gap-2 text-center px-6 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
      <ShirtLoader done={done} />
      <p className="text-sm font-black text-white drop-shadow">{title}</p>
      <p className="text-xs text-white/75">{sub}</p>
    </div>,
    document.body
  );
