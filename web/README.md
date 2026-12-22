# Chord Studio

מעלים שיר ומקבלים מילים עם אקורדים.

- `server.js`: Express. מריץ במקביל תמלול (Gemini) וזיהוי אקורדים (מנוע Chordino הנפרד), ומחזיר תוצאה אחת בזרם.
- `merge.js`: מציב כל אקורד מעל המילה שמתאימה לו בזמן.
- `public/`: ממשק RTL. הגבהה/הנמכה, אקורדים פשוטים, העתקה והדפסה.

משתני סביבה: `GEMINI_API_KEY`, `LOCAL_AUDIO_ENGINE_URL`, `LOCAL_AUDIO_ENGINE_TOKEN`.
אופציונלי: `GEMINI_MODEL`, `MAX_UPLOAD_MB` (ברירת מחדל 14), `LOCAL_AUDIO_ENGINE_TIMEOUT_MS`.

אין Supabase ואין התחברות. אם חלק אחד נכשל (תמלול או אקורדים), מוצג החלק השני עם הודעה.

הרצה מקומית: `npm install && npm start`, ואז http://localhost:10000
