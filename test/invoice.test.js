var assert = require('node:assert/strict');
var test = require('node:test');
var invoice = require('../lib/invoice');
var pricing = require('../lib/pricing');
var reports = require('../lib/reports');

test('order #1002 invoice matches the billed total and GST', function () {
  var order = {
    id: 1002,
    coupon: 'SAVE10',
    subtotal: 1020,
    discount: 102,
    tax: 45.90,
    total: 963.90,
    items: [
      { name: 'Rice', hsn: '1006', price: 640, qty: 1 },
      { name: 'Sunflower oil', hsn: '1512', price: 190, qty: 2 }
    ]
  };
  var figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual(
    { total: figures.total, tax: figures.tax, discount: figures.discount },
    { total: order.total, tax: order.tax, discount: order.discount }
  );
  assert.deepEqual(figures.rows.map(function (row) {
    return [row.gstPercent, row.lineTax];
  }), [[5, 28.80], [5, 17.10]]);
});

function mixedSlabOrder() {
  // Match the saved order lines, which carry HSN codes without gstRate.
  var items = [
    { id: 1, name: 'Rice', hsn: '1006', price: 500, qty: 2 },
    { id: 2, name: 'Ghee', hsn: '0405', price: 1000, qty: 1 }
  ];
  var coupon = 'SAVE10';
  var billed = pricing.computeTotals(items, coupon);

  return {
    id: 1,
    items: items,
    coupon: coupon,
    subtotal: billed.subtotal,
    discount: billed.discount,
    tax: billed.tax,
    total: billed.total
  };
}

test('invoice matches billed totals for mixed HSN slabs and a capped coupon', function () {
  var order = mixedSlabOrder();
  var billed = pricing.computeTotals(order.items, order.coupon);
  var printed = invoice.computeInvoiceFigures(order);

  assert.equal(billed.subtotal, 2000);
  assert.equal(billed.discount, 150);
  assert.equal(billed.tax, 157.25);
  assert.equal(billed.cgst, 78.63);
  assert.equal(billed.sgst, 78.62);
  assert.equal(billed.total, 2007.25);
  assert.deepEqual(billed.lines.map(function (line) {
    return [line.gstPercent, line.taxable, line.tax];
  }), [[5, 925, 46.25], [12, 925, 111]]);

  assert.equal(printed.subtotal, 2000);
  assert.equal(printed.discount, 150);
  assert.equal(printed.tax, 157.25);
  assert.equal(printed.cgst, 78.63);
  assert.equal(printed.sgst, 78.62);
  assert.equal(printed.total, 2007.25);
  assert.deepEqual(printed.rows.map(function (row) {
    return [row.gstPercent, row.lineTax];
  }), [[5, 46.25], [12, 111]]);
});

test('invoice uses checkout rules for percentage, decimal, and zero GST rates', function () {
  var items = [
    { price: 100, qty: 1, gstRate: 5 },
    { price: 100, qty: 1, gstRate: 0.05 },
    { price: 100, qty: 1, gstRate: 0 }
  ];
  var billed = pricing.computeTotals(items, '');
  var printed = invoice.computeInvoiceFigures({ items: items });

  assert.deepEqual(billed.lines.map(function (line) { return line.tax; }), [5, 5, 0]);
  assert.deepEqual(printed.rows.map(function (row) { return row.lineTax; }), [5, 5, 0]);
  assert.equal(printed.tax, 10);
});

test('invoice adds rounded line GST using checkout rounding', function () {
  var items = [{ price: 0.03, qty: 1 }, { price: 0.03, qty: 1 }];
  var billed = pricing.computeTotals(items, '');
  var printed = invoice.computeInvoiceFigures({ items: items });

  assert.deepEqual(printed.rows.map(function (row) { return row.lineTax; }), [0.01, 0.01]);
  assert.equal(printed.tax, 0.02);
  assert.equal(printed.total, 0.08);
  assert.equal(billed.tax, 0.02);
  assert.equal(billed.total, 0.08);
});

test('invoice HTML shows the billed total and separate CGST and SGST without a mismatch warning', function () {
  var html = invoice.render(mixedSlabOrder());

  assert.match(html, /CGST<\/td><td class="r">₹78\.63/);
  assert.match(html, /SGST<\/td><td class="r">₹78\.62/);
  assert.match(html, /CGST \+ SGST \(Total GST\)<\/td><td class="r">₹157\.25/);
  assert.match(html, /Invoice Total<\/td><td class="r">₹2007\.25/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});

test('invoice HTML still warns when stored totals differ from checkout calculations', function () {
  var order = mixedSlabOrder();
  order.total = 2000;

  assert.match(invoice.render(order), /differs from Order Ledger recorded total \(₹2000\.00\) by \+₹7\.25/);
});

test('reconciliation flags total and tax-only mismatches and skips cancelled orders', function () {
  var items = [{ price: 100, qty: 1, hsn: '1006' }];
  var orders = [
    mixedSlabOrder(),
    { id: 2, items: items, subtotal: 100, discount: 0, tax: 18, total: 105 },
    { id: 3, items: items, subtotal: 100, discount: 0, tax: 5, total: 118 },
    { id: 4, items: items, subtotal: 100, discount: 0, tax: 5, total: 105 },
    { id: 5, status: 'cancelled' }
  ];
  var result = reports.getGstReconciliation({ orders: orders });

  assert.equal(result.totalChecked, 4);
  assert.equal(result.mismatchCount, 2);
  assert.equal(result.totalDelta, 13);
  assert.deepEqual(result.rows.map(function (row) {
    return [row.orderId, row.ledgerTax, row.invoiceTax, row.delta, row.matched];
  }), [[1, 157.25, 157.25, 0, true], [2, 18, 5, 0, false], [3, 5, 5, -13, false], [4, 5, 5, 0, true]]);
});
