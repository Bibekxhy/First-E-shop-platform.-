import type { AnimationKey, StoreSettings } from '../types/store';

export interface AnimationOptionMeta {
  key: AnimationKey;
  title: string;
  description: string;
}

export type AnimationKind = 'keyframe' | 'transition' | 'js-3d';
export type CompositorCost = 'gpu' | 'paint' | 'layout';

export interface AnimationClassMeta {
  className: string;
  groupKey: AnimationKey;
  keyframeName: string;
  targetSelector: string;
  pseudoElement?: '::before' | '::after';
  kind: AnimationKind;
  compositorCost: CompositorCost;
  animatedProps: string;
  components: string[];
  description: string;
  disableMode: 'animation' | 'hide' | 'entrance' | 'stroke' | 'marquee' | 'crown' | 'gold' | 'transition' | 'autoflip';
}

export const ANIMATION_OPTIONS: AnimationOptionMeta[] = [
  {
    key: 'productAutoFlip',
    title: 'Product Auto-Mix & Angles',
    description: 'Smooth optical mix seamlessly transforming across product photos, back views & angles'
  },
  {
    key: 'shopNameBoard',
    title: 'Shop Name Board Motion',
    description: 'Header & menu name marquee scrolling, neon border glow & shimmer'
  },
  {
    key: 'welcomeScreen',
    title: 'Welcome Glow & Enter Pulse',
    description: 'Gold text shine, neon crown/brand aura & Enter button zoom-blink'
  },
  {
    key: 'saleEffects',
    title: 'Sale Board & Ambience',
    description: 'Sale sticker twinkle stars, sheen sweep, pop & floating sale chips'
  },
  {
    key: 'cartAndAssistant',
    title: 'Cart Pulse & AI Ring',
    description: 'Cart add-to-bag pulse badge & Ask AI assistant glowing ring'
  },
  {
    key: 'pageTransitions',
    title: 'Page & Card Transitions',
    description: 'Card hover zoom, smooth drawer/modal fades & UI transitions'
  },
  {
    key: 'orderCelebration',
    title: 'Order Success Celebration',
    description: 'Confetti burst, expanding halo ring & animated check seal on order placed'
  },
  {
    key: 'flyToBag',
    title: 'Fly-to-Bag & Bag Bounce',
    description: 'Product thumbnail arc into the top-right Orders Bag with landing bounce'
  },
  {
    key: 'favouriteHeartPop',
    title: 'Favourite Heart Pop',
    description: 'Springy heart pop & radial sparkle burst when saving favourite items'
  },
  {
    key: 'categoryTabSlide',
    title: 'Category & Tab Motion',
    description: 'Sliding active underline bar & category sticker lift when switching tabs'
  },
  {
    key: 'productCardReveal',
    title: 'Card Reveal & Sale Shimmer',
    description: 'Staggered product card entrance & metallic gleam on discount tags'
  },
  {
    key: 'deliveryTrackerPulse',
    title: 'Live Delivery Tracker Pulse',
    description: 'Flowing progress stream & active stage pulse on live delivery orders'
  }
];

export const ANIMATION_KEYS: AnimationKey[] = ANIMATION_OPTIONS.map((item) => item.key);

export const GROUP_ROOT_CLASS: Record<AnimationKey, string> = {
  shopNameBoard: 'np-no-anim-shop-board',
  welcomeScreen: 'np-no-anim-welcome',
  saleEffects: 'np-no-anim-sale',
  cartAndAssistant: 'np-no-anim-ui',
  pageTransitions: 'np-no-anim-transitions',
  orderCelebration: 'np-no-anim-order-celebration',
  flyToBag: 'np-no-anim-fly-to-bag',
  favouriteHeartPop: 'np-no-anim-favourite-heart',
  categoryTabSlide: 'np-no-anim-category-tabs',
  productCardReveal: 'np-no-anim-card-reveal',
  deliveryTrackerPulse: 'np-no-anim-delivery-tracker',
  productAutoFlip: 'np-no-anim-product-autoflip'
};

