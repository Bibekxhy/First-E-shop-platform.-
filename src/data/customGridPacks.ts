/**
 * Declarative registry of Owner-selectable Custom Grid Pop-Up packs.
 *
 * All pack assets live permanently under `/assets/category-png/<pack-id>/`:
 * - `thumb.png` -> shown ONLY as the Owner Hub Custom Grid manager thumbnail
 * - `1.png`..`4.png` -> shown ONLY as the live Customer Shop grid-switch pop-up (auto-trimmed 512x512 transparent PNGs)
 */

export type GridColumnSlot = 1 | 2 | 3 | 4;
export type GridPowerTier = 1 | 2 | 3 | 4;

export type GridFxPlacement = 'back' | 'front';
export type GridFxMotionStyle =
  | 'orbital-gentle'
  | 'orbital-vortex'
  | 'poof-burst'
  | 'katana-slash'
  | 'system-boot'
  | 'radial-impact';
export type GridFxContrastPolarity = 'ink-dark' | 'ink-light' | 'ink-vivid';
export type GridSfxTilt = 'left' | 'right' | 'center';
export type GridPopupMotionStyle =
  | 'chibi-bounce'
  | 'rubber-snap'
  | 'katana-dash'
  | 'shinobi-poof'
  | 'genjutsu-mist'
  | 'chakra-slam'
  | 'kabuki-stomp'
  | 'shy-peek'
  | 'cursed-warp'
  | 'wave-arc'
  | 'system-glitch'
  | 'deadpan-punch';

export interface CustomGridPack {
  id: string;
  name: string;
  /** Which column slot represents the climax/peak energy pose for this pack (1 = Biggest/Climax, 4 = Max Power-Up) */
  peakSlot: 1 | 4;
  /** Thumbnail PNG shown exclusively in the Owner Hub Custom Grid list to identify this pack */
  thumbnailUrl: string;
  /** Column-mapped PNGs shown exclusively in the Customer Shop pop-up when switching columns */
  images: Record<GridColumnSlot, string>;
  /** Bespoke anime FX overlay asset shown behind (or slashing across) the character in Customer Shop */
  fxUrl: string;
  /** Climax-only custom manga SFX stamp asset shown at peak column stage in Customer Shop */
  sfxUrl: string;
  fxPlacement: GridFxPlacement;
  fxMotion: GridFxMotionStyle;
  fxPolarity: GridFxContrastPolarity;
  sfxPolarity: GridFxContrastPolarity;
  sfxTilt: GridSfxTilt;
  /** Character-specific entry, stage-swap, and exit choreography for the grid pop-up HUD */
  popupMotion: GridPopupMotionStyle;
  /** Suppress FX overlay on the calmest base tier (e.g. Saitama Stage 1 mosquito) so climax hits harder */
  fxCleanBase?: boolean;
  /** Optional column-mapped audio tracks (1..3 = SFX, 4 = climax audio/music) played only when customer enables Music */
  audio?: Partial<Record<GridColumnSlot, string>>;
  /** Optional whole-shop world transformation triggered on a specific column slot when customer enables Animations */
  worldAnimation?: CustomGridWorldAnimation;
}

export type CustomGridWorldAnimationId =
  | 'tsukuyomi'
  | 'baryon'
  | 'jiraiya-heaven'
  | 'hinata-love'
  | 'shadow-monarch'
  | 'saitama-quake';

export interface CustomGridWorldAnimationBase {
  id: CustomGridWorldAnimationId;
  label: string;
  triggerSlot: GridColumnSlot;
  /** Root shell CSS class applied while the world realm is active */
  surfaceClass: string;
  /** Whether the active world realm forces dark surface styling on the storefront */
  forceDarkSurface: boolean;
  /** Delay in ms before the spread strikes when synced to the stage climax track */
  musicSyncDelayMs: number;
  /** Delay in ms when Music is off or Animations is toggled on while already at the trigger slot */
  silentDelayMs: number;
}

