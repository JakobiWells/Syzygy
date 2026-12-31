// One set of filters for everything that shows hotels: the list, the dots on the
// map and the town counts. The numbers here match scripts/buildHotelDetails.py.
export const TYPES = ['Hotel', 'Motel', 'Resort', 'Hostel', 'B&B', 'Inn', 'Guest house', 'Lodge', 'Country house', 'Apartments', 'Place to stay']
export const KINDS = [
  ['hotel', 'Hotels', ['Hotel', 'Motel']],
  ['resort', 'Resorts', ['Resort']],
  ['inn', 'B&Bs and inns', ['B&B', 'Inn', 'Guest house', 'Country house']],
  ['lodge', 'Lodges', ['Lodge']],
  ['hostel', 'Hostels', ['Hostel']],
  ['flat', 'Apartments', ['Apartments']],
]
export const HAS = { wifi: 1, pool: 2, cool: 4, access: 8, breakfast: 16, parking: 32, beach: 64, food: 128, pets: 256 }
export const AMENITIES = [
  ['pool', 'Pool'], ['beach', 'Near a beach'], ['wifi', 'Wi-Fi'], ['cool', 'Air conditioning'], ['access', 'Wheelchair access'], ['food', 'Restaurant or bar'],
]

export const NO_FILTERS = { kinds: [], stars: 0, has: 0, seconds: 0, km: 0, path: false, sun: false }

const kindOf = new Map(KINDS.flatMap(([k, , types]) => types.map(t => [t, k])))

/** Does a hotel match? `sunny` says which ones the hills don't block, when that's known. */
export function matches(h, f, sunny) {
  return (!f.kinds.length || f.kinds.includes(kindOf.get(h.type)))
    && h.stars >= f.stars
    && (h.flags & f.has) === f.has
    && (!f.seconds || (h.seconds >= f.seconds && !h.edge))
    && (!f.path || (h.seconds > 0 && !h.edge))
    && (!f.km || h.km == null || h.km <= f.km)
    && (!f.sun || sunny?.get(h.id) !== false)
}

export const activeCount = f => f.kinds.length + !!f.stars + Object.values(HAS).filter(b => f.has & b).length + !!f.seconds + !!f.km + f.path + f.sun

/** How many of a town's hotels match, from its summary counts. */
export function countIn(town, f) {
  if (!f.kinds.length && !f.stars && !f.has && !f.seconds) return town.n
  let n = 0
  for (let i = 0; i < town.facets.length; i += 5) {
    const [type, stars, flags, tens, count] = town.facets.slice(i, i + 5)
    if (matches({ type: TYPES[type], stars, flags, seconds: tens * 10 + 9 }, { ...f, km: 0, path: false, sun: false })) n += count
  }
  return n
}
