// Open Sell storefront runtime: cart drawer, product options, gallery, mobile menu, search,
// shopping assistant, forms.
// Plain JavaScript, no dependencies. The cart lives in localStorage; checkout and forms post
// to the site's /api routes (a small Cloudflare Worker), which talk to Stripe and Open Sell.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const readJson = (id) => {
    try {
      return JSON.parse(document.getElementById(id)?.textContent || "null");
    } catch {
      return null;
    }
  };
  const config = readJson("os-config") || { currency: "usd" };
  const base = config.base || ""; // the preview serves the site under a prefix
  const api = (path) => base + path;
  // Translated copies of the site live under /<lang>/ (config.prefix); site links stay in the shopper's language.
  const prefix = config.prefix || "";
  const local = (u) => (u && u.startsWith("/") ? base + (/^\/(media|assets|api)\//.test(u) ? "" : prefix) + u : u);
  const locale = config.locale || "en-US";
  // The page's wording: config.ui maps the English text to this language's; {name} placeholders are filled in.
  const t = (text, vars) => {
    let out = (config.ui && config.ui[text]) || text;
    for (const [k, v] of Object.entries(vars || {})) out = out.split(`{${k}}`).join(String(v));
    return out;
  };
  // Every write carries this header; the site refuses writes without it (CSRF protection).
  const JSON_HEADERS = { "content-type": "application/json", "x-opensell-site": "1" };
  const money = (minor, currency = config.currency) => {
    const zero = ["jpy", "krw", "vnd", "clp", "isk", "ugx"].includes(currency.toLowerCase());
    return new Intl.NumberFormat(locale, { style: "currency", currency: currency.toUpperCase() }).format(zero ? minor : minor / 100);
  };
  const track = (event) => {
    try {
      // keepalive lets it finish while the page unloads, like a beacon, but with our header.
      fetch(api("/api/event"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(event), keepalive: true }).catch(() => {});
    } catch {}
  };

  // A page view for the store's dashboard (and a product view on product pages).
  track({ type: "pageview", path: location.pathname.slice(base.length) || "/", referrer: document.referrer, product: readJson("os-product")?.id });

  // ---------- Cart ----------
  const KEY = "os-cart";
  const load = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "[]");
    } catch {
      return [];
    }
  };
  let lines = load();
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(lines));
    } catch {}
    render();
    document.dispatchEvent(new CustomEvent("opensell:cart:change", { detail: { lines } }));
  };

  const drawer = $("[data-os-cart]");
  // The drawer animates: shown, then data-open on the next frame so the slide-in runs; on close,
  // data-open goes and it's hidden again once the slide-out ends (or straight away with reduced motion).
  let closing = null;
  const open = () => {
    if (!drawer) return;
    clearTimeout(closing);
    drawer.hidden = false;
    document.documentElement.style.overflow = "hidden";
    requestAnimationFrame(() => requestAnimationFrame(() => drawer.setAttribute("data-open", "")));
    $("[data-os-cart-close].-m-2, [data-os-cart] button", drawer)?.focus();
  };
  const close = () => {
    if (!drawer || drawer.hidden) return;
    drawer.removeAttribute("data-open");
    document.documentElement.style.overflow = "";
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    clearTimeout(closing);
    closing = setTimeout(() => (drawer.hidden = true), reduced ? 0 : 300);
  };

  function render() {
    const count = lines.reduce((n, l) => n + l.quantity, 0);
    $$("[data-os-cart-count]").forEach((el) => (el.textContent = String(count)));
    if (!drawer) return;
    const list = $("[data-os-cart-lines]", drawer);
    $("[data-os-cart-empty]", drawer).hidden = lines.length > 0;
    $("[data-os-cart-footer]", drawer).hidden = lines.length === 0;
    list.hidden = lines.length === 0;
    list.replaceChildren(
      ...lines.map((l, i) => {
        const li = document.createElement("li");
        li.className = "flex gap-4 py-5";
        li.innerHTML = `
          <div class="size-20 shrink-0 overflow-hidden rounded-card bg-muted">${l.image ? `<img src="" alt="" class="size-full object-cover">` : ""}</div>
          <div class="flex flex-1 flex-col text-sm">
            <div class="flex justify-between gap-3 font-medium"><a class="hover:underline"></a><span class="tabular-nums"></span></div>
            <p class="mt-1 text-muted-fg" data-label></p>
            <div class="mt-auto flex items-center justify-between pt-2">
              <div class="flex items-center rounded-button border border-border">
                <button type="button" data-step="-1" class="px-2.5 py-1 text-muted-fg hover:text-fg" aria-label="${t("One fewer")}">−</button>
                <span class="w-6 text-center tabular-nums"></span>
                <button type="button" data-step="1" class="px-2.5 py-1 text-muted-fg hover:text-fg" aria-label="${t("One more")}">+</button>
              </div>
              <button type="button" data-remove class="font-medium text-muted-fg hover:text-fg">${t("Remove")}</button>
            </div>
          </div>`;
        if (l.image) li.querySelector("img").src = l.image;
        const a = li.querySelector("a");
        a.textContent = l.name;
        a.href = l.url || "#";
        li.querySelector(".tabular-nums").textContent = money(l.unitAmount * l.quantity);
        li.querySelector("[data-label]").textContent = l.label || "";
        li.querySelector(".w-6").textContent = String(l.quantity);
        li.querySelectorAll("[data-step]").forEach((b) =>
          b.addEventListener("click", () => {
            lines[i].quantity = Math.max(0, Math.min(99, lines[i].quantity + Number(b.dataset.step)));
            lines = lines.filter((x) => x.quantity > 0);
            save();
          }),
        );
        li.querySelector("[data-remove]").addEventListener("click", () => {
          lines.splice(i, 1);
          save();
        });
        return li;
      }),
    );
    const subtotal = lines.reduce((n, l) => n + l.unitAmount * l.quantity, 0);
    $("[data-os-cart-subtotal]", drawer).textContent = money(subtotal);
    // Free-shipping progress, when the merchant set a goal.
    const goal = config.cart?.goal;
    const goalBox = $("[data-os-cart-goal]", drawer);
    if (goalBox) {
      goalBox.hidden = !goal || lines.length === 0;
      if (goal) {
        const left = Math.max(0, goal - subtotal);
        $("[data-os-cart-goal-text]", drawer).textContent = left
          ? config.cart.goalMessage.replace("{amount}", money(left)).replace("{threshold}", money(goal))
          : config.cart.goalReached.replace("{threshold}", money(goal));
        $("[data-os-cart-goal-bar]", drawer).style.width = `${Math.min(100, (subtotal / goal) * 100)}%`;
      }
    }
    $("[data-os-cart-error]", drawer).hidden = true;
  }

  /** Adds an item: `id` is a product id, or "product@variant" (Stripe "prod_…@price_…", Square "ITEM@VARIATION"). */
  function add(item, quantity = 1, { openCart = config.cart?.openOnAdd !== false } = {}) {
    const existing = lines.find((l) => l.id === item.id);
    if (existing) existing.quantity = Math.min(99, existing.quantity + quantity);
    else lines.push({ ...item, quantity });
    track({ type: "add_to_cart", product: item.id });
    save();
    if (openCart) open();
  }

  async function checkout(button) {
    const error = $("[data-os-cart-error]", drawer);
    button.disabled = true;
    track({ type: "checkout" });
    try {
      const res = await fetch(api("/api/checkout"), {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ lines: lines.map((l) => ({ id: l.id, quantity: l.quantity })), lang: config.lang, prefix }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.url) throw new Error(body.error || t("Checkout isn't available right now. Please try again."));
      if (body.pending) {
        try {
          localStorage.setItem(PENDING, JSON.stringify({ token: body.pending, at: Date.now() }));
        } catch {}
      }
      location.href = body.url;
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      button.disabled = false;
    }
  }

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-os-cart-open], [data-os-cart-close], [data-os-checkout], [data-os-menu-toggle], a[href*='/cart/add/']");
    if (!t) return;
    if (t.matches("[data-os-cart-open]")) open();
    else if (t.matches("[data-os-cart-close]")) close();
    else if (t.matches("[data-os-checkout]")) checkout(t);
    else if (t.matches("[data-os-menu-toggle]")) {
      const menu = $("[data-os-menu]");
      menu.hidden = !menu.hidden;
      t.setAttribute("aria-expanded", String(!menu.hidden));
    } else {
      // Plain links can add to cart: /cart/add/<product id> (a product without variants).
      e.preventDefault();
      const id = decodeURIComponent(t.getAttribute("href").split("/cart/add/")[1] || "");
      fetch(api(`/api/products/${encodeURIComponent(id.split("@")[0])}`))
        .then((r) => r.json())
        .then((p) => p.id && add({ id, name: p.name, label: "", unitAmount: p.unitAmount, image: p.image, url: p.url && local(p.url) }))
        .catch(() => {});
    }
  });
  document.addEventListener("keydown", (e) => e.key === "Escape" && drawer && !drawer.hidden && close());
  addEventListener("storage", (e) => e.key === KEY && ((lines = load()), render()));
  render();

  // ---------- Product page ----------
  const form = $("[data-os-product]");
  const product = readJson("os-product");
  if (form && product) {
    const button = $("[data-os-add]", form);
    const stockNote = $("[data-os-stock]");
    const price = $("[data-os-price]");
    const choice = () => Object.fromEntries(product.options.map((name) => [name, form.elements[name]?.value]));
    const variantFor = (c) => product.variants.find((v) => product.options.every((n) => v.options[n] === c[n]));
    const inStock = (v) => !product.trackInventory || (v ? v.stock : product.stock) > 0;

    const update = () => {
      const v = product.variants.length ? variantFor(choice()) : null;
      // Grey out values with no variant or none left, given the other choices.
      for (const name of product.options) {
        for (const input of $$(`input[name="${CSS.escape(name)}"]`, form)) {
          const candidate = variantFor({ ...choice(), [name]: input.value });
          input.disabled = !candidate || !inStock(candidate);
        }
      }
      if (product.variants.length && v) {
        price.textContent = v.price;
        if (v.image) setMain(v.image);
      }
      const ok = product.variants.length ? Boolean(v) && inStock(v) : inStock(null);
      button.disabled = !ok;
      button.textContent = ok ? t("Add to cart") : product.variants.length && !v ? t("Unavailable") : t("Sold out");
      const left = product.trackInventory ? (v ? v.stock : product.stock) : null;
      stockNote.hidden = !(left > 0 && left <= 5);
      if (left > 0) stockNote.textContent = t("Only {n} left", { n: left });
    };
    // If the first choice isn't available, move to one that is.
    if (product.variants.length && !inStock(variantFor(choice()))) {
      const first = product.variants.find(inStock);
      if (first) for (const n of product.options) $$(`input[name="${CSS.escape(n)}"]`, form).forEach((i) => (i.checked = i.value === first.options[n]));
    }
    form.addEventListener("change", update);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = product.variants.length ? variantFor(choice()) : null;
      if (product.variants.length && !v) return;
      add({
        id: v ? `${product.id}@${v.priceId}` : product.id,
        name: product.name,
        label: v ? v.label : "",
        unitAmount: v ? v.unitAmount : product.unitAmount,
        image: (v && v.image) || product.image,
        url: location.pathname,
      });
    });
    // Live stock: the page is static, so ask the site for current numbers.
    if (product.trackInventory)
      fetch(api(`/api/stock/${product.id}`))
        .then((r) => (r.ok ? r.json() : null))
        .then((s) => {
          if (!s) return;
          product.stock = s.stock;
          for (const v of product.variants) if (v.priceId in s.variants) v.stock = s.variants[v.priceId];
          update();
        })
        .catch(() => {});
    update();
  }

  // ---------- Gallery ----------
  function setMain(src) {
    const main = $("[data-os-gallery-main]");
    if (!main) return;
    main.src = src;
    $$("[data-os-gallery-thumb]").forEach((t) => t.classList.toggle("ring-2", t.dataset.osGalleryThumb === src));
    $$("[data-os-gallery-thumb]").forEach((t) => t.classList.toggle("ring-fg", t.dataset.osGalleryThumb === src));
  }
  $$("[data-os-gallery-thumb]").forEach((t) => t.addEventListener("click", () => setMain(t.dataset.osGalleryThumb)));

  // ---------- Orders ----------
  // Fills a receipt box (thank-you and "find your order" pages) from /api/order or /api/orders/lookup.
  const STATUS_LABELS = { confirmed: t("Confirmed"), shipped: t("Shipped"), refunded: t("Refunded") };
  const day = (iso) => new Date(iso).toLocaleDateString(locale, { month: "long", day: "numeric", year: "numeric" });
  function fillReceipt(box, o, emailNote) {
    $("[data-os-order-number]", box).textContent = `#${o.number}`;
    $("[data-os-order-email]", box).textContent = emailNote;
    const status = $("[data-os-order-status]", box);
    if (status) {
      $("[data-os-order-badge]", status).textContent = STATUS_LABELS[o.status] || STATUS_LABELS.confirmed;
      $("[data-os-order-detail]", status).textContent =
        o.status === "shipped"
          ? t("On its way since {date}.", { date: day(o.shippedAt) })
          : o.status === "refunded"
            ? t("This order was refunded.")
            : [t("Placed {date}.", { date: day(o.date) }), o.subscription ? t("Your subscription is active.") : t("We're getting it ready."), o.partlyRefunded ? t("Part of it was refunded.") : ""].filter(Boolean).join(" ");
      const track = $("[data-os-order-track]", status);
      track.hidden = !o.trackingUrl;
      if (o.trackingUrl) track.href = o.trackingUrl;
    }
    $("[data-os-order-items]", box).replaceChildren(
      ...o.items.map((it) => {
        const li = document.createElement("li");
        li.className = "flex items-center gap-4 py-4";
        li.innerHTML = `<div class="size-16 shrink-0 overflow-hidden rounded-card bg-muted"></div><div class="flex-1 text-sm"><p class="font-medium"></p><p class="mt-1 text-muted-fg"></p></div><p class="text-sm font-medium tabular-nums"></p>`;
        if (it.image) {
          const img = document.createElement("img");
          img.src = it.image;
          img.alt = "";
          img.className = "size-full object-cover";
          li.firstElementChild.append(img);
        }
        const [name, qty] = li.querySelectorAll(".flex-1 p");
        name.textContent = it.name;
        qty.textContent = t("Qty {n}", { n: it.quantity });
        li.lastElementChild.textContent = money(it.amount, o.currency);
        return li;
      }),
    );
    const rows = [[t("Subtotal"), o.subtotal]];
    if (o.discount) rows.push([t("Discount"), -o.discount]);
    if (o.shipping) rows.push([t("Shipping"), o.shipping]);
    if (o.tax) rows.push([t("Tax"), o.tax]);
    rows.push([o.subscription ? t("Total today") : t("Total"), o.total]);
    $("[data-os-order-totals]", box).replaceChildren(
      ...rows.map(([label, amount], i) => {
        const row = document.createElement("div");
        row.className = `flex justify-between ${i === rows.length - 1 ? "pt-2 text-base font-semibold" : "text-muted-fg"}`;
        const dt = document.createElement("dt");
        const dd = document.createElement("dd");
        dt.textContent = label;
        dd.textContent = money(amount, o.currency);
        dd.className = "tabular-nums";
        row.append(dt, dd);
        return row;
      }),
    );
    box.hidden = false;
  }

  // Checkouts that end on the provider's own page (Shopify's) leave a pending token: once its order
  // exists, the cart was bought, so empty it. Checked at most once a minute, for a week.
  const PENDING = "os-pending-checkout";
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING) || "null");
    if (pending && (Date.now() - pending.at > 7 * 86_400_000 || !/^[A-Za-z0-9_-]{10,120}$/.test(pending.token))) localStorage.removeItem(PENDING);
    else if (pending && Date.now() - (pending.checked || 0) > 60_000) {
      localStorage.setItem(PENDING, JSON.stringify({ ...pending, checked: Date.now() }));
      fetch(api(`/api/order/${pending.token}`)).then((r) => {
        if (!r.ok) return;
        localStorage.removeItem(PENDING);
        lines = [];
        save();
      }, () => {});
    }
  } catch {}

  // Checkout sends shoppers to the thank-you page with ?session_id=… (Stripe's session, Square's order; Square may add its own
  // orderId and other parameters): the order is paid, so empty the cart and show the receipt.
  const thanks = $("[data-os-thank-you]");
  const params = new URLSearchParams(location.search);
  const sessionId = (params.get("session_id") || params.get("orderId") || "").split(/[^A-Za-z0-9_]/)[0];
  // ("preview" is Open Sell's sample order; the live site has none.)
  if (thanks && sessionId && (/^[A-Za-z0-9_]{10,120}$/.test(sessionId) || (base && sessionId === "preview"))) {
    if (sessionId !== "preview") {
      lines = [];
      save();
    }
    fetch(api(`/api/order/${sessionId}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((o) => {
        if (!o) return;
        fillReceipt($("[data-os-order]"), o, o.email ? t("Receipt sent to {email}", { email: o.email }) : "");
        if (o.firstName) {
          const g = $("[data-os-order-greeting]");
          g.textContent = t("Thanks, {name}!", { name: o.firstName });
          g.hidden = false;
        }
      })
      .catch(() => {});
  }

  // "Find your order": email + order number.
  const lookup = $("[data-os-lookup-form]");
  if (lookup) {
    const error = $("[data-os-lookup-error]");
    const box = $("[data-os-order]");
    lookup.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submit = lookup.querySelector("[type=submit]");
      const data = new FormData(lookup);
      error.hidden = true;
      box.hidden = true;
      submit.disabled = true;
      try {
        const res = await fetch(api("/api/orders/lookup"), {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ email: data.get("email"), number: data.get("number"), "cf-turnstile-response": data.get("cf-turnstile-response") || undefined }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || t("Something went wrong. Please try again."));
        fillReceipt(box, body, body.email || "");
        box.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      } finally {
        submit.disabled = false;
        window.turnstile?.reset?.();
      }
    });
  }

  // ---------- Search ----------
  // /search.json lists products and pages; every word typed must appear (title matches rank first).
  // ---------- Wishlist ----------
  // Kept in the shopper's browser (there are no shopper accounts), as product paths.
  const WISH_KEY = "os-wishlist";
  const wishes = () => {
    try {
      return JSON.parse(localStorage.getItem(WISH_KEY) || "[]");
    } catch {
      return [];
    }
  };
  const showWishes = () => {
    const list = wishes();
    $$("[data-os-wish-count]").forEach((el) => {
      el.textContent = String(list.length);
      el.hidden = list.length === 0;
    });
    $$("[data-os-wish]").forEach((b) => {
      const on = list.includes(b.dataset.osWish);
      b.setAttribute("aria-pressed", String(on));
      const label = $("[data-os-wish-label]", b);
      if (label) label.textContent = on ? label.dataset.remove : label.dataset.add;
    });
  };
  $$("[data-os-wish]").forEach((b) =>
    b.addEventListener("click", () => {
      const list = wishes();
      const path = b.dataset.osWish;
      const next = list.includes(path) ? list.filter((p) => p !== path) : [...list, path];
      try {
        localStorage.setItem(WISH_KEY, JSON.stringify(next));
      } catch {}
      if (!list.includes(path)) track({ type: "wishlist", product: readJson("os-product")?.id });
      showWishes();
    }),
  );
  showWishes();
  // The slide-out panel, animated like the cart.
  const wishPanel = $("[data-os-wishlist]");
  if (wishPanel) {
    const lines = $("[data-os-wish-lines]", wishPanel);
    const empty = $("[data-os-wish-empty]", wishPanel);
    let index = null;
    let closing = null;
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    const draw = () => {
      const saved = wishes();
      const items = (index || []).filter((e) => e.kind === "product" && saved.includes(e.url));
      empty.hidden = items.length > 0;
      lines.hidden = items.length === 0;
      lines.replaceChildren(
        ...items.map((e) => {
          const li = el("li", "flex gap-4 py-5");
          const link = el("a", "size-20 shrink-0 overflow-hidden rounded-card bg-muted");
          link.href = local(e.url);
          if (e.image) {
            const img = el("img", "size-full object-cover");
            img.src = local(e.image);
            img.alt = "";
            img.loading = "lazy";
            link.append(img);
          }
          const info = el("div", "flex min-w-0 flex-1 flex-col");
          const name = el("a", "font-medium text-fg hover:underline", e.title);
          name.href = local(e.url);
          const price = el("p", "mt-1 text-sm text-muted-fg", e.available === false ? t("Sold out") : e.price || "");
          const actions = el("div", "mt-auto flex gap-4 pt-2 text-sm");
          const view = el("a", "font-medium text-fg underline underline-offset-4", t("View"));
          view.href = local(e.url);
          const remove = el("button", "text-muted-fg underline underline-offset-4 hover:text-fg", t("Remove"));
          remove.type = "button";
          remove.addEventListener("click", () => {
            try {
              localStorage.setItem(WISH_KEY, JSON.stringify(wishes().filter((p) => p !== e.url)));
            } catch {}
            showWishes();
            draw();
          });
          actions.append(view, remove);
          info.append(name, price, actions);
          li.append(link, info);
          return li;
        }),
      );
    };
    const openWishes = () => {
      clearTimeout(closing);
      wishPanel.hidden = false;
      document.documentElement.style.overflow = "hidden";
      requestAnimationFrame(() => requestAnimationFrame(() => wishPanel.setAttribute("data-open", "")));
      $("[data-os-wish-close].-m-2", wishPanel)?.focus();
      draw();
      if (!index)
        fetch(api(prefix + "/search.json"))
          .then((r) => r.json())
          .then((i) => ((index = i), draw()))
          .catch(() => {});
    };
    const closeWishes = () => {
      if (wishPanel.hidden) return;
      wishPanel.removeAttribute("data-open");
      document.documentElement.style.overflow = "";
      clearTimeout(closing);
      closing = setTimeout(() => (wishPanel.hidden = true), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300);
    };
    $$("[data-os-wish-open]").forEach((b) => b.addEventListener("click", openWishes));
    $$("[data-os-wish-close]", wishPanel).forEach((b) => b.addEventListener("click", closeWishes));
    document.addEventListener("keydown", (e) => e.key === "Escape" && closeWishes());
  }

  const searchRoot = $("[data-os-search]");
  if (searchRoot) {
    const input = $("[data-os-search-input]", searchRoot);
    const status = $("[data-os-search-status]", searchRoot);
    const productGrid = $("[data-os-search-products]", searchRoot);
    const pageBox = $("[data-os-search-pages]", searchRoot);
    const pageList = $("[data-os-search-page-list]", searchRoot);
    const fold = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    let index = null;
    const run = () => {
      const q = input.value.trim();
      const url = new URL(location.href);
      if (q) url.searchParams.set("q", q);
      else url.searchParams.delete("q");
      history.replaceState(null, "", url);
      productGrid.replaceChildren();
      pageList.replaceChildren();
      productGrid.hidden = pageBox.hidden = true;
      if (!q) return (status.textContent = "");
      if (!index) return (status.textContent = t("Searching…"));
      const terms = fold(q).split(/\s+/).filter(Boolean);
      const hits = index
        .map((e) => {
          const title = fold(e.title);
          const all = title + " " + fold(e.text);
          if (!terms.every((t) => all.includes(t))) return null;
          const score = terms.reduce((n, t) => n + (title.includes(t) ? 3 : 1), 0) + (title.startsWith(terms[0]) ? 2 : 0) + (e.kind === "product" ? 1 : 0);
          return { e, score };
        })
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .map((h) => h.e);
      status.textContent = hits.length ? (hits.length === 1 ? t("1 result for “{q}”", { q }) : t("{n} results for “{q}”", { n: hits.length, q })) : t("Nothing found for “{q}”. Try another word, or browse the shop.", { q });
      for (const e of hits.filter((h) => h.kind === "product")) {
        const a = el("a", "group block");
        a.href = local(e.url);
        const frame = el("div", "relative aspect-square overflow-hidden rounded-card bg-muted");
        if (e.image) {
          const img = el("img", "size-full object-cover transition duration-300 group-hover:scale-[1.03]");
          img.src = local(e.image);
          img.alt = e.title;
          img.loading = "lazy";
          frame.append(img);
        }
        if (e.available === false) frame.append(el("span", "absolute top-3 left-3 rounded-button bg-bg/90 px-2.5 py-1 text-xs font-medium text-fg", t("Sold out")));
        const row = el("div", "mt-4 flex items-start justify-between gap-3 text-sm");
        row.append(el("h3", "font-sans font-medium tracking-normal normal-case text-fg", e.title), el("p", "shrink-0 font-medium text-fg", e.price || ""));
        a.append(frame, row);
        productGrid.append(a);
      }
      for (const e of hits.filter((h) => h.kind === "page")) {
        const li = el("li");
        const a = el("a", "block py-4 hover:text-accent");
        a.href = local(e.url);
        a.append(el("span", "block font-medium text-fg", e.title));
        if (e.text) a.append(el("span", "mt-1 block truncate text-sm text-muted-fg", e.text.slice(0, 160)));
        li.append(a);
        pageList.append(li);
      }
      productGrid.hidden = !productGrid.children.length;
      pageBox.hidden = !pageList.children.length;
    };
    input.value = new URLSearchParams(location.search).get("q") || "";
    let timer = null;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(run, 120);
    });
    input.form?.addEventListener("submit", (e) => {
      e.preventDefault();
      run();
    });
    run();
    fetch(api(prefix + "/search.json"))
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        index = Array.isArray(data) ? data : [];
        run();
      })
      .catch(() => (status.textContent = t("Search isn't available right now. Try browsing the shop.")));
  }

  // ---------- Shopping assistant ----------
  // A chat panel; replies stream from /api/assistant as NDJSON (see assistant.ts). The history
  // lives in sessionStorage and is sent with each message, so the server keeps nothing.
  const chat = $("[data-os-chat]");
  if (chat && config.assistant) {
    const CHAT_KEY = "os-chat";
    const launcher = $("[data-os-chat-open]");
    const log = $("[data-os-chat-log]", chat);
    const form = $("[data-os-chat-form]", chat);
    const input = $("[data-os-chat-input]", chat);
    const sendButton = $("[data-os-chat-send]", chat);
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    let history = [];
    try {
      history = JSON.parse(sessionStorage.getItem(CHAT_KEY) || "[]");
    } catch {}
    const remember = () => {
      try {
        sessionStorage.setItem(CHAT_KEY, JSON.stringify(history.slice(-30)));
      } catch {}
    };
    // **bold** and [links](/path) to the store's own pages; everything else is plain text.
    const rich = (node, text) => {
      node.replaceChildren();
      for (const part of text.split(/(\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))/)) {
        const bold = /^\*\*(.+)\*\*$/.exec(part);
        const link = /^\[(.+)\]\((.+)\)$/.exec(part);
        if (bold) node.append(el("strong", "font-semibold", bold[1]));
        else if (link) {
          let href = null;
          try {
            const u = new URL(link[2], location.href);
            if (u.origin === location.origin) href = link[2].startsWith("/") ? local(link[2]) : u.href;
          } catch {}
          if (href) {
            const a = el("a", "font-medium underline underline-offset-2", link[1]);
            a.href = href;
            node.append(a);
          } else node.append(link[1]);
        } else if (part) node.append(part);
      }
    };
    const cards = (items) => {
      const box = el("div", "mt-3 grid gap-2");
      for (const p of items) {
        const a = el("a", "flex items-center gap-3 rounded-card border border-border p-2 pr-3 transition hover:border-fg");
        a.href = local(p.url);
        const frame = el("div", "size-14 shrink-0 overflow-hidden rounded-card bg-muted");
        if (p.image) {
          const img = el("img", "size-full object-cover");
          img.src = local(p.image);
          img.alt = "";
          img.loading = "lazy";
          frame.append(img);
        }
        const text = el("div", "min-w-0 flex-1");
        text.append(el("p", "truncate text-sm font-medium text-fg", p.name), el("p", "text-sm text-muted-fg", p.available ? p.price : `${p.price} · ${t("Sold out")}`));
        a.append(frame, text);
        box.append(a);
      }
      return box;
    };
    const bubble = (m) => {
      if (m.role === "user") {
        const row = el("div", "flex justify-end");
        row.append(el("p", "max-w-[85%] whitespace-pre-wrap rounded-card bg-primary px-4 py-2.5 text-sm text-primary-fg", m.content));
        return row;
      }
      const row = el("div", "max-w-[92%]");
      const text = el("div", "whitespace-pre-wrap text-sm leading-relaxed text-fg");
      rich(text, m.content);
      row.append(text);
      if (m.products?.length) row.append(cards(m.products));
      return row;
    };
    const draw = () => {
      log.replaceChildren(bubble({ role: "assistant", content: config.assistant.greeting }), ...history.map(bubble));
      log.scrollTop = log.scrollHeight;
    };
    const show = (on) => {
      chat.hidden = !on;
      launcher?.toggleAttribute("data-open", on);
      if (on) {
        draw();
        input.focus();
      } else launcher?.focus();
    };
    let busy = false;
    async function ask(question) {
      busy = true;
      sendButton.disabled = true;
      history.push({ role: "user", content: question });
      const reply = { role: "assistant", content: "", products: [] };
      log.append(bubble(history[history.length - 1]));
      const row = el("div", "max-w-[92%]");
      const text = el("div", "whitespace-pre-wrap text-sm leading-relaxed text-fg");
      const status = el("p", "animate-pulse text-xs text-muted-fg", t("Thinking…"));
      row.append(text, status);
      log.append(row);
      log.scrollTop = log.scrollHeight;
      try {
        const res = await fetch(api("/api/assistant"), {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })), lang: config.lang }),
        });
        if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || t("The assistant isn't available right now."));
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let nl;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl);
            buffer = buffer.slice(nl + 1);
            if (!line.trim()) continue;
            const ev = JSON.parse(line);
            if (ev.type === "text") {
              reply.content += ev.delta;
              rich(text, reply.content.trim());
              status.hidden = true;
            } else if (ev.type === "status") {
              status.textContent = ev.text;
              status.hidden = false;
            } else if (ev.type === "products") {
              reply.products.push(...ev.items);
              row.insertBefore(cards(ev.items), status);
            } else if (ev.type === "cart") {
              add({ ...ev.item, url: ev.item.url && local(ev.item.url) }, ev.quantity, { openCart: false });
            } else if (ev.type === "error") throw new Error(ev.message);
            log.scrollTop = log.scrollHeight;
          }
        }
        if (!reply.content.trim() && !reply.products.length) throw new Error(t("Sorry, I didn't catch that. Could you ask again?"));
        reply.content = reply.content.trim();
        history.push(reply);
      } catch (err) {
        history.pop(); // the question goes back in the box to try again
        input.value = question;
        row.replaceChildren(el("p", "text-sm text-red-600", err.message || t("Something went wrong.")));
      } finally {
        status.remove();
        remember();
        busy = false;
        sendButton.disabled = false;
      }
    }
    launcher?.addEventListener("click", () => show(true));
    $("[data-os-chat-close]", chat).addEventListener("click", () => show(false));
    $("[data-os-chat-reset]", chat).addEventListener("click", () => {
      if (busy) return;
      history = [];
      remember();
      draw();
      input.focus();
    });
    chat.addEventListener("keydown", (e) => e.key === "Escape" && show(false));
    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(input.scrollHeight, 128)}px`;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q || busy) return;
      input.value = "";
      input.style.height = "auto";
      ask(q.slice(0, 1500));
    });
  }

  // ---------- Forms ----------
  for (const f of $$("form[data-os-form]")) {
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const message = $("[data-os-form-message]", f);
      const submit = $("button[type=submit]", f);
      submit.disabled = true;
      const values = {};
      for (const el of f.elements) {
        if (!el.name || (el.type === "radio" && !el.checked)) continue;
        values[el.name] = el.type === "checkbox" ? el.checked : el.value;
      }
      try {
        const res = await fetch(f.getAttribute("action"), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(values) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || t("Something went wrong. Please try again."));
        message.textContent = $("template[data-success]", f).innerHTML;
        message.className = "text-center text-sm font-medium";
        f.reset();
      } catch (err) {
        message.textContent = err.message;
        message.className = "text-center text-sm text-red-600";
      }
      // A Turnstile token works once: get a fresh one for the next submission.
      const check = $(".cf-turnstile", f);
      if (check && window.turnstile) window.turnstile.reset(check);
      message.hidden = false;
      submit.disabled = false;
    });
  }
})();