export const ANIMATION_CLASS_REGISTRY: AnimationClassMeta[] = [
  // 1. Shop Name Board
  {
    className: 'shop-name-frame-glow',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameFrameGlow',
    targetSelector: '.shop-name-frame-glow',
    kind: 'keyframe',
    compositorCost: 'layout',
    animatedProps: 'box-shadow, border-color',
    components: ['StoreHeader', 'SlideMenuDrawer'],
    description: 'Cycling neon border and outer glow around the shop name board',
    disableMode: 'animation'
  },
  {
    className: 'shop-name-aura-pulse',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameAuraPulse',
    targetSelector: '.shop-name-aura-pulse',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'opacity, filter',
    components: ['StoreHeader', 'SlideMenuDrawer'],
    description: 'Hue-rotating gradient backdrop aura behind the shop name',
    disableMode: 'animation'
  },
  {
    className: 'shop-name-board-blink',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameBoardBlink',
    targetSelector: '.shop-name-board-blink',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'opacity, background',
    components: ['StoreHeader', 'SlideMenuDrawer'],
    description: 'Alternating radial spotlight flashes across the shop name board',
    disableMode: 'hide'
  },
  {
    className: 'shop-name-shimmer',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameShimmer',
    targetSelector: '.shop-name-shimmer',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['StoreHeader', 'SlideMenuDrawer'],
    description: 'Diagonal sheen sweeping across the shop name header box',
    disableMode: 'hide'
  },
  {
    className: 'shop-name-marquee-track',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameGlide',
    targetSelector: '.shop-name-marquee-track',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['StoreHeader'],
    description: 'Continuous horizontal marquee scroll of the shop name in the header',
    disableMode: 'marquee'
  },
  {
    className: 'shop-name-marquee-track--drawer',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameGlide',
    targetSelector: '.shop-name-marquee-track--drawer',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['SlideMenuDrawer'],
    description: 'Faster horizontal marquee scroll inside the slide menu drawer',
    disableMode: 'marquee'
  },
  {
    className: 'shop-name-text-glow',
    groupKey: 'shopNameBoard',
    keyframeName: 'shopNameTextGlow',
    targetSelector: '.shop-name-text-glow',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'filter',
    components: ['StoreHeader', 'SlideMenuDrawer'],
    description: 'Multi-color drop-shadow glow on the shop name text',
    disableMode: 'animation'
  },

  // 2. Welcome Screen
  {
    className: 'np-gold-text',
    groupKey: 'welcomeScreen',
    keyframeName: 'npGoldShine',
    targetSelector: '.np-gold-text',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'background-position',
    components: ['WelcomeScreen'],
    description: 'Animated metallic gold gradient sweep on Welcome brand typography',
    disableMode: 'gold'
  },
  {
    className: 'np-brand-word-1',
    groupKey: 'welcomeScreen',
    keyframeName: 'npBrandWordIn',
    targetSelector: '.np-brand-word-1',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['WelcomeScreen'],
    description: 'First shop name word upward entrance reveal',
    disableMode: 'entrance'
  },
  {
    className: 'np-brand-word-2',
    groupKey: 'welcomeScreen',
    keyframeName: 'npBrandWordIn',
    targetSelector: '.np-brand-word-2',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['WelcomeScreen'],
    description: 'Second shop name word staggered entrance reveal',
    disableMode: 'entrance'
  },
  {
    className: 'np-brand-aura',
    groupKey: 'welcomeScreen',
    keyframeName: 'npBrandAuraBreathe',
    targetSelector: '.np-brand-aura',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'transform, opacity, filter',
    components: ['WelcomeScreen'],
    description: 'Breathing blurred neon aura behind the Welcome Screen brand title',
    disableMode: 'animation'
  },
  {
    className: 'np-brand-text-glow',
    groupKey: 'welcomeScreen',
    keyframeName: 'npBrandTextNeonGlow',
    targetSelector: '.np-brand-text-glow',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'filter',
    components: ['WelcomeScreen'],
    description: 'Color-shifting neon glow filter around the Welcome brand lockup',
    disableMode: 'animation'
  },
  {
    className: 'np-crown-neon',
    groupKey: 'welcomeScreen',
    keyframeName: 'npBrandCrownBreathe',
    targetSelector: '.np-crown-neon',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'transform, filter',
    components: ['WelcomeScreen'],
    description: 'Floating bob and neon glow on the Welcome crown emblem',
    disableMode: 'crown'
  },
  {
    className: 'np-crown-halo',
    groupKey: 'welcomeScreen',
    keyframeName: 'npCrownHaloPulse',
    targetSelector: '.np-crown-halo',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'transform, opacity, filter',
    components: ['WelcomeScreen'],
    description: 'Expanding radial halo pulse behind the Welcome crown emblem',
    disableMode: 'hide'
  },
  {
    className: 'np-swoosh-neon',
    groupKey: 'welcomeScreen',
    keyframeName: 'npSwooshAuraBreathe',
    targetSelector: '.np-swoosh-neon',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'transform, opacity, filter',
    components: ['WelcomeScreen'],
    description: 'Color-cycling glow on the decorative underline swoosh',
    disableMode: 'animation'
  },
  {
    className: 'np-swoosh-halo',
    groupKey: 'welcomeScreen',
    keyframeName: 'npSwooshBarGlow',
    targetSelector: '.np-swoosh-halo',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'transform, opacity, filter',
    components: ['WelcomeScreen'],
    description: 'Breathing gradient light bar underneath the swoosh',
    disableMode: 'hide'
  },
  {
    className: 'np-enter-zoom-blink',
    groupKey: 'welcomeScreen',
    keyframeName: 'npEnterZoomBlink',
    targetSelector: '.np-enter-zoom-blink',
    kind: 'keyframe',
    compositorCost: 'layout',
    animatedProps: 'transform, filter, box-shadow',
    components: ['WelcomeScreen'],
    description: 'Primary ENTER CTA button rhythmic zoom and brightness pulse',
    disableMode: 'animation'
  },
  {
    className: 'np-enter-ring',
    groupKey: 'welcomeScreen',
    keyframeName: 'npEnterRing',
    targetSelector: '.np-enter-ring',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['WelcomeScreen'],
    description: 'Expanding crimson focus ring around the ENTER button',
    disableMode: 'hide'
  },
  {
    className: 'np-enter-sheen',
    groupKey: 'welcomeScreen',
    keyframeName: 'npEnterSweep',
    targetSelector: '.np-enter-sheen',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['WelcomeScreen'],
    description: 'Diagonal glossy highlight sweep across the ENTER button',
    disableMode: 'hide'
  },
  {
    className: 'np-chevron-nudge',
    groupKey: 'welcomeScreen',
    keyframeName: 'npChevronNudge',
    targetSelector: '.np-chevron-nudge',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['WelcomeScreen'],
    description: 'Forward nudge on the ENTER button right arrow badge',
    disableMode: 'animation'
  },
  {
    className: 'np-accent-left',
    groupKey: 'welcomeScreen',
    keyframeName: 'npAccentPulseLeft',
    targetSelector: '.np-accent-left',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['WelcomeScreen'],
    description: 'Left chevron accent pulse flanking the ENTER button',
    disableMode: 'entrance'
  },
  {
    className: 'np-accent-right',
    groupKey: 'welcomeScreen',
    keyframeName: 'npAccentPulseRight',
    targetSelector: '.np-accent-right',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['WelcomeScreen'],
    description: 'Right chevron accent pulse flanking the ENTER button',
    disableMode: 'entrance'
  },

  // 3. Sale Board & Ambience
  {
    className: 'sale-board',
    groupKey: 'saleEffects',
    keyframeName: 'sale-glow',
    targetSelector: '.sale-board',
    kind: 'keyframe',
    compositorCost: 'layout',
    animatedProps: 'box-shadow',
    components: ['SaleBoard', 'SaleBanner'],
    description: 'Pulsing crimson and amber shadow aura around the sale sticker board',
    disableMode: 'animation'
  },
  {
    className: 'sale-pop',
    groupKey: 'saleEffects',
    keyframeName: 'sale-pop',
    targetSelector: '.sale-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['SaleBoard'],
    description: 'Rhythmic scale pulse on the headline discount figure',
    disableMode: 'animation'
  },
  {
    className: 'sale-sheen',
    groupKey: 'saleEffects',
    keyframeName: 'sale-sheen',
    targetSelector: '.sale-sheen',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['SaleBoard'],
    description: 'Glossy light sweep moving across the sale board',
    disableMode: 'hide'
  },
  {
    className: 'sale-star',
    groupKey: 'saleEffects',
    keyframeName: 'sale-twinkle',
    targetSelector: '.sale-star',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['SaleBoard'],
    description: 'Twinkling corner star sparkles decorating the sale board',
    disableMode: 'hide'
  },
  {
    className: 'sale-arrow',
    groupKey: 'saleEffects',
    keyframeName: 'sale-nudge',
    targetSelector: '.sale-arrow',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['SaleBanner'],
    description: 'Forward arrow nudge inside the category sale CTA button',
    disableMode: 'animation'
  },
  {
    className: 'sale-cta',
    groupKey: 'saleEffects',
    keyframeName: 'sale-bounce',
    targetSelector: '.sale-cta',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['SaleBanner'],
    description: 'Gentle vertical bounce on the active sale CTA button',
    disableMode: 'animation'
  },
  {
    className: 'sale-amb-tint',
    groupKey: 'saleEffects',
    keyframeName: 'sale-amb-shift',
    targetSelector: '.sale-amb-tint',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'background-position',
    components: ['SaleAmbience'],
    description: 'Warm shifting gradient wash behind active sale categories',
    disableMode: 'animation'
  },
  {
    className: 'sale-amb-chip',
    groupKey: 'saleEffects',
    keyframeName: 'sale-amb-rise',
    targetSelector: '.sale-amb-chip',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['SaleAmbience'],
    description: 'Floating discount numbers and sale tokens rising across the backdrop',
    disableMode: 'hide'
  },

  // 4. Cart Pulse & AI Assistant
  {
    className: 'cart-icon-pulse',
    groupKey: 'cartAndAssistant',
    keyframeName: 'cartIconPulse',
    targetSelector: '.cart-icon-pulse',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['StoreHeader'],
    description: 'Header bag icon bounce when a product is ordered or added',
    disableMode: 'animation'
  },
  {
    className: 'cart-icon-pulse-ring',
    groupKey: 'cartAndAssistant',
    keyframeName: 'cartRingPulse',
    targetSelector: '.cart-icon-pulse-ring',
    kind: 'keyframe',
    compositorCost: 'layout',
    animatedProps: 'transform, opacity, box-shadow',
    components: ['StoreHeader'],
    description: 'Expanding emerald confirmation ring around the Orders Bag button',
    disableMode: 'hide'
  },
  {
    className: 'cart-badge-pop',
    groupKey: 'cartAndAssistant',
    keyframeName: 'cartBadgePop',
    targetSelector: '.cart-badge-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['StoreHeader'],
    description: 'Scale pop on the header bag item count badge',
    disableMode: 'animation'
  },
  {
    className: 'npai-launch',
    groupKey: 'cartAndAssistant',
    keyframeName: 'npaiRing',
    targetSelector: '.npai-launch::before',
    pseudoElement: '::before',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ChatbotWidget'],
    description: 'Pulsing sky-blue ring around the floating AI assistant button',
    disableMode: 'hide'
  },
  {
    className: 'npai-in',
    groupKey: 'cartAndAssistant',
    keyframeName: 'npaiIn',
    targetSelector: '.npai-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ChatbotWidget'],
    description: 'Smooth message bubble slide-and-scale entrance in the AI chat',
    disableMode: 'entrance'
  },

  // 5. Order Success Celebration
  {
    className: 'np-order-seal-pop',
    groupKey: 'orderCelebration',
    keyframeName: 'npOrderSealPop',
    targetSelector: '.np-order-seal-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderConfirmModal'],
    description: 'Spring pop of the emerald checkmark seal on order confirmation',
    disableMode: 'entrance'
  },
  {
    className: 'np-order-check-draw',
    groupKey: 'orderCelebration',
    keyframeName: 'npOrderCheckDraw',
    targetSelector: '.np-order-check-draw',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'stroke-dashoffset',
    components: ['OrderConfirmModal'],
    description: 'SVG stroke draw animation inside the order confirmation seal',
    disableMode: 'stroke'
  },
  {
    className: 'np-order-ring-expand',
    groupKey: 'orderCelebration',
    keyframeName: 'npOrderRingExpand',
    targetSelector: '.np-order-ring-expand',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderConfirmModal'],
    description: 'Expanding emerald celebration halo behind the confirmation seal',
    disableMode: 'hide'
  },
  {
    className: 'np-order-confetti',
    groupKey: 'orderCelebration',
    keyframeName: 'npOrderConfetti',
    targetSelector: '.np-order-confetti',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderConfirmModal'],
    description: 'Radial confetti burst pieces fired when an order succeeds',
    disableMode: 'hide'
  },
  {
    className: 'np-order-card-rise',
    groupKey: 'orderCelebration',
    keyframeName: 'npOrderCardRise',
    targetSelector: '.np-order-card-rise',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderConfirmModal'],
    description: 'Gentle upward reveal on the placed order summary rows',
    disableMode: 'entrance'
  },

  // 6. Fly-to-Bag & Bag Bounce
  {
    className: 'np-fly-bag-token',
    groupKey: 'flyToBag',
    keyframeName: 'npFlyToBagArc',
    targetSelector: '.np-fly-bag-token',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['FlyToBagLayer'],
    description: 'Parabolic arc of the product thumbnail flying to the Orders Bag',
    disableMode: 'hide'
  },
  {
    className: 'np-bag-land-ring',
    groupKey: 'flyToBag',
    keyframeName: 'npBagLandRing',
    targetSelector: '.np-bag-land-ring',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['FlyToBagLayer'],
    description: 'Impact ring flash when the flying product lands in the Orders Bag',
    disableMode: 'hide'
  },
  {
    className: 'np-bag-land-bounce',
    groupKey: 'flyToBag',
    keyframeName: 'npBagLandBounce',
    targetSelector: '.np-bag-land-bounce',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['StoreHeader'],
    description: 'Orders Bag button spring bounce upon receiving a product',
    disableMode: 'animation'
  },
  {
    className: 'np-bag-icon-squish',
    groupKey: 'flyToBag',
    keyframeName: 'npBagIconSquish',
    targetSelector: '.np-bag-icon-squish',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['StoreHeader'],
    description: 'Squash-and-stretch icon impulse inside the Orders Bag on landing',
    disableMode: 'animation'
  },
  {
    className: 'np-add-bag-liquid-bounce',
    groupKey: 'flyToBag',
    keyframeName: 'npAddBagLiquidBounce',
    targetSelector: '.np-add-bag-liquid-bounce',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['QuickBuySheet', 'OrderConfirmModal', 'ProductFullViewModal', 'ComboDetailModal'],
    description: 'Smooth liquid squash-and-stretch bounce on Add to Bag buttons when items are added',
    disableMode: 'animation'
  },
  {
    className: 'np-add-bag-liquid-sheen',
    groupKey: 'flyToBag',
    keyframeName: 'npAddBagLiquidSheen',
    targetSelector: '.np-add-bag-liquid-sheen',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['QuickBuySheet', 'OrderConfirmModal', 'ProductFullViewModal', 'ComboDetailModal'],
    description: 'Translucent glossy liquid highlight wave sweeping across Add to Bag buttons on add',
    disableMode: 'hide'
  },
  {
    className: 'np-add-bag-icon-liquid',
    groupKey: 'flyToBag',
    keyframeName: 'npAddBagIconLiquid',
    targetSelector: '.np-add-bag-icon-liquid',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['QuickBuySheet', 'OrderConfirmModal', 'ProductFullViewModal', 'ComboDetailModal'],
    description: 'Elastic droplet pop on the checkmark icon inside Add to Bag buttons on success',
    disableMode: 'animation'
  },

  // 7. Favourite Heart Pop
  {
    className: 'np-heart-pop',
    groupKey: 'favouriteHeartPop',
    keyframeName: 'npHeartPop',
    targetSelector: '.np-heart-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['ProductCatalog', 'ComboDetailModal'],
    description: 'Elastic scale pop when saving a product as a favourite',
    disableMode: 'animation'
  },
  {
    className: 'np-heart-burst-ring',
    groupKey: 'favouriteHeartPop',
    keyframeName: 'npHeartBurstRing',
    targetSelector: '.np-heart-burst-ring',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['HeartBurst'],
    description: 'Expanding ring ripple triggered when hearting a product',
    disableMode: 'hide'
  },
  {
    className: 'np-heart-burst-dot',
    groupKey: 'favouriteHeartPop',
    keyframeName: 'npHeartBurstDot',
    targetSelector: '.np-heart-burst-dot',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['HeartBurst'],
    description: 'Radial sparkle particles radiating around the favourite icon',
    disableMode: 'hide'
  },

  // 8. Category & Tab Motion
  {
    className: 'np-cat-active-bar',
    groupKey: 'categoryTabSlide',
    keyframeName: 'npCatBarIn',
    targetSelector: '.np-cat-active-bar',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog'],
    description: 'Active category underline indicator scaling into view',
    disableMode: 'animation'
  },
  {
    className: 'np-cat-sticker-pop',
    groupKey: 'categoryTabSlide',
    keyframeName: 'npCatStickerPop',
    targetSelector: '.np-cat-sticker-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['ProductCatalog'],
    description: 'Selected category sticker playful lift and bounce',
    disableMode: 'animation'
  },
  {
    className: 'np-subcat-slider',
    groupKey: 'categoryTabSlide',
    keyframeName: 'transition(transform, width)',
    targetSelector: '.np-subcat-slider',
    kind: 'transition',
    compositorCost: 'layout',
    animatedProps: 'transform, width',
    components: ['ProductCatalog'],
    description: 'Sliding indicator bar beneath active sub-category pills',
    disableMode: 'transition'
  },
  {
    className: 'subcat-slide-left',
    groupKey: 'categoryTabSlide',
    keyframeName: 'subcatSlideInLeft',
    targetSelector: '.subcat-slide-left',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog', 'OwnerHubPortal'],
    description: 'Horizontal slide-in when swiping to the next sub-category',
    disableMode: 'animation'
  },
  {
    className: 'subcat-slide-right',
    groupKey: 'categoryTabSlide',
    keyframeName: 'subcatSlideInRight',
    targetSelector: '.subcat-slide-right',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog', 'OwnerHubPortal'],
    description: 'Horizontal slide-in when swiping to the previous sub-category',
    disableMode: 'animation'
  },

  // 9. Card Reveal & Sale Shimmer
  {
    className: 'np-card-reveal',
    groupKey: 'productCardReveal',
    keyframeName: 'npCardReveal',
    targetSelector: '.np-card-reveal',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog'],
    description: 'Staggered fade-and-rise reveal for product catalog cards',
    disableMode: 'entrance'
  },
  {
    className: 'np-badge-shimmer',
    groupKey: 'productCardReveal',
    keyframeName: 'npBadgeShimmer',
    targetSelector: '.np-badge-shimmer::after',
    pseudoElement: '::after',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog'],
    description: 'Metallic gleam sweep across product discount percentage badges',
    disableMode: 'hide'
  },

  // 10. Live Delivery Tracker Pulse
  {
    className: 'np-delivery-stream',
    groupKey: 'deliveryTrackerPulse',
    keyframeName: 'npDeliveryStream',
    targetSelector: '.np-delivery-stream',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['DeliveryProgressBar'],
    description: 'Continuous flowing light stream inside live delivery progress bars',
    disableMode: 'hide'
  },
  {
    className: 'np-delivery-dot-pulse',
    groupKey: 'deliveryTrackerPulse',
    keyframeName: 'npDeliveryDotPulse',
    targetSelector: '.np-delivery-dot-pulse',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['DeliveryProgressBar'],
    description: 'Expanding live beacon pulse on the active order milestone node',
    disableMode: 'hide'
  },
  {
    className: 'np-delivery-icon-truck',
    groupKey: 'deliveryTrackerPulse',
    keyframeName: 'npDeliveryTruckCruise',
    targetSelector: '.np-delivery-icon-truck',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['DeliveryProgressBar'],
    description: 'Gentle cruising motion on the out-for-delivery truck icon',
    disableMode: 'entrance'
  },
  {
    className: 'np-delivery-icon-live',
    groupKey: 'deliveryTrackerPulse',
    keyframeName: 'npDeliveryIconLive',
    targetSelector: '.np-delivery-icon-live',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['DeliveryProgressBar'],
    description: 'Subtle breathing scale on the current delivery milestone icon',
    disableMode: 'entrance'
  },

  // 11. Page & Card Transitions
  {
    className: 'animate-in',
    groupKey: 'pageTransitions',
    keyframeName: 'npTwEnter',
    targetSelector: '.animate-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['Modals', 'Drawers', 'Toasts'],
    description: 'Shared entrance fade, zoom, and slide-in transition for overlays',
    disableMode: 'entrance'
  },
  {
    className: 'edit-modal-spring-in',
    groupKey: 'pageTransitions',
    keyframeName: 'editModalSpringIn',
    targetSelector: '.edit-modal-spring-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['EditProductModal'],
    description: 'Spring entrance animation for the Owner product edit dialog',
    disableMode: 'entrance'
  },
  {
    className: 'edit-save-orb',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveOrbPop',
    targetSelector: '.edit-save-orb',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['EditProductModal'],
    description: 'Confirmation badge orb pop when product changes are saved',
    disableMode: 'entrance'
  },
  {
    className: 'edit-save-check',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveCheckDraw',
    targetSelector: '.edit-save-check',
    kind: 'keyframe',
    compositorCost: 'paint',
    animatedProps: 'stroke-dashoffset',
    components: ['EditProductModal'],
    description: 'SVG checkmark stroke draw inside the saved product orb',
    disableMode: 'stroke'
  },
  {
    className: 'edit-save-ring-1',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveRingExpand',
    targetSelector: '.edit-save-ring-1',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['EditProductModal'],
    description: 'Primary expanding ring burst on product save confirmation',
    disableMode: 'hide'
  },
  {
    className: 'edit-save-ring-2',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveRingExpand',
    targetSelector: '.edit-save-ring-2',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['EditProductModal'],
    description: 'Secondary delayed ring burst on product save confirmation',
    disableMode: 'hide'
  },
  {
    className: 'edit-save-sparkle',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveSparklePop',
    targetSelector: '.edit-save-sparkle',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['EditProductModal'],
    description: 'Sparkle burst particles around the saved product confirmation',
    disableMode: 'hide'
  },
  {
    className: 'edit-save-chip',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveChipUp',
    targetSelector: '.edit-save-chip',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['EditProductModal'],
    description: 'Saved confirmation status chip sliding smoothly upward',
    disableMode: 'entrance'
  },
  {
    className: 'edit-save-sweep',
    groupKey: 'pageTransitions',
    keyframeName: 'editSaveSweepFill',
    targetSelector: '.edit-save-sweep',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['EditProductModal'],
    description: 'Horizontal sweep fill bar during product save confirmation',
    disableMode: 'animation'
  },
  {
    className: 'owner-card-saved-flash',
    groupKey: 'pageTransitions',
    keyframeName: 'ownerCardSavedGlow',
    targetSelector: '.owner-card-saved-flash',
    kind: 'keyframe',
    compositorCost: 'layout',
    animatedProps: 'transform, box-shadow, border-color',
    components: ['OwnerHubPortal'],
    description: 'Emerald highlight glow flash on a freshly edited product card',
    disableMode: 'entrance'
  },
  {
    className: 'owner-card-sheen',
    groupKey: 'pageTransitions',
    keyframeName: 'ownerCardSheen',
    targetSelector: '.owner-card-sheen',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal'],
    description: 'Diagonal sheen sweep over a newly saved product card',
    disableMode: 'hide'
  },
  {
    className: 'np-home-theme-img',
    groupKey: 'pageTransitions',
    keyframeName: 'theme-fade',
    targetSelector: '.np-home-theme-img',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'opacity',
    components: ['HomeThemeBackground'],
    description: 'Cross-fade entrance for Welcome Screen home background imagery',
    disableMode: 'entrance'
  },
  {
    className: 'np-owner-error-shake',
    groupKey: 'pageTransitions',
    keyframeName: 'npOwnerErrorShake',
    targetSelector: '.np-owner-error-shake',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['OwnerHubPortal', 'OwnerAuthModal', 'OwnerApprovalPanel'],
    description: 'Damped horizontal error shake on Owner Hub validation, login, backup code, or empty search failures',
    disableMode: 'entrance'
  },
  {
    className: 'np-input-dissolve-ghost',
    groupKey: 'pageTransitions',
    keyframeName: 'npInputClearDissolve',
    targetSelector: '.np-input-dissolve-ghost',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity, filter',
    components: ['OwnerHubPortal', 'OwnerAuthModal'],
    description: 'Soft blur-and-drift ghost dissolve of outgoing text when clearing Owner Hub inputs',
    disableMode: 'hide'
  },
  {
    className: 'np-clear-btn-in',
    groupKey: 'pageTransitions',
    keyframeName: 'npClearBtnIn',
    targetSelector: '.np-clear-btn-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal', 'OwnerAuthModal'],
    description: 'Crisp scale-and-fade entrance for Owner Hub input clear button',
    disableMode: 'entrance'
  },
  {
    className: 'np-clear-btn-dissolve',
    groupKey: 'pageTransitions',
    keyframeName: 'npClearBtnDissolve',
    targetSelector: '.np-clear-btn-dissolve',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity, filter',
    components: ['OwnerHubPortal', 'OwnerAuthModal'],
    description: 'Rotating blur dissolve exit for the Owner Hub input clear button after triggering clear',
    disableMode: 'hide'
  },
  {
    className: 'np-menu-morph-down',
    groupKey: 'pageTransitions',
    keyframeName: 'npMenuMorphDown',
    targetSelector: '.np-menu-morph-down',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity, filter',
    components: ['OwnerHubPortal'],
    description: 'Origin-anchored downward morph expansion for Owner Hub drop-down menus',
    disableMode: 'entrance'
  },
  {
    className: 'np-menu-morph-up',
    groupKey: 'pageTransitions',
    keyframeName: 'npMenuMorphUp',
    targetSelector: '.np-menu-morph-up',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity, filter',
    components: ['OwnerHubPortal', 'OwnerBottomNav'],
    description: 'Origin-anchored upward morph expansion for Owner Hub upward action and upload menus',
    disableMode: 'entrance'
  },
  {
    className: 'np-menu-morph-item',
    groupKey: 'pageTransitions',
    keyframeName: 'npMenuMorphItemIn',
    targetSelector: '.np-menu-morph-item',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal', 'OwnerBottomNav'],
    description: 'Staggered entrance of rows inside Owner Hub morphing drop-down menus',
    disableMode: 'entrance'
  },
  {
    className: 'np-morph-icon-layer',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(transform, opacity)',
    targetSelector: '.np-morph-icon-layer',
    kind: 'transition',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal', 'OwnerBottomNav', 'CraftMotionPrimitives'],
    description: 'Layered rotate-and-scale icon cross-morph on drop-down menu and copy buttons',
    disableMode: 'transition'
  },
  // High-Craft 21-Transition Suite
  {
    className: 'np-seg-pill',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(transform, width)',
    targetSelector: '.np-seg-pill',
    kind: 'transition',
    compositorCost: 'gpu',
    animatedProps: 'transform, width',
    components: ['CraftMotionPrimitives', 'OwnerHubPortal', 'OrderManagementModal', 'CustomerOrdersModal'],
    description: 'Spring-eased magnetic sliding indicator pill for segmented filter controls',
    disableMode: 'transition'
  },
  {
    className: 'np-odometer-roll-up',
    groupKey: 'pageTransitions',
    keyframeName: 'npOdometerRollUp',
    targetSelector: '.np-odometer-roll-up',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'OwnerHubPortal', 'OrderManagementModal', 'CustomerOrdersModal', 'OrderConfirmModal', 'StoreHeader'],
    description: 'Vertical odometer roll-up transition when prices, totals, or KPI counts increase',
    disableMode: 'entrance'
  },
  {
    className: 'np-odometer-roll-down',
    groupKey: 'pageTransitions',
    keyframeName: 'npOdometerRollDown',
    targetSelector: '.np-odometer-roll-down',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'OwnerHubPortal', 'OrderManagementModal', 'CustomerOrdersModal', 'OrderConfirmModal', 'StoreHeader'],
    description: 'Vertical odometer roll-down transition when prices, totals, or KPI counts decrease',
    disableMode: 'entrance'
  },
  {
    className: 'np-action-morph-in',
    groupKey: 'pageTransitions',
    keyframeName: 'npActionMorphIn',
    targetSelector: '.np-action-morph-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'AddProductModal', 'EditProductModal', 'DeleteConfirmModal'],
    description: 'Inline button content morph across idle, saving, saved, and error states',
    disableMode: 'entrance'
  },
  {
    className: 'np-action-check-pop',
    groupKey: 'pageTransitions',
    keyframeName: 'npActionCheckPop',
    targetSelector: '.np-action-check-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'AddProductModal', 'EditProductModal', 'DeleteConfirmModal'],
    description: 'Spring pop for checkmark confirmation inside morphed action buttons',
    disableMode: 'entrance'
  },
  {
    className: 'np-card-collapse-out',
    groupKey: 'pageTransitions',
    keyframeName: 'npCardCollapseOut',
    targetSelector: '.np-card-collapse-out',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal', 'DeleteConfirmModal', 'EditProductModal'],
    description: 'Smooth shrink-and-dissolve exit when archiving or deleting inventory cards',
    disableMode: 'hide'
  },
  {
    className: 'np-dropzone-lift',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(transform, box-shadow)',
    targetSelector: '.np-dropzone-lift',
    kind: 'transition',
    compositorCost: 'gpu',
    animatedProps: 'transform, box-shadow, border-color',
    components: ['SidePhotoSlot', 'AddProductModal'],
    description: 'Magnetic lift and highlight feedback while dragging product photos over dropzones',
    disableMode: 'transition'
  },
  {
    className: 'np-thumb-settle',
    groupKey: 'pageTransitions',
    keyframeName: 'npThumbSettle',
    targetSelector: '.np-thumb-settle',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['SidePhotoSlot', 'AddProductModal', 'EditProductModal', 'ProductCodeDetailsModal'],
    description: 'Staggered spring settle for newly uploaded or previewed product thumbnails',
    disableMode: 'entrance'
  },
  {
    className: 'np-bulk-bar-rise',
    groupKey: 'pageTransitions',
    keyframeName: 'npBulkBarRise',
    targetSelector: '.np-bulk-bar-rise',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal'],
    description: 'Docking spring entrance for the Owner Hub bulk-selection floating action bar',
    disableMode: 'entrance'
  },
  {
    className: 'np-copy-ripple',
    groupKey: 'pageTransitions',
    keyframeName: 'npCopyRipple',
    targetSelector: '.np-copy-ripple',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'ProductCodeDetailsModal', 'OrderManagementModal', 'CustomerOrdersModal', 'OrderConfirmModal'],
    description: 'Expanding emerald ink ripple around clipboard copy controls on confirmation',
    disableMode: 'hide'
  },
  {
    className: 'np-copy-tag-float',
    groupKey: 'pageTransitions',
    keyframeName: 'npCopyTagFloat',
    targetSelector: '.np-copy-tag-float',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'ProductCodeDetailsModal', 'OrderManagementModal', 'CustomerOrdersModal', 'OrderConfirmModal'],
    description: 'Floating Copied pill rising gently above clipboard triggers',
    disableMode: 'hide'
  },
  {
    className: 'np-status-pill-morph',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(background-color, color, border-color)',
    targetSelector: '.np-status-pill-morph',
    kind: 'transition',
    compositorCost: 'paint',
    animatedProps: 'background-color, color, border-color',
    components: ['OrderManagementModal', 'CustomerOrdersModal'],
    description: 'Smooth color and border morph as orders advance through fulfillment stages',
    disableMode: 'transition'
  },
  {
    className: 'np-status-icon-pop',
    groupKey: 'pageTransitions',
    keyframeName: 'npStatusIconPop',
    targetSelector: '.np-status-icon-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderManagementModal', 'CustomerOrdersModal'],
    description: 'Crisp icon pop inside morphed order status badges',
    disableMode: 'entrance'
  },
  {
    className: 'np-order-slide-in',
    groupKey: 'pageTransitions',
    keyframeName: 'npOrderSlideIn',
    targetSelector: '.np-order-slide-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderManagementModal'],
    description: 'Slide-in reveal with highlight sweep when a live order arrives in the queue',
    disableMode: 'entrance'
  },
  {
    className: 'np-order-beacon',
    groupKey: 'pageTransitions',
    keyframeName: 'npOrderBeaconRing',
    targetSelector: '.np-order-beacon::after',
    pseudoElement: '::after',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderManagementModal'],
    description: 'Live pulsing beacon indicator for newly placed orders awaiting acceptance',
    disableMode: 'hide'
  },
  {
    className: 'np-accordion-grid',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(grid-template-rows, opacity)',
    targetSelector: '.np-accordion-grid',
    kind: 'transition',
    compositorCost: 'layout',
    animatedProps: 'grid-template-rows, opacity',
    components: ['CraftMotionPrimitives', 'OrderManagementModal', 'CustomerOrdersModal'],
    description: 'Smooth CSS grid-row height physics for expandable order items and receipt drawers',
    disableMode: 'transition'
  },
  {
    className: 'np-toast-stack-item',
    groupKey: 'pageTransitions',
    keyframeName: 'npToastStackIn',
    targetSelector: '.np-toast-stack-item',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['CraftMotionPrimitives', 'App'],
    description: 'Depth-stacked entrance and swipe-to-dismiss motion for notification toasts',
    disableMode: 'entrance'
  },
  {
    className: 'np-modal-origin-in',
    groupKey: 'pageTransitions',
    keyframeName: 'npModalOriginIn',
    targetSelector: '.np-modal-origin-in',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerToolShell', 'OrderManagementModal', 'OrderConfirmModal', 'ProductFullViewModal', 'AddProductModal', 'EditProductModal', 'DeleteConfirmModal', 'ProductCodeDetailsModal'],
    description: 'Shared-element origin-anchored expansion for dialogs and detail sheets',
    disableMode: 'entrance'
  },
  {
    className: 'np-tab-drift-right',
    groupKey: 'pageTransitions',
    keyframeName: 'npTabDriftRight',
    targetSelector: '.np-tab-drift-right',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal', 'OrderManagementModal', 'CustomerOrdersModal'],
    description: 'Subtle rightward directional cross-fade drift when advancing filter tabs',
    disableMode: 'entrance'
  },
  {
    className: 'np-tab-drift-left',
    groupKey: 'pageTransitions',
    keyframeName: 'npTabDriftLeft',
    targetSelector: '.np-tab-drift-left',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OwnerHubPortal', 'OrderManagementModal', 'CustomerOrdersModal'],
    description: 'Subtle leftward directional cross-fade drift when moving back through filter tabs',
    disableMode: 'entrance'
  },
  {
    className: 'np-img-cross-dissolve',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(opacity, transform)',
    targetSelector: '.np-img-cross-dissolve',
    kind: 'transition',
    compositorCost: 'gpu',
    animatedProps: 'opacity, transform',
    components: ['LazyProductImage'],
    description: 'Smooth shimmer-to-image cross-dissolve and settle scale on product image load',
    disableMode: 'transition'
  },
  {
    className: 'np-size-chip-pop',
    groupKey: 'pageTransitions',
    keyframeName: 'npSizeChipPop',
    targetSelector: '.np-size-chip-pop',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform',
    components: ['ProductCatalog', 'OrderConfirmModal', 'ProductFullViewModal'],
    description: 'Tactile spring press bounce when selecting a clothing size chip',
    disableMode: 'animation'
  },
  {
    className: 'np-size-ink-ring',
    groupKey: 'pageTransitions',
    keyframeName: 'npSizeInkRing',
    targetSelector: '.np-size-ink-ring',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog', 'OrderConfirmModal', 'ProductFullViewModal'],
    description: 'Expanding ink confirmation ring around selected size chips',
    disableMode: 'hide'
  },
  {
    className: 'np-bag-stepper-morph',
    groupKey: 'pageTransitions',
    keyframeName: 'npBagStepperMorph',
    targetSelector: '.np-bag-stepper-morph',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['ProductCatalog', 'OrderConfirmModal'],
    description: 'Liquid state morph transitioning Order CTA into an inline quantity stepper',
    disableMode: 'entrance'
  },
  {
    className: 'np-promo-shimmer-sweep',
    groupKey: 'pageTransitions',
    keyframeName: 'npPromoShimmerSweep',
    targetSelector: '.np-promo-shimmer-sweep::after',
    pseudoElement: '::after',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderConfirmModal'],
    description: 'Golden shimmer sweep across the discount bar when a valid promo code applies',
    disableMode: 'hide'
  },
  {
    className: 'np-promo-confetti-dot',
    groupKey: 'pageTransitions',
    keyframeName: 'npPromoConfettiBurst',
    targetSelector: '.np-promo-confetti-dot',
    kind: 'keyframe',
    compositorCost: 'gpu',
    animatedProps: 'transform, opacity',
    components: ['OrderConfirmModal'],
    description: 'Celebratory sparkle confetti particles emitted when a promo code succeeds',
    disableMode: 'hide'
  },
  {
    className: 'np-header-glass-elevated',
    groupKey: 'pageTransitions',
    keyframeName: 'transition(backdrop-filter, box-shadow, background-color)',
    targetSelector: '.np-header-glass-elevated',
    kind: 'transition',
    compositorCost: 'paint',
    animatedProps: 'backdrop-filter, box-shadow, background-color',
    components: ['StoreHeader'],
    description: 'Scroll-reactive frosted glass blur and hairline shadow elevation on sticky header',
    disableMode: 'transition'
  },

  // 12. Product Auto-Mix
  {
    className: 'np-product-autoflip',
    groupKey: 'productAutoFlip',
    keyframeName: 'transition(opacity & transform 1250ms)',
    targetSelector: '.np-product-autoflip',
    kind: 'js-3d',
    compositorCost: 'gpu',
    animatedProps: 'opacity, transform',
    components: ['ProductCardImageGallery', 'ComboCardMedia', 'ProductCatalog'],
    description: 'Smooth optical mix seamlessly blending across product photos, angles & combo pieces',
    disableMode: 'autoflip'
  }
];

