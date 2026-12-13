import { computePrice } from '../src/utils/pricing.ts';
import { comboTotal, normalizeComboItem, isCombo } from '../src/utils/combo.ts';
import { repriceOrderLower } from '../src/server/orderPricing.ts';
let p=0,f=0; const ok=(c,n)=>{c?p++:(f++,console.log('FAIL',n))};
const parts=[{id:'a',imageUrl:'x',price:2000,name:'Shoes'},{id:'b',imageUrl:'y',price:4000,name:'Shirt'}];
ok(comboTotal(parts)===6000,'total = 2000+4000');
const total=comboTotal(parts);
const sale999={categorySale:{active:true,allCategories:true,salePrice:999}};
// no sale
ok(computePrice(total,'combo',{}).price===6000,'no sale: 6000');
// fixed sale 999: total counts 999 ONCE, each part shows 999
ok(computePrice(total,'combo',sale999).price===999,'sale 999: combo total is 999 (not 999+999)');
ok(parts.every(x=>computePrice(x.price,'combo',sale999).price===999),'sale 999: each part shows 999');
// cheap parts are not raised: 500 + 300 = 800 < 999 stays 800, parts stay
ok(computePrice(800,'combo',sale999).price===800,'cheap combo stays 800');
ok(computePrice(500,'combo',sale999).price===500,'part below 999 untouched');
// sale only for other categories does not touch combo
ok(computePrice(total,'combo',{categorySale:{active:true,categoryIds:['men'],salePrice:999}}).price===6000,'sale for men only: combo untouched');
// percent sale
ok(computePrice(total,'combo',{categorySale:{active:true,allCategories:true,discountPercent:50}}).price===3000,'50% off total');
// normalize: price forced to total, bad parts dropped, negatives clamped, optional name kept
const n=normalizeComboItem({price:1,comboParts:[...parts,{id:'c',imageUrl:'',price:9},{id:'d',imageUrl:'z',price:-5}]});
ok(n.price===6000&&n.comboParts.length===3,'normalize drops empty image, clamps negative, price=sum');
ok(n.comboParts[0].name==='Shoes'&&n.comboParts[1].name==='Shirt'&&n.comboParts[2].name===undefined,'normalize preserves optional part name');
ok(!('comboParts' in normalizeComboItem({price:5,comboParts:[{imageUrl:'',price:3}]})),'no valid parts -> not a combo');
ok(normalizeComboItem({price:5}).price===5,'normal product untouched');
ok(isCombo({comboParts:parts})&&!isCombo({})&&!isCombo({comboParts:[]}),'isCombo');
// repriceOrderLower passes comboPartId for single-part orders
const partOrder={status:'pending',items:[{productId:'combo-1',comboPartId:'a',price:2000,quantity:1},{productId:'combo-1',price:6000,quantity:1}],totalPrice:8000};
const changed=repriceOrderLower(partOrder,(pid,partId)=>partId==='a'?1500:partId?null:5000);
ok(changed&&partOrder.items[0].price===1500&&partOrder.items[1].price===5000&&partOrder.totalPrice===6500,'repriceOrderLower distinguishes comboPartId vs full combo');
console.log(`${p} passed, ${f} failed`); process.exit(f?1:0);
