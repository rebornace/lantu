/* Browser entry for the deterministic front-end draft. */
import { assetPath, generateBoardCode, generateBoardNative, generateLayerSnippet, remoteRasters } from "../server/src/services/design-code";
import { primeRaster, rasterOf } from "../server/src/services/raster-shape";
import { codeConnectFile, normalizeCodeMap, parseCodeConnect } from "../server/src/services/component-code-map";

if (typeof window !== "undefined") {
  window.DESIGN_CODE = {
    generateBoardCode,
    generateLayerSnippet,
    /* a whole artboard in Objective-C, Swift, Android XML, Jetpack Compose or Flutter */
    generateBoardNative,
    /* the pictures behind remote addresses that still have to be read before a shape can be told from artwork */
    remoteRasters,
    rasterOf,
    primeRaster,
    /* the path a picture takes inside a downloaded package */
    assetPath,
    codeConnectFile,
    normalizeCodeMap,
    parseCodeConnect
  };
}