export const ANIMATION_CLASS_MAP: Record<string, AnimationClassMeta> = Object.fromEntries(
  ANIMATION_CLASS_REGISTRY.map((entry) => [entry.className, entry])
);

export const isAnimationRemoved = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations'> | null | undefined,
  key: AnimationKey
): boolean => {
  if (!settings) return false;
  return Boolean(settings.removeAnimation || settings.removedAnimations?.[key]);
};

export const isAnimationClassDisabled = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'> | null | undefined,
  className: string,
  groupKey?: AnimationKey
): boolean => {
  if (!settings) return false;
  if (settings.removeAnimation) return true;
  const resolvedGroup = groupKey ?? ANIMATION_CLASS_MAP[className]?.groupKey;
  if (resolvedGroup && settings.removedAnimations?.[resolvedGroup]) return true;
  return Boolean(settings.disabledAnimationClasses?.[className]);
};

export const countRemovedAnimations = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations'> | null | undefined
): number => {
  if (!settings) return 0;
  if (settings.removeAnimation) return ANIMATION_KEYS.length;
  return ANIMATION_KEYS.filter((k) => Boolean(settings.removedAnimations?.[k])).length;
};

export const countDisabledAnimationClasses = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'> | null | undefined
): number => {
  if (!settings) return 0;
  return ANIMATION_CLASS_REGISTRY.filter((entry) =>
    isAnimationClassDisabled(settings, entry.className, entry.groupKey)
  ).length;
};

