use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Serialize;
use serde_json::json;
use std::io::Write;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;

#[derive(Default)]
pub struct TtsPlayerState {
    pub active_child: Mutex<Option<Child>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TtsSpeakResult {
    pub played: bool,
    pub backend: String,
    pub bytes: usize,
    pub latency_ms: u64,
    pub error: Option<String>,
}

fn read_u16_le(b: &[u8], off: usize) -> Option<u16> {
    b.get(off..off + 2).map(|s| u16::from_le_bytes([s[0], s[1]]))
}

fn read_u32_le(b: &[u8], off: usize) -> Option<u32> {
    b.get(off..off + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

/// Normalize uncompressed 16-bit PCM WAV bytes to 48 kHz 16-bit stereo with a
/// silence lead-in pad so HDMI/PipeWire/PulseAudio sinks lock cleanly without
/// clipping the first syllable.
pub fn normalize_wav_48k_stereo(wav_bytes: &[u8], lead_in_ms: u32) -> Vec<u8> {
    if wav_bytes.len() < 44 || &wav_bytes[0..4] != b"RIFF" || &wav_bytes[8..12] != b"WAVE" {
        return wav_bytes.to_vec();
    }

    let mut pos = 12usize;
    let mut channels: u16 = 0;
    let mut sample_rate: u32 = 0;
    let mut bits_per_sample: u16 = 0;
    let mut audio_format: u16 = 0;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= wav_bytes.len() {
        let chunk_id = &wav_bytes[pos..pos + 4];
        let chunk_len = read_u32_le(wav_bytes, pos + 4).unwrap_or(0) as usize;
        let payload_start = pos + 8;
        let payload_end = payload_start.saturating_add(chunk_len).min(wav_bytes.len());
        if chunk_id == b"fmt " && payload_end - payload_start >= 16 {
            audio_format = read_u16_le(wav_bytes, payload_start).unwrap_or(0);
            channels = read_u16_le(wav_bytes, payload_start + 2).unwrap_or(0);
            sample_rate = read_u32_le(wav_bytes, payload_start + 4).unwrap_or(0);
            bits_per_sample = read_u16_le(wav_bytes, payload_start + 14).unwrap_or(0);
        } else if chunk_id == b"data" {
            data_slice = Some(&wav_bytes[payload_start..payload_end]);
        }
        let step = chunk_len + (chunk_len % 2);
        pos = payload_start.saturating_add(step);
    }

    let Some(pcm) = data_slice else {
        return wav_bytes.to_vec();
    };
    if audio_format != 1 || bits_per_sample != 16 || channels == 0 || sample_rate == 0 {
        return wav_bytes.to_vec();
    }

    let target_rate = 48_000u32;
    let bytes_per_frame = (channels as usize) * 2;
    let src_frames = pcm.len() / bytes_per_frame;
    if src_frames == 0 {
        return wav_bytes.to_vec();
    }

    let mut left_in = Vec::with_capacity(src_frames);
    let mut right_in = Vec::with_capacity(src_frames);
    for f in 0..src_frames {
        let base = f * bytes_per_frame;
        let l = i16::from_le_bytes([pcm[base], pcm[base + 1]]);
        let r = if channels >= 2 {
            i16::from_le_bytes([pcm[base + 2], pcm[base + 3]])
        } else {
            l
        };
        left_in.push(l);
        right_in.push(r);
    }

    let resample_chan = |src: &[i16]| -> Vec<i16> {
        if sample_rate == target_rate {
            return src.to_vec();
        }
        let dst_n = ((src.len() as f64) * (target_rate as f64) / (sample_rate as f64))
            .round()
            .max(1.0) as usize;
        let step = (sample_rate as f64) / (target_rate as f64);
        let last = src.len() - 1;
        let mut out = Vec::with_capacity(dst_n);
        for i in 0..dst_n {
            let p = (i as f64) * step;
            let idx0 = (p as usize).min(last);
            if idx0 >= last {
                out.push(src[last]);
            } else {
                let frac = p - (idx0 as f64);
                let s0 = src[idx0] as f64;
                let s1 = src[idx0 + 1] as f64;
                let val = (s0 + (s1 - s0) * frac).round().clamp(-32768.0, 32767.0) as i16;
                out.push(val);
            }
        }
        out
    };

    let left_out = resample_chan(&left_in);
    let right_out = resample_chan(&right_in);
    let body_frames = left_out.len().min(right_out.len());
    let pad_frames = ((target_rate as u64) * (lead_in_ms.min(3000) as u64) / 1000) as usize;
    let total_frames = pad_frames + body_frames;
    let data_bytes = (total_frames * 4) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);

    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&2u16.to_le_bytes()); // Stereo
    out.extend_from_slice(&target_rate.to_le_bytes());
    out.extend_from_slice(&(target_rate * 4).to_le_bytes());
    out.extend_from_slice(&4u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    out.resize(44 + pad_frames * 4, 0u8);
    for i in 0..body_frames {
        out.extend_from_slice(&left_out[i].to_le_bytes());
        out.extend_from_slice(&right_out[i].to_le_bytes());
    }
    out
}

fn stop_active_child(state: &TtsPlayerState) {
    if let Ok(mut guard) = state.active_child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn spawn_audio_player(wav_data: &[u8]) -> Result<(Child, &'static str), String> {
    #[cfg(target_os = "linux")]
    let candidates: &[(&str, &[&str])] = &[
        ("paplay", &[]),
        ("pw-play", &["-"]),
        ("aplay", &["-q", "-"]),
    ];
    #[cfg(not(target_os = "linux"))]
    let candidates: &[(&str, &[&str])] = &[];

    for &(bin, args) in candidates {
        if let Ok(mut child) = Command::new(bin)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                if stdin.write_all(wav_data).is_ok() {
                    drop(stdin);
                    return Ok((child, bin));
                }
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    Err("No working OS audio player (paplay / pw-play / aplay) found".to_string())
}

async fn synthesize_and_play(
    state: &TtsPlayerState,
    base_url: &str,
    voice: &str,
    speed: f32,
    text: &str,
) -> Result<TtsSpeakResult, String> {
    let trimmed_text = text.trim();
    if trimmed_text.is_empty() {
        return Err("TTS text must not be empty".to_string());
    }

    let base = base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{base}/audio/speech")
    } else {
        format!("{base}/v1/audio/speech")
    };

    let started = Instant::now();
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("TTS HTTP client error: {e}"))?;

    let payload = json!({
        "model": "tts-1",
        "input": trimmed_text,
        "voice": if voice.trim().is_empty() { "father_fox" } else { voice.trim() },
        "response_format": "wav",
        "speed": speed.clamp(0.5, 2.0)
    });

    let resp = client
        .post(&endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("TTS request failed at {endpoint}: {e}"))?;

    if !resp.status().is_success() {
        let st = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("TTS HTTP {st}: {body}"));
    }

    let raw_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading TTS audio bytes: {e}"))?;
    let normalized = normalize_wav_48k_stereo(&raw_bytes, 400);
    let byte_len = normalized.len();

    stop_active_child(state);
    let (child, backend) = spawn_audio_player(&normalized)?;
    if let Ok(mut guard) = state.active_child.lock() {
        *guard = Some(child);
    }

    Ok(TtsSpeakResult {
        played: true,
        backend: backend.to_string(),
        bytes: byte_len,
        latency_ms: started.elapsed().as_millis() as u64,
        error: None,
    })
}

#[tauri::command]
pub async fn tts_speak(
    state: State<'_, TtsPlayerState>,
    base_url: String,
    voice: String,
    speed: f32,
    text: String,
) -> Result<TtsSpeakResult, String> {
    synthesize_and_play(&state, &base_url, &voice, speed, &text).await
}

#[tauri::command]
pub fn tts_stop(state: State<'_, TtsPlayerState>) -> Result<bool, String> {
    stop_active_child(&state);
    Ok(true)
}

#[tauri::command]
pub async fn tts_test_voice(
    state: State<'_, TtsPlayerState>,
    base_url: String,
    voice: String,
    speed: f32,
) -> Result<TtsSpeakResult, String> {
    synthesize_and_play(
        &state,
        &base_url,
        &voice,
        speed,
        "Evolutionary Tree Spiral narration online.",
    )
    .await
}

#[tauri::command]
pub async fn tts_synthesize_wav_base64(
    base_url: String,
    voice: String,
    speed: f32,
    text: String,
) -> Result<String, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("TTS text cannot be empty".to_string());
    }
    let base = base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{base}/audio/speech")
    } else {
        format!("{base}/v1/audio/speech")
    };
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("TTS HTTP client error: {e}"))?;

    let payload = json!({
        "model": "tts-1",
        "input": trimmed,
        "voice": if voice.trim().is_empty() { "father_fox" } else { voice.trim() },
        "response_format": "wav",
        "speed": speed.clamp(0.5, 2.0)
    });

    let resp = client
        .post(&endpoint)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("TTS request failed at {endpoint}: {e}"))?;
    if !resp.status().is_success() {
        let st = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("TTS HTTP {st}: {body}"));
    }
    let raw_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading TTS audio bytes: {e}"))?;
    let normalized = normalize_wav_48k_stereo(&raw_bytes, 40);
    Ok(B64.encode(&normalized))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_mono_24k_wav(frames: usize) -> Vec<u8> {
        let data_bytes = (frames * 2) as u32;
        let mut buf = Vec::with_capacity(44 + data_bytes as usize);
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
        buf.extend_from_slice(b"WAVEfmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&24_000u32.to_le_bytes());
        buf.extend_from_slice(&48_000u32.to_le_bytes());
        buf.extend_from_slice(&2u16.to_le_bytes());
        buf.extend_from_slice(&16u16.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_bytes.to_le_bytes());
        for i in 0..frames {
            let sample: i16 = if i % 2 == 0 { 4000 } else { -4000 };
            buf.extend_from_slice(&sample.to_le_bytes());
        }
        buf
    }

    #[test]
    fn normalize_wav_upsamples_to_48k_stereo_with_lead_in_pad() {
        let raw = make_mono_24k_wav(2400); // 100 ms @ 24kHz mono
        let norm = normalize_wav_48k_stereo(&raw, 400);
        assert_eq!(&norm[0..4], b"RIFF");
        assert_eq!(&norm[8..12], b"WAVE");
        assert_eq!(read_u16_le(&norm, 22), Some(2)); // stereo
        assert_eq!(read_u32_le(&norm, 24), Some(48_000)); // 48kHz
        assert_eq!(read_u16_le(&norm, 34), Some(16)); // 16-bit
        // 400ms pad (19200 frames) + 4800 body frames = 24000 stereo frames = 96000 bytes
        let data_len = read_u32_le(&norm, 40).unwrap();
        assert_eq!(data_len, 24_000 * 4);
        assert!(norm[44..44 + 19_200 * 4].iter().all(|&b| b == 0));
    }
}
