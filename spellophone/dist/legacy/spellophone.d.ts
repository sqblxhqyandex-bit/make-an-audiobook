//#region wasm/espeak-ng.d.ts
// TypeScript bindings for emscripten-generated code.  Automatically generated at compile time.
declare var RuntimeExports: {
  FS: {
    root: null;
    mounts: never[];
    devices: {};
    streams: never[];
    nextInode: number;
    nameTable: never[];
    currentPath: string;
    initialized: boolean;
    ignorePermissions: boolean;
    filesystems: null;
    syncFSRequests: number;
    ErrnoError: {
      new (errno: any): {
        name: string;
        errno: any;
      };
    };
    FSStream: {
      new (): {
        shared: {};
        get object(): any;
        set object(val: any);
        node: any;
        get isRead(): boolean;
        get isWrite(): boolean;
        get isAppend(): number;
        flags: any;
        position: any;
      };
    };
    FSNode: {
      new (parent: any, name: any, mode: any, rdev: any): {
        node_ops: {};
        stream_ops: {};
        readMode: number;
        writeMode: number;
        mounted: null;
        parent: any;
        mount: any;
        id: number;
        name: any;
        mode: any;
        rdev: any;
        atime: number;
        mtime: number;
        ctime: number;
        get read(): boolean;
        set read(val: boolean);
        get write(): boolean;
        set write(val: boolean);
        readonly isFolder: any;
        readonly isDevice: any;
        addListener(cb: any, exclusive?: boolean): {
          listeners: any;
          entry: {
            cb: any;
            exclusive: boolean;
          };
        };
        notifyListeners(flags: any): void;
        exclTurn: any;
      };
    };
    lookupPath(path: any, opts?: {}): {
      path: string;
      node?: undefined;
    } | {
      path: string;
      node: any;
    };
    getPath(node: any): any;
    hashName(parentid: any, name: any): number;
    hashAddNode(node: any): void;
    hashRemoveNode(node: any): void;
    lookupNode(parent: any, name: any): any;
    createNode(parent: any, name: any, mode: any, rdev?: undefined): any;
    destroyNode(node: any): void;
    isRoot(node: any): boolean;
    isMountpoint(node: any): boolean;
    isFile(mode: any): boolean;
    isDir(mode: any): boolean;
    isLink(mode: any): boolean;
    isChrdev(mode: any): boolean;
    isBlkdev(mode: any): boolean;
    isFIFO(mode: any): boolean;
    isSocket(mode: any): boolean;
    flagsToPermissionString(flag: any): string;
    nodePermissions(node: any, perms: any): 0 | 2;
    mayLookup(dir: any): any;
    mayCreate(dir: any, name: any): any;
    mayDelete(dir: any, name: any, isdir: any): any;
    mayOpen(node: any, flags: any): any;
    checkOpExists(op: any, err: any): any;
    MAX_OPEN_FDS: number;
    nextfd(): number;
    getStreamChecked(fd: any): any;
    getStream: (fd: any) => any;
    createStream(stream: any, fd?: number): any;
    closeStream(fd: any): void;
    dupStream(origStream: any, fd?: number): any;
    doSetAttr(stream: any, node: any, attr: any): void;
    chrdev_stream_ops: {
      open(stream: any): void;
      llseek(): never;
    };
    major: (dev: any) => number;
    minor: (dev: any) => number;
    makedev: (ma: any, mi: any) => number;
    registerDevice(dev: any, ops: any): void;
    getDevice: (dev: any) => any;
    getMounts(mount: any): any[];
    syncfs(populate: any, callback: any): void;
    mount(type: any, opts: any, mountpoint: any): any;
    unmount(mountpoint: any): void;
    lookup(parent: any, name: any): any;
    mknod(path: any, mode: any, dev: any): any;
    statfs(path: any): any;
    statfsStream(stream: any): any;
    statfsNode(node: any): {
      bsize: number;
      frsize: number;
      blocks: number;
      bfree: number;
      bavail: number;
      files: any;
      ffree: number;
      fsid: number;
      flags: number;
      namelen: number;
    };
    create(path: any, mode?: number): any;
    mkdir(path: any, mode?: number): any;
    mkdirTree(path: any, mode?: number): void;
    mkdev(path: any, mode: any, dev?: undefined): any;
    symlink(oldpath: any, newpath: any): any;
    link(oldpath: any, newpath: any, flags: any): any;
    rename(old_path: any, new_path: any): void;
    rmdir(path: any): void;
    readdir(path: any): any;
    unlink(path: any): void;
    readlink(path: any): any;
    stat(path: any, dontFollow?: boolean): any;
    fstat(fd: any): any;
    lstat(path: any): any;
    doChmod(stream: any, node: any, mode: any, dontFollow?: boolean): void;
    chmod(path: any, mode: any, dontFollow?: boolean): void;
    lchmod(path: any, mode: any): void;
    fchmod(fd: any, mode: any): void;
    doChown(stream: any, node: any, dontFollow?: boolean): void;
    chown(path: any, uid: any, gid: any, dontFollow?: boolean): void;
    lchown(path: any, uid: any, gid: any): void;
    fchown(fd: any, uid: any, gid: any): void;
    doTruncate(stream: any, node: any, len: any): void;
    truncate(path: any, len: any): void;
    ftruncate(fd: any, len: any): void;
    utime(path: any, atime: any, mtime: any, dontFollow?: boolean): void;
    open(path: any, flags: any, mode?: number): any;
    close(stream: any): void;
    isClosed(stream: any): boolean;
    llseek(stream: any, offset: any, whence: any): any;
    read(stream: any, buffer: any, offset: any, length: any, position?: undefined): any;
    write(stream: any, buffer: any, offset: any, length: any, position?: undefined, canOwn?: undefined): any;
    mmap(stream: any, length: any, position: any, prot: any, flags: any): any;
    msync(stream: any, buffer: any, offset: any, length: any, mmapFlags: any): any;
    ioctl(stream: any, cmd: any, arg: any): any;
    readFile(path: any, opts?: {}): Uint8Array<any>;
    writeFile(path: any, data: any, opts?: {}): void;
    cwd: () => any;
    chdir(path: any): void;
    createDefaultDirectories(): void;
    createDefaultDevices(): void;
    createSpecialDirectories(): void;
    createStandardStreams(input: any, output: any, error: any): void;
    staticInit(): void;
    init(input?: undefined, output?: undefined, error?: undefined): void;
    quit(): void;
    analyzePath(path: any, dontResolveLastLink?: boolean): {
      isRoot: boolean;
      exists: boolean;
      error: number;
      name: null;
      path: null;
      object: null;
      parentExists: boolean;
      parentPath: null;
      parentObject: null;
    };
    createPath(parent: any, path: any, canRead?: undefined, canWrite?: undefined): any;
    createFile(parent: any, name: any, properties: any, canRead?: undefined, canWrite?: undefined): any;
    createDataFile(parent: any, name: any, data?: undefined, canRead?: undefined, canWrite?: undefined, canOwn?: undefined): void;
    createDevice(parent: any, name: any, input?: undefined, output?: undefined): any;
    forceLoadFile(obj: any): true | undefined;
    createLazyFile(parent: any, name: any, url: any, canRead?: undefined, canWrite?: undefined): any;
  };
  NODEFS: {
    isWindows: boolean;
    staticInit(): void;
    convertNodeCode(e: any): any;
    tryFSOperation(f: any): any;
    mount(mount: any): any;
    createNode(parent: any, name: any, mode: any, dev?: undefined): any;
    getMode(path: any): any;
    realPath(node: any): any;
    flagsForNode(flags: any): number;
    doGetAttr(func: any, node: any): {
      dev: any;
      ino: any;
      mode: any;
      nlink: any;
      uid: any;
      gid: any;
      rdev: any;
      size: any;
      atime: any;
      mtime: any;
      ctime: any;
      atimeMs: any;
      mtimeMs: any;
      ctimeMs: any;
      blksize: any;
      blocks: any;
    };
    doSetAttr(arg: any, node: any, attr: any, chmod: any, utimes: any, truncate: any, stat: any): void;
    node_ops: {
      getattr(node: any): any;
      setattr(node: any, attr: any): void;
      lookup(parent: any, name: any): any;
      mknod(parent: any, name: any, mode: any, dev?: undefined): any;
      rename(oldNode: any, newDir: any, newName: any): void;
      unlink(parent: any, name: any): void;
      rmdir(parent: any, name: any): void;
      readdir(node: any): any;
      symlink(parent: any, newName: any, oldPath: any): void;
      readlink(node: any): any;
      statfs(path: any): any;
    };
    stream_ops: {
      getattr(stream: any): any;
      setattr(stream: any, attr: any): void;
      open(stream: any): void;
      close(stream: any): void;
      dup(stream: any): void;
      read(stream: any, buffer: any, offset: any, length: any, position: any): any;
      write(stream: any, buffer: any, offset: any, length: any, position: any): any;
      llseek(stream: any, offset: any, whence: any): any;
      mmap(stream: any, length: any, position: any, prot: any, flags: any): {
        ptr: any;
        allocated: boolean;
      };
      msync(stream: any, buffer: any, offset: any, length: any, mmapFlags: any): number;
    };
  };
  /**
   * Given a pointer 'ptr' to a null-terminated UTF8-encoded string in the
   * emscripten HEAP, returns a copy of that string as a Javascript String object.
   *
   * @param {number} ptr
   * @param {number=} maxBytesToRead - An optional length that specifies the
   *   maximum number of bytes to read. You can omit this parameter to scan the
   *   string until the first 0 byte. If maxBytesToRead is passed, and the string
   *   at [ptr, ptr+maxBytesToReadr[ contains a null byte in the middle, then the
   *   string will cut short at that byte index.
   * @param {boolean=} ignoreNul - If true, the function will not stop on a NUL character.
   * @return {string}
   */
  UTF8ToString: (ptr: number, maxBytesToRead?: number | undefined, ignoreNul?: boolean | undefined) => string;
  stringToUTF8: (str: any, outPtr: any, maxBytesToWrite: any) => any;
  lengthBytesUTF8: (str: any) => number;
  /** @type {!Uint8Array} */
  HEAPU8: Uint8Array;
  /** @type {!Int16Array} */
  HEAP16: Int16Array;
  /** @type {!Int32Array} */
  HEAP32: Int32Array;
  FS_createPath: (...args: any[]) => any;
  FS_createDataFile: (...args: any[]) => any;
  FS_preloadFile: (parent: any, name: any, url: any, canRead: any, canWrite: any, dontCreateFile: any, canOwn: any, preFinish: any) => Promise<void>;
  FS_unlink: (...args: any[]) => any;
  FS_createLazyFile: (...args: any[]) => any;
  FS_createDevice: (...args: any[]) => any;
  addRunDependency: (id: any) => void;
  removeRunDependency: (id: any) => void;
};
interface WasmModule {
  _sp_initialize(_0: number, _1: number): number;
  _sp_sample_rate_get(): number;
  _sp_terminate(): void;
  _free(_0: number): void;
  _sp_version(): number;
  _sp_synthesize(_0: number, _1: number): number;
  _sp_audio_data(): number;
  _sp_audio_samples(): number;
  _sp_events_data(): number;
  _sp_events_count(): number;
  _sp_event_size(): number;
  _sp_strings_data(): number;
  _sp_text_to_phonemes(_0: number, _1: number): number;
  _sp_voice_count(): number;
  _sp_voice_name(_0: number): number;
  _sp_voice_identifier(_0: number): number;
  _sp_voice_languages(_0: number): number;
  _sp_voice_gender(_0: number): number;
  _sp_voice_age(_0: number): number;
  _sp_set_voice_by_name(_0: number): number;
  _sp_set_voice_by_properties(_0: number, _1: number, _2: number, _3: number, _4: number): number;
  _sp_current_voice_name(): number;
  _sp_current_voice_languages(): number;
  _sp_dictionary_name(): number;
  _sp_dictionary_loaded(): number;
  _sp_set_parameter(_0: number, _1: number, _2: number): number;
  _sp_get_parameter(_0: number, _1: number): number;
  _sp_set_punctuation_list(_0: number): number;
  _malloc(_0: number): number;
}
type MainModule = WasmModule & typeof RuntimeExports;
//#endregion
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
export declare const DATA_PATH = "/espeak-ng-data";
/**
 * The language espeak-ng loads while initializing. Its dictionary has to be
 * present before `sp_initialize` runs, so every loader fetches it first.
 */
