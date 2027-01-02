import { storage } from './storage';

/** A payment for a paint that the wallet has sent and the server has not confirmed. */
interface Payment {
  hash: string;
  paint: string;
  at: number;
}

const KEY = 'scr:payments';
const KEPT_MS = 30 * 86_400_000;
/** After this time a payment does not hold up a new one any more. It is still sent at every visit. */
const PATIENCE_MS = 10 * 60_000;

/** They are written down the moment the wallet has sent them, so they survive a closed page. */
export const payments = {
  all: (): Payment[] => {
    const saved = storage.getJson<Payment[]>(KEY);
    return Array.isArray(saved) ? saved.filter((payment) => typeof payment?.hash === 'string' && Date.now() - payment.at < KEPT_MS) : [];
  },
  add: (payment: Payment) => storage.setJson(KEY, [...payments.all(), payment]),
  remove: (hash: string) => storage.setJson(KEY, payments.all().filter((payment) => payment.hash !== hash)),
  /** The payment for this paint that is on its way. Nobody should pay a second time then. */
  underway: (paint: string) => payments.all().find((payment) => payment.paint === paint && Date.now() - payment.at < PATIENCE_MS),
};
