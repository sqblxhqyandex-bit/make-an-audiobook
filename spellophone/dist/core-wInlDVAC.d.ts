import { MainModule } from "../wasm/espeak-ng.js";
//#region src/manifest.d.ts
/**
 * The shape of `espeak-ng-data/manifest.json`, written by
 * `scripts/pack-data.ts` at build time and read by the data loaders.
 */
interface DataManifest {
  /** Manifest format version. Bumped when the layout changes. */
  version: 1;
  /** The espeak-ng release the data was compiled from, such as `1.52.0`. */
  espeakVersion: string;
  /** How every file named in this manifest is stored on disk. */
  encoding: DataEncoding;
  /**
   * Every data file except the dictionaries, concatenated in `entries` order.
   * `size` is the decoded size of the whole concatenation.
   */
  core: {
    file: string;
    size: number;
    entries: CoreEntry[];
  };
  /** Per-language dictionaries keyed by espeak-ng language code (`en`, `de`...). */
  dictionaries: Record<string, DictionaryEntry>;
}
type DataEncoding = "gzip" | "identity";
interface CoreEntry {
  /** Path inside the espeak-ng data directory, such as `lang/gmw/en`. */
  path: string;
  /** Decoded size in bytes. */
  size: number;
}
interface DictionaryEntry {
  /** File name relative to the data directory, such as `en_dict.gz`. */
  file: string;
  /** Decoded size in bytes. */
  size: number;
}
//#endregion
//#region src/data.d.ts
/**
 * The Emscripten module this package works with: what `wasm/espeak-ng.js`
 * produces, or the wasm2js module. Only the former has NODEFS, so it is left
 * out; `MainModule` from `wasm/espeak-ng.js` is the full type.
 */
type EspeakModule = Omit<MainModule, "NODEFS">;
/** Where the loaders put espeak-ng-data inside the module's virtual file system. */
declare const DATA_PATH = "/espeak-ng-data";
/**
 * The language espeak-ng loads while initializing. Its dictionary has to be
 * present before `sp_initialize` runs, so every loader fetches it first.
 */
declare const DEFAULT_LANGUAGE = "en";
/**
 * Where the data files come from. The Node and browser entry points each
 * provide one; `Espeak.create` accepts any object with this shape, so the data
 * can also come from an in-memory cache, IndexedDB or anywhere else.
 */
interface DataSource {
  manifest: DataManifest;
  /** Reads a file named in the manifest and returns its decoded bytes. */
  read(file: string): Promise<Uint8Array>;
  /**
   * Same as `read`, synchronously. When present, dictionaries are loaded on
   * demand the moment a voice needs one. Without it, call
   * `Espeak.loadLanguages` ahead of time.
   */
  readSync?(file: string): Uint8Array;
}
/**
 * Copies files from a `DataSource` into the module's virtual file system.
 */
declare class DataLoader {
  #private;
  readonly module: EspeakModule;
  readonly source: DataSource;
  readonly dataPath: string;
  constructor(module: EspeakModule, source: DataSource, dataPath?: string);
  /** Languages the data source has a dictionary for. */
  availableLanguages(): string[];
  /** Languages whose dictionary is in the virtual file system already. */
  loadedLanguages(): string[];
  hasDictionary(language: string): boolean;
  /** Writes everything except the dictionaries. Call this once, before init. */
  loadCore(): Promise<void>;
  loadCoreSync(): void;
  /** Fetches and writes one language's dictionary. Resolves at once if present. */
  loadDictionary(language: string): Promise<void>;
  /**
   * Synchronous variant for sources with `readSync`. Returns false when the
   * source cannot read synchronously, so callers can fall back to an error
   * that points at `loadDictionary`.
   */
  loadDictionarySync(language: string): boolean;
}
/** Decodes a file the way the manifest says it was stored. */
declare function decode(bytes: Uint8Array, encoding: DataEncoding): Promise<Uint8Array>;
/**
 * A `DataSource` that fetches the files over HTTP from `baseUrl`, the
 * directory that holds `manifest.json`. A trailing slash is optional.
 * `decodeImpl` replaces `decode`, for engines without `DecompressionStream`.
 * Files the browser has already unzipped (served with
 * `Content-Encoding: gzip`) are passed on as they are.
 */
declare function httpDataSource(baseUrl: string | URL, fetchImpl?: typeof fetch, decodeImpl?: typeof decode): Promise<DataSource>;
/**
 * The jsDelivr URL of this package's data directory for a given version, for
 * apps that would rather not host the data themselves.
 *
 * This is jsDelivr's npm endpoint, serving the `espeak-ng-data` directory of
 * the package as published to npmjs.com.
 */
declare function jsdelivrDataUrl(version: string): string;
//#endregion
//#region src/wav.d.ts
/**
 * Encodes 16-bit mono PCM samples as a WAV file (RIFF, PCM format 1).
 *
 * The output is what `espeak-ng -w out.wav` would write, so it can be saved
 * to disk, served over HTTP or handed to an `<audio>` element as a Blob.
 */
