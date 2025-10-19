# Audiobook Clipper Service

Serverless audio clipping service that powers contextual snippets for the Expo audiobook assistant. It accepts JSON payloads, clips a short window around a requested timestamp using FFmpeg, stores the snippet in Supabase Storage, and returns a signed URL.

## Prerequisites

- Node.js 18+
- Supabase project with two storage buckets:
  - `SOURCE_BUCKET` for original audiobook audio
  - `CLIPS_BUCKET` for generated snippets

## Environment Variables

Set these values locally (e.g. `.env`) and in your hosting platform.

- `SUPABASE_URL`: Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY`: service role key with storage access
- `CLIPS_BUCKET`: destination bucket for clipped audio
- `SOURCE_BUCKET`: bucket containing source audio files
- `SIGNED_URL_EXPIRY`: signed URL lifetime in seconds (default 3600)
- `DEFAULT_WINDOW`: snippet length in seconds when the request omits `window` (default 15)

