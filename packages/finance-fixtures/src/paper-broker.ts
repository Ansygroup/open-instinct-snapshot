// Copyright (c) the project owner
// Original, in-memory paper-only order adapter. It has no live broker or transport interface.

const MAX_QUANTITY = 1_000_000;
const MAX_PAPER_ORDERS = 100_000;
const MAX_PAPER_POSITIONS = 100;
const ORDER_ID = /^[a-z][a-z0-9-]{0,63}$/;
const ASSET_ID = /^SIM-[A-Z0-9-]{1,31}$/;
const MONEY_SCALE = 100_000_000;

export interface PaperOrderRequest {
  readonly orderId: string;
  readonly assetId: string;
  readonly side: "buy" | "sell";
  readonly quantity: number;
  /** Relative sequence step at which the strategy submitted after observing a bar close. */
  readonly submittedStep: number;
}

export interface PaperLedgerEntry {
  readonly sequence: number;
  readonly step: number;
  readonly orderId: string;
  readonly assetId: string;
  readonly side: "buy" | "sell";
  readonly quantity: number;
  readonly unitPrice: number;
  readonly gross: number;
  readonly fee: number;
  readonly cashDelta: number;
  readonly cashAfter: number;
  readonly positionAfter: number;
  readonly feeRate: number;
  readonly slippageBps: number;
  readonly paperOnly: true;
  readonly provenance: "synthetic-fixture";
}

export interface PaperOrderEvent {
  readonly step: number;
  readonly orderId: string;
  readonly kind: "submitted" | "accepted" | "filled" | "partial-fill" | "rejected";
  readonly quantity?: number;
  readonly reason?: "insufficient-cash" | "no-position";
  readonly paperOnly: true;
}

export interface PaperOrderReceipt {
  readonly orderId: string;
  readonly status: "filled" | "partial" | "rejected";
  readonly side: "buy" | "sell";
  readonly requestedQuantity: number;
  readonly filledQuantity: number;
  readonly fillStep: number;
  readonly fillPrice?: number;
  readonly gross?: number;
  readonly fee?: number;
  readonly cashAfter: number;
  readonly positionAfter: number;
  readonly paperOnly: true;
}

export interface PaperLedgerSnapshot {
  readonly mode: "paper-only";
  readonly openingCash: number;
  readonly cash: number;
  readonly positions: Readonly<Record<string, number>>;
  readonly entries: readonly PaperLedgerEntry[];
  readonly events: readonly PaperOrderEvent[];
}

function money(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) > 1e15) throw new RangeError("Paper ledger amount is outside supported bounds");
  return Math.round((value + Number.EPSILON) * MONEY_SCALE) / MONEY_SCALE;
}
function validateRequest(order: PaperOrderRequest): void {
  if (!order || typeof order !== "object" || !ORDER_ID.test(order.orderId) || !ASSET_ID.test(order.assetId)) throw new TypeError("Paper order requires a synthetic order ID and SIM asset ID");
  if (order.side !== "buy" && order.side !== "sell") throw new TypeError("Invalid paper order side");
  if (!Number.isSafeInteger(order.quantity) || order.quantity < 1 || order.quantity > MAX_QUANTITY) throw new RangeError(`Paper order quantity must be an integer from 1 to ${MAX_QUANTITY}`);
  if (!Number.isSafeInteger(order.submittedStep) || order.submittedStep < 0) throw new RangeError("submittedStep must be a non-negative integer");
}

/**
 * Synchronous fake broker/order adapter. Buy/sell fills use caller-supplied synthetic prices,
 * configurable percentage fees and basis-point slippage, long-only positions, and append-only
 * in-memory ledger entries. The mode is permanently paper-only; no live path is defined.
 */
export class PaperOnlyOrderAdapter {
  readonly mode = "paper-only" as const;
  readonly #openingCash: number;
  readonly #feeRate: number;
  readonly #slippageBps: number;
  #cash: number;
  readonly #positions = new Map<string, number>();
  readonly #entries: PaperLedgerEntry[] = [];
  readonly #events: PaperOrderEvent[] = [];
  readonly #receipts = new Map<string, { fingerprint: string; receipt: PaperOrderReceipt }>();
  #lastFillStep = -1;

  constructor(options: { readonly initialCash: number; readonly feeRate?: number; readonly slippageBps?: number }) {
    const initialCash = options.initialCash;
    const feeRate = options.feeRate ?? 0;
    const slippageBps = options.slippageBps ?? 0;
    if (typeof initialCash !== "number" || !Number.isFinite(initialCash) || initialCash < 0 || initialCash > 1e15) throw new RangeError("initialCash must be finite and between 0 and 1e15 synthetic units");
    if (!Number.isFinite(feeRate) || feeRate < 0 || feeRate > 0.1) throw new RangeError("feeRate must be a fraction from 0 to 0.1");
    if (!Number.isFinite(slippageBps) || slippageBps < 0 || slippageBps > 1_000) throw new RangeError("slippageBps must be from 0 to 1000");
    this.#openingCash = money(initialCash);
    this.#cash = this.#openingCash;
    this.#feeRate = feeRate;
    this.#slippageBps = slippageBps;
  }

