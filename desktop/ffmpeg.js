/* Todo lo que hace FFmpeg: leer, analizar, convertir y renderizar. */
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path');

const exe = n => process.platform === 'win32' ? n + '.exe' : n;
function find(name, dirs) {
  for (const d of [process.env.REEL_FFMPEG, ...dirs]) if (d && fs.existsSync(path.join(d, exe(name)))) return path.join(d, exe(name));
  return exe(name); // el del sistema
}

module.exports = dirs => {
  const FF = find('ffmpeg', dirs), FP = find('ffprobe', dirs);
  const running = new Set();

  function run(bin, args, { onData, onErr } = {}) {
    return new Promise((ok, ko) => {
      const p = spawn(bin, args, { windowsHide: true }); running.add(p);
      const out = []; let err = '';
      p.stdout.on('data', d => onData ? onData(d) : out.push(d));
      p.stderr.on('data', d => { err = (err + d).slice(-2000); if (onErr) onErr(String(d)); });
      p.on('error', e => { running.delete(p); ko(e.code === 'ENOENT' ? new Error('no se encontró FFmpeg') : e); });
      p.on('close', code => {
        running.delete(p);
        if (p.cancelled) return ko(new Error('cancelado'));
        code === 0 ? ok(Buffer.concat(out)) : ko(new Error(err.trim().split('\n').pop() || 'FFmpeg falló'));
      });
    });
  }
  const cancel = () => running.forEach(p => { p.cancelled = true; p.kill(); });

  async function probe(file) {
    const j = JSON.parse(await run(FP, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
    const v = j.streams.find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
    return { dur: +j.format.duration || 0, video: !!v, audio: j.streams.some(s => s.codec_type === 'audio') };
  }

  /* Pares de cuadros (t y t+0,2 s) en miniatura para puntuar cada toma. */
  async function frames(file, dur, W, H, onProg) {
    const every = Math.max(5, Math.round(Math.max(1, dur / 600) * 5)), size = W * H * 4;
    const shots = []; let chunks = [], have = 0, n = 0, first = null;
    await run(FF, ['-v', 'error', '-hwaccel', 'auto', '-i', file, '-an', '-sn', '-vf', `fps=5,scale=${W}:${H},format=rgba`, '-f', 'rawvideo', 'pipe:1'], {
      onData: d => {
        chunks.push(d); have += d.length;
        if (have < size) return;
        let buf = Buffer.concat(chunks);
        while (buf.length >= size) {
          const k = n % every;
          if (k === 0) first = Buffer.from(buf.subarray(0, size));
          else if (k === 1 && first) { shots.push({ t: (n - 1) / 5, a: first, b: Buffer.from(buf.subarray(0, size)) }); first = null; if (shots.length % 10 === 0) onProg(n / 5 / dur); }
          buf = buf.subarray(size); n++;
        }
        chunks = [buf]; have = buf.length;
      }
    });
    return shots;
  }

  /* Audio mono a 8 kHz para sincronizar: sin límite de tamaño del video. */
  const pcm = file => run(FF, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1']);

  let encoder = null;
  async function pickEncoder() {
    if (encoder) return encoder;
    for (const c of ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox', 'h264_mf', 'libx264', 'libopenh264']) {
      try {
        await run(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=1080x1920:r=30', '-frames:v', '3', '-pix_fmt', 'yuv420p', '-c:v', c, '-f', 'null', '-']);
        return (encoder = c);
      } catch (e) {}
    }
    throw new Error('este PC no tiene un codificador H.264 disponible');
  }

  /* Copia liviana para previsualizar formatos que la pantalla no reproduce (ProRes, HEVC, MTS…). */
  async function proxy(file, out) {
    await run(FF, ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=-2:720', '-pix_fmt', 'yuv420p',
      '-c:v', await pickEncoder(), '-b:v', '3M', '-g', '30', '-c:a', 'aac', out]);
    return out;
  }

  /* job: { cuts:[{file,in,len,cx,audio:{file,at}|null,hasAudio}], music, brand:<png>, out } */
  async function render(job, tmp, onProg) {
    const FPS = 30, inputs = [], graph = [], labels = [];
    let n = 0, frame = 0;
    const input = (...a) => { inputs.push(...a); return n++; };
    const AF = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
    let at = 0;
    job.cuts.forEach((c, i) => {
      at += c.len;
      const frames = Math.round(at * FPS) - frame; frame += frames;
      const dur = (frames / FPS).toFixed(4), vi = input('-ss', c.in.toFixed(3), '-t', (c.len + .5).toFixed(3), '-i', c.file);
      graph.push(`[${vi}:v:0]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:x='max(0,min(iw-1080,iw*${c.cx.toFixed(4)}-540))':y='(ih-1920)/2',setsar=1,fps=${FPS},format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames},setpts=PTS-STARTPTS[v${i}]`);
      labels.push(`[v${i}]`);
      if (job.music) return;
      let src = null;
      if (c.audio) src = `[${input('-ss', Math.max(0, c.audio.at).toFixed(3), '-t', (c.len + .5).toFixed(3), '-i', c.audio.file)}:a:0]`;
      else if (c.hasAudio) src = `[${vi}:a:0]`;
      graph.push(src ? `${src}${AF},apad,atrim=duration=${dur},asetpts=N/SR/TB[a${i}]` : `anullsrc=r=48000:cl=stereo,atrim=duration=${dur}[a${i}]`);
      labels.push(`[a${i}]`);
    });
    const total = frame / FPS, fade = `afade=t=out:st=${Math.max(0, total - 1).toFixed(3)}:d=1`;
    const count = job.cuts.length;
    if (job.music) {
      graph.push(`${labels.join('')}concat=n=${count}:v=1:a=0[vc]`);
      graph.push(`[${input('-stream_loop', '-1', '-i', job.music)}:a:0]${AF},atrim=duration=${total.toFixed(4)},asetpts=N/SR/TB,${fade}[aout]`);
    } else {
      graph.push(`${labels.join('')}concat=n=${count}:v=1:a=1[vc][ac]`, `[ac]${fade}[aout]`);
    }
    const png = path.join(tmp, 'sello.png'); fs.writeFileSync(png, job.brand);
    graph.push(`[vc][${input('-i', png)}:v]overlay=0:0:format=auto,format=yuv420p[vout]`);
    const codec = await pickEncoder();
    await run(FF, ['-v', 'error', '-y', '-progress', 'pipe:2', ...inputs, '-filter_complex', graph.join(';'), '-map', '[vout]', '-map', '[aout]',
      '-c:v', codec, '-b:v', '12M', '-c:a', 'aac', '-b:a', '192k', '-t', total.toFixed(4), '-movflags', '+faststart', job.out], {
      onErr: s => { const m = s.match(/out_time_us=(\d+)/); if (m) onProg(Math.min(1, m[1] / 1e6 / total)); }
    });
    return { codec, total };
  }

  return { probe, frames, pcm, proxy, render, cancel };
};
