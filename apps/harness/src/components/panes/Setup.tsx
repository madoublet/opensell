/** Shown wherever Stripe data would appear before a key is configured. */
export function StripeSetup() {
  return (
    <div className="card empty">
      <h3>Connect Stripe</h3>
      <p>
        Products, prices and orders live in your Stripe account. Add your secret key as <code>STRIPE_SECRET_KEY</code> in
        the <code>.env</code> file, then restart Open Sell. A test-mode key (<code>sk_test_…</code>) is a good place to start.
      </p>
    </div>
  );
}
