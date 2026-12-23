/* Browser entry for the allow-list rebuild of a layer's inline SVG: the same
   code the server saves a design with (server/src/services/svg-sanitize). */
import { sanitizeSvg } from "../server/src/services/svg-sanitize";

if (typeof window !== "undefined") {
  window.SVG_SAFE = { sanitizeSvg: sanitizeSvg };
}