export interface TsukuyomiWorldAnimation extends CustomGridWorldAnimationBase {
  id: 'tsukuyomi';
  assets: {
    moonSky: string;
    mangekyo: string;
    vortexRing: string;
    crows: string;
    crowsSprites: string;
    feathers: string;
    amaterasu: string;
  };
}

export interface BaryonWorldAnimation extends CustomGridWorldAnimationBase {
  id: 'baryon';
  assets: {
    baryonSky: string;
    baryonSeal: string;
    baryonFlameRing: string;
    baryonSprites: string;
    embers: string;
    kuramaTailsLeft: string;
    kuramaTailsRight: string;
    kuramaAvatar: string;
  };
}

export interface JiraiyaHeavenWorldAnimation extends CustomGridWorldAnimationBase {
  id: 'jiraiya-heaven';
  assets: {
    heavenSky: string;
    sageHalo: string;
    toadAscension: string;
    heavenGateLeft: string;
    heavenGateRight: string;
    heavenLightRays: string;
    cloudPlumeLeft: string;
    cloudPlumeRight: string;
    puffSprites: string;
    sparkles: string;
  };
}

export interface HinataLoveWorldAnimation extends CustomGridWorldAnimationBase {
  id: 'hinata-love';
  assets: {
    mergedSky: string;
    pinkBg: string;
    goldBg: string;
    crest: string;
    embrace: string;
    embraceVideo?: string;
    lightRays?: string;
    sakuraBranchLeft?: string;
    sakuraBranchRight?: string;
    hinataWalk: string;
    narutoWalk: string;
    kibaAkamaru: string;
    particles: string;
  };
}

export interface ShadowMonarchWorldAnimation extends CustomGridWorldAnimationBase {
  id: 'shadow-monarch';
  assets: {
    shadowSky: string;
    shadowCrest: string;
    shadowArmy: string;
    jinwooEyes: string;
    monarchHero: string;
    igrisCommander: string;
    beruCommander: string;
  };
}

export interface SaitamaQuakeWorldAnimation extends CustomGridWorldAnimationBase {
  id: 'saitama-quake';
  assets: {
    fist: string;
    cracks: string;
    dustCloud: string;
    debrisSprites: string;
  };
}

export type CustomGridWorldAnimation =
  | TsukuyomiWorldAnimation
  | BaryonWorldAnimation
  | JiraiyaHeavenWorldAnimation
  | HinataLoveWorldAnimation
  | ShadowMonarchWorldAnimation
  | SaitamaQuakeWorldAnimation;

export const DEFAULT_CUSTOM_GRID_PACK_ID = 'default';

interface CategoryPackConfig {
  id: string;
  name: string;
  peakSlot: 1 | 4;
  fxPlacement: GridFxPlacement;
  fxMotion: GridFxMotionStyle;
  fxPolarity: GridFxContrastPolarity;
  sfxPolarity: GridFxContrastPolarity;
  sfxTilt: GridSfxTilt;
  popupMotion: GridPopupMotionStyle;
  fxCleanBase?: boolean;
  audio?: Partial<Record<GridColumnSlot, string>>;
  worldAnimation?: CustomGridWorldAnimation;
}

const CATEGORY_PNG_CACHE_VERSION = '20261226a';
const CATEGORY_AUDIO_CACHE_VERSION = '20261221c';
const CATEGORY_WORLD_CACHE_VERSION = '20261221b';

