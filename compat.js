/* Compatibility shims for older browsers and in-app WebViews.
 * The bundled narration text splitter and phonemizer call .at() on arrays
 * (Array.prototype.at / %TypedArray%.prototype.at), which Safari and iOS
 * before 15.4, Chrome before 92 and Firefox before 90 do not have: local
 * generation in those browsers threw "x.at is not a function" as soon as the
 * engine loaded. Workers load this file before any engine bundle so the
 * methods exist by the time those modules are imported.
 * Plain ES5 on purpose: it has to parse in the browsers it supports. */
(function () {
  'use strict';
  if (typeof Object.defineProperty !== 'function') return;
  function install(target, fn) {
    if (!target || typeof target.at === 'function') return;
    try {
      Object.defineProperty(target, 'at', {value: fn, writable: true, enumerable: false, configurable: true});
    } catch (error) {}
  }
  function integerOf(value) {
    var number = Number(value);
    if (number !== number) return 0;
    if (number === 0 || number === Infinity || number === -Infinity) return number;
    return number < 0 ? Math.ceil(number) : Math.floor(number);
  }
  install(Array.prototype, function at(index) {
    if (this === null || this === undefined) throw new TypeError('Array.prototype.at called on null or undefined');
    var length = this.length >>> 0;
    var relative = integerOf(index);
    var k = relative < 0 ? length + relative : relative;
    if (k < 0 || k >= length) return undefined;
    return this[k];
  });
  install(String.prototype, function at(index) {
    if (this === null || this === undefined) throw new TypeError('String.prototype.at called on null or undefined');
    var text = String(this);
    var relative = integerOf(index);
    var k = relative < 0 ? text.length + relative : relative;
    if (k < 0 || k >= text.length) return undefined;
    return text.charAt(k);
  });
  var names = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array',
    'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];
  for (var i = 0; i < names.length; i++) {
    var view = typeof self !== 'undefined' ? self[names[i]] : undefined;
    if (view && view.prototype) install(view.prototype, Array.prototype.at);
  }
  if (typeof Object.hasOwn !== 'function') {
    try {
      Object.defineProperty(Object, 'hasOwn', {
        value: function hasOwn(target, key) {
          if (target === null || target === undefined) throw new TypeError('Object.hasOwn called on null or undefined');
          return Object.prototype.hasOwnProperty.call(Object(target), key);
        },
        writable: true, enumerable: false, configurable: true
      });
    } catch (error) {}
  }
})();
