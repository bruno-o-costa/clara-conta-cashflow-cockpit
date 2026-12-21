// Sample data for a fictional mid-size company ("Vetor Logística") running
// its operation on a corporate payment account: balance + Pix, payables to
// suppliers, and receivables via Pix cobrança, boleto and card settlements.
// All names and values are invented for the prototype.

(function (global) {
  "use strict";

  var state = {
    company: "Vetor Logística Ltda.",
    balance: 482300,
    pixLimitPerUser: 60000,
    anticipationRate: 0.019, // 1.9% a.m. on card receivables
    overdraftRate: 0.079, // 7.9% a.m. cheque especial
    cdiAnnual: 0.1375,
    policy: { autoApproveUpTo: 5000, managerUpTo: 50000 },

    payables: [
      { id: "p1", supplier: "TransBrasil Fretes", invoice: "NF 88123", amount: 86400, dueInDays: 4, method: "Pix", status: "pending", earlyDiscountPct: 0.02 },
      { id: "p2", supplier: "Posto Rodovia Sul", invoice: "NF 4410", amount: 32750, dueInDays: 2, method: "Boleto", status: "pending", earlyDiscountPct: 0 },
      { id: "p3", supplier: "TransBrasil Fretes", invoice: "NF 88123", amount: 86400, dueInDays: 4, method: "Pix", status: "pending", earlyDiscountPct: 0 },
      { id: "p4", supplier: "Oficina Central Diesel", invoice: "NF 9021", amount: 18900, dueInDays: 9, method: "Pix", status: "pending", earlyDiscountPct: 0, bankAccountChanged: true },
      { id: "p5", supplier: "Seguradora Horizonte", invoice: "Apólice 7731", amount: 54200, dueInDays: 12, method: "Boleto", status: "approved", earlyDiscountPct: 0 },
      { id: "p6", supplier: "Aluguel CD Guarulhos", invoice: "Recibo 12/2026", amount: 68000, dueInDays: 15, method: "Pix", status: "approved", earlyDiscountPct: 0 },
      { id: "p7", supplier: "Folha de pagamento", invoice: "Competência 12/2026", amount: 214000, dueInDays: 18, method: "Pix", status: "approved", earlyDiscountPct: 0 },
      { id: "p8", supplier: "TransBrasil Fretes", invoice: "NF 87980", amount: 81200, dueInDays: -6, method: "Pix", status: "paid", earlyDiscountPct: 0 },
      { id: "p9", supplier: "TransBrasil Fretes", invoice: "NF 87654", amount: 79850, dueInDays: -13, method: "Pix", status: "paid", earlyDiscountPct: 0 },
      { id: "p10", supplier: "Impostos federais", invoice: "DARF 12/2026", amount: 47300, dueInDays: 22, method: "Boleto", status: "pending", earlyDiscountPct: 0 },
    ],

    receivables: [
      { id: "r1", payer: "Rede FarmaVida", type: "pix-cobranca", amount: 96500, dueInDays: 6, status: "open" },
      { id: "r2", payer: "Mercado Bom Preço", type: "boleto", amount: 58200, dueInDays: 11, status: "open" },
      { id: "r3", payer: "Cartão — liquidação D+30", type: "cartao", amount: 142800, dueInDays: 24, status: "open" },
      { id: "r4", payer: "Cartão — liquidação D+30", type: "cartao", amount: 118400, dueInDays: 38, status: "open" },
      { id: "r5", payer: "Construtora Alicerce", type: "pix-cobranca", amount: 174000, dueInDays: 20, status: "open" },
      { id: "r6", payer: "Rede FarmaVida", type: "boleto", amount: 44900, dueInDays: 33, status: "open" },
    ],

    auditLog: [],
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = state;
  } else {
    global.SampleData = state;
  }
})(typeof window !== "undefined" ? window : globalThis);
