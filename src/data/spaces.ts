// Shared by the homepage cards and the space pages.

export type SpaceId = 'academic' | 'bookshelf' | 'memory' | 'gallery';

export interface Space {
  id: SpaceId;
  title: string;
  subtitle: string;
  description: string;
  /** Rider–Waite–Smith card shown when the card turns over. */
  face: 'star' | 'hermit' | 'moon' | 'wheel';
  numeral: string;
  /** SVG markup for the card-back emblem, on a 100 × 170 card. */
  emblem: string;
}

// Card-back emblems, drawn on a 100 × 170 card. Each matches the arcana revealed on flip.
const arcana = [
  {
    numeral: 'XVII',
    emblem: `
      <path class="glyph-fill" d="M50 51 L51.38 68.67 L57.78 64.22 L53.33 70.62 L71 72 L53.33 73.38 L57.78 79.78 L51.38 75.33 L50 93 L48.62 75.33 L42.22 79.78 L46.67 73.38 L29 72 L46.67 70.62 L42.22 64.22 L48.62 68.67Z"/>
      <path class="glyph-spark" d="M29 43 L29.71 46.29 L33 47 L29.71 47.71 L29 51 L28.29 47.71 L25 47 L28.29 46.29Z M73 96 L73.57 98.43 L76 99 L73.57 99.57 L73 102 L72.43 99.57 L70 99 L72.43 98.43Z M75 45.8 L75.42 47.58 L77.2 48 L75.42 48.42 L75 50.2 L74.58 48.42 L72.8 48 L74.58 47.58Z"/>`,
  },
  {
    numeral: 'IX',
    emblem: `
      <path d="M50 34 V48.5"/>
      <circle cx="50" cy="50.5" r="2"/>
      <path class="glyph-fill" d="M43 55 H57 L62 60 V85 L57 90 H43 L38 85 V60 Z"/>
      <path d="M38 60 H62 M38 85 H62"/>
      <path class="glyph-spark" d="M50 66 L51.13 70.87 L56 72 L51.13 73.13 L50 78 L48.87 73.13 L44 72 L48.87 70.87Z"/>`,
  },
  {
    numeral: 'XVIII',
    emblem: `
      <path class="glyph-fill" d="M47.83 52.13 A18 18 0 1 0 67.33 74.88 A15 15 0 1 1 47.83 52.13 Z"/>
      <path d="M34 104 q4 -3 8 0 t8 0 t8 0 t8 0 M38 111 q4 -3 8 0 t8 0 t8 0 M42 118 q4 -3 8 0 t8 0"/>`,
  },
  {
    numeral: 'X',
    emblem: `
      <circle class="glyph-fill" cx="50" cy="72" r="20"/>
      <circle cx="50" cy="72" r="8"/>
      <circle class="glyph-spark" cx="50" cy="72" r="2.6"/>
      <path d="M58 72L70 72M55.66 77.66L64.14 86.14M50 80L50 92M44.34 77.66L35.86 86.14M42 72L30 72M44.34 66.34L35.86 57.86M50 64L50 52M55.66 66.34L64.14 57.86"/>
      <g class="glyph-spark">${[[71.71,80.99],[58.99,93.71],[41.01,93.71],[28.29,80.99],[28.29,63.01],[41.01,50.29],[58.99,50.29],[71.71,63.01]]
        .map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".9"/>`).join('')}</g>`,
  },
];

const spaceCopy: { id: SpaceId; title: string; subtitle: string; description: string }[] = [
  {
    id: 'academic',
    title: 'Academic',
    subtitle: '学术',
    description: 'Research & Projects',
  },
  {
    id: 'bookshelf',
    title: 'Bookshelf',
    subtitle: '书架',
    description: 'Books & Reading Notes',
  },
  {
    id: 'memory',
    title: 'Memory',
    subtitle: '记忆',
    description: 'Moments & Notes',
  },
  {
    id: 'gallery',
    title: 'Gallery',
    subtitle: '画廊',
    description: 'Photos & Artwork',
  },
];

const faces = ['star', 'hermit', 'moon', 'wheel'] as const;

export const spaces: Space[] = spaceCopy.map((space, index) => ({
  ...space,
  face: faces[index],
  ...arcana[index],
}));

export const spaceById = (id: SpaceId): Space => spaces.find((space) => space.id === id)!;