export const buildNextAnimationSettings = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'>,
  key: AnimationKey,
  remove: boolean
): Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'> => {
  const nextMap: Partial<Record<AnimationKey, boolean>> = {};
  for (const k of ANIMATION_KEYS) {
    nextMap[k] = k === key ? remove : isAnimationRemoved(settings, k);
  }
  const nextClasses: Record<string, boolean> = { ...(settings.disabledAnimationClasses || {}) };
  for (const entry of ANIMATION_CLASS_REGISTRY) {
    if (entry.groupKey === key) {
      delete nextClasses[entry.className];
    }
  }
  const allRemoved = ANIMATION_KEYS.every((k) => Boolean(nextMap[k]));
  return {
    removeAnimation: allRemoved,
    removedAnimations: nextMap,
    disabledAnimationClasses: nextClasses
  };
};

export const buildToggleAnimationClassSettings = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'>,
  className: string,
  disable: boolean
): Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'> => {
  const meta = ANIMATION_CLASS_MAP[className];
  if (!meta) {
    const nextClasses = { ...(settings.disabledAnimationClasses || {}) };
    if (disable) nextClasses[className] = true;
    else delete nextClasses[className];
    return {
      removeAnimation: Boolean(settings.removeAnimation),
      removedAnimations: { ...(settings.removedAnimations || {}) },
      disabledAnimationClasses: nextClasses
    };
  }

  const nextGroups: Partial<Record<AnimationKey, boolean>> = {};
  for (const k of ANIMATION_KEYS) {
    nextGroups[k] = isAnimationRemoved(settings, k);
  }
  const nextClasses: Record<string, boolean> = { ...(settings.disabledAnimationClasses || {}) };

  if (disable) {
    nextClasses[className] = true;
  } else {
    // If master removeAnimation or this class's group was toggled off as a whole,
    // convert only this group to explicit sibling class overrides so this single class turns ON cleanly.
    if (nextGroups[meta.groupKey]) {
      nextGroups[meta.groupKey] = false;
      for (const entry of ANIMATION_CLASS_REGISTRY) {
        if (entry.groupKey === meta.groupKey && entry.className !== className) {
          nextClasses[entry.className] = true;
        }
      }
    }
    delete nextClasses[className];
  }

  const allRemoved = ANIMATION_KEYS.every((k) => Boolean(nextGroups[k]));
  return {
    removeAnimation: allRemoved,
    removedAnimations: nextGroups,
    disabledAnimationClasses: nextClasses
  };
};

