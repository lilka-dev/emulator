/** Plays the board's PCM ring; the emulator runs silently if audio is unavailable. */
export async function startAudio({ memory, base, layout }) {
  try {
    const audio = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await audio.audioWorklet.addModule('audio-worklet.js');
    const node = new AudioWorkletNode(audio, 'lilka-audio', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { memory, base, layout },
    });
    node.connect(audio.destination);
    await audio.resume();
  } catch (error) {
    console.warn('Audio unavailable:', error);
  }
}
