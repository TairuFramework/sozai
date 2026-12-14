# @sozai/cache

Bounded LRU cache with an optional weight budget. Reads and writes promote entries;
`has` checks membership without promotion.

```ts
import { LRUCache } from '@sozai/cache'

const cache = new LRUCache<string, string>({ maxEntries: 64 })
cache.set('greeting', 'hello')
cache.get('greeting')
cache.delete('greeting')
cache.clear()

const weighted = new LRUCache<string, string>({
  maxEntries: 64,
  maxWeight: 1024,
  weigh: (_key, value) => value.length,
})
weighted.set('greeting', 'hello')
```

`size` reports the entry count. `set` returns false for an entry exceeding the
weight budget and removes any previous value for that key. Supply `maxWeight`
and `weigh` together.
