// Centralized Theme-Adaptive Color Engine for Daily Timeline, Analytics & Sleep Tracking

export type TimelinePaletteId = 'muted_botanical' | 'pastel_earth' | 'twilight' | 'crisp_vivid';

export type PlainColorToken =
  | 'blue'
  | 'teal'
  | 'green'
  | 'orange'
  | 'yellow'
  | 'sky'
  | 'purple'
  | 'pink'
  | 'red'
  | 'brown'
  | 'gray'
  | 'indigo';

export interface PaletteColorMeta {
  token: PlainColorToken;
  label: string;
}

export const PLAIN_COLOR_TOKENS: PaletteColorMeta[] = [
  { token: 'blue', label: 'Blue' },
  { token: 'teal', label: 'Teal' },
  { token: 'green', label: 'Green' },
  { token: 'orange', label: 'Orange' },
  { token: 'yellow', label: 'Yellow' },
  { token: 'sky', label: 'Sky' },
  { token: 'purple', label: 'Purple' },
  { token: 'pink', label: 'Pink' },
  { token: 'red', label: 'Red' },
  { token: 'brown', label: 'Brown' },
  { token: 'gray', label: 'Gray' },
  { token: 'indigo', label: 'Indigo' },
];

export interface TimelinePalettePack {
  id: TimelinePaletteId;
  name: string;
  description: string;
  dark: Record<PlainColorToken, string>;
  light: Record<PlainColorToken, string>;
}

export const TIMELINE_PALETTE_PACKS: TimelinePalettePack[] = [
  {
    id: 'muted_botanical',
    name: 'Muted Botanical',
    description: 'Calm mineral tones tuned for Forest & Botanical',
    dark: {
      blue: '#7BA0C7',
      teal: '#63B3A5',
      green: '#7AB88A',
      orange: '#D98A68',
      yellow: '#D6B56B',
      sky: '#6FAFD0',
      purple: '#B088D4',
      pink: '#CC86A0',
      red: '#CE7E78',
      brown: '#B89272',
      gray: '#95A39C',
      indigo: '#7E8CE0',
    },
    light: {
      blue: '#4B729C',
      teal: '#2D8A7B',
      green: '#3E8255',
      orange: '#C46D45',
      yellow: '#B08A2E',
      sky: '#347EA3',
      purple: '#8258A8',
      pink: '#B0577A',
      red: '#B3534E',
      brown: '#8F6846',
      gray: '#68766F',
      indigo: '#5463BA',
    },
  },
  {
    id: 'pastel_earth',
    name: 'Pastel Earth',
    description: 'Warm sand, olive, clay & soft mist tones',
    dark: {
      blue: '#8BA6B8',
      teal: '#7AB0A1',
      green: '#94B07A',
      orange: '#D49A74',
      yellow: '#D9C082',
      sky: '#88B5BD',
      purple: '#AD94B8',
      pink: '#CFA0A3',
      red: '#C98A7E',
      brown: '#B89B82',
      gray: '#A0A39D',
      indigo: '#8E97BA',
    },
    light: {
      blue: '#58758A',
      teal: '#447D6E',
      green: '#627D49',
      orange: '#B57249',
      yellow: '#A88C43',
      sky: '#4C7F8A',
      purple: '#7E648A',
      pink: '#AB6E74',
      red: '#A65D51',
      brown: '#8A6B52',
      gray: '#6E726B',
      indigo: '#5D668C',
    },
  },
  {
    id: 'twilight',
    name: 'Twilight',
    description: 'Restful evening lavender, dusk teal & amber',
    dark: {
      blue: '#7D99D6',
      teal: '#5FAEB8',
      green: '#78B89A',
      orange: '#D69278',
      yellow: '#D9B97E',
      sky: '#7AB8E0',
      purple: '#A88EDB',
      pink: '#C98CB8',
      red: '#CC7E8C',
      brown: '#AD8D80',
      gray: '#949DAB',
      indigo: '#858EE8',
    },
    light: {
      blue: '#4A68A8',
      teal: '#2E7E8A',
      green: '#3C7F62',
      orange: '#BA6B4F',
      yellow: '#AD8742',
      sky: '#3C81AD',
      purple: '#765BB0',
      pink: '#A1598E',
      red: '#A85263',
      brown: '#826155',
      gray: '#616B7A',
      indigo: '#525BC2',
    },
  },
  {
    id: 'crisp_vivid',
    name: 'Crisp Vivid',
    description: 'Richer contrast while staying easy on the eyes',
    dark: {
      blue: '#60A5FA',
      teal: '#2DD4BF',
      green: '#4ADE80',
      orange: '#FB923C',
      yellow: '#FACC15',
      sky: '#38BDF8',
      purple: '#C084FC',
      pink: '#F472B6',
      red: '#F87171',
      brown: '#C69C6D',
      gray: '#9CA3AF',
      indigo: '#818CF8',
    },
    light: {
      blue: '#2563EB',
      teal: '#0D9488',
      green: '#16A34A',
      orange: '#EA580C',
      yellow: '#CA8A04',
      sky: '#0284C7',
      purple: '#9333EA',
      pink: '#DB2777',
      red: '#DC2626',
      brown: '#92400E',
      gray: '#64748B',
      indigo: '#4F46E5',
    },
  },
];

