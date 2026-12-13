import { describe, expect, it } from 'vitest';
import {
  classifySlipPayload,
  normalizeProviderPayload,
  readSlipConfig,
  slipOkErrorMessage,
  slipOkJsonBody,
} from './slipVerifier';

const successBody = {
  success: true,
  data: {
    transRef: '010092101507665143',
    sendingBank: '004',
    receivingBank: '014',
    transDate: '20200401',
    transTime: '10:15:07',
    transTimestamp: '2020-04-01T03:15:07.000Z',
    sender: {
      displayName: 'นาย กสิกร ร',
      name: 'Mr. Kasikorn R',
      proxy: { type: null, value: null },
      account: { type: 'BANKAC', value: 'xxx-x-x0209-x' },
    },
    receiver: {
      displayName: 'ธนาทร ร',
      name: 'THANATORN R',
      proxy: { type: null, value: '' },
      account: { type: 'BANKAC', value: 'xxx-x-x3109-x' },
    },
    amount: 1,
    paidLocalAmount: 1,
    ref1: '',
    ref2: '',
    ref3: '',
    toMerchantId: '',
  },
};

describe('normalizeProviderPayload', () => {
  it('reads a SlipOK success body, including empty and masked receiver fields', () => {
    const slip = normalizeProviderPayload(successBody);
    expect(slip).not.toBeNull();
    expect(slip).toMatchObject({
      transRef: '010092101507665143',
      amountThb: 1,
      paidLocalAmount: 1,
      sendingBank: '004',
      receivingBank: '014',
      transDate: '20200401',
      transTime: '10:15:07',
      transTimestamp: '2020-04-01T03:15:07.000Z',
      receiverAccount: 'xxx-x-x3109-x',
      receiverProxy: null,
      receiverDisplayName: 'ธนาทร ร',
      receiverName: 'ธนาทร ร',
      ref1: null,
      ref2: null,
      ref3: null,
      toMerchantId: null,
      slipTimeIso: '2020-04-01T03:15:07.000Z',
    });
    expect(slip?.sender).toMatchObject({ displayName: 'นาย กสิกร ร' });
    expect(slip?.receiverBlob).not.toContain('นาย กสิกร');
    expect(slip?.receiverBlob).toContain('xxx-x-x3109-x');
  });

  it('does not throw when the receiver object and refs are missing', () => {
    const slip = normalizeProviderPayload({
      data: {
        transRef: 'EMPTY1',
        amount: 1,
        transTimestamp: '2020-04-01T03:15:07.000Z',
        receiver: null,
        ref1: null,
        toMerchantId: null,
      },
    });
    expect(slip).toMatchObject({
      transRef: 'EMPTY1',
      receiverRef: null,
      receiverName: null,
      receiverAccount: null,
      receiverProxy: null,
      ref1: null,
      toMerchantId: null,
    });
  });

  it('uses paidLocalAmount and a yyyyMMdd date when the primary fields are absent', () => {
    const slip = normalizeProviderPayload({
      data: {
        transRef: 'DATE1',
        paidLocalAmount: '1.00',
        transDate: '20200401',
        transTime: '10:15:07',
        receiver: { name: 'ร้าน ค', account: { value: null }, proxy: { value: null } },
      },
    });
    expect(slip).toMatchObject({
      amountThb: 1,
      paidLocalAmount: 1,
      slipTimeIso: '2020-04-01T10:15:07+07:00',
      receiverName: 'ร้าน ค',
    });
  });
});

describe('slipOkErrorMessage', () => {
  it('names the bank and the wait for code 1010', () => {
    expect(slipOkErrorMessage({
      code: 1010,
      message: 'เนื่องจากเป็นสลิปจากธนาคารกรุงเทพ กรุณารอการตรวจสอบสลิปหลังการโอนประมาณ 8 นาที',
      bankName: 'กรุงเทพ',
      delay: 8,
    })).toBe('เนื่องจากเป็นสลิปจากธนาคารกรุงเทพ กรุณารอการตรวจสอบสลิปหลังการโอนประมาณ 8 นาที');
  });

  it('says the slip was already submitted and keeps the earlier time for code 1012', () => {
    expect(slipOkErrorMessage({
      code: 1012,
      message: 'สลิปซ้ำ สลิปนี้เคยส่งเข้ามาในระบบเมื่อ 2024-07-30T10:11:12+07:00',
      data: successBody.data,
    })).toBe('สลิปซ้ำ สลิปนี้เคยส่งเข้ามาในระบบเมื่อ 2024-07-30T10:11:12+07:00');
    expect(slipOkErrorMessage({ code: '1012', message: 'สลิปซ้ำ' })).toBe('สลิปซ้ำ สลิปนี้เคยส่งเข้ามาในระบบแล้ว');
  });

  it('explains an amount mismatch for code 1013', () => {
    expect(slipOkErrorMessage({
      code: 1013,
      message: 'ยอดที่ส่งมาไม่ตรงกับยอดสลิป',
      data: successBody.data,
    })).toBe('ยอดเงินในสลิปไม่ตรงกับยอดที่ต้องชำระ');
  });

  it('explains a shop-account mismatch for code 1014', () => {
    expect(slipOkErrorMessage({
      code: 1014,
      message: 'บัญชีผู้รับไม่ตรงกับบัญชีหลักของร้าน',
    })).toBe('บัญชีผู้รับในสลิปไม่ตรงกับบัญชีร้านค้าที่ผูกไว้ ตรวจการตั้งค่าบัญชีหรือ K SHOP ใน SlipOK หรือการเทียบชื่อและ ref1');
  });

  it('keeps a readable Thai line for an undocumented code', () => {
    expect(slipOkErrorMessage({ code: 1015, message: 'ข้อความจาก SlipOK' })).toBe('ข้อความจาก SlipOK');
    expect(slipOkErrorMessage({ code: 1015 })).toBe('SlipOK ตอบรหัส 1015');
  });
});

describe('SlipOK request shape', () => {
  it('sends exactly one of url, data, or files, with log and the order amount', () => {
    expect(classifySlipPayload('https://cdn.example/slip.jpg').kind).toBe('url');
    expect(classifySlipPayload('000201010212')).toMatchObject({ kind: 'data', qr: '000201010212' });
    expect(classifySlipPayload('/9j/not-a-qr')).toMatchObject({ kind: 'files' });
    expect(slipOkJsonBody({ kind: 'url', url: 'https://cdn.example/slip.jpg' }, { expectedAmountThb: 1011 })).toEqual({
      log: true,
      url: 'https://cdn.example/slip.jpg',
      amount: 1011,
    });
    expect(slipOkJsonBody({ kind: 'data', qr: '000201' }, {})).toEqual({ log: true, data: '000201' });
    expect(slipOkJsonBody({ kind: 'files', imageBase64: '/9j/' }, { expectedAmountThb: 1 })).toBeNull();
  });

  it('reads SLIPOK_API_KEY for the slipok provider', () => {
    const config = readSlipConfig({
      SLIP_API_PROVIDER: 'slipok',
      SLIP_API_KEY: 'easy-key',
      SLIPOK_API_KEY: 'slipok-key',
      SLIPOK_BRANCH_ID: 'branch-1',
    });
    expect(config.apiKey).toBe('slipok-key');
    expect(config.slipOkBranchId).toBe('branch-1');
    expect(readSlipConfig({ SLIP_API_PROVIDER: 'easyslip', SLIP_API_KEY: 'easy-key' }).apiKey).toBe('easy-key');
  });
});
