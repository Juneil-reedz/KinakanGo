// Search engine adapter: Elasticsearch, or OpenSearch (same REST API).
// Works with Elastic Cloud, Bonsai, AWS OpenSearch or a self-hosted node.
//   - fuzzy matching (fuzziness AUTO) forgives one or two wrong letters
//   - search_as_you_type fields find a word from its first letters
//   - field boosts: a match in the name counts most
//   - a small boost for better-rated places
const { client } = require('./http');

const FIELDS = {
  restaurants: ['name^4', 'cuisine^2', 'description', 'address'],
  menu_items: ['name^4', 'category^2', 'restaurant_name^2', 'description'],
};
const MAPPINGS = {
  restaurants: {
    properties: {
      id: { type: 'integer' }, name: { type: 'search_as_you_type' }, cuisine: { type: 'text' },
      description: { type: 'text' }, address: { type: 'text' }, rating: { type: 'float' }, sync_run: { type: 'long' },
    },
  },
  menu_items: {
    properties: {
      id: { type: 'integer' }, name: { type: 'search_as_you_type' }, category: { type: 'text' },
      restaurant_id: { type: 'integer' }, restaurant_name: { type: 'text' }, description: { type: 'text' },
      price: { type: 'float' }, rating: { type: 'float' }, sync_run: { type: 'long' },
    },
  },
};

function searchBody(type, q, limit) {
  return {
    size: limit,
    _source: false,
    query: {
      function_score: {
        query: {
          bool: {
            should: [
              { multi_match: { query: q, fields: FIELDS[type], fuzziness: 'AUTO', prefix_length: 1 } },
              { multi_match: { query: q, type: 'bool_prefix', fields: ['name', 'name._2gram', 'name._3gram'], boost: 2 } },
            ],
            minimum_should_match: 1,
          },
        },
        field_value_factor: { field: 'rating', modifier: 'log2p', missing: 0 },
        boost_mode: 'sum',
      },
    },
  };
}

function create({ url, apiKey, prefix }) {
  const call = client(url, apiKey ? { Authorization: `ApiKey ${apiKey}` } : {});
  const index = (type) => `${prefix}_${type}`;

  return {
    name: 'elasticsearch',

    async setup(type) {
      await call('PUT', `/${index(type)}`, { settings: { number_of_shards: 1 }, mappings: MAPPINGS[type] }, { okStatuses: [400] })
        .then(({ status, data }) => {
          if (status === 400 && data?.error?.type !== 'resource_already_exists_exception') {
            throw new Error(`create index ${index(type)}: ${data?.error?.reason || 'bad request'}`);
          }
        });
    },

    async upsert(type, docs) {
      if (!docs.length) return;
      const lines = docs.flatMap(d => [JSON.stringify({ index: { _index: index(type), _id: String(d.id) } }), JSON.stringify(d)]);
      const { data } = await call('POST', '/_bulk?refresh=true', lines.join('\n') + '\n', { ndjson: true, timeout: 30000 });
      if (data?.errors) {
        const bad = data.items.find(i => i.index?.error);
        throw new Error(`bulk index: ${bad?.index?.error?.reason || 'some documents failed'}`);
      }
    },

    async remove(type, ids) {
      if (!ids.length) return;
      const lines = ids.map(id => JSON.stringify({ delete: { _index: index(type), _id: String(id) } }));
      await call('POST', '/_bulk?refresh=true', lines.join('\n') + '\n', { ndjson: true });
    },

    async removeStale(type, runId) {
      await call('POST', `/${index(type)}/_delete_by_query?refresh=true&conflicts=proceed`,
        { query: { range: { sync_run: { lt: runId } } } }, { timeout: 30000 });
    },

    async query(type, q, limit, timeout) {
      const { data } = await call('POST', `/${index(type)}/_search`, searchBody(type, q, limit), { timeout });
      return data.hits.hits.map(h => Number(h._id));
    },

    // Both kinds in one round trip
    async queryAll(q, limit, timeout) {
      const lines = ['restaurants', 'menu_items'].flatMap(type => [JSON.stringify({ index: index(type) }), JSON.stringify(searchBody(type, q, limit))]);
      const { data } = await call('POST', '/_msearch', lines.join('\n') + '\n', { ndjson: true, timeout });
      const ids = (r) => {
        if (r.error) throw new Error(r.error.reason || r.error.type);
        return r.hits.hits.map(h => Number(h._id));
      };
      return { restaurants: ids(data.responses[0]), menu_items: ids(data.responses[1]) };
    },

    async count(type) {
      const { status, data } = await call('GET', `/${index(type)}/_count`, null, { okStatuses: [404] });
      return status === 404 ? null : data.count;
    },
  };
}

module.exports = { create };