export const buildAllAnimationsRemoved = (
  removeAll: boolean
): Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'> => {
  if (!removeAll) {
    return { removeAnimation: false, removedAnimations: {}, disabledAnimationClasses: {} };
  }
  const allTrue: Partial<Record<AnimationKey, boolean>> = {};
  for (const k of ANIMATION_KEYS) {
    allTrue[k] = true;
  }
  return { removeAnimation: true, removedAnimations: allTrue, disabledAnimationClasses: {} };
};

export const buildAnimationOverrideCss = (
  settings: Pick<StoreSettings, 'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'> | null | undefined
): string => {
  if (!settings || settings.removeAnimation) return '';
  const disabledMap = settings.disabledAnimationClasses;
  if (!disabledMap) return '';

  const rules: string[] = [];
  for (const entry of ANIMATION_CLASS_REGISTRY) {
    if (settings.removedAnimations?.[entry.groupKey]) continue;
    if (!disabledMap[entry.className]) continue;
    const sel = `html body ${entry.targetSelector}`;
    switch (entry.disableMode) {
      case 'hide':
        rules.push(`${sel} { animation: none !important; display: none !important; opacity: 0 !important; will-change: auto !important; }`);
        break;
      case 'entrance':
        rules.push(`${sel} { animation: none !important; opacity: 1 !important; transform: none !important; will-change: auto !important; }`);
        break;
      case 'stroke':
        rules.push(`${sel} { animation: none !important; stroke-dashoffset: 0 !important; will-change: auto !important; }`);
        break;
      case 'marquee':
        rules.push(
          `${sel} { animation: none !important; display: block !important; width: 100% !important; padding-left: 0 !important; transform: none !important; text-align: center !important; overflow: hidden !important; text-overflow: ellipsis !important; will-change: auto !important; }`
        );
        break;
      case 'crown':
        rules.push(
          `${sel} { animation: none !important; transform: rotate(10deg) !important; filter: drop-shadow(0 1px 4px rgba(212, 175, 55, 0.45)) !important; will-change: auto !important; }`
        );
        break;
      case 'gold':
        rules.push(`${sel} { animation: none !important; background-position: 0 0, 50% 0 !important; will-change: auto !important; }`);
        break;
      case 'transition':
        rules.push(`${sel} { transition: none !important; animation: none !important; will-change: auto !important; }`);
        break;
      case 'autoflip':
        rules.push(
          `${sel}, ${sel} * { transition: none !important; animation: none !important; will-change: auto !important; }`
        );
        break;
      default:
        rules.push(`${sel} { animation: none !important; transform: none !important; will-change: auto !important; }`);
        break;
    }
  }
  return rules.join('\n');
};

