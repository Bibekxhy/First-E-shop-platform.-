import { saleThemeById } from '../data/saleThemes';

export type SalePosterFormat = 'square' | 'story';

export interface SalePosterInput {
  shopName: string;
  offerBig: string;
  offerSmall: string;
  offerLabel: string;
  scopeLabel: string;
  subScopeLabel?: string;
  countdownText?: string;
  phone?: string;
  whatsapp?: string;
  location?: string;
  saleUrl: string;
  themeId?: string;
  scheduled?: boolean;
}

export function buildSalePromoCaption(input: SalePosterInput): string {
  const shop = (input.shopName || 'Our Shop').trim();
  const lines: string[] = [];
  lines.push(input.scheduled ? `UPCOMING SALE AT ${shop.toUpperCase()}` : `LIVE SALE AT ${shop.toUpperCase()}`);
  lines.push(`${input.offerLabel} on ${input.scopeLabel}`);
  if (input.subScopeLabel) {
    lines.push(`Included: ${input.subScopeLabel}`);
  }
  if (input.countdownText) {
    lines.push(input.countdownText);
  }
  lines.push(`Shop directly here: ${input.saleUrl}`);
  const contacts: string[] = [];
  if (input.whatsapp?.trim()) contacts.push(`WhatsApp: ${input.whatsapp.trim()}`);
  else if (input.phone?.trim()) contacts.push(`Call: ${input.phone.trim()}`);
  if (input.location?.trim()) contacts.push(input.location.trim());
  if (contacts.length > 0) {
    lines.push(contacts.join(' | '));
  }
  lines.push('#NepalFashion #SaleOffer #ShopNow');
  return lines.join('\n');
}

const loadImage = (src: string, timeoutMs = 4000): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = src;
  });

const wrapLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 2): string[] => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(' ');
        let clipped = rest;
        while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
          clipped = clipped.slice(0, -1).trimEnd();
        }
        lines.push(clipped === rest ? rest : `${clipped}…`);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines;
};

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

