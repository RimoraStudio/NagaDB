declare module "bakong-khqr" {
  export const khqrData: {
    currency: { usd: number; khr: number };
    merchantType: { merchant: string; individual: string };
  };

  export interface OptionalData {
    currency?: number;
    amount?: number;
    billNumber?: string;
    mobileNumber?: string;
    storeLabel?: string;
    terminalLabel?: string;
    expirationTimestamp?: number;
    merchantCategoryCode?: string;
    accountInformation?: string;
    acquiringBank?: string;
    purposeOfTransaction?: string;
    languagePreference?: string;
    [key: string]: unknown;
  }

  export class IndividualInfo {
    constructor(bakongAccountID: string, merchantName: string, merchantCity: string, optional?: OptionalData);
  }

  export class MerchantInfo extends IndividualInfo {
    constructor(
      bakongAccountID: string,
      merchantName: string,
      merchantCity: string,
      merchantID: string,
      acquiringBank: string,
      optional?: OptionalData,
    );
  }

  export interface KHQRPayload {
    qr: string;
    md5: string;
  }

  export interface KHQRResponse<T = unknown> {
    status: { code: number; errorCode: number | null; message: string | null };
    data: T | null;
  }

  export class BakongKHQR {
    generateIndividual(info: IndividualInfo): KHQRResponse<KHQRPayload>;
    generateMerchant(info: MerchantInfo): KHQRResponse<KHQRPayload>;
    static decode(qr: string): KHQRResponse<Record<string, unknown>>;
    static verify(qr: string): { isValid: boolean };
  }
}
