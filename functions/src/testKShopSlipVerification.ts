import { HttpsError, onCall } from 'firebase-functions/v2/https';
import './admin';
import { callerIsAdmin } from './auth';
import { readSlipImage } from './slipImage';
import { normalizeProviderPayload, readSlipConfig, SlipApiError, verifySlipImage, type NormalizedSlip } from './services/slipVerifier';

function presentSlip(normalized: NormalizedSlip) {
  return {
    transRef: normalized.transRef,
    amountThb: normalized.amountThb,
    paidLocalAmount: normalized.paidLocalAmount,
    sendingBank: normalized.sendingBank,
    receivingBank: normalized.receivingBank,
    transDate: normalized.transDate,
    transTime: normalized.transTime,
    transTimestamp: normalized.transTimestamp,
    sender: normalized.sender,
    receiver: normalized.receiver,
    receiverAccount: normalized.receiverAccount,
    receiverProxy: normalized.receiverProxy,
    receiverDisplayName: normalized.receiverDisplayName,
    receiverName: normalized.receiverName,
    receiverRef: normalized.receiverRef,
    ref1: normalized.ref1,
    ref2: normalized.ref2,
    ref3: normalized.ref3,
    toMerchantId: normalized.toMerchantId,
    slipTimeIso: normalized.slipTimeIso,
  };
}

/**
 * Admin-only probe. Returns the normalized slip and the raw SlipOK JSON
 * for a real transfer (use a 1 THB test slip) and does not mark any order paid.
 */
export const testKShopSlipVerification = onCall(
  { region: 'asia-southeast1', invoker: 'public', timeoutSeconds: 60 },
  async (request) => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
    const isAdmin = await callerIsAdmin(request.auth.uid, request.auth.token);
    if (!isAdmin) throw new HttpsError('permission-denied', 'เฉพาะแอดมิน');

    const image = readSlipImage(request.data);
    let config;
    try {
      config = readSlipConfig();
    } catch (error) {
      if (error instanceof SlipApiError) throw new HttpsError('failed-precondition', error.message);
      throw error;
    }

    try {
      const normalized = await verifySlipImage(image, config);
      return {
        ok: true,
        provider: config.provider,
        raw: normalized.raw,
        rawResponse: normalized.raw,
        normalized: presentSlip(normalized),
      };
    } catch (error) {
      if (error instanceof SlipApiError) {
        const normalized = normalizeProviderPayload(error.raw);
        return {
          ok: false,
          provider: config.provider,
          message: error.message,
          raw: error.raw,
          rawResponse: error.raw,
          normalized: normalized ? presentSlip(normalized) : null,
        };
      }
      throw new HttpsError('internal', 'ตรวจสลิปไม่สำเร็จ');
    }
  },
);
