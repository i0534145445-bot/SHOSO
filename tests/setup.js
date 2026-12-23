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

// jsdom has no element scrolling methods at all. The reader uses scrollBy /
// scrollTo for the arrow keys, so give the tests the same surface Chromium
// has – otherwise "press ↓" could never be asserted.
if (typeof window.Element !== 'undefined' && typeof window.Element.prototype.scrollBy !== 'function') {
  const clamp = (el, top) => Math.max(0, Number(top) || 0);
  window.Element.prototype.scrollBy = function scrollBy(arg) {
    const by = typeof arg === 'number' ? arg : (arg && arg.top) || 0;
    this.scrollTop = clamp(this, this.scrollTop + by);
  };
  window.Element.prototype.scrollTo = function scrollTo(arg) {
    const top = typeof arg === 'number' ? arg : (arg && arg.top) || 0;
    this.scrollTop = clamp(this, top);
  };
}

// …and no scrollIntoView: links inside a book scroll their target into view, so
// the tests need to see that call happen.
if (typeof window.Element !== 'undefined' && typeof window.Element.prototype.scrollIntoView !== 'function') {
  window.Element.prototype.scrollIntoView = function scrollIntoView(options) {
    this.__scrolledIntoView = options || true;
  };
}