export const TIMELINE_THEME_EVENT = 'fitbee:timeline_theme_changed';

const PALETTE_KEY_PREFIX = 'fitbee_tl_palette_';
const HARMONIZE_KEY_PREFIX = 'fitbee_tl_harmonize_';

export function getSavedTimelinePaletteId(userId?: string | null): TimelinePaletteId {
  if (!userId || typeof localStorage === 'undefined') return 'muted_botanical';
  try {
    const raw = localStorage.getItem(`${PALETTE_KEY_PREFIX}${userId}`) as TimelinePaletteId | null;
    if (raw && TIMELINE_PALETTE_PACKS.some((p) => p.id === raw)) return raw;
  } catch {
    // ignore
  }
  return 'muted_botanical';
}

export function setSavedTimelinePaletteId(userId: string, paletteId: TimelinePaletteId): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${PALETTE_KEY_PREFIX}${userId}`, paletteId);
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TIMELINE_THEME_EVENT, { detail: { userId, paletteId } }));
  }
}

export function getSavedAutoHarmonize(userId?: string | null): boolean {
  if (!userId || typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(`${HARMONIZE_KEY_PREFIX}${userId}`);
    if (raw === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

export function setSavedAutoHarmonize(userId: string, enabled: boolean): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${HARMONIZE_KEY_PREFIX}${userId}`, String(enabled));
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TIMELINE_THEME_EVENT, { detail: { userId, autoHarmonize: enabled } }));
  }
}

