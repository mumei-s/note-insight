// Cache public profile image URLs only; never cache notification records or credentials.
export function createIconLookup(fetchBatch: (ids: string[]) => Promise<Map<string, string>>, now = Date.now) {
  const cache = new Map<string, {value: string; expires: number}>();
  const flights = new Map<string, Promise<string>>();
  const remember = (id: string, value: string, ttl: number) => {
    cache.delete(id);
    cache.set(id, {value, expires: now() + ttl});
    while (cache.size > 2000) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return value;
  };
  return async (requested: string[]) => {
    const ids = [...new Set(requested.filter(Boolean))];
    const pending = new Map<string, Promise<string>>();
    const missing: string[] = [];
    for (const id of ids) {
      const cached = cache.get(id);
      if (cached && cached.expires > now()) pending.set(id, Promise.resolve(cached.value));
      else if (flights.has(id)) pending.set(id, flights.get(id)!);
      else missing.push(id);
    }
    for (let i = 0; i < missing.length; i += 100) {
      const batch = missing.slice(i, i + 100);
      const response = Promise.resolve().then(() => fetchBatch(batch));
      for (const id of batch) {
        const flight = response.then(items => {
          const value = items.get(id) || "";
          return remember(id, value, value ? 5 * 60_000 : 60_000);
        }, () => remember(id, "", 15_000)).finally(() => { flights.delete(id); });
        flights.set(id, flight);
        pending.set(id, flight);
      }
    }
    return new Map(await Promise.all(ids.map(async id => [id, await pending.get(id)!] as const)));
  };
}
