/* Browser entry for the project design-token library. */
import { collectDesignTokens, tokensCss } from "../server/src/services/design-tokens";

if (typeof window !== "undefined") {
  window.DESIGN_TOKENS = { collectDesignTokens, tokensCss };
}
