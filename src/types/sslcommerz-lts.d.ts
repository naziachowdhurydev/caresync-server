declare module "sslcommerz-lts" {
  interface PaymentInitResult {
    status?: string;
    sessionkey?: string;
    GatewayPageURL?: string;
    failedreason?: string;
    [key: string]: unknown;
  }

  interface ValidationResult {
    status?: string;
    tran_id?: string;
    val_id?: string;
    amount?: string | number;
    currency?: string;
    bank_tran_id?: string;
    [key: string]: unknown;
  }

  interface PaymentInitData {
    total_amount: string;
    currency: string;
    tran_id: string;
    success_url: string;
    fail_url: string;
    cancel_url: string;
    ipn_url: string;
    productcategory: string;
    product_category?: string;
    product_name: string;
    product_profile: string;
    cus_name: string;
    cus_email: string;
    cus_add1: string;
    cus_city: string;
    cus_country: string;
    cus_phone: string;
    shipping_method: string;
    num_of_item?: number;
    value_a?: string;
    value_b?: string;
    value_c?: string;
    value_d?: string;
    [key: string]: unknown;
  }

  class SSLCommerzPayment {
    constructor(storeId: string, storePassword: string, isLive?: boolean);
    init(data: PaymentInitData): Promise<PaymentInitResult | Error>;
    validate(data: { val_id: string }): Promise<ValidationResult | Error>;
  }

  export = SSLCommerzPayment;
}
