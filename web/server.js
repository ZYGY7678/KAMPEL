import express from 'express';
import multer from 'multer';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import { merge } from './merge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 10000;
const MAX_MB = Number(process.env.MAX_UPLOAD_MB) || 14; // audio is sent inline to Gemini (20MB request cap)
const MODELS = [...new Set([process.env.GEMINI_MODEL, 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash'].filter(Boolean))];
const MIME = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} לקח יותר מדי זמן`)), ms))]);
const retryable = (e) =>
  [408, 429, 500, 502, 503, 504].includes(e.status) ||
  /UNAVAILABLE|overloaded|high demand|fetch failed|ECONNRESET|JSON|יותר מדי זמן/i.test(e.message);

const PROMPT = `You are a professional music transcriber. Listen to the whole song and transcribe the sung lyrics.
- Return only sung lyrics, split into natural singable lines (one musical phrase per line).
- Write the lyrics in the language and script actually sung (Hebrew in Hebrew letters, no niqqud). Do not translate.
- For every line give "start" and "end" as m:ss.s (for example 0:42.5), matching the real audio and increasing over time.
- Skip instrumental parts. If a chorus repeats, write it out each time with its own times.
- No chords, section names or any text that is not sung. If there are no vocals, return an empty lines array.`;

const SCHEMA = {
  type: Type.OBJECT,
  properties: {
    lines: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: { start: { type: Type.STRING }, end: { type: Type.STRING }, text: { type: Type.STRING } },
        required: ['start', 'end', 'text'],
      },
    },
  },
  required: ['lines'],
};

async function transcribe(file, mimeType) {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY לא מוגדר בשרת');
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const audio = { inlineData: { mimeType, data: (await fs.promises.readFile(file.path)).toString('base64') } };
  let lastErr;
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await withTimeout(
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [audio, { text: PROMPT }] }],
            config: { responseMimeType: 'application/json', responseSchema: SCHEMA },
          }),
          150000,
          'התמלול'
        );
        const data = JSON.parse(r.text);
        if (!Array.isArray(data.lines)) throw new Error('JSON לא תקין מ-Gemini');
        return data;
      } catch (err) {
        lastErr = err;
        if ([401, 403].includes(err.status)) throw new Error('מפתח Gemini לא תקין או ללא הרשאה');
        if ([400, 404].includes(err.status) || !retryable(err)) break; // next model
        await sleep(2000 * (attempt + 1)); // 503 "high demand" is temporary
      }
    }
  }
  throw lastErr;
}

async function chordsFromEngine(file, mimeType) {
  const base = process.env.LOCAL_AUDIO_ENGINE_URL;
  if (!base) throw new Error('LOCAL_AUDIO_ENGINE_URL לא מוגדר בשרת');
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const form = new FormData();
      form.append('audio', await fs.openAsBlob(file.path, { type: mimeType }), file.originalname);
      const res = await fetch(base.replace(/\/+$/, '') + '/analyze', {
        method: 'POST',
        body: form,
        headers: { Authorization: `Bearer ${process.env.LOCAL_AUDIO_ENGINE_TOKEN || ''}` },
        signal: AbortSignal.timeout(Number(process.env.LOCAL_AUDIO_ENGINE_TIMEOUT_MS) || 240000),
      });
      if (!res.ok) {
        const e = new Error(`מנוע האקורדים החזיר שגיאה ${res.status}`);
        e.status = res.status;
        throw e;
      }
      const data = await res.json();
      if (!Array.isArray(data.chords)) throw new Error('תשובה לא תקינה ממנוע האקורדים');
      return data;
    } catch (err) {
      lastErr = err;
      if (err.status && ![502, 503, 504].includes(err.status)) break; // free engines wake slowly: retry only 502-504 / network
      await sleep(5000 * (attempt + 1));
    }
  }
  throw lastErr;
}

const app = express();
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, path.extname(file.originalname).toLowerCase() in MIME),
});
let active = 0;

app.get('/api/health', (req, res) =>
  res.json({ ok: true, gemini: Boolean(process.env.GEMINI_API_KEY), engine: Boolean(process.env.LOCAL_AUDIO_ENGINE_URL), maxMb: MAX_MB })
);

app.post('/api/analyze', upload.single('audio'), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ ok: false, error: 'לא נבחר קובץ, או שהפורמט לא נתמך (mp3, wav, m4a, aac, ogg, flac).' });
  if (active >= 2) {
    fs.unlink(file.path, () => {});
    return res.status(429).json({ ok: false, error: 'השרת עסוק בניתוח אחר. נסו שוב בעוד דקה.' });
  }
  active++;
  // One streamed response: progress lines + final result. No polling, no idle timeouts.
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  const send = (o) => res.writableEnded || res.write(JSON.stringify(o) + '\n');
  const ping = setInterval(() => send({ type: 'ping' }), 8000);
  try {
    const mime = MIME[path.extname(file.originalname).toLowerCase()];
    const track = (stage, p) =>
      p.then(
        (v) => (send({ type: 'progress', stage, state: 'done' }), v),
        (e) => {
          console.error(`[${stage}] ${e.message}`);
          send({ type: 'progress', stage, state: 'failed' });
          throw e;
        }
      );
    send({ type: 'progress', stage: 'lyrics', state: 'working' });
    send({ type: 'progress', stage: 'chords', state: 'working' });
    const [lyr, chd] = await Promise.allSettled([track('lyrics', transcribe(file, mime)), track('chords', chordsFromEngine(file, mime))]);

    if (lyr.status === 'rejected' && chd.status === 'rejected')
      throw new Error(`התמלול נכשל: ${lyr.reason.message}. זיהוי האקורדים נכשל: ${chd.reason.message}`);
    const warnings = [];
    if (lyr.status === 'rejected') warnings.push(`התמלול נכשל, מוצגים אקורדים בלבד: ${lyr.reason.message}`);
    if (chd.status === 'rejected') warnings.push(`זיהוי האקורדים נכשל, מוצגות מילים בלבד: ${chd.reason.message}`);
    const chords = chd.status === 'fulfilled' ? chd.value.chords : [];
    const lines = lyr.status === 'fulfilled' ? merge(lyr.value.lines, chords) : [];
    send({ type: 'result', lines, chords: lines.length ? [] : chords, warnings });
  } catch (err) {
    send({ type: 'error', error: err.message });
  } finally {
    clearInterval(ping);
    active--;
    fs.unlink(file.path, () => {});
    res.end();
  }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'לא נמצא' }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const big = err.code === 'LIMIT_FILE_SIZE';
  res.status(big ? 413 : 500).json({ ok: false, error: big ? `הקובץ גדול מדי (עד ${MAX_MB}MB). המירו ל-MP3.` : 'שגיאת שרת' });
});

const server = app.listen(PORT, '0.0.0.0', () => console.log(`Chord Studio listening on ${PORT}`));
server.requestTimeout = 0;
