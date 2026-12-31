import { DISCOUNT_CODE, type CommerceProvider, type Customer, type CustomerInput, type Discount, type NewDiscount, type NewProduct, type Order, type Product, type ProductUpdate, type Subscription } from "./types.ts";

/** In-memory commerce for tests: orders you hand it, and customers kept the way Stripe would. */
export class MemoryCommerce implements CommerceProvider {
  readonly name = "memory";
  readonly label = "Test store";
  readonly capabilities = { subscriptions: true, discountCodes: true, localCurrency: true, shippingCountries: true, balance: true, featureChars: null };
  orders: Order[];
  customers: Customer[] = [];
  private next = 1;

  constructor(opts: { orders?: Order[] } = {}) {
    this.orders = opts.orders ?? [];
  }

  discounts: Discount[] = [];

  async listDiscounts() {
    return [...this.discounts].reverse();
  }

  async createDiscount(input: NewDiscount): Promise<Discount> {
    const code = input.code.trim().toUpperCase();
    if (!DISCOUNT_CODE.test(code)) throw new Error("Codes are 3–40 letters, digits, dashes or underscores");
    if (this.discounts.some((d) => d.active && d.code === code)) throw new Error(`There's already an active code ${code}`);
    const d: Discount = {
      id: `promo_${this.next++}`,
      code,
      active: true,
      percentOff: input.percentOff ?? null,
      amountOff: input.amountOff ?? null,
      currency: input.amountOff != null || input.minimumAmount ? (input.currency ?? "usd") : null,
      duration: input.duration ?? "once",
      durationInMonths: input.durationInMonths ?? null,
      productIds: input.productIds?.length ? input.productIds : null,
      maxRedemptions: input.maxRedemptions ?? null,
      timesRedeemed: 0,
      expiresAt: input.expiresAt ?? null,
      minimumAmount: input.minimumAmount ?? null,
      firstTimeOnly: Boolean(input.firstTimeOnly),
      createdAt: new Date().toISOString(),
    };
    this.discounts.push(d);
    return d;
  }

  async setDiscountActive(id: string, active: boolean) {
    const d = this.discounts.find((x) => x.id === id);
    if (!d) throw new Error("No such discount");
    d.active = active;
    return d;
  }

  async listProducts() {
    return [];
  }
  async createProduct(_input: NewProduct): Promise<Product> {
    throw new Error("not supported in memory");
  }
  async updateProduct(_id: string, _input: ProductUpdate): Promise<Product> {
    throw new Error("not supported in memory");
  }
  async createCheckoutLink(_productId: string): Promise<string> {
    return "";
  }
  async listOrders() {
    return this.orders;
  }
  async parseOrderWebhook() {
    return null;
  }

  async listCustomers(opts: { query?: string } = {}) {
    const q = opts.query?.toLowerCase();
    const customers = q ? this.customers.filter((c) => `${c.name ?? ""} ${c.email ?? ""}`.toLowerCase().includes(q)) : this.customers;
    return { customers: [...customers].reverse(), hasMore: false };
  }
  async getCustomer(id: string) {
    return this.customers.find((c) => c.id === id) ?? null;
  }
  async listCustomersByEmail(email: string) {
    return this.customers.filter((c) => c.email === email.trim().toLowerCase());
  }
  async findCustomerByEmail(email: string) {
    return this.customers.find((c) => c.email === email.trim().toLowerCase()) ?? null;
  }
  async upsertCustomer(input: CustomerInput) {
    const email = input.email.trim().toLowerCase();
    let c = await this.findCustomerByEmail(email);
    const created = !c;
    if (!c) {
      c = { id: `cus_${this.next++}`, name: null, email, phone: null, createdAt: new Date(), source: input.source ?? "Open Sell", marketingOptIn: false, marketingOptInAt: null, details: {}, dashboardUrl: "" };
      this.customers.push(c);
    }
    c.name ??= input.name ?? null;
    c.phone ??= input.phone ?? null;
    Object.assign(c.details, input.details);
    if (input.marketingOptIn && !c.marketingOptIn) {
      c.marketingOptIn = true;
      c.marketingOptInAt = new Date().toISOString();
    }
    return { customer: c, created };
  }
  async listCustomerOrders(customerId: string) {
    return this.orders.filter((o) => o.customerId === customerId);
  }
  async listOrdersByEmail(email: string) {
    return this.orders.filter((o) => o.customerEmail?.toLowerCase() === email.trim().toLowerCase());
  }
  async listCustomerSubscriptions(): Promise<Subscription[]> {
    return [];
  }
  async stats() {
    return { currency: "usd", fees: 0, refunds: 0, net: 0, balance: { available: 0, pending: 0 }, subscriptions: { active: 0, mrr: 0, canceled: 0 }, newCustomers: 0, newOptIns: 0 };
  }
  stock = new Map<string, number | null>();
  appliedOrders = new Set<string>();
  async setStock(priceId: string, stock: number | null) {
    this.stock.set(priceId, stock === null ? null : Math.max(0, stock));
  }
  async setOrderShipping(orderId: string, shipping: { trackingUrl: string | null } | null) {
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) throw new Error("No such order");
    Object.assign(order, { shippedAt: shipping ? new Date() : null, trackingUrl: shipping?.trackingUrl ?? null });
    return order;
  }

  async applyOrderToStock(orderId: string) {
    if (this.appliedOrders.has(orderId)) return false;
    this.appliedOrders.add(orderId);
    return true;
  }
}
