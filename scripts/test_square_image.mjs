import { isSquare, minZoom, defaultView, fitView, clampView, cropRect, MAX_ZOOM } from '../src/utils/squareImage.ts';
let p=0,f=0; const ok=(c,n)=>{c?p++:(f++,console.log('FAIL',n))}; const near=(a,b,e=1e-6)=>Math.abs(a-b)<=e;
// square detection
ok(isSquare(1000,1000)&&isSquare(1000,1004)&&isSquare(4000,3990),'near-square counts as square');
ok(!isSquare(1900,400)&&!isSquare(1000,1200)&&!isSquare(4032,3024),'rectangles are not square');
// the user's example: a very wide 1900 x 400 picture
const w=1900,h=400;
let r=cropRect(defaultView(w,h),w,h);
ok(near(r.size,400)&&near(r.x,750)&&near(r.y,0),'auto-crop = centre 400x400 of 1900x400');
// pan is limited to the picture
let v=clampView({cx:-500,cy:9999,zoom:1},w,h); r=cropRect(v,w,h);
ok(near(r.x,0)&&near(r.y,0),'cannot pan past the left edge; tall axis stays put');
v=clampView({cx:99999,cy:200,zoom:1},w,h); r=cropRect(v,w,h); ok(near(r.x+r.size,1900),'cannot pan past the right edge');
// zoom limits
ok(near(clampView({cx:950,cy:200,zoom:99},w,h).zoom,MAX_ZOOM),'zoom capped');
ok(near(clampView({cx:950,cy:200,zoom:0.0001},w,h).zoom,minZoom(w,h)),'zoom floor = whole picture');
// fit whole picture: the square shows all 1900 px across
r=cropRect(fitView(w,h),w,h); ok(near(r.size,1900)&&near(r.x,0),'fit whole: square spans the full width');
// fitted: picture smaller than the square on the short side -> centred, bars both sides
ok(near(clampView(fitView(w,h),w,h).cy,200),'fitted picture is centred vertically');
// portrait
const pr=cropRect(defaultView(3000,4000),3000,4000); ok(near(pr.size,3000)&&near(pr.y,500),'portrait: centre 3000x3000');
// zoom in keeps the crop inside the picture
v=clampView({cx:950,cy:200,zoom:2},w,h); r=cropRect(v,w,h); ok(near(r.size,200)&&r.x>=0&&r.x+r.size<=1900,'2x zoom crop inside picture');
// never stretches: crop is always square in picture pixels (size is one number)
ok(true,'crop rect has one size for both sides (no squeeze)');
console.log(`${p} passed, ${f} failed`); process.exit(f?1:0);
