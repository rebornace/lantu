/* Browser entry for the shared delivery checker. The algorithm lives in the
   server's service so the dialog and the delivery API always agree. */
import { checkDelivery } from "../server/src/services/delivery-check";

if (typeof window !== "undefined") {
  window.DELIVERY_CHECK = { checkDelivery };
}
