/**
 * Jewel-toned alchemy liquid color definitions for Chroma Pour.
 * Carefully tuned for high contrast against twilight obsidian glass,
 * luminous cylindrical shading, and colorblind-friendly distinctness.
 */

export type LiquidColorId =
  | 'cyan'
  | 'coral'
  | 'gold'
  | 'emerald'
  | 'violet'
  | 'magenta'
  | 'sky'
  | 'tangerine';

export interface LiquidPalette {
  id: LiquidColorId;
  label: string;
  core: string;
  light: string;
  deep: string;
  meniscus: string;
  glow: string;
  sparkle: string;
}

export const LIQUID_ORDER: readonly LiquidColorId[] = [
  'cyan',
  'coral',
  'gold',
  'emerald',
  'violet',
  'magenta',
  'sky',
  'tangerine',
] as const;

export const LIQUID_PALETTES: Record<LiquidColorId, LiquidPalette> = {
  cyan: {
    id: 'cyan',
    label: 'Aether Cyan',
    core: '#00d8f5',
    light: '#7af4ff',
    deep: '#007a9c',
    meniscus: '#c4fbff',
    glow: 'rgba(0, 224, 255, 0.55)',
    sparkle: '#b8fcff',
  },
  coral: {
    id: 'coral',
    label: 'Ruby Coral',
    core: '#ff486c',
    light: '#ff96ab',
    deep: '#a8183d',
    meniscus: '#ffc8d4',
    glow: 'rgba(255, 72, 108, 0.55)',
    sparkle: '#ffbfd0',
  },
  gold: {
    id: 'gold',
    label: 'Solar Gold',
    core: '#ffc533',
    light: '#ffea94',
    deep: '#b87200',
    meniscus: '#fff6c7',
    glow: 'rgba(255, 204, 64, 0.55)',
    sparkle: '#fff2a8',
  },
  emerald: {
    id: 'emerald',
    label: 'Luminous Emerald',
    core: '#17dc86',
    light: '#86ffc4',
    deep: '#067d4a',
    meniscus: '#c7ffe4',
    glow: 'rgba(23, 220, 134, 0.52)',
    sparkle: '#a6ffd6',
  },
  violet: {
    id: 'violet',
    label: 'Amethyst Violet',
    core: '#9b5cff',
    light: '#d3b5ff',
    deep: '#5320b5',
    meniscus: '#eadbff',
    glow: 'rgba(155, 92, 255, 0.56)',
    sparkle: '#dfc7ff',
  },
  magenta: {
    id: 'magenta',
    label: 'Starlight Magenta',
    core: '#f342c2',
    light: '#ffa6e6',
    deep: '#9a1474',
    meniscus: '#ffd1f2',
    glow: 'rgba(243, 66, 194, 0.54)',
    sparkle: '#ffb8eb',
  },
  sky: {
    id: 'sky',
    label: 'Cobalt Sapphire',
    core: '#3a84ff',
    light: '#9ec4ff',
    deep: '#1544a8',
    meniscus: '#d1e3ff',
    glow: 'rgba(58, 132, 255, 0.54)',
    sparkle: '#b8d5ff',
  },
  tangerine: {
    id: 'tangerine',
    label: 'Ember Tangerine',
    core: '#ff7a26',
    light: '#ffc18f',
    deep: '#b03e00',
    meniscus: '#ffe0c4',
    glow: 'rgba(255, 122, 38, 0.54)',
    sparkle: '#ffd0a8',
  },
};
