// Miles for US visitors, kilometers for everyone else
export const imperial = typeof navigator !== 'undefined' && /^en-US/i.test(navigator.language ?? '')
export function dist(km) {
  const v = imperial ? km / 1.60934 : km
  const n = v < 10 ? Math.max(0.1, Math.round(v * 10) / 10) : Math.round(v)
  return `${n.toLocaleString('en-US')} ${imperial ? (n === 1 ? 'mile' : 'miles') : 'km'}`
}
