/* Browser entry for deterministic delivery cleanup. */
import { proposeDeliveryFixes } from "../server/src/services/delivery-fix";

if (typeof window !== "undefined") {
  window.DELIVERY_FIX = { proposeDeliveryFixes };
}
