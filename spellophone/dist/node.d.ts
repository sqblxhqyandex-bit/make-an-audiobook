import { A as EspeakModule, C as VERSION, D as DEFAULT_LANGUAGE, E as DATA_PATH, F as DataEncoding, I as DataManifest, L as DictionaryEntry, M as httpDataSource, N as jsdelivrDataUrl, O as DataLoader, P as CoreEntry, S as moduleFactoryOptions, T as toFloat32, _ as Voice, a as EspeakOptions, b as VoiceSelector, c as Parameter, d as PhonemesOptions, f as PlayEvent, g as SynthesizeOptions, h as SynthesisResult, i as EspeakError, j as decode, k as DataSource, l as ParameterOverrides, m as SpeechEvent, n as EndEvent, o as MarkEvent, p as SentenceEvent, r as Espeak, s as ModuleFactoryOptions, t as DictionaryNotLoadedError, u as PhonemeEvent, v as VoiceGender, w as encodeWav, x as WordEvent, y as VoiceLanguage } from "./core-wInlDVAC.js";
//#region src/node.d.ts
export interface NodeEspeakOptions extends Omit<EspeakOptions, "loader" | "dataPath"> {
  /**
   * Directory holding `manifest.json` and the packed data files. Defaults to
   * the `espeak-ng-data` directory shipped in this package.
   */
  data?: string;
  /** Path of `espeak-ng.wasm`. Defaults to the one shipped in this package. */
  wasm?: string;
  /**
   * Dictionaries to load up front. Any other language is still loaded the
   * first time a voice needs it, synchronously from disk, so this is only
   * a way to move that cost to startup.
   */
  languages?: string[] | "all";
}
/** The data directory this package ships. */
export declare const DATA_DIR: string;
/**
 * A `DataSource` reading the packed data files from a directory on disk.
 */
export declare function fileDataSource(dir?: string): DataSource;
/**
 * Creates a ready-to-use espeak-ng instance for Node.js.
 *
 * Dictionaries are read from disk the first time a voice needs them, so every
 * language in espeak-ng-data works without configuration.
 */
export declare function createEspeak(options?: NodeEspeakOptions): Promise<Espeak>;
//#endregion
export { type CoreEntry, DATA_PATH, DEFAULT_LANGUAGE, type DataEncoding, DataLoader, type DataManifest, type DataSource, type DictionaryEntry, DictionaryNotLoadedError, EndEvent, Espeak, EspeakError, type EspeakModule, EspeakOptions, MarkEvent, ModuleFactoryOptions, Parameter, ParameterOverrides, PhonemeEvent, PhonemesOptions, PlayEvent, SentenceEvent, SpeechEvent, SynthesisResult, SynthesizeOptions, VERSION, Voice, VoiceGender, VoiceLanguage, VoiceSelector, WordEvent, decode, encodeWav, httpDataSource, jsdelivrDataUrl, moduleFactoryOptions, toFloat32 };
//# sourceMappingURL=node.d.ts.map