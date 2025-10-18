const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const os = require('os');
const path = require('path');

ffmpeg.setFfmpegPath(ffmpegStatic);

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const clipsBucket = process.env.CLIPS_BUCKET ?? 'audio-clips';
const signedUrlExpiry = Number.parseInt(process.env.SIGNED_URL_EXPIRY ?? '600', 10);

const supabase = createClient(supabaseUrl, supabaseKey);

const DEFAULT_WINDOW = Number(process.env.DEFAULT_WINDOW ?? 5);

async function getSourceUrl(payload) {
  if (payload.sourceType === 'uploaded') {
    const { sourcePath } = payload;

    if (!sourcePath) {
      throw new Error('Missing sourcePath for uploaded audio');
    }

    const { data, error } = await supabase.storage
      .from(process.env.SOURCE_BUCKET ?? 'source-audio')
      .createSignedUrl(sourcePath, signedUrlExpiry);

    if (error || !data?.signedUrl) {
      throw error ?? new Error('Failed to create signed URL for source audio');
    }

    return data.signedUrl;
  }

  if (!payload.sourceUrl) {
    throw new Error('Missing sourceUrl for remote audio');
  }

  return payload.sourceUrl;
}

function jsonResponse(res, status, body) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'authorization, x-client-info, apikey, content-type'
  );
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.send(JSON.stringify(body));
}

async function buildClip(sourceUrl, startSeconds, durationSeconds) {
  const tempDir = os.tmpdir();
  const outputFileName = `clip-${Date.now()}.m4a`;
  const outputPath = path.join(tempDir, outputFileName);

  await new Promise((resolve, reject) => {
    ffmpeg()
      .input(sourceUrl)
      .setStartTime(startSeconds)
      .duration(durationSeconds)
      .outputOptions('-acodec', 'aac', '-b:a', '128k')
      .on('end', resolve)
      .on('error', reject)
      .save(outputPath);
  });

  const buffer = fs.readFileSync(outputPath);

  try {
    fs.unlinkSync(outputPath);
  } catch (error) {
    console.warn('clip cleanup warning:', error);
  }

  return { buffer, objectName: outputFileName };
}

async function uploadClip(bytes, objectName) {
  const { error: uploadError } = await supabase.storage
    .from(clipsBucket)
    .upload(objectName, bytes, {
      contentType: 'audio/m4a',
      upsert: false,
    });

  if (uploadError) {
    throw uploadError;
  }

  const { data, error } = await supabase.storage
    .from(clipsBucket)
    .createSignedUrl(objectName, signedUrlExpiry);

  if (error || !data?.signedUrl) {
    throw error ?? new Error('Failed to create signed URL');
  }

  return {
    path: objectName,
    signedUrl: data.signedUrl,
    expiresIn: signedUrlExpiry,
  };
}

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'authorization, x-client-info, apikey, content-type'
    );
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return jsonResponse(res, 405, { error: 'Method Not Allowed' });
  }

  if (!supabaseUrl || !supabaseKey) {
    return jsonResponse(res, 500, { error: 'Supabase credentials not configured' });
  }

  try {
    const payload = req.body ?? {};

    const windowSeconds = Number(payload.windowSeconds ?? DEFAULT_WINDOW);
    const timestampSeconds = Number(payload.timestampSeconds);

    if (Number.isNaN(timestampSeconds)) {
      return jsonResponse(res, 400, { error: 'timestampSeconds is required' });
    }

    const startSeconds = Math.max(0, timestampSeconds - windowSeconds);
    const endSeconds = timestampSeconds + windowSeconds;
    const durationSeconds = Math.max(endSeconds - startSeconds, 0.1);

    const sourceUrl = await getSourceUrl(payload);

    const { buffer, objectName } = await buildClip(sourceUrl, startSeconds, durationSeconds);
    const clipInfo = await uploadClip(buffer, objectName);

    return jsonResponse(res, 200, {
      clip: {
        ...clipInfo,
        startSeconds,
        endSeconds,
        timestampSeconds,
      },
    });
  } catch (error) {
    console.error('clip handler error:', error);
    return jsonResponse(res, 500, { error: 'Clip creation failed' });
  }
};

module.exports.config = {
  api: {
    bodyParser: true,
  },
};
