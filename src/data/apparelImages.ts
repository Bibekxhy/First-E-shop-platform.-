// Crisp, styled SVG illustrations for fashion items
export function createSvgApparelDataUrl(type: string, title: string, bg = '#f3f4f6', fg = '#1f2937'): string {
  let iconSvg = '';
  let patternDef = '';
  let bodyFill = fg;

  switch (type) {
    case 'red_checked_shirt':
      // Distinct red buffalo plaid / checked pattern
      patternDef = `
        <defs>
          <pattern id="redPlaid" width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill="#dc2626"/>
            <rect width="4" height="8" fill="#b91c1c" fill-opacity="0.8"/>
            <rect width="8" height="4" fill="#991b1b" fill-opacity="0.8"/>
            <rect width="4" height="4" fill="#450a0a" fill-opacity="0.95"/>
            <line x1="0" y1="0" x2="8" y2="0" stroke="#fecaca" stroke-width="0.3" stroke-opacity="0.6"/>
            <line x1="0" y1="0" x2="0" y2="8" stroke="#fecaca" stroke-width="0.3" stroke-opacity="0.6"/>
          </pattern>
        </defs>
      `;
      iconSvg = `
        <!-- Main Body -->
        <path d="M12 4L8 7H4L6 14H8V28H24V14H26L28 7H24L20 4C18 6 14 6 12 4Z" fill="url(#redPlaid)" stroke="#7f1d1d" stroke-width="1.2" stroke-linejoin="round"/>
        <!-- Collar -->
        <path d="M12 4L16 9L20 4L16 6Z" fill="#b91c1c" stroke="#450a0a" stroke-width="0.8"/>
        <!-- Placket & Buttons -->
        <line x1="16" y1="8" x2="16" y2="28" stroke="#450a0a" stroke-width="1.2"/>
        <circle cx="16" cy="11" r="0.8" fill="#fef2f2" stroke="#450a0a" stroke-width="0.4"/>
        <circle cx="16" cy="16" r="0.8" fill="#fef2f2" stroke="#450a0a" stroke-width="0.4"/>
        <circle cx="16" cy="21" r="0.8" fill="#fef2f2" stroke="#450a0a" stroke-width="0.4"/>
        <circle cx="16" cy="26" r="0.8" fill="#fef2f2" stroke="#450a0a" stroke-width="0.4"/>
        <!-- Chest Pocket -->
        <rect x="9" y="13" width="4" height="4.5" rx="0.5" fill="#991b1b" stroke="#7f1d1d" stroke-width="0.6"/>
      `;
      break;

    case 'red_checked_shirt_detail':
      // Close-up collar & chest pocket inspection view
      patternDef = `
        <defs>
          <pattern id="redPlaidZoom" width="12" height="12" patternUnits="userSpaceOnUse">
            <rect width="12" height="12" fill="#dc2626"/>
            <rect width="6" height="12" fill="#b91c1c" fill-opacity="0.8"/>
            <rect width="12" height="6" fill="#991b1b" fill-opacity="0.8"/>
            <rect width="6" height="6" fill="#450a0a" fill-opacity="0.95"/>
            <line x1="0" y1="0" x2="12" y2="0" stroke="#fecaca" stroke-width="0.5" stroke-opacity="0.6"/>
            <line x1="0" y1="0" x2="0" y2="12" stroke="#fecaca" stroke-width="0.5" stroke-opacity="0.6"/>
          </pattern>
        </defs>
      `;
      iconSvg = `
        <rect x="2" y="2" width="28" height="28" rx="2" fill="url(#redPlaidZoom)" stroke="#7f1d1d" stroke-width="1"/>
        <!-- Placket in zoom -->
        <rect x="14" y="2" width="4" height="28" fill="#991b1b" stroke="#450a0a" stroke-width="0.6"/>
        <circle cx="16" cy="8" r="1.2" fill="#ffffff" stroke="#450a0a" stroke-width="0.5"/>
        <circle cx="16" cy="18" r="1.2" fill="#ffffff" stroke="#450a0a" stroke-width="0.5"/>
        <circle cx="16" cy="28" r="1.2" fill="#ffffff" stroke="#450a0a" stroke-width="0.5"/>
        <rect x="4" y="12" width="8" height="9" rx="1" fill="#7f1d1d" stroke="#fecaca" stroke-width="0.6"/>
      `;
      break;

    case 'white_striped_shirt':
      // Distinct vertical navy striped white shirt
      patternDef = `
        <defs>
          <pattern id="navyStripes" width="4" height="8" patternUnits="userSpaceOnUse">
            <rect width="4" height="8" fill="#ffffff"/>
            <line x1="1" y1="0" x2="1" y2="8" stroke="#1e3a8a" stroke-width="0.8"/>
            <line x1="3" y1="0" x2="3" y2="8" stroke="#60a5fa" stroke-width="0.3"/>
          </pattern>
        </defs>
      `;
      iconSvg = `
        <!-- Main Body -->
        <path d="M12 4L8 7H4L6 14H8V28H24V14H26L28 7H24L20 4C18 6 14 6 12 4Z" fill="url(#navyStripes)" stroke="#1e3a8a" stroke-width="1.2" stroke-linejoin="round"/>
        <!-- Collar in crisp white with dark edge -->
        <path d="M12 4L16 9L20 4L16 6Z" fill="#ffffff" stroke="#1e3a8a" stroke-width="1"/>
        <!-- Button Placket -->
        <rect x="15" y="8" width="2" height="20" fill="#ffffff" stroke="#1e3a8a" stroke-width="0.6"/>
        <circle cx="16" cy="11" r="0.6" fill="#1e3a8a"/>
        <circle cx="16" cy="16" r="0.6" fill="#1e3a8a"/>
        <circle cx="16" cy="21" r="0.6" fill="#1e3a8a"/>
        <circle cx="16" cy="26" r="0.6" fill="#1e3a8a"/>
        <!-- Chest Pocket -->
        <rect x="9" y="13" width="4" height="4.5" rx="0.5" fill="#f8fafc" stroke="#1e3a8a" stroke-width="0.6"/>
      `;
      break;

    case 'white_striped_shirt_detail':
      // Close up cuff & stripe detail
      patternDef = `
        <defs>
          <pattern id="navyStripesZoom" width="6" height="12" patternUnits="userSpaceOnUse">
            <rect width="6" height="12" fill="#ffffff"/>
            <line x1="2" y1="0" x2="2" y2="12" stroke="#1e3a8a" stroke-width="1.2"/>
            <line x1="4.5" y1="0" x2="4.5" y2="12" stroke="#60a5fa" stroke-width="0.5"/>
          </pattern>
        </defs>
      `;
      iconSvg = `
        <rect x="2" y="2" width="28" height="28" rx="2" fill="url(#navyStripesZoom)" stroke="#1e3a8a" stroke-width="1"/>
        <!-- Placket in zoom -->
        <rect x="13.5" y="2" width="5" height="28" fill="#f8fafc" stroke="#1e3a8a" stroke-width="0.8"/>
        <circle cx="16" cy="8" r="1.2" fill="#1e3a8a"/>
        <circle cx="16" cy="18" r="1.2" fill="#1e3a8a"/>
        <circle cx="16" cy="28" r="1.2" fill="#1e3a8a"/>
      `;
      break;

    case 'shirt':
      iconSvg = `<path d="M12 4L8 7H4L6 14H8V28H24V14H26L28 7H24L20 4C18 6 14 6 12 4Z" fill="${fg}" stroke="${fg}" stroke-width="1.5" stroke-linejoin="round"/>`;
      break;
    case 'dress':
      iconSvg = `<path d="M12 4L10 9L6 14H11L9 28H23L21 14H26L22 9L20 4C18 6 14 6 12 4Z" fill="${fg}" stroke="${fg}" stroke-width="1.5" stroke-linejoin="round"/>`;
      break;
    case 'pants':
    case 'baggy_pants':
      iconSvg = `<path d="M8 5H24L25 15L23 28H18L16 16L14 28H9L7 15L8 5Z" fill="${fg}" stroke="${fg}" stroke-width="1.5" stroke-linejoin="round"/>`;
      break;
    case 'cap':
      iconSvg = `<path d="M7 18C7 10 25 10 25 18H28C28 20 25 21 21 21H11C7 21 4 20 4 18H7Z" fill="${fg}" stroke="${fg}" stroke-width="1.5"/><circle cx="16" cy="10" r="1.5" fill="${bg}"/>`;
      break;
    case 'shoes':
      iconSvg = `<path d="M4 22L7 12H13L16 16H23C26 16 28 19 28 22V24H4V22Z" fill="${fg}" stroke="${fg}" stroke-width="1.5" stroke-linejoin="round"/><path d="M4 23H28" stroke="${bg}" stroke-width="1.5"/>`;
      break;
    case 'gloves':
      iconSvg = `<path d="M9 25V17L7 15C6 14 6 12 7 11C8 10 10 10 11 11L12 13V8C12 7 13 6 14 6C15 6 16 7 16 8V13C16 13 17 7 18 7C19 7 20 8 20 9V14C20 14 21 9 22 9C23 9 24 10 24 11V18C24 22 21 25 17 25H9Z" fill="${fg}" stroke="${fg}" stroke-width="1.2"/>`;
      break;
    case 'socks':
      iconSvg = `<path d="M10 4H18V16C18 19 21 21 24 23C24 26 21 28 18 28C13 28 9 24 9 19V4H10Z" fill="${fg}" stroke="${fg}" stroke-width="1.5"/>`;
      break;
    default:
      iconSvg = `<rect x="6" y="6" width="20" height="20" rx="3" fill="${fg}" opacity="0.8"/>`;
      break;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="400" height="500">
    ${patternDef}
    <rect width="32" height="32" fill="${bg}"/>
    <g transform="translate(0, 0)">
      ${iconSvg}
    </g>
  </svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
