/* Transcripción local con Whisper: el audio no sale del equipo; solo se descarga el modelo. */
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0';

let asr;
self.onmessage = async ({ data }) => {
  try {
    asr ||= await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base_timestamped', {
      dtype: 'q8',
      progress_callback: p => { if (p.status === 'progress') self.postMessage({ type: 'load', pct: p.progress }); }
    });
    self.postMessage({ type: 'run' });
    const out = await asr(data.audio, { language: 'spanish', task: 'transcribe', return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 });
    self.postMessage({ type: 'done', words: out.chunks || [] });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
