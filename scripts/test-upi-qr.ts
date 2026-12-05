import assert from "node:assert/strict";
import { parseUpiQrPayload } from "../lib/upi-qr.ts";

// 1. Google Pay personal QR with aid & dense params
const gpay = parseUpiQrPayload(
  "upi://pay?pa=rahul.sharma@okicici&pn=Rahul%20Sharma&aid=uGICAgID-8f3kQA"
);
assert.equal(gpay.vpa, "rahul.sharma@okicici");
assert.equal(gpay.displayName, "Rahul Sharma");
assert.equal(gpay.amount, undefined);

// 2. PhonePe QR with mode, orgid, sign, am=0.00
const phonepe = parseUpiQrPayload(
  "upi://pay?pa=9876543210@ybl&pn=Priya%20Nair&am=0.00&cu=INR&mode=02&orgid=159002&sign=MEUCIQDxyz=="
);
assert.equal(phonepe.vpa, "9876543210@ybl");
assert.equal(phonepe.displayName, "Priya Nair");
assert.equal(phonepe.amount, undefined);

// 3. Paytm merchant QR with mc, tr, tn, amount
const paytm = parseUpiQrPayload(
  "UPI://PAY?pa=paytmqr281005050101@paytm&pn=Fresh%20Mart&mc=5411&tr=TXN12345&tn=Groceries&am=250.50&cu=inr"
);
assert.equal(paytm.vpa, "paytmqr281005050101@paytm");
assert.equal(paytm.displayName, "Fresh Mart");
assert.equal(paytm.amount, 250.5);
assert.equal(paytm.currency, "INR");
assert.equal(paytm.note, "Groceries");

// 4. SuperMoney & BHIM QR without pn
const supermoney = parseUpiQrPayload("upi://pay?pa=merchant.store@supermoney");
assert.equal(supermoney.vpa, "merchant.store@supermoney");
assert.equal(supermoney.displayName, "merchant.store");

// 5. Reject malformed or non-UPI QR
assert.throws(() => parseUpiQrPayload("https://example.com/pay"));
assert.throws(() => parseUpiQrPayload("upi://pay?pn=NoVpa"));
assert.throws(() => parseUpiQrPayload("upi://pay?pa=invalid_vpa"));

console.log("PASS: Universal UPI QR parser tests passed (GPay, PhonePe, Paytm, SuperMoney, BHIM).");
