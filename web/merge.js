// Places chord events (from the Chordino engine) over lyric lines (from Gemini) by time.
const LEAD = 0.35; // a chord change this close before a line belongs to that line

export const secs = (v) =>
  typeof v === 'number' ? v : String(v ?? '').split(':').reduce((a, n) => a * 60 + parseFloat(n), 0);

export function merge(rawLines, chords) {
  const lines = (rawLines || [])
    .map((l) => ({ text: String(l.text || '').trim(), start: secs(l.start), end: secs(l.end) }))
    .filter((l) => l.text && Number.isFinite(l.start))
    .sort((a, b) => a.start - b.start);
  const events = (chords || []).filter((c) => c.chord && c.chord !== 'N');

  return lines.map((l, i) => {
    const next = lines[i + 1];
    let end = Number.isFinite(l.end) && l.end > l.start ? l.end : next ? next.start : l.start + 4;
    if (next && end > next.start) end = next.start;

    const parts = l.text.split(/\s+/);
    const weights = parts.map((p) => [...p].length + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let acc = 0;
    const words = parts.map((t, k) => {
      const start = l.start + (acc / total) * (end - l.start);
      acc += weights[k];
      return { t, start, c: [] };
    });

    const lo = l.start - LEAD;
    const hi = next ? Math.min(end, next.start - LEAD) : end + LEAD;
    for (const e of events) {
      if (e.start < lo || e.start >= hi) continue;
      let wi = 0;
      words.forEach((w, k) => { if (w.start <= e.start) wi = k; });
      if (words[wi].c.length && wi + 1 < words.length && !words[wi + 1].c.length) wi++;
      words[wi].c.push(e.chord);
    }
    if (!words[0].c.length) {
      const active = events.find((e) => e.start <= l.start && e.end > l.start);
      if (active) words[0].c.push(active.chord);
    }
    return {
      start: +l.start.toFixed(2),
      end: +end.toFixed(2),
      words: words.map(({ t, c }) => (c.length ? { t, c: c.join(' ') } : { t })),
    };
  });
}