declare function encodeWav(samples: Int16Array, sampleRate: number): Uint8Array<ArrayBuffer>;
/**
 * Converts 16-bit PCM samples to the float format the Web Audio API wants
 * (`AudioBuffer.copyToChannel`), scaled to the range -1 to 1.
 */
declare function toFloat32(samples: Int16Array): Float32Array<ArrayBuffer>;
//#endregion
//#region src/version.d.ts
/** This package's version, injected at build time from package.json. */
declare const VERSION: string;
//#endregion
//#region src/core.d.ts
declare const PARAMETER_IDS: {
  readonly rate: 1;
  readonly volume: 2;
  readonly pitch: 3;
  readonly range: 4;
  readonly punctuation: 5;
  readonly capitals: 6;
  readonly wordGap: 7;
};
/**
 * A tunable espeak-ng parameter.
 *
 * - `rate`: words per minute, 80 to 450. Default 175.
 * - `volume`: 0 to 200. Default 100.
 * - `pitch`: 0 to 99. Default 50.
 * - `range`: pitch range, 0 to 99. Default 50.
 * - `punctuation`: 0 none, 1 all, 2 some (see `setPunctuationList`).
 * - `capitals`: 0 none, 1 sound icon, 2 spelling, 3 and above raise pitch.
 * - `wordGap`: pause between words in units of 10 ms.
 */
type Parameter = keyof typeof PARAMETER_IDS;
type VoiceGender = "male" | "female";
interface VoiceLanguage {
  /** Lower is a better match for this language. */
  priority: number;
  /** A BCP 47 style tag such as `en-gb-x-rp`. */
  name: string;
}
interface Voice {
  name: string;
  /** Path of the voice file inside espeak-ng-data, such as `gmw/en`. */
  identifier: string;
  languages: VoiceLanguage[];
  gender?: VoiceGender;
  /** Age in years, when the voice declares one. */
  age?: number;
}
/**
 * Picks a voice by any combination of properties, the way
 * `espeak_SetVoiceByProperties` does. A plain string is a voice name or a
 * language such as `en-us`, which is what most callers want.
 */
interface VoiceSelector {
  name?: string;
  language?: string;
  gender?: VoiceGender;
  age?: number;
  /** Chooses among equally good matches, from 0 up. */
  variant?: number;
}
interface SpeechEventBase {
  /** 1-based character position in the input text. */
  textPosition: number;
  /** Length in characters, for word events. */
  length: number;
  /** Milliseconds from the start of the audio. */
  audioPosition: number;
  /** Sample index from the start of the audio. */
  sample: number;
}
interface WordEvent extends SpeechEventBase {
  type: "word";
  number: number;
}
interface SentenceEvent extends SpeechEventBase {
  type: "sentence";
  number: number;
}
interface MarkEvent extends SpeechEventBase {
  type: "mark";
  /** The `name` of the SSML `<mark>`. */
  name: string;
}
interface PlayEvent extends SpeechEventBase {
  type: "play";
  /** The `src` of the SSML `<audio>`. */
  name: string;
}
interface PhonemeEvent extends SpeechEventBase {
  type: "phoneme";
  phoneme: string;
}
/** End of a sentence or clause. */
interface EndEvent extends SpeechEventBase {
  type: "end";
}
type SpeechEvent = WordEvent | SentenceEvent | MarkEvent | PlayEvent | PhonemeEvent | EndEvent;
/** Parameters that can be set for a single call. */
interface ParameterOverrides {
  rate?: number;
  volume?: number;
  pitch?: number;
  range?: number;
  wordGap?: number;
}
interface SynthesizeOptions extends ParameterOverrides {
  /** Voice to switch to first. Stays selected afterwards. */
  voice?: string | VoiceSelector;
  /** The text is SSML. */
  ssml?: boolean;
  /** The text may contain `[[ ]]` phoneme mnemonics. */
  phonemes?: boolean;
  /** Add a sentence pause at the end. Default false. */
  endPause?: boolean;
}
interface SynthesisResult {
  /** 16-bit mono PCM. */
  samples: Int16Array<ArrayBuffer>;
  sampleRate: number;
  /** Seconds of audio. */
  duration: number;
  events: SpeechEvent[];
}
interface PhonemesOptions {
  /** Voice to switch to first. Stays selected afterwards. */
  voice?: string | VoiceSelector;
  /** International Phonetic Alphabet (default) or espeak-ng's ASCII names. */
  ipa?: boolean;
  /** Put this character between phonemes. */
  separator?: string;
  /** Use `separator` as a tie inside multi-letter phoneme names instead. */
  tie?: boolean;
}
interface EspeakOptions {
  /** Where the data lives in the module's virtual file system. */
  dataPath?: string;
  /**
   * Emit a `phoneme` event for every phoneme while synthesizing. `"ipa"`
   * gives IPA names, `true` espeak-ng's ASCII ones.
   */
  phonemeEvents?: boolean | "ipa";
  /** Lets `Espeak` fetch dictionaries on demand. The entry points set it up. */
  loader?: DataLoader;
}
declare class EspeakError extends Error {
  override readonly name: string;
  /** The espeak_ERROR or espeak_ng_STATUS value. */
  readonly code: number;
  constructor(message: string, code: number);
}
/**
 * Thrown when a voice needs a dictionary that has not been loaded into the
 * virtual file system and the data source cannot read it synchronously.
 * Catch it, `await espeak.loadLanguages([error.language])`, and retry, or use
 * `Espeak.loadVoice`, which does exactly that.
 */
