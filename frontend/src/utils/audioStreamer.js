const TARGET_SAMPLE_RATE = 16000;

export class MicrophoneStreamer {
  constructor({ onPcmFrame, onLevel }) {
    this.onPcmFrame = onPcmFrame;
    this.onLevel = onLevel;
    this.stream = null;
    this.audioCtx = null;
    this.source = null;
    this.processor = null;
    this.zeroGain = null;
    this._carry = new Float32Array(0);
  }

  _resampleAndConvertToPcm16(floatChunk, inputSampleRate) {
    if (inputSampleRate === TARGET_SAMPLE_RATE) {
      const pcm = new Int16Array(floatChunk.length);
      for (let i = 0; i < floatChunk.length; i++) {
        const s = Math.max(-1, Math.min(1, floatChunk[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      return pcm.buffer;
    }

    // Concatenate leftover samples from previous frame so zero samples are ever dropped
    const combined = new Float32Array(this._carry.length + floatChunk.length);
    combined.set(this._carry, 0);
    combined.set(floatChunk, this._carry.length);

    const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
    const outputLength = Math.floor(combined.length / ratio);
    if (outputLength <= 0) {
      this._carry = combined;
      return new ArrayBuffer(0);
    }

    const pcm = new Int16Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      // Box-filter average across [startIdx, endIdx) for anti-aliased downsampling
      const startIdx = Math.floor(i * ratio);
      const endIdx = Math.min(combined.length, Math.max(startIdx + 1, Math.floor((i + 1) * ratio)));
      let acc = 0;
      for (let j = startIdx; j < endIdx; j++) {
        acc += combined[j];
      }
      const sample = acc / (endIdx - startIdx);
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }

    const consumed = Math.floor(outputLength * ratio);
    this._carry = combined.slice(consumed);
    return pcm.buffer;
  }

  async start() {
    this._carry = new Float32Array(0);
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    // Request 16 kHz natively so Chrome/Edge uses its high-quality sinc resampler directly
    try {
      this.audioCtx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE });
    } catch {
      this.audioCtx = new AudioCtx();
    }

    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume();
    }

    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    // Use 1024 samples (~64ms at 16kHz, ~21ms at 48kHz) for smooth streaming cadence
    this.processor = this.audioCtx.createScriptProcessor(1024, 1, 1);

    this.zeroGain = this.audioCtx.createGain();
    this.zeroGain.gain.value = 0;

    this.processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / input.length);
      if (this.onLevel) {
        this.onLevel(Math.min(1, rms * 8));
      }

      const pcmBuffer = this._resampleAndConvertToPcm16(input, this.audioCtx.sampleRate);
      if (this.onPcmFrame && pcmBuffer.byteLength > 0) {
        this.onPcmFrame(pcmBuffer);
      }
    };

    this.source.connect(this.processor);
    this.processor.connect(this.zeroGain);
    this.zeroGain.connect(this.audioCtx.destination);
  }

  async stop() {
    this._carry = new Float32Array(0);
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.zeroGain) {
      this.zeroGain.disconnect();
      this.zeroGain = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      await this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.onLevel) {
      this.onLevel(0);
    }
  }
}