export function isValidHexColor(val?: string | null): val is string {
  if (!val) return false;
  return /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

export function normalizeHex(val: string): string {
  const s = val.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(s)) return s;
  if (/^[0-9A-F]{6}$/.test(s)) return `#${s}`;
  if (/^#[0-9A-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return '#7BA0C7';
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex).slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.min(255, Math.max(0, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360 / 360;
  const sn = Math.min(100, Math.max(0, s)) / 100;
  const ln = Math.min(100, Math.max(0, l)) / 100;

  if (sn === 0) {
    const v = ln * 255;
    return [v, v, v];
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  return [
    hue2rgb(p, q, hn + 1 / 3) * 255,
    hue2rgb(p, q, hn) * 255,
    hue2rgb(p, q, hn - 1 / 3) * 255,
  ];
}

/**
 * Harmonizes any custom hex color to fit calmly on Forest Dark or Botanical Light
 * while preserving the user's chosen hue.
 */
export function harmonizeHexForTheme(hex: string, themeMode: 'dark' | 'light'): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);

  if (s < 10) {
    // Near-neutral gray/slate
    const nextL = themeMode === 'dark' ? Math.min(72, Math.max(54, l)) : Math.min(54, Math.max(36, l));
    const [nr, ng, nb] = hslToRgb(h, s, nextL);
    return rgbToHex(nr, ng, nb);
  }

  const targetS =
    themeMode === 'dark'
      ? Math.min(58, Math.max(32, s * 0.72))
      : Math.min(62, Math.max(38, s * 0.8));
  const targetL =
    themeMode === 'dark'
      ? Math.min(70, Math.max(58, l))
      : Math.min(56, Math.max(40, l));

  const [nr, ng, nb] = hslToRgb(h, targetS, targetL);
  return rgbToHex(nr, ng, nb);
}

export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getPalettePack(paletteId: TimelinePaletteId): TimelinePalettePack {
  return TIMELINE_PALETTE_PACKS.find((p) => p.id === paletteId) || TIMELINE_PALETTE_PACKS[0];
}

/**
 * Maps any token string (legacy DB tokens, new plain tokens, or custom #RRGGBB) to a PlainColorToken or raw hex.
 */
export function mapToPlainToken(
  colorToken?: string | null,
  categoryNameOrKey?: string | null
): PlainColorToken {
  if (colorToken && PLAIN_COLOR_TOKENS.some((p) => p.token === colorToken)) {
    return colorToken as PlainColorToken;
  }

  const key = (categoryNameOrKey || '').trim().toLowerCase();
  if (key === 'sleep') return 'indigo';
  if (key === 'education') return 'teal';
  if (key === 'work') return 'blue';
  if (key === 'exercise') return 'green';
  if (key === 'meals') return 'orange';
  if (key === 'travel') return 'sky';
  if (key === 'entertainment') return 'purple';
  if (key === 'social') return 'pink';
  if (key === 'personal') return 'red';
  if (key === 'downtime') return 'brown';
  if (key === 'other') return 'gray';
  if (key.includes('fresh') || key.includes('breakfast') || key.includes('morning')) return 'yellow';

  switch (colorToken) {
    case 'protein':
      return 'teal';
    case 'carbs':
    case 'amber':
      return 'orange';
    case 'fat':
    case 'plum':
      return 'purple';
    case 'success':
    case 'mint':
      return 'green';
    case 'warning':
      return 'yellow';
    case 'danger':
    case 'coral':
      return 'red';
    case 'info':
      return 'sky';
    case 'streak':
    case 'moss':
      return 'pink';
    case 'muted':
    case 'slate':
      return 'gray';
    case 'accent':
    case 'sage':
    default:
      return 'blue';
  }
}

export interface ResolvedTimelineColor {
  solid: string;
  soft: string;
  border: string;
  text: string;
  token: string;
  isCustomHex: boolean;
}

export function resolveTimelineColor(
  colorToken?: string | null,
  categoryNameOrKey?: string | null,
  options?: {
    themeMode?: 'dark' | 'light';
    paletteId?: TimelinePaletteId;
    autoHarmonize?: boolean;
  }
): ResolvedTimelineColor {
  const themeMode = options?.themeMode || (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  const paletteId = options?.paletteId || 'muted_botanical';
  const autoHarmonize = options?.autoHarmonize ?? true;

  // Custom #RRGGBB hex pick
  if (isValidHexColor(colorToken)) {
    const rawHex = normalizeHex(colorToken);
    const solid = autoHarmonize ? harmonizeHexForTheme(rawHex, themeMode) : rawHex;
    return {
      solid,
      soft: hexWithAlpha(solid, themeMode === 'dark' ? 0.19 : 0.14),
      border: hexWithAlpha(solid, themeMode === 'dark' ? 0.42 : 0.34),
      text: 'var(--fb-text)',
      token: rawHex,
      isCustomHex: true,
    };
  }

  const plainTok = mapToPlainToken(colorToken, categoryNameOrKey);
  const pack = getPalettePack(paletteId);
  const solid = themeMode === 'dark' ? pack.dark[plainTok] : pack.light[plainTok];
  return {
    solid,
    soft: hexWithAlpha(solid, themeMode === 'dark' ? 0.19 : 0.13),
    border: hexWithAlpha(solid, themeMode === 'dark' ? 0.4 : 0.32),
    text: 'var(--fb-text)',
    token: plainTok,
    isCustomHex: false,
  };
}

export function getPaletteTokenLabel(
  tokenOrHex?: string | null,
  categoryNameOrKey?: string | null
): string {
  if (isValidHexColor(tokenOrHex)) return normalizeHex(tokenOrHex);
  const tok = mapToPlainToken(tokenOrHex, categoryNameOrKey);
  return PLAIN_COLOR_TOKENS.find((p) => p.token === tok)?.label || 'Blue';
}

export function getSleepColorFromCategories(
  categories: Array<{ system_key?: string | null; name: string; color_token: string }>,
  options?: {
    themeMode?: 'dark' | 'light';
    paletteId?: TimelinePaletteId;
    autoHarmonize?: boolean;
  }
): ResolvedTimelineColor {
  const sleepCat = categories.find(
    (c) => c.system_key === 'sleep' || c.name.trim().toLowerCase() === 'sleep'
  );
  return resolveTimelineColor(sleepCat?.color_token || 'indigo', 'sleep', options);
}

/**
 * Builds CSS `linear-gradient(in oklch to right, ...)` segments for contiguous clusters
 * of logged blocks on the 24-hour Luminous Silk ribbon, with proportional clamped feathering
 * so short 10–15 min blocks always retain a pure unblended center plateau.
 */
export interface RibbonBlockInput {
  id: string;
  startPct: number; // 0..100
  endPct: number;   // 0..100
  color: string;
  durationMinutes: number;
}

export interface RibbonClusterGradient {
  clusterKey: string;
  leftPct: number;
  widthPct: number;
  backgroundImage: string;
}

export function buildSilkRibbonClusters(blocks: RibbonBlockInput[]): RibbonClusterGradient[] {
  if (blocks.length === 0) return [];
  const sorted = [...blocks]
    .filter((b) => b.endPct > b.startPct)
    .sort((a, b) => a.startPct - b.startPct);
  if (sorted.length === 0) return [];

  // Group blocks whose gap is <= 0.35% (~5 min) into one smooth silk cluster
  const clusters: RibbonBlockInput[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prevCluster = clusters[clusters.length - 1];
    const last = prevCluster[prevCluster.length - 1];
    if (sorted[i].startPct - last.endPct <= 0.35) {
      prevCluster.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }

  return clusters.map((cluster, ci) => {
    const cStart = cluster[0].startPct;
    const cEnd = cluster[cluster.length - 1].endPct;
    const cSpan = Math.max(0.4, cEnd - cStart);

    if (cluster.length === 1) {
      return {
        clusterKey: `c-${ci}-${cluster[0].id}`,
        leftPct: cStart,
        widthPct: cSpan,
        backgroundImage: `linear-gradient(to right, ${cluster[0].color}, ${cluster[0].color})`,
      };
    }

    const stops: string[] = [];
    for (let i = 0; i < cluster.length; i++) {
      const b = cluster[i];
      const relStart = ((b.startPct - cStart) / cSpan) * 100;
      const relEnd = ((b.endPct - cStart) / cSpan) * 100;
      const relW = Math.max(0.1, relEnd - relStart);

      // Proportional clamped feather at left/right boundary (10px ≈ 1% of 24h on desktop)
      const prev = i > 0 ? cluster[i - 1] : null;
      const next = i < cluster.length - 1 ? cluster[i + 1] : null;

      let leftFeather = 0;
      if (prev) {
        const prevRelW = Math.max(0.1, ((prev.endPct - prev.startPct) / cSpan) * 100);
        const microCap = b.durationMinutes < 20 || prev.durationMinutes < 20 ? 0.4 : 1.8 * (100 / cSpan);
        leftFeather = Math.min(microCap, 0.22 * prevRelW, 0.22 * relW);
      }

      let rightFeather = 0;
      if (next) {
        const nextRelW = Math.max(0.1, ((next.endPct - next.startPct) / cSpan) * 100);
        const microCap = b.durationMinutes < 20 || next.durationMinutes < 20 ? 0.4 : 1.8 * (100 / cSpan);
        rightFeather = Math.min(microCap, 0.22 * nextRelW, 0.22 * relW);
      }

      const plateauStart = Math.min(relEnd, relStart + leftFeather);
      const plateauEnd = Math.max(plateauStart, relEnd - rightFeather);

      if (i === 0) {
        stops.push(`${b.color} 0%`);
      } else {
        stops.push(`${b.color} ${plateauStart.toFixed(2)}%`);
      }
      if (i === cluster.length - 1) {
        stops.push(`${b.color} 100%`);
      } else {
        stops.push(`${b.color} ${plateauEnd.toFixed(2)}%`);
      }
    }

    return {
      clusterKey: `c-${ci}-${cluster[0].id}`,
      leftPct: cStart,
      widthPct: cSpan,
      backgroundImage: `linear-gradient(in oklch to right, ${stops.join(', ')})`,
    };
  });
}
