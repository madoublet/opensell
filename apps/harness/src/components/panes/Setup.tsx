import { EmptyState } from "@/components/layout/EmptyState";
import { Button } from "@/components/ui/button";
import { useCommerce } from "../CommerceContext.tsx";

/** Shown wherever the payment provider's data would appear before it's connected. */
export function StripeSetup() {
  const { name, label } = useCommerce();
  return (
    <EmptyState
      title={`Connect ${label}`}
      action={
        <Button variant="outline" asChild>
          <a href="#setup">Add your {label} key</a>
        </Button>
      }
    >
      {name === "shopify" ? (
        <p>Products, customers and orders live in your Shopify store, and shoppers pay on Shopify's checkout. Add your store's address and an app's client ID and secret from Shopify's Dev Dashboard.</p>
      ) : name === "square" ? (
        <p>Products, customers and orders live in your Square account. Paste an access token and Open Sell connects straight away. A Sandbox token is a good place to start.</p>
      ) : (
        <p>Products, prices and orders live in your Stripe account. Paste your secret key and Open Sell connects straight away. A test-mode key (<code>sk_test_…</code>) is a good place to start.</p>
      )}
    </EmptyState>
  );
}
