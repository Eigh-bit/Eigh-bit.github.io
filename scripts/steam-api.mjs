// Build-time only. Never pass the API key to Astro, a URL or published JSON.
const account = '76561198261346191';

export async function loadLibrary(key, request = fetch) {
  if (!key?.trim()) return null;
  async function call(method, params) {
    const url = new URL('https://api.steampowered.com/' + method + '/');
    url.search = new URLSearchParams({ steamid: account, ...params }).toString();
    try {
      const res = await request(url, {
        headers: { 'x-webapi-key': key.trim() },
        redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (res.ok) return await res.json();
    } catch { /* Never log request objects, errors, or response bodies. */ }
    return null;
  }
  const payload = await call('IPlayerService/GetOwnedGames/v1', {
    skip_unvetted_apps: '0', include_appinfo: '1', include_played_free_games: '1', format: 'json',
  });
  const games = payload?.response?.games;
  if (!Array.isArray(games) || !games.length) {
    console.warn('::warning::Steam library unavailable. Check API key and Game details visibility.');
    return null;
  }
  const owned = new Map();
  const activity = await call('IPlayerService/GetRecentlyPlayedGames/v1', {count:'0'});
  const played = activity?.response?.games;
  const ownedIds = new Set(games.map(g => g.appid));
  for (const game of [...games, ...(Array.isArray(played) ? played : [])]) {
    const {appid, name, playtime_forever: minutes} = game;
    if (!Number.isSafeInteger(appid) || appid <= 0 || typeof name !== 'string') continue;
    const hours = Number.isFinite(minutes) && minutes >= 0 ? Math.round(minutes / 6) / 10 : undefined;
    owned.set(appid, {id: appid, name, minutes: minutes ?? owned.get(appid)?.minutes, last: game.rtime_last_played || owned.get(appid)?.last, hours: hours ?? owned.get(appid)?.hours});
  }
  console.log('Steam Web API: games read', ownedIds.size, 'with hours', [...owned.values()].filter(g => g.hours != null).length);
  // Only request achievements for titles that will actually appear on the shelf.
  async function achievements(id) {
    if (!owned.has(id)) return {};
    const result = await call('ISteamUserStats/GetPlayerAchievements/v1', {appid: String(id)});
    const stats = result?.playerstats;
    const list = stats?.achievements;
    if (!stats?.success || String(stats.steamID) !== account || !Array.isArray(list) ||
      !list.length || !list.every(a => a?.achieved === 0 || a?.achieved === 1)) return {};
    return {total: list.length, earned: list.filter(a => a.achieved === 1).length};
  }
  return {owned, ownedIds, achievements};
}

export function matchGame(work, games) {
  const names = [work.title, ...(work.aka || [])].filter(Boolean).map(s => s.trim().toLowerCase());
  const matches = games.filter(g => names.includes(g.name.trim().toLowerCase()));
  return matches.length === 1 ? matches[0].id : undefined;
}
