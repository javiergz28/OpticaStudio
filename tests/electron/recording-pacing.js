// Injected into the isolated renderer when recording-reopen.cjs runs with --measure-pacing.
(() => {
  const tracks = [];
  let measuring = false;
  const streams = navigator.mediaDevices;
  function watch(stream, stage) {
    for (const source of stream.getVideoTracks()) {
      const track = source.clone();
      const reader = new MediaStreamTrackProcessor({track}).readable.getReader();
      const entry = {stage, announcedFps: source.getSettings().frameRate, frames: 0};
      tracks.push({reader, track, entry});
      (async () => {
        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          if (measuring) entry.frames++;
          value.close();
        }
      })().catch(error => { entry.error = error.message; });
    }
    return stream;
  }
  const acquire = streams.getUserMedia.bind(streams);
  streams.getUserMedia = async constraints => watch(await acquire(constraints), 'entrada');
  const capture = HTMLCanvasElement.prototype.captureStream;
  HTMLCanvasElement.prototype.captureStream = function (...args) {
    return watch(capture.apply(this, args), 'salida');
  };
  let start;
  window.startRecordingSample = () => { start = performance.now(); measuring = true; };
  window.endRecordingSample = async () => {
    measuring = false;
    const seconds = (performance.now() - start) / 1000;
    for (const {reader, track} of tracks) {
      await reader.cancel();
      track.stop();
    }
    return {seconds, tracks: tracks.map(({entry}) => entry)};
  };
})();