  /** Fill a submitted order at a later observed bar's open. Repeated identical IDs are idempotent. */
  submitAtOpen(order: PaperOrderRequest, openPrice: number, fillStep: number): PaperOrderReceipt {
    validateRequest(order);
    if (!Number.isFinite(openPrice) || openPrice <= 0 || openPrice > 1e12) throw new RangeError("openPrice must be a finite positive synthetic price");
    if (!Number.isSafeInteger(fillStep) || fillStep <= order.submittedStep) throw new RangeError("fillStep must be later than submittedStep");
    const fingerprint = JSON.stringify([order.orderId, order.assetId, order.side, order.quantity, order.submittedStep, openPrice, fillStep, this.#feeRate, this.#slippageBps]);
    const previous = this.#receipts.get(order.orderId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new Error("Paper order ID was already used for different order data");
      return previous.receipt;
    }
    if (this.#receipts.size >= MAX_PAPER_ORDERS) throw new RangeError(`Paper ledger may contain at most ${MAX_PAPER_ORDERS} unique orders`);
    if (fillStep < this.#lastFillStep) throw new RangeError("Paper fills must be submitted in non-decreasing step order");
    const held = this.#positions.get(order.assetId) ?? 0;
    if (order.side === "buy" && held === 0 && this.#positions.size >= MAX_PAPER_POSITIONS) throw new RangeError(`Paper ledger may contain at most ${MAX_PAPER_POSITIONS} open positions`);
    const slippage = this.#slippageBps / 10_000;
    const fillPrice = money(openPrice * (order.side === "buy" ? 1 + slippage : 1 - slippage));
    if (fillPrice <= 0) throw new RangeError("Open price rounds below the paper ledger's supported precision");
    let quantity = order.side === "buy"
      ? Math.min(order.quantity, Math.floor(this.#cash / (fillPrice * (1 + this.#feeRate))))
      : Math.min(order.quantity, held);
    let gross = quantity > 0 ? money(quantity * fillPrice) : 0;
    let fee = quantity > 0 ? money(gross * this.#feeRate) : 0;
    while (order.side === "buy" && quantity > 0 && gross + fee > this.#cash) {
      quantity -= 1;
      gross = quantity > 0 ? money(quantity * fillPrice) : 0;
      fee = quantity > 0 ? money(gross * this.#feeRate) : 0;
    }
    if (quantity < 1) {
      const reason = order.side === "buy" ? "insufficient-cash" as const : "no-position" as const;
      const receipt = Object.freeze({ orderId: order.orderId, status: "rejected" as const, side: order.side, requestedQuantity: order.quantity,
        filledQuantity: 0, fillStep, cashAfter: this.#cash, positionAfter: held, paperOnly: true as const });
      this.#lastFillStep = fillStep;
      this.#events.push(Object.freeze({ step: order.submittedStep, orderId: order.orderId, kind: "submitted", quantity: order.quantity, paperOnly: true }));
      this.#events.push(Object.freeze({ step: fillStep, orderId: order.orderId, kind: "accepted", paperOnly: true }));
      this.#events.push(Object.freeze({ step: fillStep, orderId: order.orderId, kind: "rejected", reason, paperOnly: true }));
      this.#receipts.set(order.orderId, { fingerprint, receipt });
      return receipt;
    }

    const cashDelta = money(order.side === "buy" ? -(gross + fee) : gross - fee);
    const cashAfter = money(this.#cash + cashDelta);
    const positionAfter = held + (order.side === "buy" ? quantity : -quantity);
    const status = quantity === order.quantity ? "filled" as const : "partial" as const;
    const entry = Object.freeze({ sequence: this.#entries.length + 1, step: fillStep, orderId: order.orderId, assetId: order.assetId,
      side: order.side, quantity, unitPrice: fillPrice, gross, fee, cashDelta, cashAfter, positionAfter,
      feeRate: this.#feeRate, slippageBps: this.#slippageBps, paperOnly: true as const, provenance: "synthetic-fixture" as const });
    const receipt = Object.freeze({ orderId: order.orderId, status, side: order.side, requestedQuantity: order.quantity,
      filledQuantity: quantity, fillStep, fillPrice, gross, fee, cashAfter, positionAfter, paperOnly: true as const });
    this.#lastFillStep = fillStep;
    this.#events.push(Object.freeze({ step: order.submittedStep, orderId: order.orderId, kind: "submitted", quantity: order.quantity, paperOnly: true }));
    this.#events.push(Object.freeze({ step: fillStep, orderId: order.orderId, kind: "accepted", paperOnly: true }));
    this.#cash = cashAfter;
    if (positionAfter === 0) this.#positions.delete(order.assetId);
    else this.#positions.set(order.assetId, positionAfter);
    this.#entries.push(entry);
    this.#events.push(Object.freeze({ step: fillStep, orderId: order.orderId, kind: status === "filled" ? "filled" : "partial-fill", quantity, paperOnly: true }));
    this.#receipts.set(order.orderId, { fingerprint, receipt });
    return receipt;
  }

  snapshot(): PaperLedgerSnapshot {
    const positions: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const [assetId, quantity] of [...this.#positions.entries()].sort(([left], [right]) => left.localeCompare(right))) positions[assetId] = quantity;
    return Object.freeze({ mode: "paper-only", openingCash: this.#openingCash, cash: this.#cash, positions: Object.freeze(positions),
      entries: Object.freeze([...this.#entries]), events: Object.freeze([...this.#events]) });
  }
}

/** Semantic alias used by simulations that act as the counterparty for local synthetic fills. */
export class FakePaperBroker extends PaperOnlyOrderAdapter {}
