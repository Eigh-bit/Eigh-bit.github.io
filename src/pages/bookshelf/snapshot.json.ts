import steam from '../../data/steam.json';
import { shelf } from '../../data/shelf';
import type { CoverIndex } from '../../lib/shelf/types';

const covers = Object.values(import.meta.glob<CoverIndex>('../../data/shelf-covers.json', { eager: true, import: 'default' }))[0] ?? {};
export const GET = () => Response.json({ revision: Number(process.env.GITHUB_RUN_NUMBER || 0), items: shelf, covers, steam });
