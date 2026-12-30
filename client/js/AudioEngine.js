/**
 * Lightweight Web Audio synthesizer for Mini RTS SFX (zero external audio files).
 * Respects mute toggle and volume slider persisted in localStorage.
 */
(function () {
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.muted = localStorage.getItem('minirts_muted') === '1';
      const savedVol = Number(localStorage.getItem('minirts_volume'));
      this.volume = Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1 ? savedVol : 0.7;
    }

    unlock() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      localStorage.setItem('minirts_muted', this.muted ? '1' : '0');
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, val));
      localStorage.setItem('minirts_volume', String(this.volume));
    }

    _tone(freq, endFreq, duration, type = 'square', gainPeak = 0.14) {
      if (this.muted || this.volume <= 0.001) return;
      this.unlock();
      if (!this.ctx) return;

      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }

      const peak = gainPeak * this.volume;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    click() {
      this._tone(520, 380, 0.06, 'square', 0.07);
    }

    error() {
      this._tone(210, 140, 0.16, 'sawtooth', 0.09);
    }

    build() {
      this._tone(180, 240, 0.08, 'triangle', 0.14);
      setTimeout(() => this._tone(260, 320, 0.09, 'square', 0.08), 60);
    }

    complete() {
      this._tone(392, 392, 0.09, 'triangle', 0.12);
      setTimeout(() => this._tone(523, 523, 0.14, 'triangle', 0.12), 85);
    }

    train() {
      this._tone(440, 554, 0.1, 'triangle', 0.11);
    }

    coin() {
      this._tone(880, 1175, 0.09, 'square', 0.06);
    }

    sword() {
      this._tone(320, 110, 0.07, 'sawtooth', 0.06);
    }

    arrow() {
      this._tone(680, 240, 0.09, 'triangle', 0.06);
    }

    boulder() {
      this._tone(120, 48, 0.22, 'sawtooth', 0.15);
    }

    victory() {
      [523, 659, 784, 1046].forEach((f, i) => {
        setTimeout(() => this._tone(f, f, 0.24, 'triangle', 0.14), i * 110);
      });
    }

    defeat() {
      [330, 294, 247, 196].forEach((f, i) => {
        setTimeout(() => this._tone(f, f * 0.96, 0.28, 'sawtooth', 0.1), i * 130);
      });
    }
  }

  window.AudioEngine = AudioEngine;
})();
