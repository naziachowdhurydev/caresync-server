declare module "sslcommerz-lts" {
  interface PaymentInitResult {
    status?: string;
    sessionkey?: string;
    GatewayPageURL?: string;
  }

  interface ValidationResult {
    status?: string;
    tran_id?: string;
    amount?: string;
    currency?: string;
  }

  interface PaymentInitData {
    total_amount: string;
    currency: string;
    tran_id: string;
    success_url: string;
    fail_url: string;
    cancel_url: string;
    ipn_url: string;
    cus_name: string;
    cus_email: string;
    cus_add1: string;
    cus_city: string;
    cus_country: string;
    cus_phone: string;
    shipping_method: string;
    product_name: string;
    product_category: string;
    product_profile: string;
  }

  class SSLCommerzPayment {
    constructor(storeId: string, storePassword: string, isLive?: boolean);
    init(data: PaymentInitData): Promise<PaymentInitResult>;
    validate(data: { val_id: string }): Promise<ValidationResult>;
  }

  export = SSLCommerzPayment;
}
