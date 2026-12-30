let f=0; const ok=(c,m)=>{console.log((c?'ok   ':'FAIL ')+m); if(!c)f++;};
globalThis.window={location:{origin:'https://shop.example'},open:()=>{}};
const set=(nav)=>{Object.defineProperty(globalThis,'navigator',{value:nav,configurable:true});};
const { shareProduct, productShareLink } = await import('../src/utils/shareProduct.ts');
ok(productShareLink('a b')==='https://shop.example/product/a%20b','string key uses /product/<key> and encodes safely');
ok(productShareLink({id:'x1',name:'Red Full Combo'})==='https://shop.example/product/red-full-combo','product object uses clean human-readable /product/<slug>');
let got; set({share: async (d)=>{got=d;}});
ok(await shareProduct({id:'x1',name:'Red Tee'},999,'TrendWear')==='shared' && got.url==='https://shop.example/product/red-tee' && /Rs\.\s*999/.test(got.text),'phone share sheet gets name, price and clean product slug URL');
set({share: async ()=>{const e=new Error('c'); e.name='AbortError'; throw e;}});
ok(await shareProduct({id:'x1',name:'T'},1)==='cancelled','closing the share sheet is not an error');
let copied=''; set({clipboard:{writeText: async(t)=>{copied=t;}}});
ok(await shareProduct({id:'x1',name:'T'},1)==='copied' && copied.includes('/product/t'),'no share sheet: clean product link is copied');

// Web Share API Level 2: automatically designates the selected product image file (never a site/shop logo) and includes product code
const origFetch = globalThis.fetch;
let fetchedUrl = '';
globalThis.fetch = async (u) => {
  const urlStr = String(u);
  if (urlStr.startsWith('/api/public/product-share-code/')) {
    return { ok: true, json: async () => ({ ok: true, code: '8188B' }) };
  }
  fetchedUrl = urlStr;
  return {
    ok: true,
    blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' })
  };
};
let filePayload;
set({
  canShare: (d) => Boolean(d && Array.isArray(d.files) && d.files.length === 1),
  share: async (d) => { filePayload = d; }
});
const fileRes = await shareProduct(
  { id: 'x2', code: '104A', name: 'Red sport 10', imageUrl: '/api/img/front.jpg', images: ['/api/img/front.jpg', '/api/img/angle2.jpg'] },
  2000,
  'Trend Ware Nepal',
  undefined,
  { selectedImageUrl: '/api/img/angle2.jpg', shopLogoUrl: '/api/img/shop-logo.png', customerName: 'Bibek' }
);
ok(
  fileRes === 'shared' &&
    fetchedUrl === '/api/img/angle2.jpg' &&
    Array.isArray(filePayload?.files) &&
    filePayload.files[0]?.name === 'red-sport-10.jpg' &&
    filePayload.files[0]?.type === 'image/jpeg' &&
    filePayload.text.startsWith('I am Bibek\n') &&
    /Red sport 10/.test(filePayload.text) &&
    /Product Code:\s*104A/.test(filePayload.text) &&
    /Rs\.\s*2,000/.test(filePayload.text) &&
    filePayload.text.includes('https://shop.example/product/red-sport-10'),
  'mobile share sheet automatically attaches the selected product image file with sender name, product name, code, price, and link'
);

// Stale/shop logo passed as selectedImageUrl must be rejected in favor of real product photo, and guest share defaults to "I am Guest" and resolves product code
fetchedUrl = '';
filePayload = undefined;
const logoGuardRes = await shareProduct(
  { id: 'x3', name: 'Blue Hoodie', imageUrl: '/api/img/hoodie-real.jpg' },
  1500,
  'Trend Ware Nepal',
  undefined,
  { selectedImageUrl: '/brand-favicon.ico', shopLogoUrl: '/api/img/old-logo.png' }
);
ok(
  logoGuardRes === 'shared' &&
    fetchedUrl === '/api/img/hoodie-real.jpg' &&
    filePayload?.files?.[0]?.name === 'blue-hoodie.jpg' &&
    String(filePayload?.text || '').startsWith('I am Guest\n') &&
    /Product Code:\s*8188B/.test(filePayload?.text || ''),
  'share rejects brand favicon/logo URLs, designates real product image, greets as Guest from home page, and resolves guest product code'
);
globalThis.fetch = origFetch;
console.log(f?'FAILED':'all passed'); process.exit(f?1:0);
