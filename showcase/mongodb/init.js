const demo = db.getSiblingDB("storefront");

demo.createCollection("products");
demo.createCollection("customers");
demo.createCollection("orders");

if (demo.products.countDocuments() === 0) {
  demo.products.insertMany([
    {
      sku: "NDB-KEYBOARD-01",
      name: "Compact mechanical keyboard",
      category: "peripherals",
      price: NumberDecimal("129.00"),
      currency: "USD",
      stock: NumberInt(42),
      tags: ["wireless", "mechanical", "desk"],
      active: true,
      updatedAt: ISODate("2026-10-28T14:20:00Z"),
    },
    {
      sku: "NDB-MOUSE-02",
      name: "Precision wireless mouse",
      category: "peripherals",
      price: NumberDecimal("74.50"),
      currency: "USD",
      stock: NumberInt(18),
      tags: ["wireless", "ergonomic"],
      active: true,
      updatedAt: ISODate("2026-10-27T09:15:00Z"),
    },
    {
      sku: "NDB-STAND-03",
      name: "Aluminium laptop stand",
      category: "workspace",
      price: NumberDecimal("58.00"),
      currency: "USD",
      stock: NumberInt(0),
      tags: ["aluminium", "desk"],
      active: false,
      updatedAt: ISODate("2026-10-22T16:05:00Z"),
    },
    {
      sku: "NDB-MONITOR-04",
      name: "Studio monitor 27 inch",
      category: "displays",
      price: NumberDecimal("489.00"),
      currency: "USD",
      stock: NumberInt(7),
      tags: ["4k", "usb-c", "display"],
      active: true,
      updatedAt: ISODate("2026-10-25T11:40:00Z"),
    },
  ]);
}

if (demo.customers.countDocuments() === 0) {
  demo.customers.insertMany([
    {
      customerNo: "CUS-1042",
      name: { first: "Amara", last: "Okafor" },
      email: "amara.okafor@example.test",
      tier: "business",
      region: "eu-west",
      createdAt: ISODate("2025-11-04T08:12:00Z"),
      preferences: { currency: "EUR", marketing: false },
    },
    {
      customerNo: "CUS-1043",
      name: { first: "Daniel", last: "Kim" },
      email: "daniel.kim@example.test",
      tier: "standard",
      region: "us-east",
      createdAt: ISODate("2026-02-18T13:47:00Z"),
      preferences: { currency: "USD", marketing: true },
    },
    {
      customerNo: "CUS-1044",
      name: { first: "Sofia", last: "Marin" },
      email: "sofia.marin@example.test",
      tier: "business",
      region: "eu-central",
      createdAt: ISODate("2026-06-09T10:02:00Z"),
      preferences: { currency: "EUR", marketing: true },
    },
  ]);
}

if (demo.orders.countDocuments() === 0) {
  demo.orders.insertMany([
    {
      orderNo: "ORD-90018",
      customerNo: "CUS-1042",
      status: "processing",
      items: [{ sku: "NDB-KEYBOARD-01", quantity: 1, unitPrice: NumberDecimal("129.00") }],
      total: NumberDecimal("129.00"),
      currency: "USD",
      placedAt: ISODate("2026-10-30T09:22:10Z"),
      shippedAt: null,
    },
    {
      orderNo: "ORD-90017",
      customerNo: "CUS-1043",
      status: "shipped",
      items: [
        { sku: "NDB-MOUSE-02", quantity: 1, unitPrice: NumberDecimal("74.50") },
        { sku: "NDB-STAND-03", quantity: 1, unitPrice: NumberDecimal("58.00") },
      ],
      total: NumberDecimal("132.50"),
      currency: "USD",
      placedAt: ISODate("2026-10-28T15:03:00Z"),
      shippedAt: ISODate("2026-10-29T08:40:00Z"),
    },
    {
      orderNo: "ORD-90016",
      customerNo: "CUS-1044",
      status: "delivered",
      items: [{ sku: "NDB-MONITOR-04", quantity: 1, unitPrice: NumberDecimal("489.00") }],
      total: NumberDecimal("489.00"),
      currency: "USD",
      placedAt: ISODate("2026-10-25T12:16:00Z"),
      shippedAt: ISODate("2026-10-26T07:30:00Z"),
    },
  ]);
}
