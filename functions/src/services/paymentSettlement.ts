import {
  evaluateSlipPayment,
  roundThb,
  toSatang,
  type OrderPaymentFacts,
  type SlipFacts,
  type SlipRejection,
} from '@local2hand/shared';

export interface KshopIdentity {
  merchantRef: string;
  accountName: string;
}

/** Document values win. Empty document fields fall back to the function environment. */
export function resolveKshopIdentity(docData: unknown, fallback: KshopIdentity): KshopIdentity {
  const root = docData !== null && typeof docData === 'object' ? docData as { kshop?: unknown } : {};
  const kshop = root.kshop !== null && typeof root.kshop === 'object'
    ? root.kshop as { merchantRef?: unknown; storeName?: unknown }
    : {};
  const merchantRef = typeof kshop.merchantRef === 'string' ? kshop.merchantRef.trim() : '';
  const accountName = typeof kshop.storeName === 'string' ? kshop.storeName.trim() : '';
  return {
    merchantRef: merchantRef || fallback.merchantRef,
    accountName: accountName || fallback.accountName,
  };
}

export interface PaidSettlement {
  usedSlip: Record<string, unknown>;
  orderUpdate: Record<string, unknown>;
  productUpdate: { status: 'SOLD'; reservedUntil: null; updatedAt: string };
  sellerLedgerId: string;
  sellerLedger: Record<string, unknown>;
  companyLedgerId: string;
  companyLedger: Record<string, unknown>;
  sellerPayable: number;
  companyRevenue: number;
  totalBuyerPay: number;
}

/**
 * Pay-in plan used by `verifyOrderSlip`.
 * A rejected slip returns no product update. An accepted slip marks the product `SOLD`
 * and splits escrow into seller payable plus company revenue.
 */
export function settlementForVerifiedSlip(input: {
  orderId: string;
  branchId: string | null;
  party: { buyerId: string; sellerId: string };
  facts: OrderPaymentFacts;
  slip: SlipFacts;
  slipTimeIso: string;
  slipAlreadyUsed: boolean;
  merchantRef: string;
  accountName: string;
  provider: string;
  slipStoragePath: string | null;
  nowIso: string;
}): { ok: false; reason: SlipRejection } | { ok: true; plan: PaidSettlement } {
  const decision = evaluateSlipPayment({
    order: input.facts,
    slip: input.slip,
    slipAlreadyUsed: input.slipAlreadyUsed,
    merchantRef: input.merchantRef,
    accountName: input.accountName,
  });
  if (!decision.ok) return decision;

  const sellerPayable = roundThb(input.facts.sellerNet);
  const companyRevenue = roundThb((toSatang(input.facts.commission) + toSatang(input.facts.deliveryFee)) / 100);
  const { nowIso } = input;
  return {
    ok: true,
    plan: {
      usedSlip: {
        transRef: input.slip.transRef,
        orderId: input.orderId,
        amount: roundThb(input.facts.totalBuyerPay),
        slipTime: input.slipTimeIso,
        receiverRef: input.slip.receiverRef,
        receiverName: input.slip.receiverName,
        createdAt: nowIso,
      },
      orderUpdate: {
        status: 'PAID',
        payment: {
          transRef: input.slip.transRef,
          slipTime: input.slipTimeIso,
          receiverRef: input.slip.receiverRef,
          receiverName: input.slip.receiverName,
          provider: input.provider,
          verifiedAt: nowIso,
        },
        slipStoragePath: input.slipStoragePath,
        updatedAt: nowIso,
      },
      productUpdate: {
        status: 'SOLD',
        reservedUntil: null,
        updatedAt: nowIso,
      },
      sellerLedgerId: `${input.orderId}__seller_payable`,
      sellerLedger: {
        orderId: input.orderId,
        branchId: input.branchId,
        buyerId: input.party.buyerId,
        sellerId: input.party.sellerId,
        type: 'SELLER_PAYABLE',
        amount: sellerPayable,
        currency: 'THB',
        status: 'PENDING',
        transRef: input.slip.transRef,
        createdAt: nowIso,
      },
      companyLedgerId: `${input.orderId}__company_revenue`,
      companyLedger: {
        orderId: input.orderId,
        branchId: input.branchId,
        buyerId: input.party.buyerId,
        sellerId: input.party.sellerId,
        type: 'COMPANY_REVENUE',
        amount: companyRevenue,
        currency: 'THB',
        status: 'PENDING',
        breakdown: {
          commission: roundThb(input.facts.commission),
          deliveryFee: roundThb(input.facts.deliveryFee),
        },
        transRef: input.slip.transRef,
        createdAt: nowIso,
      },
      sellerPayable,
      companyRevenue,
      totalBuyerPay: roundThb(input.facts.totalBuyerPay),
    },
  };
}

export function productReadyToSell(
  product: { status?: unknown; reservedOrderId?: unknown } | null | undefined,
  orderId: string,
): boolean {
  return Boolean(product && product.status === 'RESERVED' && product.reservedOrderId === orderId);
}