const categoryPack = (cfg: CategoryPackConfig): CustomGridPack => ({
  id: cfg.id,
  name: cfg.name,
  peakSlot: cfg.peakSlot,
  thumbnailUrl: `/assets/category-png/${cfg.id}/thumb.png?v=${CATEGORY_PNG_CACHE_VERSION}`,
  images: {
    1: `/assets/category-png/${cfg.id}/1.png?v=${CATEGORY_PNG_CACHE_VERSION}`,
    2: `/assets/category-png/${cfg.id}/2.png?v=${CATEGORY_PNG_CACHE_VERSION}`,
    3: `/assets/category-png/${cfg.id}/3.png?v=${CATEGORY_PNG_CACHE_VERSION}`,
    4: `/assets/category-png/${cfg.id}/4.png?v=${CATEGORY_PNG_CACHE_VERSION}`
  },
  fxUrl: `/assets/category-png/${cfg.id}/fx.png?v=${CATEGORY_PNG_CACHE_VERSION}`,
  sfxUrl: `/assets/category-png/${cfg.id}/sfx.png?v=${CATEGORY_PNG_CACHE_VERSION}`,
  fxPlacement: cfg.fxPlacement,
  fxMotion: cfg.fxMotion,
  fxPolarity: cfg.fxPolarity,
  sfxPolarity: cfg.sfxPolarity,
  sfxTilt: cfg.sfxTilt,
  popupMotion: cfg.popupMotion,
  fxCleanBase: cfg.fxCleanBase,
  audio: cfg.audio,
  worldAnimation: cfg.worldAnimation
});