export declare const DEFAULT_LANGUAGE = "en";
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
export declare class DataLoader {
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
export declare function decode(bytes: Uint8Array, encoding: DataEncoding): Promise<Uint8Array>;
/**
 * A `DataSource` that fetches the files over HTTP from `baseUrl`, the
 * directory that holds `manifest.json`. A trailing slash is optional.
 * `decodeImpl` replaces `decode`, for engines without `DecompressionStream`.
 * Files the browser has already unzipped (served with
 * `Content-Encoding: gzip`) are passed on as they are.
 */
export declare function httpDataSource(baseUrl: string | URL, fetchImpl?: typeof fetch, decodeImpl?: typeof decode): Promise<DataSource>;
/**
 * The jsDelivr URL of this package's data directory for a given version, for
 * apps that would rather not host the data themselves.
 *
 * This is jsDelivr's npm endpoint, serving the `espeak-ng-data` directory of
 * the package as published to npmjs.com.
 */
export declare function jsdelivrDataUrl(version: string): string;
//#endregion
//#region src/wav.d.ts
/**
 * Encodes 16-bit mono PCM samples as a WAV file (RIFF, PCM format 1).
 *
 * The output is what `espeak-ng -w out.wav` would write, so it can be saved
 * to disk, served over HTTP or handed to an `<audio>` element as a Blob.
 */
export declare function encodeWav(samples: Int16Array, sampleRate: number): Uint8Array<ArrayBuffer>;
/**
 * Converts 16-bit PCM samples to the float format the Web Audio API wants
 * (`AudioBuffer.copyToChannel`), scaled to the range -1 to 1.
 */
export declare function toFloat32(samples: Int16Array): Float32Array<ArrayBuffer>;
//#endregion
//#region src/version.d.ts
/** This package's version, injected at build time from package.json. */
export declare const VERSION: string;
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
export type Parameter = keyof typeof PARAMETER_IDS;
export type VoiceGender = "male" | "female";
export interface VoiceLanguage {
  /** Lower is a better match for this language. */
  priority: number;
  /** A BCP 47 style tag such as `en-gb-x-rp`. */
  name: string;
}
export interface Voice {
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
export interface VoiceSelector {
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
export interface WordEvent extends SpeechEventBase {
  type: "word";
  number: number;
}
export interface SentenceEvent extends SpeechEventBase {
  type: "sentence";
  number: number;
}
export interface MarkEvent extends SpeechEventBase {
  type: "mark";
  /** The `name` of the SSML `<mark>`. */
  name: string;
}
export interface PlayEvent extends SpeechEventBase {
  type: "play";
  /** The `src` of the SSML `<audio>`. */
  name: string;
}
export interface PhonemeEvent extends SpeechEventBase {
  type: "phoneme";
  phoneme: string;
}
/** End of a sentence or clause. */
export interface EndEvent extends SpeechEventBase {
  type: "end";
}
export type SpeechEvent = WordEvent | SentenceEvent | MarkEvent | PlayEvent | PhonemeEvent | EndEvent;
/** Parameters that can be set for a single call. */
export interface ParameterOverrides {
  rate?: number;
  volume?: number;
  pitch?: number;
  range?: number;
  wordGap?: number;
}
export interface SynthesizeOptions extends ParameterOverrides {
  /** Voice to switch to first. Stays selected afterwards. */
  voice?: string | VoiceSelector;
  /** The text is SSML. */
  ssml?: boolean;
  /** The text may contain `[[ ]]` phoneme mnemonics. */
  phonemes?: boolean;
  /** Add a sentence pause at the end. Default false. */
  endPause?: boolean;
}
export interface SynthesisResult {
  /** 16-bit mono PCM. */
  samples: Int16Array<ArrayBuffer>;
  sampleRate: number;
  /** Seconds of audio. */
  duration: number;
  events: SpeechEvent[];
}
export interface PhonemesOptions {
  /** Voice to switch to first. Stays selected afterwards. */
  voice?: string | VoiceSelector;
  /** International Phonetic Alphabet (default) or espeak-ng's ASCII names. */
  ipa?: boolean;
  /** Put this character between phonemes. */
  separator?: string;
  /** Use `separator` as a tie inside multi-letter phoneme names instead. */
  tie?: boolean;
}
export interface EspeakOptions {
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
export declare class EspeakError extends Error {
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
export declare class DictionaryNotLoadedError extends EspeakError {
  override readonly name: string;
  readonly language: string;
  constructor(language: string);
}
/** The options the entry points hand to the Emscripten module factory. */
export interface ModuleFactoryOptions {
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
export declare function moduleFactoryOptions(wasmUrl?: string | URL): ModuleFactoryOptions;
/**
 * A synchronous espeak-ng instance.
 *
 * Get one from `createEspeak` (the `spellophone/node` and `spellophone/browser`
 * entry points) or, to bring your own module and data, from `Espeak.create`.
 */
export declare class Espeak {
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
//#region src/web.d.ts
/** What `import("@spelling-creator/spellophone/wasm2js")` resolves to. */
interface Wasm2jsFallback {
  createWasm2jsModule(options?: ModuleFactoryOptions): Promise<EspeakModule>;
}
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
//#region src/wasm2js.d.ts
/**
 * Instantiates the module without WebAssembly. It has the same functions as
 * the wasm module and works with `DataLoader` and `Espeak.create` the same
 * way, with synthesis about seven times slower. `locateFile` is ignored:
 * there is no file to locate.
 */
export declare function createWasm2jsModule(options?: ModuleFactoryOptions): Promise<EspeakModule>;
//#endregion
//#region src/legacy.d.ts
/**
 * The browser options, minus `wasmUrl` and `fallback`: there is no wasm to
 * locate or to fall back from.
 */
export type LegacyEspeakOptions = Omit<BrowserEspeakOptions, "wasmUrl" | "fallback">;
/**
 * Creates a ready-to-use espeak-ng instance without WebAssembly. Works like
 * the browser entry point's `createEspeak`; synthesis is about seven times
 * slower.
 */
export declare function createEspeak(options?: LegacyEspeakOptions): Promise<Espeak>;
//#endregion
export type { CoreEntry, DataEncoding, DataManifest, DataSource, DictionaryEntry, EspeakModule };