const ANIMATE_IN_MODIFIER_CLASSES = [
  'animate-in',
  'fade-in',
  'zoom-in',
  'zoom-in-95',
  'slide-in-from-top',
  'slide-in-from-top-2',
  'slide-in-from-top-4',
  'slide-in-from-bottom',
  'slide-in-from-left',
  'slide-in-from-right'
];

const TRACKED_ANIMATION_CLASS_SET = new Set<string>([
  ...ANIMATION_CLASS_REGISTRY.map((entry) => entry.className),
  'np-subcat-slider--moving'
]);

/**
 * Pure transient one-shot animation classes that can be safely removed as soon as
 * their animation/transition completes without disturbing persistent layout or forwards opacity:0 states.
 */
const TRANSIENT_CLASSES_BY_KEYFRAME: Record<string, string[]> = {
  npTwEnter: ANIMATE_IN_MODIFIER_CLASSES,
  subcatSlideInLeft: ['subcat-slide-left'],
  subcatSlideInRight: ['subcat-slide-right'],
  npCardReveal: ['np-card-reveal'],
  npCatStickerPop: ['np-cat-sticker-pop'],
  npHeartPop: ['np-heart-pop'],
  cartIconPulse: ['cart-icon-pulse'],
  cartRingPulse: ['cart-icon-pulse-ring'],
  cartBadgePop: ['cart-badge-pop'],
  npBagLandBounce: ['np-bag-land-bounce'],
  npBagIconSquish: ['np-bag-icon-squish'],
  npAddBagLiquidBounce: ['np-add-bag-liquid-bounce'],
  npAddBagIconLiquid: ['np-add-bag-icon-liquid'],
  ownerCardSavedGlow: ['owner-card-saved-flash'],
  editModalSpringIn: ['edit-modal-spring-in'],
  npaiIn: ['npai-in'],
  npOwnerErrorShake: ['np-owner-error-shake'],
  npClearBtnIn: ['np-clear-btn-in'],
  npMenuMorphDown: ['np-menu-morph-down'],
  npMenuMorphUp: ['np-menu-morph-up'],
  npMenuMorphItemIn: ['np-menu-morph-item'],
  npOdometerRollUp: ['np-odometer-roll-up'],
  npOdometerRollDown: ['np-odometer-roll-down'],
  npActionMorphIn: ['np-action-morph-in'],
  npActionCheckPop: ['np-action-check-pop'],
  npThumbSettle: ['np-thumb-settle'],
  npBulkBarRise: ['np-bulk-bar-rise'],
  npStatusIconPop: ['np-status-icon-pop'],
  npOrderSlideIn: ['np-order-slide-in'],
  npToastStackIn: ['np-toast-stack-item'],
  npModalOriginIn: ['np-modal-origin-in'],
  npTabDriftRight: ['np-tab-drift-right'],
  npTabDriftLeft: ['np-tab-drift-left'],
  npSizeChipPop: ['np-size-chip-pop'],
  npBagStepperMorph: ['np-bag-stepper-morph']
};

