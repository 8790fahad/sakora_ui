import toast from "react-hot-toast";

export async function invoicePaymentQr(payment) {
  const url = payment?.checkoutUrl;
  if (payment?.mock || !url || !/^https:\/\/(?:[\w-]+\.)*squadco\.com\//i.test(url)) {
    throw new Error("Squad did not return a valid payment link. Try Pay invoice instead.");
  }
  const { default: QRCode } = await import("qrcode");
  const image = await QRCode.toDataURL(url, {
    width: 512,
    margin: 4,
    errorCorrectionLevel: "M",
  });
  return { url, image, reference: payment.reference };
}

const brand = "#0f766e";
const dark = "#0b4f4a";
const soft = "#e6f4f2";
const ink = "#111827";
const muted = "#6b7280";
const line = "#e5e7eb";
const white = "#ffffff";

async function buildBillingPdf(invoice, qr, isReceipt) {
  const { jsPDF } = await import("jspdf");
  // Use the A4 template's CSS pixels for geometry, keeping text selectable in the PDF.
  const doc = new jsPDF({ format: "a4", unit: "px", hotfixes: ["px_scaling"] });
  const width = doc.internal.pageSize.getWidth();
  const left = 52;
  const right = width - left;
  const paid = isReceipt || invoice.status === "paid";
  const title = isReceipt ? "Receipt" : "Invoice";
  const issued = new Date(isReceipt ? invoice.paidAt : invoice.createdAt);
  const money = (amount) => `${invoice.currency} ${Math.abs(amount).toLocaleString("en-NG")}`;
  const font = (size, bold = false, family = "helvetica") =>
    doc.setFont(family, bold ? "bold" : "normal").setFontSize(size * 0.75);
  const text = (value, x, y, size, color = ink, bold = false, align = "left", spacing = 0) => {
    const offset = align === "right" ? (value.length - 1) * spacing : 0;
    font(size, bold).setTextColor(color).text(value, x - offset, y, { align, charSpace: spacing });
  };
  const label = (value, x, y, align) => text(value, x, y, 11, muted, true, align, 1.2);
  const box = (x, y, w, h, radius, color) =>
    doc.setFillColor(color).roundedRect(x, y, w, h, radius, radius, "F");
  const rule = (y, color = line, thickness = 1) =>
    doc.setDrawColor(color).setLineWidth(thickness).line(left, y, right, y);

  doc.setProperties({ title: `Sakora ${title} ${invoice.number}` });
  doc.advancedAPI((pdf) => {
    const gradient = new pdf.ShadingPattern("axial", [0, 0, width, 0], [
      { offset: 0, color: [11, 79, 74] },
      { offset: 1, color: [15, 118, 110] },
    ]);
    pdf.addShadingPattern("topbar", gradient);
    pdf.rect(0, 0, width, 10).fill({ key: "topbar", matrix: new pdf.Matrix() });
  });
  box(left, 54, 44, 44, 12, brand);
  text("S", left + 22, 84, 22, white, true, "center");
  text("Sakora", left + 56, 85, 26, dark, true);
  text(title.toUpperCase(), right, 87, 30, ink, false, "right", 3);
  const badgeWidth = paid ? 66 : 88;
  box(right - badgeWidth, 107, badgeWidth, 26, 13, paid ? soft : "#fef3c7");
  text(paid ? "PAID" : "UNPAID", right - badgeWidth + 14, 124, 12,
    paid ? dark : "#92400e", true, "left", 1.5);

  const name = font(15, true).splitTextToSize(invoice.billedTo || "—", 222);
  const metaHeight = 87 + (name.length - 1) * 21;
  box(left, 173, right - left, metaHeight, 12, soft);
  label(isReceipt ? "RECEIVED FROM" : "BILLED TO", 76, 208);
  label(`${title.toUpperCase()} NUMBER`, 323, 208);
  label(isReceipt ? "DATE PAID" : "DATE ISSUED", 533, 208);
  name.forEach((part, index) => text(part, 76, 234 + index * 21, 15, ink, true));
  font(14, true, "courier").setTextColor(ink).text(invoice.number, 323, 234);
  text(issued.toLocaleDateString("en-GB", { dateStyle: "long" }), 533, 234, 15, ink, true);

  const tableTop = 173 + metaHeight + 36;
  const term = `${invoice.months} ${invoice.months === 1 ? "month" : "months"}`;
  label("DESCRIPTION", left + 12, tableTop + 12);
  label("QTY", 450, tableTop + 12, "right");
  label("UNIT PRICE", 589, tableTop + 12, "right");
  label("AMOUNT", right - 12, tableTop + 12, "right");
  rule(tableTop + 27, ink, 2);
  text(`${invoice.planName} plan`, left + 12, tableTop + 62, 14, ink, true);
  text(`Subscription · ${term}`, left + 12, tableTop + 81, 12.5, muted);
  text("1", 450, tableTop + 62, 14, ink, false, "right");
  text(money(invoice.listPrice), 589, tableTop + 62, 14, ink, false, "right");
  text(money(invoice.listPrice), right - 12, tableTop + 62, 14, ink, false, "right");
  rule(tableTop + 104);

  const totalsLeft = right - 320;
  let y = tableTop + 124;
  const totalRow = (title, amount) => {
    const lines = font(14).splitTextToSize(title, 178);
    lines.forEach((part, index) => text(part, totalsLeft + 12, y + 24 + index * 20, 14, muted));
    text(`${amount < 0 ? "-" : ""}${money(amount)}`, right - 12, y + 24, 14, muted, false, "right");
    y += 37 + (lines.length - 1) * 20;
  };
  totalRow("Subtotal", invoice.listPrice);
  if (invoice.listPrice > invoice.termAmount) {
    totalRow("Term discount", invoice.termAmount - invoice.listPrice);
  }
  if (invoice.coupon) {
    totalRow(`Coupon: ${invoice.coupon}`, invoice.amount - invoice.termAmount);
  }
  y += 8;
  box(totalsLeft, y, 320, 65, 10, dark);
  text(paid ? "TOTAL PAID" : "AMOUNT DUE", totalsLeft + 18, y + 37, 12, white, false, "left", 1.2);
  text(money(invoice.amount), right - 18, y + 40, 22, white, true, "right");
  y += 65;

  if (isReceipt) {
    y += 44;
    const reference = font(14, true, "courier").splitTextToSize(invoice.paymentReference, 300);
    const height = 88 + (reference.length - 1) * 20;
    doc.setDrawColor(line).setLineWidth(1).roundedRect(left, y, right - left, height, 12, 12, "S");
    label("PAID VIA", 76, y + 34);
    text(invoice.provider, 76, y + 60, 15, ink, true);
    label("PAYMENT REFERENCE", 220, y + 34);
    font(14, true, "courier").setTextColor(ink).text(reference, 220, y + 60, { lineHeightFactor: 1.4 });
    if (invoice.invoiceNumber) {
      label("INVOICE NUMBER", 545, y + 34);
      font(14, true, "courier").setTextColor(ink).text(invoice.invoiceNumber, 545, y + 60);
    }
    y += height;
  } else if (!paid) {
    y += 44;
    const url = qr?.url || `${window.location.origin}/billing?invoice=${invoice.id}`;
    const x = left + 25 + (qr ? 148 : 0);
    doc.setDrawColor(line).setLineWidth(1).roundedRect(left, y, right - left, 170, 12, 12, "S");
    if (qr) {
      doc.addImage(qr.image, "PNG", left + 25, y + 25, 120, 120);
      doc.link(left + 25, y + 25, 120, 120, { url });
    }
    text(qr ? "Pay with Squad" : "Pay in Sakora", x, y + 38, 16, ink, true);
    const instructions = qr
      ? "Scan the code with your phone camera, or use the button below to pay this invoice."
      : "Sign in to Sakora and select Pay invoice under Billing.";
    const lines = font(14).splitTextToSize(instructions, right - x - 25);
    lines.forEach((part, index) => text(part, x, y + 66 + index * 21, 14, muted));
    const button = qr ? "Pay with Squad" : "Open invoice in Sakora";
    const buttonWidth = font(14, true).getTextWidth(button) + 44;
    box(x, y + 105, buttonWidth, 41, 8, brand);
    text(button, x + 22, y + 131, 14, white, true);
    doc.link(x, y + 105, buttonWidth, 41, { url });
    y += 170;
  }

  rule(y + 48);
  text(`${title} ${invoice.number} · ${isReceipt ? "Paid" : "Issued"} ${issued.toLocaleDateString("en-GB")}`, left, y + 80, 12, muted);
  text("Thank you for your business.", right, y + 80, 12, muted, false, "right");
  return doc;
}

export function buildInvoicePdf(invoice, qr) {
  return buildBillingPdf(invoice, qr, false);
}

export function buildReceiptPdf(receipt) {
  if (!receipt?.paidAt || !receipt.paymentReference || !(receipt.amount > 0)) {
    throw new Error("A confirmed payment is required for a receipt.");
  }
  return buildBillingPdf(receipt, null, true);
}

export async function downloadReceipt(receipt) {
  try {
    const doc = await buildReceiptPdf(receipt);
    doc.save(`${receipt.number}.pdf`);
  } catch {
    toast.error("Could not download the receipt. Try again from Billing.");
  }
}

export async function downloadInvoice(invoice, qr) {
  try {
    const doc = await buildInvoicePdf(invoice, qr);
    doc.save(`${invoice.number}.pdf`);
  } catch {
    toast.error("Could not download the invoice. Please try again.");
  }
}
