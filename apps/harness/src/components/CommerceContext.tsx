import { createContext, useContext } from "react";
import type { CommerceCapabilities } from "@opensell/data";

/** The store's payment provider as the screens need it: its name, whether it's set up, and what it can do. */
export interface CommerceInfo {
  name: "stripe" | "square" | "shopify";
  label: string;
  ready: boolean;
  capabilities: CommerceCapabilities;
}

/** Until settings load, assume Stripe (the default), so nothing flickers away for most stores. */
export const DEFAULT_COMMERCE: CommerceInfo = {
  name: "stripe",
  label: "Stripe",
  ready: true,
  capabilities: { subscriptions: true, discountCodes: true, localCurrency: true, shippingCountries: true, balance: true, featureChars: null },
};

export const CommerceContext = createContext<CommerceInfo>(DEFAULT_COMMERCE);
export const useCommerce = () => useContext(CommerceContext);
