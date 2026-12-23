import type { CommerceProvider, Customer, CustomerInput, NewProduct, Order, Product, ProductUpdate, Subscription } from "./types.ts";

/** In-memory commerce for tests: orders you hand it, and customers kept the way Stripe would. */
export class MemoryCommerce implements CommerceProvider {
  readonly name = "memory";
  orders: Order[];
  customers: Customer[] = [];
  private next = 1;

  constructor(opts: { orders?: Order[] } = {}) {
    this.orders = opts.orders ?? [];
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
  stock = new Map<string, number | null>();
  appliedOrders = new Set<string>();
  async setStock(priceId: string, stock: number | null) {
    this.stock.set(priceId, stock === null ? null : Math.max(0, stock));
  }
  async applyOrderToStock(orderId: string) {
    if (this.appliedOrders.has(orderId)) return false;
    this.appliedOrders.add(orderId);
    return true;
  }
}
