import '@testing-library/dom';
// Silence media element APIs that jsdom does not implement.
window.HTMLMediaElement.prototype.play = function play() { return Promise.resolve(); };
window.HTMLMediaElement.prototype.pause = function pause() {};
window.HTMLMediaElement.prototype.load = function load() {};
let objectUrlCounter = 0;
if (!window.URL.createObjectURL) {
  window.URL.createObjectURL = () => `blob:shoso/${++objectUrlCounter}`;
}
if (!window.URL.revokeObjectURL) {
  window.URL.revokeObjectURL = () => {};
}
if (!window.matchMedia) {
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
}
if (!window.speechSynthesis) {
  window.speechSynthesis = { speak() {}, cancel() {}, getVoices: () => [] };
}

// jsdom's File has no arrayBuffer(); the app reads book files through it.
if (typeof window.File !== 'undefined' && typeof window.File.prototype.arrayBuffer !== 'function') {
  window.File.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}
