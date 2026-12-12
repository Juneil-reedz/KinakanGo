import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Store, Utensils, ChevronRight } from 'lucide-react';
import { request } from '../services/api';

// Live suggestions under a search box: stores and foods together, from the
// server's search engine (typos are forgiven: "chiken" finds chicken).
export default function SearchSuggest({ query, open, onPick }) {
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const q = query.trim();

  useEffect(() => {
    if (q.length < 2) { setResult(null); return; }
    let live = true;
    const t = setTimeout(() => {
      request(`/search?${new URLSearchParams({ q, limit: '5' })}`)
        .then(r => { if (live) setResult(r); })
        .catch(() => { if (live) setResult(null); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  if (!open || q.length < 2 || !result || result.query !== q) return null;
  const { restaurants = [], foods = [] } = result;
  const go = (path, state) => { onPick?.(); navigate(path, state ? { state } : undefined); };

  return (
    <div className="absolute left-0 right-0 top-full mt-2 z-50 clay-modal !rounded-2xl p-2 max-h-[60vh] overflow-y-auto"
      role="listbox" aria-label="Search suggestions">
      {!restaurants.length && !foods.length && (
        <p className="text-forest-200/60 text-sm px-3 py-3">No stores or food match “{q}”.</p>
      )}
      {restaurants.map(r => (
        <button key={`r${r.id}`} type="button" role="option" aria-selected="false"
          onMouseDown={e => e.preventDefault()} onClick={() => go(`/restaurant/${r.id}`)}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left hover:bg-white/5">
          <Store className="w-4 h-4 text-ember-400 flex-shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-white text-sm font-semibold truncate">{r.name}</span>
            {r.cuisine && <span className="block text-forest-200/50 text-xs truncate">{r.cuisine}</span>}
          </span>
        </button>
      ))}
      {foods.map(f => (
        <button key={`f${f.id}`} type="button" role="option" aria-selected="false"
          onMouseDown={e => e.preventDefault()} onClick={() => go(`/food/${f.id}`, { foodItem: f })}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left hover:bg-white/5">
          <Utensils className="w-4 h-4 text-forest-300 flex-shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-white text-sm font-semibold truncate">{f.name}</span>
            <span className="block text-forest-200/50 text-xs truncate">{f.restaurant_name}</span>
          </span>
          <span className="text-white text-sm font-semibold flex-shrink-0">₱{Number(f.price).toFixed(2)}</span>
        </button>
      ))}
      {(restaurants.length > 0 || foods.length > 0) && (
        <button type="button" onMouseDown={e => e.preventDefault()}
          onClick={() => go(`/restaurants?search=${encodeURIComponent(q)}`)}
          className="w-full flex items-center justify-between px-3 py-2 mt-1 rounded-xl text-ember-400 text-sm font-medium hover:bg-white/5">
          See all results <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
