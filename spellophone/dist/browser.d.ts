import { A as EspeakModule, C as VERSION, D as DEFAULT_LANGUAGE, E as DATA_PATH, F as DataEncoding, I as DataManifest, L as DictionaryEntry, M as httpDataSource, N as jsdelivrDataUrl, O as DataLoader, P as CoreEntry, S as moduleFactoryOptions, T as toFloat32, _ as Voice, a as EspeakOptions, b as VoiceSelector, c as Parameter, d as PhonemesOptions, f as PlayEvent, g as SynthesizeOptions, h as SynthesisResult, i as EspeakError, j as decode, k as DataSource, l as ParameterOverrides, m as SpeechEvent, n as EndEvent, o as MarkEvent, p as SentenceEvent, r as Espeak, s as ModuleFactoryOptions, t as DictionaryNotLoadedError, u as PhonemeEvent, v as VoiceGender, w as encodeWav, x as WordEvent, y as VoiceLanguage } from "./core-wInlDVAC.js";
//#region src/web.d.ts
/** What `import("@spelling-creator/spellophone/wasm2js")` resolves to. */
interface Wasm2jsFallback {
  createWasm2jsModule(options?: ModuleFactoryOptions): Promise<EspeakModule>;
}
/**
 * Whether this engine can compile WebAssembly. Compiling the smallest valid
 * module answers that without a network request: it fails when there is no
 * `WebAssembly` object and when a Content-Security-Policy forbids it. A CSP
 * refusal also sends a violation report, so the answer is worked out once
 * and remembered; neither a page's CSP nor Lockdown Mode changes while it is
 * open.
 */
export declare function canCompileWasm(): boolean;
interface BrowserEspeakOptions extends Omit<EspeakOptions, "loader" | "dataPath"> {
  /**
   * URL of the directory holding `manifest.json` and the packed data files:
   * copy this package's `espeak-ng-data` directory to your static assets and
   * point here. Either this or `cdn` is required.
   */
  dataUrl?: string | URL;
  /**
   * Fetch the data from a CDN instead of hosting it: `"jsdelivr"` serves the
   * data from this version of the npm package, from
   * https://cdn.jsdelivr.net/npm/@spelling-creator/spellophone@<version>/...
   */
  cdn?: "jsdelivr";
  /**
   * URL of `espeak-ng.wasm`. By default the glue module resolves it next to
   * itself with `import.meta.url`, which bundlers such as Vite turn into an
   * emitted asset, so this is only needed for unusual setups.
   */
  wasmUrl?: string | URL;
  /**
   * Loads the wasm2js module when WebAssembly is missing or blocked, as in
   * iOS Lockdown Mode or under a Content-Security-Policy without
   * `wasm-unsafe-eval`. Pass
   * `() => import("@spelling-creator/spellophone/wasm2js")`; the dynamic
   * import keeps the large module out of the way until it is needed.
   */
  fallback?: () => Promise<Wasm2jsFallback>;
  /**
   * Dictionaries to fetch before the instance is returned. English is always
   * included. Default `["en"]`; `"all"` fetches every language (about 7 MB
   * compressed). Others can be added later with `Espeak.loadLanguages`.
   */
  languages?: string[] | "all";
  /** Custom fetch, for credentials, caching or tests. */
  fetch?: typeof fetch;
}
/** Resolves where the data comes from, given the options. */
export declare function resolveDataUrl(options: BrowserEspeakOptions): string;
//#endregion
//#region src/browser.d.ts
/**
 * Creates a ready-to-use espeak-ng instance in a browser or worker.
 *
 * Fetches the core data and the requested dictionaries over HTTP. Other
 * languages can be fetched later with `Espeak.loadLanguages` or
 * `Espeak.loadVoice`.
 */
export declare function createEspeak(options?: BrowserEspeakOptions): Promise<Espeak>;
//#endregion
export { type BrowserEspeakOptions, type CoreEntry, DATA_PATH, DEFAULT_LANGUAGE, type DataEncoding, DataLoader, type DataManifest, type DataSource, type DictionaryEntry, DictionaryNotLoadedError, EndEvent, Espeak, EspeakError, type EspeakModule, EspeakOptions, MarkEvent, ModuleFactoryOptions, Parameter, ParameterOverrides, PhonemeEvent, PhonemesOptions, PlayEvent, SentenceEvent, SpeechEvent, SynthesisResult, SynthesizeOptions, VERSION, Voice, VoiceGender, VoiceLanguage, VoiceSelector, type Wasm2jsFallback, WordEvent, decode, encodeWav, httpDataSource, jsdelivrDataUrl, moduleFactoryOptions, toFloat32 };
//# sourceMappingURL=browser.d.ts.map