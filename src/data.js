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
    monthlyRevenue: 920000,
    monthlyCosts: 780000,
    inventoryDays: 18,
    anchorRate: 0.011, // risco sacado priced on Vetor's credit: 1.1% a.m.
    supplierOwnRate: 0.028, // what a small supplier pays discounting alone
    policy: { autoApproveUpTo: 5000, managerUpTo: 50000 },
    safetyBuffer: 300000, // folha + aluguel + impostos: o piso que o caixa não pode furar
    workingCapitalRate: 0.021, // capital de giro pré-aprovado: 2,1% a.m.

    // Risk review in progress (PLD/KYC): shown transparently in the UI —
    // reason category, deadline, missing documents, partial release.
    riskReview: {
      status: "em análise",
      reasonCategory: "origem dos recursos — Pix de valor alto fora do padrão",
      amountUnderReview: 120000,
      deadlineHours: 48,
      humanSla: "analista humano responde em até 4h úteis",
      partialRelease: ["folha de pagamento", "impostos federais"],
      // Only ask for what the institution does not already have. The Pix
      // receipt itself adds nothing: payer, amount and txid are already
      // in the institution's systems. What unlocks is the economic link:
      // contract + invoice matching the transaction it already sees.
      autoValidated: [
        "Pagador identificado: Rede FarmaVida — CNPJ confere com o cadastro",
        "Valor e data do Pix conferem com a cobrança emitida (txid vinculado)",
      ],
      documents: [
        { name: "Contrato com a Rede FarmaVida", status: "enviado" },
        { name: "NF-e das entregas de dezembro", status: "pendente" },
      ],
    },

    // match: three-way match (purchase order × NF-e × goods receipt);
    // dda: boleto found in Débito Direto Autorizado against the CNPJ.
    payables: [
      { id: "p1", supplier: "TransBrasil Fretes", invoice: "NF 88123", amount: 86400, dueInDays: 4, method: "Pix", status: "pending", earlyDiscountPct: 0.02, match: "ok", riscoSacado: true },
      { id: "p2", supplier: "Posto Rodovia Sul", invoice: "NF 4410", amount: 32750, dueInDays: 2, method: "Boleto", status: "pending", earlyDiscountPct: 0, match: "ok", dda: true },
      { id: "p3", supplier: "TransBrasil Fretes", invoice: "NF 88123", amount: 86400, dueInDays: 4, method: "Pix", status: "pending", earlyDiscountPct: 0, match: "sem pedido" },
      { id: "p4", supplier: "Oficina Central Diesel", invoice: "NF 9021", amount: 18900, dueInDays: 9, method: "Pix", status: "pending", earlyDiscountPct: 0, bankAccountChanged: true, match: "divergência de valor" },
      { id: "p5", supplier: "Seguradora Horizonte", invoice: "Apólice 7731", amount: 54200, dueInDays: 12, method: "Boleto", status: "approved", earlyDiscountPct: 0 },
      { id: "p6", supplier: "Aluguel CD Guarulhos", invoice: "Recibo 12/2026", amount: 68000, dueInDays: 15, method: "Pix", status: "approved", earlyDiscountPct: 0 },
      { id: "p7", supplier: "Folha de pagamento", invoice: "Competência 12/2026", amount: 214000, dueInDays: 18, method: "Pix", status: "approved", earlyDiscountPct: 0 },
      { id: "p8", supplier: "TransBrasil Fretes", invoice: "NF 87980", amount: 81200, dueInDays: -6, method: "Pix", status: "paid", earlyDiscountPct: 0 },
      { id: "p9", supplier: "Papelaria Central", invoice: "NF 2210", amount: 2850, dueInDays: 3, method: "Pix", status: "pending", earlyDiscountPct: 0, match: "ok" },
      { id: "p10", supplier: "Manutenção Predial Ágil", invoice: "NF 1187", amount: 3640, dueInDays: 5, method: "Pix", status: "pending", earlyDiscountPct: 0, bankAccountChanged: true, match: "ok" },
      { id: "p9", supplier: "TransBrasil Fretes", invoice: "NF 87654", amount: 79850, dueInDays: -13, method: "Pix", status: "paid", earlyDiscountPct: 0 },
      { id: "p10", supplier: "Impostos federais", invoice: "DARF 12/2026", amount: 47300, dueInDays: 22, method: "Boleto", status: "pending", earlyDiscountPct: 0 },
    ],

    receivables: [
      { id: "r1", payer: "Rede FarmaVida", type: "pix-cobranca", amount: 96500, dueInDays: 6, status: "open", txid: "VETOR202612001", finePct: 0.02, lateInterestMonthly: 0.01, earlyDiscountPct: 0.01 },
      { id: "r2", payer: "Mercado Bom Preço", type: "boleto", amount: 58200, dueInDays: 11, status: "open", finePct: 0.02, lateInterestMonthly: 0.01 },
      { id: "r3", payer: "Cartão — liquidação", type: "cartao", amount: 142800, dueInDays: 24, status: "open", acquirer: "Credenciadora A", brand: "Visa crédito", encumberedPct: 0.4 },
      { id: "r4", payer: "Cartão — liquidação", type: "cartao", amount: 118400, dueInDays: 38, status: "open", acquirer: "Credenciadora A", brand: "Mastercard crédito", encumberedPct: 0 },
      { id: "r5", payer: "Construtora Alicerce", type: "pix-cobranca", amount: 174000, dueInDays: 20, status: "open", txid: "VETOR202612002", finePct: 0.02, lateInterestMonthly: 0.01 },
      { id: "r6", payer: "Rede FarmaVida", type: "boleto", amount: 44900, dueInDays: 33, status: "open", finePct: 0.02, lateInterestMonthly: 0.01 },
      { id: "r7", payer: "Distribuidora Serra Azul", type: "boleto", amount: 38700, dueInDays: -9, status: "open", finePct: 0.02, lateInterestMonthly: 0.01 },
      { id: "r8", payer: "Atacado Três Irmãos", type: "pix-cobranca", amount: 52100, dueInDays: -24, status: "open", txid: "VETOR202611087", finePct: 0.02, lateInterestMonthly: 0.01 },
    ],

    auditLog: [],
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = state;
  } else {
    global.SampleData = state;
  }
})(typeof window !== "undefined" ? window : globalThis);
