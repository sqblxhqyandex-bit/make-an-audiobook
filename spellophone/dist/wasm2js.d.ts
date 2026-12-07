import { A as EspeakModule, s as ModuleFactoryOptions } from "./core-wInlDVAC.js";
//#region src/wasm2js.d.ts
/**
 * Instantiates the module without WebAssembly. It has the same functions as
 * the wasm module and works with `DataLoader` and `Espeak.create` the same
 * way, with synthesis about seven times slower. `locateFile` is ignored:
 * there is no file to locate.
 */
export declare function createWasm2jsModule(options?: ModuleFactoryOptions): Promise<EspeakModule>;
//#endregion
//# sourceMappingURL=wasm2js.d.ts.map