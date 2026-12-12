# Tracking Engine and Search Engine

Two server components from the system architecture: the **Tracking Engine**
(`server/src/tracking`) and the **Search Engine** (`server/src/search`).
Both sit behind the API gateway like the other services.

## Tracking Engine

What it does: it takes the rider's GPS position, works out how far the rider is
from where they're going and how long it will take, and gives that to the
live map.

```
Rider app ──GPS every 5 s──▶ PATCH /api/riders/location  (or POST /api/tracking/location)
                                   │
                          Tracking Engine
                          1. check the fix (valid coordinates, accuracy,
                             no impossible jumps over 150 km/h)
                          2. save it: rider_profiles (current position)
                             and rider_locations (the trip's path)
                          3. find the rider's active order
                          4. distance + ETA, saved to orders.estimated_delivery
                                   │
Customer map ◀──every 5 s── GET /api/tracking/orders/:id
```

**Distance.** The straight-line distance between two GPS points (haversine
formula), times 1.3 because roads bend (`TRACKING_ROAD_FACTOR`).

**Speed.** The rider's real average speed over the last 3 minutes of GPS points,
blended 60/40 with the usual speed for their vehicle (motorcycle 25 km/h,
bicycle 12 km/h...), kept between 8 and 45 km/h.

**ETA.** Distance divided by speed. Before pickup, the ETA to the customer is
the ride to the restaurant, 3 minutes for the handover, then the ride from the
restaurant to the customer.

**Addresses to map points.** Addresses are turned into coordinates with
OpenStreetMap's Nominatim service. Each answer is cached in `geocode_cache`, so
each address is looked up only once.

`GET /api/tracking/orders/:id` answers with: the phase (`to_restaurant`,
`to_customer`...), the rider, restaurant and customer positions, `distance_m`,
`eta_minutes`, `eta_customer_minutes`, `eta_at`, `speed_kmh`, `arriving`, and
`trail`, the path driven so far. Only the customer, the restaurant, the rider
on the order, or an admin can see it.

GPS points older than 48 hours are deleted every hour (`TRACKING_KEEP_HOURS`).

## Search Engine

What it does: it finds restaurants and foods from what people type, even with
typos ("chiken" finds Chicken Satti), and puts the best matches first.

```
            writes                  triggers
App ───────────────▶ PostgreSQL ─────────────▶ search_outbox
                         ▲                         │ every 5 s
                         │ full rows               ▼
GET /api/search ──▶ Search Engine ◀── "search.sync" job (message queue)
GET /api/menu?search=     │ ranked ids             
GET /api/restaurants?search=
                          ▼
               Meilisearch / Elasticsearch
            (or PostgreSQL when neither is set)
```

- **Engines.** Set `MEILISEARCH_URL` (+ `MEILISEARCH_KEY`) for Meilisearch, or
  `ELASTICSEARCH_URL` (+ `ELASTICSEARCH_API_KEY`) for Elasticsearch or
  OpenSearch. If neither is set, search runs in PostgreSQL: full-text search
  plus `pg_trgm` trigram similarity for typos.
- **Ranking.** A match in the name counts most, then category or cuisine, then
  restaurant name, then description. Better-rated places come first when
  matches are equal.
- **Sync.** PostgreSQL holds the real data. Database triggers write every
  change to a restaurant, food or category into `search_outbox`. Every 5
  seconds the outbox becomes one `search.sync` job on the message queue, which
  updates the engine. A full re-index runs at start-up and every hour.
- **Fallback.** If the engine doesn't answer within 1.5 seconds, PostgreSQL
  answers instead for the next 30 seconds. If the engine restarted and lost
  its index, the server builds it again.
- The engine only picks and orders the ids. The rows themselves (price, photo,
  open or closed) always come from PostgreSQL, so results are never out of date.

`GET /api/search?q=...` returns stores and foods together. The
`X-Search-Engine` response header, `GET /api/search/status` and
`GET /api/gateway/status` show which engine answered.

## Settings (Render → kinakango-api → Environment)

| Variable | Needed? | What it is |
|---|---|---|
| `MEILISEARCH_URL` / `MEILISEARCH_KEY` | optional | Meilisearch address and master key |
| `ELASTICSEARCH_URL` / `ELASTICSEARCH_API_KEY` | optional | Elasticsearch / OpenSearch address and API key |
| `SEARCH_TIMEOUT_MS` | optional | how long to wait for the engine (1500) |
| `SEARCH_REINDEX_MINUTES` | optional | full re-index interval (60) |
| `TRACKING_ROAD_FACTOR` | optional | straight line → road distance (1.3) |
| `TRACKING_DEFAULT_KMH` | optional | speed when the vehicle type is unknown (22) |
| `TRACKING_KEEP_HOURS` | optional | how long GPS points are kept (48) |