/**
 * Finite keyframes whose `will-change` compositor hint should be released once finished.
 * Infinite/looping keyframes are intentionally excluded so they stay GPU-promoted while active.
 */
const FINITE_KEYFRAMES = new Set<string>([
  ...Object.keys(TRANSIENT_CLASSES_BY_KEYFRAME),
  'npBrandWordIn',
  'npOrderSealPop',
  'npOrderCheckDraw',
  'npOrderRingExpand',
  'npOrderConfetti',
  'npOrderCardRise',
  'npFlyToBagArc',
  'npBagLandRing',
  'npAddBagLiquidSheen',
  'npHeartBurstRing',
  'npHeartBurstDot',
  'npCatBarIn',
  'editSaveOrbPop',
  'editSaveCheckDraw',
  'editSaveRingExpand',
  'editSaveSparklePop',
  'editSaveChipUp',
  'editSaveSweepFill',
  'ownerCardSheen',
  'theme-fade',
  'npInputClearDissolve',
  'npClearBtnDissolve',
  'npCardCollapseOut',
  'npToastDissolveOut',
  'npCopyRipple',
  'npCopyTagFloat',
  'npSizeInkRing',
  'npPromoShimmerSweep',
  'npPromoConfettiBurst',
  'npHoldBarFill',
  'npHoldRingDraw',
  'npOrderHighlightSweep'
]);

