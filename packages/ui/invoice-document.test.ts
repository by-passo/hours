import { renderToString } from "@qwik.dev/core/server";
import { afterAll, expect, test, vi } from "vite-plus/test";
import { InvoiceDocument, type InvoiceDocumentModel } from "./invoice-document.tsx";

// Match the app's runtime QRLs. Static markup tests need no client bundle.
vi.hoisted(() => {
  vi.stubGlobal("qRuntimeQrl", true);
  vi.stubGlobal("__QWIK_MANIFEST__", { mapping: {} });
});
afterAll(() => vi.unstubAllGlobals());

const invoice: InvoiceDocumentModel = {
  draft: false,
  issuer: "Synthetic Studio",
  issuerDetails: "Main office\nSuite 2",
  recipient: "Test Client",
  address: "Test Avenue\nUnit 3",
  number: "TEST-2031-01-001",
  issued: "2031-01-01",
  due: "2031-01-31",
  servicePeriod: "December 2030",
  currency: "USD",
  lines: [
    { description: "Review", seconds: 4501, price: 7200, amount: 9002 },
    { description: "Design <draft>", seconds: 1800, price: 7200, amount: 3600 }
  ],
  total: 12602,
  note: "Public note",
  instructions: "Use the printed reference.\nSecond line."
};

async function preview(model: InvoiceDocumentModel) {
  const { html } = await renderToString(InvoiceDocument({ invoice: model }, null, 0), {
    containerTagName: "div",
    snapshot: false,
    preloader: false,
    qwikLoader: "never"
  });
  return html;
}

test("issued preview keeps public lines, original total and instructions after settlement", async () => {
  const settled = { ...invoice, id: "internal-id", balance: 0, receipts: [{ reference: "private-reference" }] };
  const html = await preview(settled);
  expect(html).toContain("Print / Save as PDF");
  expect(html).toContain("TEST-2031-01-001");
  expect(html).toContain("Jan 1, 2031");
  expect(html).toContain("Jan 31, 2031");
  expect(html).toContain("December 2030");
  expect(html).toContain("Main office\nSuite 2");
  expect(html).toContain(invoice.address);
  expect(html).toContain("01:15:01");
  expect(html).toContain("$90.02");
  expect(html).toContain("Design &lt;draft&gt;");
  expect(html).toContain("$36.00");
  expect(html).toContain("USD");
  expect(html).toContain("$126.02");
  expect(html).toContain("Public note");
  expect(html).toContain(invoice.instructions);
  expect(html).not.toMatch(/internal-id|private-reference|\$0\.00/);
});

test("drafts and incomplete issue snapshots do not expose a print action", async () => {
  for (const fields of [{ draft: true }, { number: undefined }, { issued: undefined }]) {
    const html = await preview({ ...invoice, ...fields, note: undefined, servicePeriod: undefined });
    expect(html).toContain("Draft");
    expect(html).not.toContain("TEST-2031-01-001");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Service period");
    expect(html).not.toContain("Note");
  }
});

test("payment descriptions keep the invoice palette and a working link", async () => {
  const html = await preview({
    ...invoice,
    paymentLinks: [
      {
        kind: "payment",
        provider: "Example",
        url: "https://example.test/pay",
        color: "#eb38a6",
        template: "Pay by card at {link}"
      }
    ]
  });
  expect(html).toContain("Pay by card at");
  expect(html).toContain('href="https://example.test/pay"');
  expect(html).not.toContain("--provider-");
});

test("the language and standalone HTTPS links belong to the invoice, not a live client profile", async () => {
  const html = await preview({
    ...invoice,
    instructionLanguage: "pt",
    instructions:
      "Pague via Pix:\nhttps://example.test/one\njavascript:alert(1)\nhttps://example.test/portal#private\n<em>Note</em>"
  });
  expect(html).toContain("Instruções de pagamento");
  expect(html).toContain('href="https://example.test/one"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).not.toMatch(/href="(?:javascript:|https:\/\/example\.test\/portal)/);
  expect(html).toContain("&lt;em&gt;Note&lt;/em&gt;");
});
