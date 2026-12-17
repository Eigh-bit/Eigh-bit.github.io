// A cheap check for visitors on a cached page. Pages runs increase monotonically.
export const GET = () => Response.json({ revision: Number(process.env.GITHUB_RUN_NUMBER || 0) });