declare class DictionaryNotLoadedError extends EspeakError {
  override readonly name: string;
  readonly language: string;
  constructor(language: string);
}
/** The options the entry points hand to the Emscripten module factory. */
interface ModuleFactoryOptions {
  locateFile?: (file: string, prefix: string) => string;
  printErr?: (line: string) => void;
}
/**
 * Builds the module factory options the entry points share: an optional wasm
 * location, and a stderr filter. espeak-ng prints "Can't read dictionary
 * file" whenever a voice's dictionary is not in the virtual file system,
 * which is an expected event here (it is what triggers loading it), so that
 * line is dropped and everything else still reaches `console.error`.
 */
declare function moduleFactoryOptions(wasmUrl?: string | URL): ModuleFactoryOptions;
/**
 * A synchronous espeak-ng instance.
 *
 * Get one from `createEspeak` (the `spellophone/node` and `spellophone/browser`
 * entry points) or, to bring your own module and data, from `Espeak.create`.
 */
declare class Espeak {
  #private;
  readonly module: EspeakModule;
  /** Samples per second of the audio `synthesize` returns. */
  readonly sampleRate: number;
  /** espeak-ng's version string, such as `1.52.0`. */
  readonly version: string;
  readonly dataPath: string;
  private constructor();
  /**
   * Initializes espeak-ng on an already instantiated module whose virtual
   * file system holds espeak-ng-data at `options.dataPath` (default
   * `/espeak-ng-data`), with at least the English dictionary present.
   */
  static create(module: EspeakModule, options?: EspeakOptions): Espeak;
  /** Every voice and language espeak-ng-data defines. */
  listVoices(): Voice[];
  /** The selected voice, or null before any has been selected. */
  get voice(): {
    name: string;
    languages: VoiceLanguage[];
  } | null;
  /**
   * Selects a voice by name, language or properties. Loads the dictionary it
   * needs when the data source can do so synchronously (Node), and throws
   * `DictionaryNotLoadedError` otherwise. Use `loadVoice` to await it instead.
   */
  setVoice(selector: string | VoiceSelector): void;
  /** Like `setVoice`, but fetches a missing dictionary first. */
  loadVoice(selector: string | VoiceSelector): Promise<void>;
  /** Languages whose dictionary is loaded and ready to use. */
  loadedLanguages(): string[];
  /** Languages the data source can provide a dictionary for. */
  availableLanguages(): string[];
  /** Fetches the dictionaries for these languages so voices can use them. */
  loadLanguages(languages: string[]): Promise<void>;
  getParameter(parameter: Parameter, current?: boolean): number;
  /** Sets a parameter for every later call. See `Parameter` for the ranges. */
  setParameter(parameter: Parameter, value: number, relative?: boolean): void;
  /**
   * Synthesizes `text` and returns the audio and the events espeak-ng raised
   * while producing it. Parameter overrides apply to this call only.
   */
  synthesize(text: string, options?: SynthesizeOptions): SynthesisResult;
  /**
   * Transcribes `text` to phonemes, in IPA by default. espeak-ng works one
   * clause at a time, so the clauses are joined with a newline, as the
   * `espeak-ng -x` command line does.
   */
  phonemes(text: string, options?: PhonemesOptions): string;
  /** Releases espeak-ng. The instance cannot be used afterwards. */
  dispose(): void;
}
//#endregion
export { EspeakModule as A, VERSION as C, DEFAULT_LANGUAGE as D, DATA_PATH as E, DataEncoding as F, DataManifest as I, DictionaryEntry as L, httpDataSource as M, jsdelivrDataUrl as N, DataLoader as O, CoreEntry as P, moduleFactoryOptions as S, toFloat32 as T, Voice as _, EspeakOptions as a, VoiceSelector as b, Parameter as c, PhonemesOptions as d, PlayEvent as f, SynthesizeOptions as g, SynthesisResult as h, EspeakError as i, decode as j, DataSource as k, ParameterOverrides as l, SpeechEvent as m, EndEvent as n, MarkEvent as o, SentenceEvent as p, Espeak as r, ModuleFactoryOptions as s, DictionaryNotLoadedError as t, PhonemeEvent as u, VoiceGender as v, encodeWav as w, WordEvent as x, VoiceLanguage as y };
//# sourceMappingURL=core-wInlDVAC.d.ts.map