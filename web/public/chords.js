const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const IDX = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
const RX = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/;

export function formatChord(label, { shift = 0, flats = false, simple = false } = {}) {
  const m = RX.exec(label);
  if (!m || IDX[m[1]] === undefined) return label;
  const move = (n) => (flats ? FLAT : SHARP)[(((IDX[n] ?? 0) + shift) % 12 + 12) % 12];
  let quality = m[2];
  if (simple) quality = /^(m7b5|dim|°|ø)/.test(quality) ? 'dim' : /^(m(?!aj)|min)/.test(quality) ? 'm' : '';
  return move(m[1]) + quality + (m[3] && !simple ? '/' + move(m[3]) : '');
}
