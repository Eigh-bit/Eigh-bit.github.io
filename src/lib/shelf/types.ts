// The shape of one work on the bookshelf, as stored in src/data/shelf.json.

export type State = 'done' | 'doing' | 'wish';
/** The physical object a work becomes on the shelf. */
export type Format = 'series' | 'film' | 'print' | 'game';
export type Category = 'anime' | 'tv' | 'movie' | 'variety' | 'book' | 'comic' | 'game';
export type Unit = '集' | '页' | '小时' | '%';

export interface Progress {
  value: number;
  /** Null while the total is unknown; the slider then waits for it. */
  all: number | null;
  unit: Unit;
}

export interface Note {
  id: string;
  text: string;
  /** Where in the work it was written, e.g. 第43集. */
  ref: string | null;
  date: string;
}

/** One time through a work: 一刷, 二刷… Rating, progress and notes belong to it. */
export interface Round {
  state: State;
  start: string | null;
  end: string | null;
  /** 0.5–5 in half steps, or null. */
  rating: number | null;
  progress: Progress | null;
  notes: Note[];
}

export interface ShelfItem {
  platformName?: string;
  platform?: 'steam' | 'switch' | 'other';
  cleared?: boolean;
  id: string;
  title: string;
  category: Category;
  format: Format;
  year: number | null;
  aka: string[];
  creators: string[];
  cast: string[];
  press: string | null;
  /** Episodes or pages, from the source. */
  length: number | null;
  /** Genres from the source. */
  genres: string[];
  /** The owner's own tags. */
  tags: string[];
  source: string | null;
  /** Path under public/, or null for a lettered stand-in. */
  cover: string | null;
  /** Oldest first; the last one is the current round. */
  rounds: Round[];
  /** Date used for shelf ordering (added time, or latest rewatch / re-rating). */
  updated: string;
}

/** One search result from Douban or Bangumi. */
export interface SourceHit {
  source: 'douban' | 'bangumi';
  /** Shelf id the work would get: db<douban id> or bgm<bangumi id>. */
  id: string;
  title: string;
  subtitle: string | null;
  year: number | null;
  cover: string | null;
  kind: Category;
  url: string;
}

/** Details fetched for a picked hit, ready to prefill the add form. */
export type SourceDetails = Partial<Pick<ShelfItem,
  'title' | 'category' | 'year' | 'aka' | 'creators' | 'cast' | 'press' | 'length' | 'genres' | 'source'>> & { coverUrl: string | null };

/**
 * Made at build by scripts/shelf-covers.mjs, keyed by cover path: the grid
 * thumb's version and a tiny blurred stand-in shown until a cover arrives.
 */
export type CoverIndex = Record<string, { v: string; ph: string }>;