export async function renderSalePosterDataUrl(
  input: SalePosterInput,
  format: SalePosterFormat = 'square'
): Promise<string> {
  const width = 1080;
  const height = format === 'story' ? 1920 : 1080;
  const isStory = format === 'story';
  const theme = saleThemeById(input.themeId);
  const { posterFrom, posterMid, posterTo, posterAccent } = theme.ambience;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 1. Rich multi-stop themed backdrop
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, posterFrom);
  bg.addColorStop(0.52, posterMid);
  bg.addColorStop(1, posterTo);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient spotlight glow
  const spot = ctx.createRadialGradient(
    width * 0.5,
    isStory ? height * 0.38 : height * 0.42,
    40,
    width * 0.5,
    isStory ? height * 0.38 : height * 0.42,
    width * 0.68
  );
  spot.addColorStop(0, `${posterAccent}30`);
  spot.addColorStop(0.6, `${posterAccent}0d`);
  spot.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, width, height);

  // Crisp inset editorial frame
  const pad = isStory ? 54 : 44;
  drawRoundedRect(ctx, pad, pad, width - pad * 2, height - pad * 2, 34);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top Header: Shop Name + Status Eyebrow
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const topY = isStory ? 160 : 118;
  ctx.fillStyle = posterAccent;
  ctx.font = '800 26px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText(input.scheduled ? 'UPCOMING CATEGORY SALE' : 'LIMITED TIME CATEGORY SALE', width / 2, topY);

  ctx.fillStyle = '#ffffff';
  const shopText = (input.shopName || 'TREND WARE NEPAL').toUpperCase();
  ctx.font = `900 ${shopText.length > 18 ? 48 : 58}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillText(shopText, width / 2, topY + 62);

  // Decorative accent hairline
  ctx.fillStyle = posterAccent;
  drawRoundedRect(ctx, width / 2 - 70, topY + 106, 140, 5, 3);
  ctx.fill();

  // 2. Centerpiece SaleBoard Artwork + Offer Typography
  const art = await loadImage(theme.src);
  const boardW = isStory ? 680 : 540;
  const boardH = Math.round(boardW * (2 / 3));
  const boardX = Math.round((width - boardW) / 2);
  const boardY = isStory ? 380 : 262;

  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 18;
  drawRoundedRect(ctx, boardX - 18, boardY - 18, boardW + 36, boardH + 36, 36);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fill();
  ctx.restore();

  if (art) {
    ctx.drawImage(art, boardX, boardY, boardW, boardH);
  } else {
    drawRoundedRect(ctx, boardX, boardY, boardW, boardH, 28);
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fill();
    ctx.strokeStyle = posterAccent;
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Render offer text inside the theme's exact text box (matching SaleBoard)
  const { left: tx, top: ty, width: tw, height: th, rotate } = theme.box;
  const boxX = boardX + (tx / 100) * boardW;
  const boxY = boardY + (ty / 100) * boardH;
  const boxW = (tw / 100) * boardW;
  const boxH = (th / 100) * boardH;
  const boxCx = boxX + boxW / 2;
  const boxCy = boxY + boxH / 2;

  ctx.save();
  ctx.translate(boxCx, boxCy);
  if (rotate) ctx.rotate((rotate * Math.PI) / 180);

  // Plate/Sticker backing matching SaleBoard
  if (theme.kind === 'plate') {
    drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 16);
    ctx.fillStyle = 'rgba(185, 28, 28, 0.92)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 212, 0, 0.9)';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (theme.kind === 'sticker') {
    drawRoundedRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 14);
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;

  const line1 = input.offerSmall === 'ONLY' ? 'SALE' : 'UP TO';
  if (theme.showLine1) {
    ctx.fillStyle = theme.line1Color;
    ctx.font = `900 ${Math.max(18, Math.round(boxH * 0.19))}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(line1, 0, -boxH * 0.30);
  }

  const bigLen = input.offerBig.length;
  const bigSize = Math.max(26, Math.round(boxH * (bigLen >= 5 ? 0.36 : bigLen >= 4 ? 0.42 : 0.48)));
  ctx.font = `900 ${bigSize}px system-ui, -apple-system, sans-serif`;
  ctx.lineWidth = Math.max(3, Math.round(bigSize * 0.08));
  ctx.strokeStyle = theme.stroke;
  ctx.strokeText(input.offerBig, 0, theme.showLine1 ? boxH * 0.02 : -boxH * 0.10);
  ctx.fillStyle = theme.bigColor;
  ctx.fillText(input.offerBig, 0, theme.showLine1 ? boxH * 0.02 : -boxH * 0.10);

  const smallSize = Math.max(16, Math.round(boxH * 0.22));
  ctx.font = `900 ${smallSize}px system-ui, -apple-system, sans-serif`;
  ctx.lineWidth = Math.max(2, Math.round(smallSize * 0.1));
  ctx.strokeStyle = theme.stroke;
  ctx.strokeText(input.offerSmall, 0, boxH * 0.32);
  ctx.fillStyle = theme.smallColor;
  ctx.fillText(input.offerSmall, 0, boxH * 0.32);
  ctx.restore();

  // 3. Headline, Targeted Categories & Countdown
  const detailsTop = boardY + boardH + (isStory ? 96 : 62);
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${isStory ? 66 : 52}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(input.offerLabel, width / 2, detailsTop);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = `700 ${isStory ? 38 : 30}px system-ui, -apple-system, sans-serif`;
  const scopeLines = wrapLines(ctx, `On ${input.scopeLabel}`, width - pad * 4, 2);
  scopeLines.forEach((line, i) => {
    ctx.fillText(line, width / 2, detailsTop + (isStory ? 76 : 56) + i * (isStory ? 48 : 38));
  });

  let nextY = detailsTop + (isStory ? 76 : 56) + scopeLines.length * (isStory ? 48 : 38) + (isStory ? 22 : 12);

  if (input.subScopeLabel) {
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = `600 ${isStory ? 28 : 22}px system-ui, -apple-system, sans-serif`;
    const subLines = wrapLines(ctx, input.subScopeLabel, width - pad * 4, 1);
    if (subLines[0]) {
      ctx.fillText(subLines[0], width / 2, nextY);
      nextY += isStory ? 54 : 38;
    }
  }

  if (input.countdownText) {
    const pillW = Math.min(width - pad * 4, isStory ? 720 : 620);
    const pillH = isStory ? 72 : 56;
    drawRoundedRect(ctx, (width - pillW) / 2, nextY + 4, pillW, pillH, 18);
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fill();
    ctx.strokeStyle = `${posterAccent}88`;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = posterAccent;
    ctx.font = `800 ${isStory ? 32 : 25}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(input.countdownText, width / 2, nextY + 4 + pillH / 2);
  }

  // 4. Footer Contact & Direct Sale Link Bar
  const footerH = isStory ? 230 : 146;
  const footerY = height - pad - footerH - 22;
  drawRoundedRect(ctx, pad + 26, footerY, width - (pad + 26) * 2, footerH, 24);
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const contactParts: string[] = [];
  if (input.whatsapp?.trim()) contactParts.push(`WhatsApp: ${input.whatsapp.trim()}`);
  else if (input.phone?.trim()) contactParts.push(`Call: ${input.phone.trim()}`);
  if (input.location?.trim()) contactParts.push(input.location.trim());

  const cleanUrl = input.saleUrl.replace(/^https?:\/\//i, '');
  if (isStory) {
    ctx.fillStyle = posterAccent;
    ctx.font = '800 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('ORDER ONLINE · CASH ON DELIVERY', width / 2, footerY + 52);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 26px ui-monospace, SFMono-Regular, Menlo, monospace';
    const urlLines = wrapLines(ctx, cleanUrl, width - pad * 4 - 40, 1);
    ctx.fillText(urlLines[0] || cleanUrl, width / 2, footerY + 114);

    if (contactParts.length > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.font = '600 26px system-ui, -apple-system, sans-serif';
      ctx.fillText(contactParts.join('  ·  '), width / 2, footerY + 174);
    }
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      contactParts.length > 0 ? contactParts.join('  ·  ') : 'ORDER ONLINE · CASH ON DELIVERY',
      width / 2,
      footerY + 48
    );

    ctx.fillStyle = posterAccent;
    ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    const urlLines = wrapLines(ctx, cleanUrl, width - pad * 4 - 40, 1);
    ctx.fillText(urlLines[0] || cleanUrl, width / 2, footerY + 98);
  }

  return canvas.toDataURL('image/png');
}

export async function downloadSalePoster(
  input: SalePosterInput,
  format: SalePosterFormat = 'square'
): Promise<boolean> {
  const dataUrl = await renderSalePosterDataUrl(input, format);
  if (!dataUrl) return false;
  const slug = (input.shopName || 'shop')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'shop';
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${slug}-sale-${format}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}
