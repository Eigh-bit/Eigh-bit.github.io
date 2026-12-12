// Shared by the homepage cards and the space pages.

export type SpaceId = 'academic' | 'bookshelf' | 'memory' | 'gallery';

export interface Space {
  id: SpaceId;
  title: string;
  subtitle: string;
  description: string;
  /** Arcana shown when the card turns over: public/media/tarot/<face>.webp. */
  face: 'star' | 'hermit' | 'moon' | 'wheel';
}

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
}));

export const spaceById = (id: SpaceId): Space => spaces.find((space) => space.id === id)!;