const ALL_TRANSIENT_CLASS_NAMES = Array.from(
  new Set([
    ...Object.values(TRANSIENT_CLASSES_BY_KEYFRAME).flat(),
    'np-subcat-slider--moving'
  ])
);

const isProbeElement = (el: HTMLElement): boolean =>
  el.hasAttribute('data-probe-class') ||
  Boolean(el.closest('[data-anim-probe-host="true"]')) ||
  Boolean(el.closest('[data-anim-guardian-host="true"]'));

const INFINITE_ANIMATION_CLASSES = new Set<string>(
  ANIMATION_CLASS_REGISTRY.filter(
    (entry) => entry.kind === 'keyframe' && !FINITE_KEYFRAMES.has(entry.keyframeName)
  ).map((entry) => entry.className)
);

const hasTrackedAnimationClass = (el: HTMLElement): boolean => {
  for (const cls of el.classList) {
    if (TRACKED_ANIMATION_CLASS_SET.has(cls)) return true;
  }
  return false;
};

const hasInfiniteAnimationClass = (el: HTMLElement): boolean => {
  for (const cls of el.classList) {
    if (INFINITE_ANIMATION_CLASSES.has(cls)) return true;
  }
  return false;
};

/**
 * Tracks DOM elements carrying active animation/transition classes using a MutationObserver
 * and per-element `animationend`/`transitionend` (plus cancel & unmount) cleanup so
 * completed transient classes and stale `will-change` styles are reliably cleared.
 */
export const installGlobalAnimationEndCleanup = (): (() => void) => {
  if (typeof document === 'undefined') return () => {};

  const trackedElements = new Map<HTMLElement, () => void>();

  const releaseWillChange = (el: HTMLElement) => {
    if (hasInfiniteAnimationClass(el)) return;
    el.style.willChange = 'auto';
    el.dataset.npWillChangeCleared = '1';
  };

  const restoreWillChangeForReactivation = (el: HTMLElement) => {
    if (el.dataset.npWillChangeCleared === '1') {
      if (el.style.willChange === 'auto') {
        el.style.removeProperty('will-change');
      }
      delete el.dataset.npWillChangeCleared;
    }
  };

  const hasOtherRunningAnimations = (el: HTMLElement): boolean => {
    if (typeof el.getAnimations !== 'function') return false;
    try {
      return el.getAnimations().some((anim) => anim.playState === 'running');
    } catch {
      return false;
    }
  };

  const handleElementAnimationDone = (el: HTMLElement, animationName: string) => {
    if (isProbeElement(el)) return;

    const classesToRemove = TRANSIENT_CLASSES_BY_KEYFRAME[animationName];
    if (classesToRemove && classesToRemove.length > 0) {
      el.classList.remove(...classesToRemove);
    }

    if (FINITE_KEYFRAMES.has(animationName) && !hasOtherRunningAnimations(el)) {
      releaseWillChange(el);
    }
  };

  const handleElementTransitionDone = (el: HTMLElement) => {
    if (isProbeElement(el)) return;

    if (el.classList.contains('np-subcat-slider--moving')) {
      el.classList.remove('np-subcat-slider--moving');
    }

    if (!hasOtherRunningAnimations(el)) {
      releaseWillChange(el);
    }
  };

  const untrackElement = (el: HTMLElement, clearOnUnmount: boolean) => {
    const detach = trackedElements.get(el);
    if (detach) {
      detach();
      trackedElements.delete(el);
    }
    if (clearOnUnmount && !isProbeElement(el)) {
      el.classList.remove(...ALL_TRANSIENT_CLASS_NAMES);
      el.style.willChange = 'auto';
      delete el.dataset.npWillChangeCleared;
    }
  };

  const trackElement = (el: HTMLElement) => {
    if (isProbeElement(el)) return;

    restoreWillChangeForReactivation(el);

    if (trackedElements.has(el)) return;

    const onAnimEnd = (e: AnimationEvent) => {
      if (e.target !== el) return;
      handleElementAnimationDone(el, e.animationName);
    };

    const onTransEnd = (e: TransitionEvent) => {
      if (e.target !== el) return;
      handleElementTransitionDone(el);
    };

    el.addEventListener('animationend', onAnimEnd);
    el.addEventListener('animationcancel', onAnimEnd);
    el.addEventListener('transitionend', onTransEnd);
    el.addEventListener('transitioncancel', onTransEnd);

    trackedElements.set(el, () => {
      el.removeEventListener('animationend', onAnimEnd);
      el.removeEventListener('animationcancel', onAnimEnd);
      el.removeEventListener('transitionend', onTransEnd);
      el.removeEventListener('transitioncancel', onTransEnd);
    });
  };

  const scanSubtree = (root: Node, action: 'track' | 'unmount') => {
    if (!(root instanceof HTMLElement)) return;

    if (action === 'track') {
      if (hasTrackedAnimationClass(root)) {
        trackElement(root);
      }
      root.querySelectorAll<HTMLElement>('[class]').forEach((child) => {
        if (hasTrackedAnimationClass(child)) {
          trackElement(child);
        }
      });
    } else {
      if (trackedElements.has(root)) {
        untrackElement(root, true);
      }
      root.querySelectorAll<HTMLElement>('[class]').forEach((child) => {
        if (trackedElements.has(child)) {
          untrackElement(child, true);
        }
      });
    }
  };

  // Initial scan for already-mounted elements
  scanSubtree(document.body || document.documentElement, 'track');

  // Delegated fallback handles any event that finishes before MutationObserver microtask delivers
  const handleDelegatedAnimationEnd = (e: AnimationEvent) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    handleElementAnimationDone(target, e.animationName);
  };

  const handleDelegatedTransitionEnd = (e: TransitionEvent) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (hasTrackedAnimationClass(target)) {
      handleElementTransitionDone(target);
    }
  };

  document.addEventListener('animationend', handleDelegatedAnimationEnd, true);
  document.addEventListener('animationcancel', handleDelegatedAnimationEnd, true);
  document.addEventListener('transitionend', handleDelegatedTransitionEnd, true);
  document.addEventListener('transitioncancel', handleDelegatedTransitionEnd, true);

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach((node) => scanSubtree(node, 'track'));
          mutation.removedNodes.forEach((node) => scanSubtree(node, 'unmount'));
        } else if (mutation.type === 'attributes' && mutation.target instanceof HTMLElement) {
          const el = mutation.target;
          if (hasTrackedAnimationClass(el)) {
            trackElement(el);
          } else if (trackedElements.has(el)) {
            untrackElement(el, false);
          }
        }
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    });
  }

  return () => {
    observer?.disconnect();
    for (const detach of trackedElements.values()) {
      detach();
    }
    trackedElements.clear();
    document.removeEventListener('animationend', handleDelegatedAnimationEnd, true);
    document.removeEventListener('animationcancel', handleDelegatedAnimationEnd, true);
    document.removeEventListener('transitionend', handleDelegatedTransitionEnd, true);
    document.removeEventListener('transitioncancel', handleDelegatedTransitionEnd, true);
  };
};