export const CUSTOM_GRID_PACKS: readonly CustomGridPack[] = [
  categoryPack({
    id: 'orange-hoodie-chibi',
    name: 'Umaru-chan',
    peakSlot: 1,
    fxPlacement: 'back',
    fxMotion: 'orbital-gentle',
    fxPolarity: 'ink-vivid',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'left',
    popupMotion: 'chibi-bounce'
  }),
  categoryPack({
    id: 'luffy',
    name: 'Luffy',
    peakSlot: 1,
    fxPlacement: 'back',
    fxMotion: 'poof-burst',
    fxPolarity: 'ink-light',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'left',
    popupMotion: 'rubber-snap'
  }),
  categoryPack({
    id: 'zoro',
    name: 'Zoro',
    peakSlot: 1,
    fxPlacement: 'front',
    fxMotion: 'katana-slash',
    fxPolarity: 'ink-vivid',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'center',
    popupMotion: 'katana-dash'
  }),
  categoryPack({
    id: 'naruto',
    name: 'Naruto',
    peakSlot: 1,
    fxPlacement: 'back',
    fxMotion: 'poof-burst',
    fxPolarity: 'ink-light',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'left',
    popupMotion: 'shinobi-poof'
  }),
  categoryPack({
    id: 'itachi-uchiha',
    name: 'Itachi Uchiha',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'orbital-vortex',
    fxPolarity: 'ink-dark',
    sfxPolarity: 'ink-dark',
    sfxTilt: 'center',
    popupMotion: 'genjutsu-mist',
    audio: {
      1: '/assets/category-audio/itachi-uchiha/1.mp3',
      2: '/assets/category-audio/itachi-uchiha/2.mp3',
      3: '/assets/category-audio/itachi-uchiha/3.mp3',
      4: '/assets/category-audio/itachi-uchiha/4.mp3'
    },
    worldAnimation: {
      id: 'tsukuyomi',
      label: 'Tsukuyomi',
      triggerSlot: 4,
      surfaceClass: 'np-tsukuyomi-active',
      forceDarkSurface: true,
      musicSyncDelayMs: 1770,
      silentDelayMs: 640,
      assets: {
        moonSky: '/assets/category-png/itachi-uchiha/world/moon-sky.jpg',
        mangekyo: '/assets/category-png/itachi-uchiha/world/mangekyo.webp?v=20261222c',
        vortexRing: '/assets/category-png/itachi-uchiha/world/amaterasu-vortex-ring.webp?v=20261222c',
        crows: '/assets/category-png/itachi-uchiha/world/crows.webp',
        crowsSprites: '/assets/category-png/itachi-uchiha/world/crow-flight-cycle.webp',
        feathers: '/assets/category-png/itachi-uchiha/world/feathers.webp',
        amaterasu: '/assets/category-png/itachi-uchiha/world/amaterasu.webp'
      }
    }
  }),
  categoryPack({
    id: 'naruto-uzumaki-2',
    name: 'Naruto Uzumaki 2',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'orbital-vortex',
    fxPolarity: 'ink-vivid',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'center',
    popupMotion: 'chakra-slam',
    audio: {
      1: '/assets/category-audio/naruto-uzumaki-2/1.mp3',
      2: '/assets/category-audio/naruto-uzumaki-2/2.mp3',
      3: '/assets/category-audio/naruto-uzumaki-2/3.mp3',
      4: '/assets/category-audio/naruto-uzumaki-2/4.mp3'
    },
    worldAnimation: {
      id: 'baryon',
      label: 'Baryon Mode',
      triggerSlot: 4,
      surfaceClass: 'np-baryon-active',
      forceDarkSurface: true,
      musicSyncDelayMs: 1730,
      silentDelayMs: 640,
      assets: {
        baryonSky: '/assets/category-png/naruto-uzumaki-2/world/baryon-sky.jpg',
        baryonSeal: '/assets/category-png/naruto-uzumaki-2/world/baryon-core.webp?v=20261223a',
        baryonFlameRing: '/assets/category-png/naruto-uzumaki-2/world/baryon-flame-ring.webp?v=20261223a',
        baryonSprites: '/assets/category-png/naruto-uzumaki-2/world/baryon-sprites.webp',
        embers: '/assets/category-png/naruto-uzumaki-2/world/embers.webp',
        kuramaTailsLeft: '/assets/category-png/naruto-uzumaki-2/world/kurama-tails-left.webp',
        kuramaTailsRight: '/assets/category-png/naruto-uzumaki-2/world/kurama-tails-right.webp',
        kuramaAvatar: '/assets/category-png/naruto-uzumaki-2/world/kurama-avatar.webp'
      }
    }
  }),
  categoryPack({
    id: 'jiraiya',
    name: 'Jiraiya',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'poof-burst',
    fxPolarity: 'ink-vivid',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'left',
    popupMotion: 'kabuki-stomp',
    audio: {
      1: `/assets/category-audio/jiraiya/1.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`,
      2: `/assets/category-audio/jiraiya/2.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`,
      3: `/assets/category-audio/jiraiya/3.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`,
      4: `/assets/category-audio/jiraiya/4.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`
    },
    worldAnimation: {
      id: 'jiraiya-heaven',
      label: 'Heavenly Poot Ascension',
      triggerSlot: 4,
      surfaceClass: 'np-jiraiya-active',
      forceDarkSurface: true,
      musicSyncDelayMs: 690,
      silentDelayMs: 560,
      assets: {
        heavenSky: `/assets/category-png/jiraiya/world/heaven-sky.jpg?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        sageHalo: '/assets/category-png/jiraiya/world/sage-halo.webp?v=20261223b',
        toadAscension: '/assets/category-png/jiraiya/world/toad-ascension.webp?v=20261223b',
        heavenGateLeft: '/assets/category-png/jiraiya/world/heaven-gate-left.webp?v=20261223c',
        heavenGateRight: '/assets/category-png/jiraiya/world/heaven-gate-right.webp?v=20261223c',
        heavenLightRays: `/assets/category-png/jiraiya/world/heaven-light-rays.jpg?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        cloudPlumeLeft: `/assets/category-png/jiraiya/world/cloud-plume-left.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        cloudPlumeRight: `/assets/category-png/jiraiya/world/cloud-plume-right.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        puffSprites: `/assets/category-png/jiraiya/world/puff-sprites.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        sparkles: `/assets/category-png/jiraiya/world/sparkles.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`
      }
    }
  }),
  categoryPack({
    id: 'hinata-hyuga',
    name: 'Hinata Hyuga',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'orbital-gentle',
    fxPolarity: 'ink-light',
    sfxPolarity: 'ink-light',
    sfxTilt: 'center',
    popupMotion: 'shy-peek',
    audio: {
      1: `/assets/category-audio/hinata-hyuga/1.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`,
      2: `/assets/category-audio/hinata-hyuga/2.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`,
      3: `/assets/category-audio/hinata-hyuga/3.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`,
      4: `/assets/category-audio/hinata-hyuga/4.mp3?v=${CATEGORY_AUDIO_CACHE_VERSION}`
    },
    worldAnimation: {
      id: 'hinata-love',
      label: 'Sakura & Gold Embrace',
      triggerSlot: 4,
      surfaceClass: 'np-hinata-active',
      forceDarkSurface: true,
      musicSyncDelayMs: 1700,
      silentDelayMs: 1150,
      assets: {
        mergedSky: '/assets/category-png/hinata-hyuga/world/merged-sky.jpg?v=20261226b',
        pinkBg: `/assets/category-png/hinata-hyuga/world/pink-bg.jpg?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        goldBg: `/assets/category-png/hinata-hyuga/world/gold-bg.jpg?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        crest: `/assets/category-png/hinata-hyuga/world/crest.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        embrace: `/assets/category-png/hinata-hyuga/world/embrace.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        embraceVideo: '/assets/category-png/hinata-hyuga/world/hinata-embrace-cut.mp4?v=20261226b',
        lightRays: '/assets/category-png/hinata-hyuga/world/light-rays.jpg?v=20261226b',
        sakuraBranchLeft: '/assets/category-png/hinata-hyuga/world/sakura-branch-left.webp?v=20261224a',
        sakuraBranchRight: '/assets/category-png/hinata-hyuga/world/sakura-branch-right.webp?v=20261224a',
        hinataWalk: `/assets/category-png/hinata-hyuga/world/hinata-walk.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        narutoWalk: `/assets/category-png/hinata-hyuga/world/naruto-walk.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        kibaAkamaru: `/assets/category-png/hinata-hyuga/world/kiba-akamaru.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`,
        particles: `/assets/category-png/hinata-hyuga/world/particles.webp?v=${CATEGORY_WORLD_CACHE_VERSION}`
      }
    }
  }),
  categoryPack({
    id: 'jujutsu-kaisen',
    name: 'Jujutsu Kaisen',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'radial-impact',
    fxPolarity: 'ink-dark',
    sfxPolarity: 'ink-dark',
    sfxTilt: 'left',
    popupMotion: 'cursed-warp'
  }),
  categoryPack({
    id: 'one-piece',
    name: 'One Piece',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'orbital-vortex',
    fxPolarity: 'ink-vivid',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'left',
    popupMotion: 'wave-arc'
  }),
  categoryPack({
    id: 'sung-jinwoo',
    name: 'Sung Jinwoo',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'system-boot',
    fxPolarity: 'ink-light',
    sfxPolarity: 'ink-dark',
    sfxTilt: 'center',
    popupMotion: 'system-glitch',
    audio: {
      1: '/assets/category-audio/sung-jinwoo/1.mp3?v=20261226b',
      2: '/assets/category-audio/sung-jinwoo/2.mp3?v=20261226b',
      3: '/assets/category-audio/sung-jinwoo/3.mp3?v=20261226b',
      4: '/assets/category-audio/sung-jinwoo/4.mp3?v=20261226b'
    },
    worldAnimation: {
      id: 'shadow-monarch',
      label: 'Shadow Monarch · ARISE',
      triggerSlot: 4,
      surfaceClass: 'np-shadow-monarch-active',
      forceDarkSurface: true,
      musicSyncDelayMs: 5920,
      silentDelayMs: 920,
      assets: {
        shadowSky: '/assets/category-png/sung-jinwoo/world/shadow-sky-throne.webp?v=20261225b',
        shadowCrest: '/assets/category-png/sung-jinwoo/world/shadow-crest.webp?v=20261224a',
        shadowArmy: '/assets/category-png/sung-jinwoo/world/shadow-army.webp?v=20261224a',
        jinwooEyes: '/assets/category-png/sung-jinwoo/world/jinwoo-eyes.webp?v=20261225b',
        monarchHero: '/assets/category-png/sung-jinwoo/world/monarch-bust.webp?v=20261225b',
        igrisCommander: '/assets/category-png/sung-jinwoo/world/igris-cutin.webp?v=20261225b',
        beruCommander: '/assets/category-png/sung-jinwoo/world/beru-cutin.webp?v=20261225b'
      }
    }
  }),
  categoryPack({
    id: 'saitama',
    name: 'Saitama',
    peakSlot: 4,
    fxPlacement: 'back',
    fxMotion: 'radial-impact',
    fxPolarity: 'ink-dark',
    sfxPolarity: 'ink-vivid',
    sfxTilt: 'left',
    popupMotion: 'deadpan-punch',
    fxCleanBase: true,
    audio: {
      1: '/assets/category-audio/saitama/1.mp3?v=20261226b',
      2: '/assets/category-audio/saitama/2.mp3?v=20261226b',
      3: '/assets/category-audio/saitama/3.mp3?v=20261226b',
      4: '/assets/category-audio/saitama/4.mp3?v=20261226a'
    },
    worldAnimation: {
      id: 'saitama-quake',
      label: 'Serious Punch · Live Quake',
      triggerSlot: 4,
      surfaceClass: 'np-saitama-active',
      forceDarkSurface: false,
      musicSyncDelayMs: 710,
      silentDelayMs: 680,
      assets: {
        fist: '/assets/category-png/saitama/world/fist.webp?v=20261226a',
        cracks: '/assets/category-png/saitama/world/cracks.webp?v=20261226a',
        dustCloud: '/assets/category-png/saitama/world/dust-cloud.webp?v=20261226a',
        debrisSprites: '/assets/category-png/saitama/world/debris-sprites.webp?v=20261226a'
      }
    }
  })
];

const PACK_BY_ID = new Map<string, CustomGridPack>(
  CUSTOM_GRID_PACKS.map((pack) => [pack.id, pack])
);

export function getCustomGridPowerTier(
  pack: CustomGridPack | null | undefined,
  columns: GridColumnSlot
): GridPowerTier {
  if (!pack) return 1;
  return pack.peakSlot === 1 ? ((5 - columns) as GridPowerTier) : columns;
}

export function isOpaqueGridAsset(url: string): boolean {
  return /\.jpe?g(?:[?#].*)?$/i.test(url);
}

export function isValidCustomGridPackId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  return trimmed === DEFAULT_CUSTOM_GRID_PACK_ID || PACK_BY_ID.has(trimmed);
}

export function normalizeCustomGridPackId(id: unknown): string {
  if (typeof id !== 'string') return DEFAULT_CUSTOM_GRID_PACK_ID;
  const trimmed = id.trim();
  if (trimmed === DEFAULT_CUSTOM_GRID_PACK_ID || PACK_BY_ID.has(trimmed)) {
    return trimmed;
  }
  return DEFAULT_CUSTOM_GRID_PACK_ID;
}

export function getCustomGridPackById(id: unknown): CustomGridPack | null {
  if (typeof id !== 'string') return null;
  return PACK_BY_ID.get(id.trim()) ?? null;
}

export function getActiveCustomGridLabel(id: unknown): string {
  const pack = getCustomGridPackById(id);
  return pack ? pack.name : 'Default';
}

export function hasCustomGridAudio(pack: CustomGridPack | null | undefined): boolean {
  if (!pack) return false;
  if (pack.worldAnimation?.id === 'shadow-monarch') return true;
  if (!pack.audio) return false;
  return Boolean(pack.audio[1] || pack.audio[2] || pack.audio[3] || pack.audio[4]);
}

export function getCustomGridAudioUrl(
  pack: CustomGridPack | null | undefined,
  columns: GridColumnSlot
): string | null {
  return pack?.audio?.[columns] ?? null;
}

export function getAudioReadyPackNames(): string[] {
  return CUSTOM_GRID_PACKS.filter((p) => hasCustomGridAudio(p)).map((p) => p.name);
}

export function hasCustomGridWorldAnimation(pack: CustomGridPack | null | undefined): boolean {
  return Boolean(pack?.worldAnimation);
}

export function getAnimationReadyPackNames(): string[] {
  return CUSTOM_GRID_PACKS.filter((p) => hasCustomGridWorldAnimation(p)).map((p) => p.name);
}
