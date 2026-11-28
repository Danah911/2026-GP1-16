// Recorded CDR-SB change, not a model prediction or a diagnosis.
// Kersten et al. (2026): annual increase <1 slow, 1–<2 intermediate, >=2 rapid.
// Using the closest eligible prior visit and requiring 365 days are REPLICA
// product rules, not a clinically validated rolling-window method.
export const progressionSource = 'https://doi.org/10.1007/s00228-025-03977-6';
const DAY = 86400000;
const timestamp = date => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const value = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === date ? value : null;
};
const decimalYear = date => {
  const y = Number(date.slice(0, 4));
  return y + (timestamp(date) - Date.UTC(y, 0, 1)) / (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1));
};
export function progression(visits = []) {
  const scored = visits.filter(v => typeof v.score === 'number' && Number.isFinite(v.score)
    && v.score >= 0 && v.score <= 18 && timestamp(v.date) !== null)
    .slice().sort((a, b) => a.date.localeCompare(b.date));
  const last = scored.at(-1), previous = scored.at(-2);
  const recent = previous ? { delta: last.score - previous.score, from: previous.date, to: last.date } : null;
  // Do not let a remote baseline dilute a more recent annual increase.
  const first = last && scored.slice(0, -1).reverse().find(v => (timestamp(last.date) - timestamp(v.date)) / DAY >= 365);
  if (!first) return { label: null, key: 'none', rate: null,
    delta: recent?.delta ?? null, recent,
    days: last && scored[0] ? (timestamp(last.date) - timestamp(scored[0].date)) / DAY : 0,
    reason: 'Annual classification needs two CDR-SB scores at least 365 days apart.' };
  const days = (timestamp(last.date) - timestamp(first.date)) / DAY;
  const years = decimalYear(last.date) - decimalYear(first.date);
  const delta = last.score - first.score;
  const rate = delta / years;
  const [key, label] = delta < 0 ? ['decreased', 'Score decreased']
    : delta === 0 ? ['stable', 'No recorded change']
    : rate < 1 ? ['slow', 'Slow decline']
    : rate < 2 ? ['gradual', 'Intermediate decline'] : ['rapid', 'Rapid decline'];
  return { key, label, rate, delta, days, recent, first: first.date, last: last.date,
    reason: `${first.score} on ${first.date} to ${last.score} on ${last.date} (${rate.toFixed(2)} points/year). Latest eligible annual comparison; research-derived indicator, not a diagnosis.` };
}
