/* kiwi-schema for the browser bundles, with its schema compiler replaced:
   compileSchema here reads and writes by the schema at run time (see
   kiwi-interpreter.js) instead of making JavaScript of it and running that.
   Everything else is the library's own. The import is by path so that the
   build's alias of the package name, which leads here, is not followed again. */
export * from "../node_modules/kiwi-schema/kiwi-esm.js";
export { compileSchema } from "./kiwi-interpreter.js";
