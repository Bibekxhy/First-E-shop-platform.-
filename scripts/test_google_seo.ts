import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildRobotsTxt,
  buildSitemapXml,
  buildGoogleShoppingFeedXml,
  extractGoogleVerificationToken,
  sanitizeSeoSettings,
  injectHomepageSeoIntoHtml,
  injectCategorySeoIntoHtml,
  injectNotFoundSeoIntoHtml,
  renderStorefrontOgBanner
} from '../src/server/seoEngine.ts';
import { buildProductShareMeta, injectProductMetaIntoHtml } from '../src/server/productMeta.ts';
import { categorySlugFor, findCategoryBySlug, extractCategorySlugFromPathname } from '../src/utils/categorySlug.ts';
import { auditStoreSeo, isCustomHttpsDomain } from '../src/utils/seoAudit.ts';
import { resolveCategories } from '../src/data/categories.ts';
import { goLiveChecks } from '../src/ops/goLiveCheck.ts';

const ORIGIN = 'https://trendwarenepal.com.np';
const BASE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Old Title</title>
    <meta name="description" content="Old description" />
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

const settings: any = {
  shopName: 'Trend Ware Nepal',
  location: 'Kathmandu, Nepal',
  phone: '+9779800000000',
  email: 'hello@trendwarenepal.com.np',
  facebookUrl: 'https://facebook.com/trendwarenepal',
  instagramUrl: 'https://instagram.com/trendwarenepal',
  deliveryFee: 100,
  isDiscountActive: true,
  discountPercent: 10,
  seo: {
    googleSiteVerification: 'abc123XYZ_verifyToken',
    returnDays: 7,
    deliveryMinDays: 1,
    deliveryMaxDays: 3
  }
};

const groups: any[] = [
  {
    id: 'grp_men',
    name: 'Men Jackets',
    category: 'men',
    gender: 'men',
    items: [
      {
        id: 'prod_1',
        groupId: 'grp_men',
        slug: 'mens-denim-jacket-blue',
        name: "Men's Slim Fit Denim Jacket Blue",
        price: 3500,
        category: 'men',
        subcategory: 'Jackets & Coats',
        gender: 'men',
        imageUrl: 'https://cdn.trendwarenepal.com.np/jacket-front.jpg',
        images: ['https://cdn.trendwarenepal.com.np/jacket-front.jpg'],
        backImages: ['https://cdn.trendwarenepal.com.np/jacket-back.jpg'],
        availableSizes: ['M', 'L', 'XL'],
        description: 'Heavyweight cotton denim jacket tailored for Nepal winters with metallic buttons and dual chest pockets.',
        isOutOfStock: false,
        createdAt: '2026-10-01T10:00:00.000Z'
      },
      {
        id: 'prod_2',
        groupId: 'grp_men',
        slug: 'shirt',
        name: 'Shirt',
        price: 1200,
        category: 'men',
        gender: 'men',
        imageUrl: '',
        description: '',
        isOutOfStock: true,
        createdAt: '2026-10-02T10:00:00.000Z'
      }
    ]
  }
];

