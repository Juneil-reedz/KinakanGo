// Search engine adapter: Meilisearch (https://www.meilisearch.com).
// Typo tolerance, prefix search ("chick" → "chicken") and relevance ranking
// are built into the engine; this sets which fields matter most.
const { client } = require('./http');

const SETTINGS = {
  restaurants: {
    searchableAttributes: ['name', 'cuisine', 'description', 'address'],
  },
  menu_items: {
    searchableAttributes: ['name', 'category', 'restaurant_name', 'description'],
  },
};
const COMMON = {
  filterableAttributes: ['sync_run'],
  // Meilisearch's own relevance rules, then better-rated places first
  rankingRules: ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness', 'rating:desc'],
  sortableAttributes: ['rating'],
  // Allow one wrong letter from 4-letter words ("mngo"), two from 8 letters
  typoTolerance: { minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 } },
};

function create({ url, key, prefix }) {
  const call = client(url, key ? { Authorization: `Bearer ${key}` } : {});
  const uid = (type) => `${prefix}_${type}`;

  // Changes run as tasks inside Meilisearch; wait for one to finish
  async function wait(task, timeoutMs = 60000) {
    const id = task?.taskUid ?? task?.uid;
    if (id == null) return;
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const { data } = await call('GET', `/tasks/${id}`);
      if (data.status === 'succeeded') return;
      if (data.status === 'failed' || data.status === 'canceled') {
        throw new Error(`Meilisearch task ${id} ${data.status}: ${data.error?.message || ''}`);
      }
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`Meilisearch task ${id} still running after ${timeoutMs / 1000}s`);
  }

  return {
    name: 'meilisearch',

    async setup(type) {
      const { data: t } = await call('POST', '/indexes', { uid: uid(type), primaryKey: 'id' });
      await wait(t).catch(err => { if (!/already exists/i.test(err.message)) throw err; });
      const { data: s } = await call('PATCH', `/indexes/${uid(type)}/settings`, { ...COMMON, ...SETTINGS[type] });
      await wait(s);
    },

    async upsert(type, docs) {
      if (!docs.length) return;
      const { data } = await call('POST', `/indexes/${uid(type)}/documents?primaryKey=id`, docs, { timeout: 30000 });
      await wait(data);
    },

    async remove(type, ids) {
      if (!ids.length) return;
      const { data } = await call('POST', `/indexes/${uid(type)}/documents/delete-batch`, ids);
      await wait(data);
    },

    // After a full re-index: drop documents that weren't part of this run
    async removeStale(type, runId) {
      const { data } = await call('POST', `/indexes/${uid(type)}/documents/delete`, { filter: `sync_run < ${runId}` });
      await wait(data);
    },

    async query(type, q, limit, timeout) {
      const { data } = await call('POST', `/indexes/${uid(type)}/search`,
        { q, limit, attributesToRetrieve: ['id'] }, { timeout });
      return data.hits.map(h => Number(h.id));
    },

    // Both kinds in one round trip
    async queryAll(q, limit, timeout) {
      const { data } = await call('POST', '/multi-search', {
        queries: ['restaurants', 'menu_items'].map(type => ({ indexUid: uid(type), q, limit, attributesToRetrieve: ['id'] })),
      }, { timeout });
      return { restaurants: data.results[0].hits.map(h => Number(h.id)), menu_items: data.results[1].hits.map(h => Number(h.id)) };
    },

    async count(type) {
      const { data } = await call('GET', `/indexes/${uid(type)}/stats`, null, { okStatuses: [404] });
      return data?.numberOfDocuments ?? null; // null: index missing
    },
  };
}

module.exports = { create };