async function run() {
  // 1. Token extraction & SEO settings sanitization
  assert.equal(
    extractGoogleVerificationToken('<meta name="google-site-verification" content="MyToken_12345-abc" />'),
    'MyToken_12345-abc'
  );
  assert.equal(extractGoogleVerificationToken('MyToken_12345-abc'), 'MyToken_12345-abc');
  assert.equal(extractGoogleVerificationToken('bad <script>alert(1)</script>'), '');
  const sanitized = sanitizeSeoSettings({
    googleSiteVerification: '<meta name="google-site-verification" content="CleanToken9876" />',
    returnDays: 14,
    deliveryMinDays: 4,
    deliveryMaxDays: 2
  });
  assert.equal(sanitized.googleSiteVerification, 'CleanToken9876');
  assert.equal(sanitized.returnDays, 14);
  assert.equal(sanitized.deliveryMaxDays, 4, 'deliveryMaxDays should never be less than deliveryMinDays');

  // 2. Category slugging & lookup
  const categories = resolveCategories(settings);
  assert.equal(categorySlugFor({ id: 'new_arrivals', name: 'New Arrivals' }), 'new-arrivals');
  assert.equal(extractCategorySlugFromPathname('/category/new-arrivals'), 'new-arrivals');
  const catHit = findCategoryBySlug(categories, 'men');
  assert.ok(catHit && catHit.category.id === 'men' && !catHit.needsRedirect);
  const redirectHit = findCategoryBySlug(categories, 'new_arrivals');
  assert.ok(redirectHit && redirectHit.canonicalSlug === 'new-arrivals' && redirectHit.needsRedirect);

  // 3. robots.txt
  const robots = buildRobotsTxt(ORIGIN);
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Allow: \/product\//);
  assert.match(robots, /Allow: \/category\//);
  assert.match(robots, /Disallow: \/api\/ops\//);
  assert.match(robots, /Sitemap: https:\/\/trendwarenepal\.com\.np\/sitemap\.xml/);

  // 4. sitemap.xml with image sitemap
  const sitemap = buildSitemapXml({
    origin: ORIGIN,
    groups,
    settings,
    imgDir: path.resolve('data/img'),
    publicDir: path.resolve('public')
  });
  assert.match(sitemap, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  assert.match(sitemap, /<loc>https:\/\/trendwarenepal\.com\.np\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/trendwarenepal\.com\.np\/category\/men<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/trendwarenepal\.com\.np\/product\/mens-denim-jacket-blue<\/loc>/);
  assert.match(sitemap, /<image:loc>https:\/\/cdn\.trendwarenepal\.com\.np\/jacket-front\.jpg<\/image:loc>/);

  // 5. Google Merchant Center Shopping XML feed
  const feed = buildGoogleShoppingFeedXml({
    origin: ORIGIN,
    groups,
    settings,
    imgDir: path.resolve('data/img'),
    publicDir: path.resolve('public')
  });
  assert.match(feed, /xmlns:g="http:\/\/base\.google\.com\/ns\/1\.0"/);
  assert.match(feed, /<g:price>3500\.00 NPR<\/g:price>/);
  assert.match(feed, /<g:sale_price>3150\.00 NPR<\/g:sale_price>/);
  assert.match(feed, /<g:availability>in_stock<\/g:availability>/);
  assert.match(feed, /<g:additional_image_link>https:\/\/cdn\.trendwarenepal\.com\.np\/jacket-back\.jpg<\/g:additional_image_link>/);
  assert.match(feed, /<g:country>NP<\/g:country>/);
  // Product without photo must be skipped from Google Shopping feed
  assert.doesNotMatch(feed, /<g:id>prod_2<\/g:id>/);

  // 6. Homepage SSR SEO injection
  const homeHtml = injectHomepageSeoIntoHtml({
    templateHtml: BASE_HTML,
    origin: ORIGIN,
    settings,
    groups
  });
  assert.match(homeHtml, /<link rel="canonical" href="https:\/\/trendwarenepal\.com\.np\/" \/>/);
  assert.match(homeHtml, /<meta name="google-site-verification" content="abc123XYZ_verifyToken" \/>/);
  assert.match(homeHtml, /"@type":"ClothingStore"/);
  assert.match(homeHtml, /"@type":"SearchAction"/);
  assert.match(homeHtml, /<noscript>[\s\S]*\/product\/mens-denim-jacket-blue[\s\S]*<\/noscript>/);
  assert.doesNotMatch(homeHtml, /Gemini 4|store manager/i);

  // 7. Category SSR SEO injection
  const catHtml = injectCategorySeoIntoHtml({
    templateHtml: BASE_HTML,
    origin: ORIGIN,
    category: catHit.category,
    canonicalSlug: 'men',
    groups,
    settings
  });
  assert.match(catHtml, /<link rel="canonical" href="https:\/\/trendwarenepal\.com\.np\/category\/men" \/>/);
  assert.match(catHtml, /"@type":"CollectionPage"/);
  assert.match(catHtml, /"@type":"BreadcrumbList"/);
  assert.match(catHtml, /<noscript>[\s\S]*mens-denim-jacket-blue[\s\S]*<\/noscript>/);

  // 8. Upgraded Product SSR Rich Results (AggregateRating + Review + BreadcrumbList + Shipping + Return Policy)
  const meta = buildProductShareMeta({
    product: groups[0].items[0],
    group: groups[0],
    canonicalSlug: 'mens-denim-jacket-blue',
    settings,
    origin: ORIGIN,
    imgDir: path.resolve('data/img'),
    publicDir: path.resolve('public'),
    categoryName: 'Men',
    categorySlug: 'men',
    additionalImages: ['https://cdn.trendwarenepal.com.np/jacket-back.jpg'],
    deliveryFee: 100,
    ratingAvg: 4.8,
    ratingCount: 12,
    reviews: [{ author: 'Suman K.', rating: 5, comment: 'Great denim quality!', createdAt: '2026-10-05T08:00:00Z' }],
    googleSiteVerification: 'abc123XYZ_verifyToken'
  });
  const prodHtml = injectProductMetaIntoHtml(BASE_HTML, meta);
  assert.match(prodHtml, /"@type":"Product"/);
  assert.match(prodHtml, /"@type":"AggregateRating","ratingValue":"4\.8","reviewCount":"12"/);
  assert.match(prodHtml, /"@type":"OfferShippingDetails"/);
  assert.match(prodHtml, /"@type":"MerchantReturnPolicy"/);
  assert.match(prodHtml, /"@type":"BreadcrumbList"/);
  assert.match(prodHtml, /<meta name="google-site-verification" content="abc123XYZ_verifyToken" \/>/);
  assert.match(prodHtml, /<noscript>[\s\S]*Men&#39;s Slim Fit Denim Jacket Blue[\s\S]*<\/noscript>/);

  // 9. Not-found 404 SEO injection
  const notFoundHtml = injectNotFoundSeoIntoHtml({ templateHtml: BASE_HTML, settings });
  assert.match(notFoundHtml, /<meta name="robots" content="noindex, follow" \/>/);

  // 10. Storefront OG Banner rendering via sharp
  const bannerBuf = await renderStorefrontOgBanner({
    settings,
    productsCount: 2,
    deps: { imgDir: path.resolve('data/img'), publicDir: path.resolve('public') }
  });
  assert.ok(Buffer.isBuffer(bannerBuf) && bannerBuf.length > 5000, 'OG storefront JPEG banner should render cleanly');

  // 11. SEO Audit & Go-Live SEO check
  assert.equal(isCustomHttpsDomain(ORIGIN), true);
  assert.equal(isCustomHttpsDomain('https://ais-dev-abc.run.app'), false);
  const audit = auditStoreSeo({
    groups,
    settings,
    origin: ORIGIN,
    appUrl: ORIGIN,
    reviewCountsByProduct: { prod_1: { avg: 4.8, count: 12 } }
  });
  assert.ok(audit.score > 50 && audit.score <= 100);
  assert.equal(audit.summary.totalProducts, 2);
  assert.equal(audit.summary.withPhoto, 1);
  assert.equal(audit.flaggedProducts[0].productId, 'prod_2');

  const glChecks = goLiveChecks({
    isProduction: true,
    env: {
      PAYMENTS_MODE: 'off',
      APP_URL: ORIGIN,
      SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      CREDENTIAL_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    },
    durableConfigured: true,
    credentialSource: 'env',
    emailConfigured: true,
    sessionSecretEnvSet: true,
    seo: { gscVerified: true, productsCount: 10, productsWithoutPhotos: 0 }
  });
  assert.equal(glChecks.length, 2);
  assert.equal(glChecks[0].level, 'ok');
  assert.equal(glChecks[1].name, 'Google Search & SEO Readiness');
  assert.equal(glChecks[1].level, 'ok');

  console.log('ALL GOOGLE SEO TESTS PASSED!');
}

run().catch((err) => {
  console.error('SEO test failed:', err);
  process.exit(1);
});
