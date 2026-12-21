// Pure financial logic for the Clara Conta cashflow cockpit prototype.
// No DOM access here: every function is unit-tested in tests/finance.test.js
// and reused by the UI in src/app.js.

(function (global) {
  "use strict";

  function formatBRL(value) {
    return value.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      maximumFractionDigits: 0,
    });
  }

  // Anticipation (antecipação de recebíveis): present value of a receivable
  // discounted at a monthly rate, compound, pro-rated by days.
  function anticipation(amount, monthlyRate, days) {
    if (amount <= 0 || days <= 0) {
      return { net: amount, discount: 0, discountPct: 0 };
    }
    var net = amount / Math.pow(1 + monthlyRate, days / 30);
    return {
      net: net,
      discount: amount - net,
      discountPct: (amount - net) / amount,
    };
  }

  // What it costs to cover the same gap with overdraft (cheque especial),
  // so the user can compare anticipation vs. the alternative they actually have.
  function overdraftCost(amount, monthlyRate, days) {
    if (amount <= 0 || days <= 0) return 0;
    return amount * (Math.pow(1 + monthlyRate, days / 30) - 1);
  }

  // Annualized return of paying a supplier early in exchange for a discount.
  // This is the number that decides whether "pay early" beats leaving the
  // money in the account earning CDI.
  function earlyPayAnnualizedReturn(discountPct, daysEarly) {
    if (discountPct <= 0 || daysEarly <= 0) return 0;
    var periodReturn = discountPct / (1 - discountPct);
    return Math.pow(1 + periodReturn, 365 / daysEarly) - 1;
  }

  // Weekly cash forecast. Items carry `dueInDays` relative to today and a
  // status; only open items move the forecast. Anticipated receivables are
  // pulled to today at their net value when `anticipate` is on.
  function forecast(balance, receivables, payables, weeks, options) {
    var opts = options || {};
    var buckets = [];
    var running = balance;
    for (var w = 0; w < weeks; w++) {
      var inflow = 0;
      var outflow = 0;
      receivables.forEach(function (r) {
        if (r.status !== "open") return;
        var effectiveDay = opts.anticipate ? 0 : r.dueInDays;
        if (Math.floor(effectiveDay / 7) === w) {
          inflow += opts.anticipate
            ? anticipation(r.amount, opts.anticipationRate || 0.019, r.dueInDays).net
            : r.amount;
        }
      });
      payables.forEach(function (p) {
        if (p.status !== "approved" && p.status !== "pending") return;
        if (Math.floor(p.dueInDays / 7) === w) outflow += p.amount;
      });
      running += inflow - outflow;
      buckets.push({
        week: w + 1,
        inflow: inflow,
        outflow: outflow,
        closingBalance: running,
      });
    }
    return buckets;
  }

  // Approval policy: who has to approve a payment of this size.
  function approvalTier(amount, policy) {
    if (amount <= policy.autoApproveUpTo) return "auto";
    if (amount <= policy.managerUpTo) return "manager";
    return "director";
  }

  // Risk flags on a payable, checked against the full payable list.
  // These are the three classic AP fraud/error patterns in Brazil:
  // duplicate invoice, supplier bank account changed, amount outlier.
  function payableRisks(payable, allPayables) {
    var risks = [];
    var duplicate = allPayables.some(function (other) {
      return (
        other.id !== payable.id &&
        other.supplier === payable.supplier &&
        other.invoice === payable.invoice &&
        other.status !== "rejected"
      );
    });
    if (duplicate) risks.push("duplicate-invoice");
    if (payable.bankAccountChanged) risks.push("bank-account-changed");
    var supplierHistory = allPayables.filter(function (other) {
      return other.supplier === payable.supplier && other.id !== payable.id;
    });
    if (supplierHistory.length >= 2) {
      var avg =
        supplierHistory.reduce(function (sum, p) { return sum + p.amount; }, 0) /
        supplierHistory.length;
      if (payable.amount > avg * 2.5) risks.push("amount-outlier");
    }
    return risks;
  }

  // Rule-based, explainable insights. Every insight names the numbers behind
  // it: an AI layer the finance team cannot audit is an AI layer they disable.
  function insights(state) {
    var out = [];
    var openReceivables = state.receivables.filter(function (r) { return r.status === "open"; });
    var pendingPayables = state.payables.filter(function (p) { return p.status === "pending"; });

    var cardReceivables = openReceivables.filter(function (r) { return r.type === "cartao"; });
    var cardTotal = cardReceivables.reduce(function (s, r) { return s + r.amount; }, 0);
    if (cardTotal > 0) {
      var avgDays =
        cardReceivables.reduce(function (s, r) { return s + r.dueInDays * r.amount; }, 0) / cardTotal;
      var ant = anticipation(cardTotal, state.anticipationRate, avgDays);
      var od = overdraftCost(cardTotal, state.overdraftRate, avgDays);
      out.push({
        kind: "receivables",
        title: "Antecipar recebíveis de cartão custa " + formatBRL(ant.discount),
        body:
          formatBRL(cardTotal) + " vencem em média em " + Math.round(avgDays) +
          " dias. Antecipar a " + (state.anticipationRate * 100).toFixed(1).replace(".", ",") +
          "% a.m. libera " + formatBRL(ant.net) + " hoje; cobrir o mesmo buraco no cheque especial custaria " +
          formatBRL(od) + ".",
      });
    }

    pendingPayables.forEach(function (p) {
      if (p.earlyDiscountPct > 0) {
        var ret = earlyPayAnnualizedReturn(p.earlyDiscountPct, p.dueInDays);
        if (ret > state.cdiAnnual) {
          out.push({
            kind: "payables",
            title: "Pagar " + p.supplier + " hoje rende " + Math.round(ret * 100) + "% ao ano",
            body:
              "Desconto de " + (p.earlyDiscountPct * 100).toFixed(1).replace(".", ",") +
              "% para antecipar " + p.dueInDays + " dias supera o CDI de " +
              Math.round(state.cdiAnnual * 100) + "% a.a. — vale pagar antes do vencimento.",
          });
        }
      }
      var risks = payableRisks(p, state.payables);
      if (risks.indexOf("duplicate-invoice") >= 0) {
        out.push({
          kind: "risk",
          title: "Possível duplicidade: " + p.supplier + " nota " + p.invoice,
          body: "Já existe outro lançamento com o mesmo fornecedor e número de nota. Confira antes de aprovar.",
        });
      }
      if (risks.indexOf("bank-account-changed") >= 0) {
        out.push({
          kind: "risk",
          title: "Conta bancária alterada: " + p.supplier,
          body: "Os dados bancários deste fornecedor mudaram desde o último pagamento. Confirme por um canal conhecido antes de pagar.",
        });
      }
    });

    pendingPayables.forEach(function (p) {
      if (p.riscoSacado) {
        var rs = riscoSacado(p.amount, Math.max(p.dueInDays, 30), state.anchorRate, state.supplierOwnRate);
        out.push({
          kind: "payables",
          title: "Risco sacado: " + p.supplier + " economiza " + formatBRL(rs.supplierSaving),
          body:
            "Confirmando a nota, o fornecedor antecipa a " +
            (state.anchorRate * 100).toFixed(1).replace(".", ",") +
            "% a.m. (seu crédito) em vez de " +
            (state.supplierOwnRate * 100).toFixed(1).replace(".", ",") +
            "% a.m. sozinho — e você mantém o prazo de pagamento.",
        });
      }
    });

    var age = aging(state.receivables);
    var overdue = age.late1to15 + age.late16to30 + age.lateOver30;
    if (overdue > 0) {
      out.push({
        kind: "receivables",
        title: formatBRL(overdue) + " vencidos aguardando régua",
        body:
          formatBRL(age.late1to15) + " até 15 dias (lembrete e 2ª via resolvem a maioria), " +
          formatBRL(age.late16to30) + " entre 16 e 30 dias (contato direto) e " +
          formatBRL(age.lateOver30) + " acima de 30 dias (negativação/protesto).",
      });
    }

    var weeks = forecast(state.balance, state.receivables, state.payables, 12, {});
    var lowest = weeks.reduce(function (min, w) {
      return w.closingBalance < min.closingBalance ? w : min;
    }, weeks[0]);
    if (lowest.closingBalance < state.balance * 0.25) {
      out.push({
        kind: "forecast",
        title: "Caixa aperta na semana " + lowest.week,
        body:
          "No ritmo atual o saldo cai para " + formatBRL(lowest.closingBalance) +
          " na semana " + lowest.week + ". Antecipar recebíveis ou renegociar vencimentos resolve sem cheque especial.",
      });
    }
    return out;
  }

  // Pix cobrança com vencimento (COBV): the amount due is computed when the
  // payer reads the dynamic QR code, not when the charge is issued. Early
  // payment earns the configured discount; late payment adds a one-off fine
  // (multa) plus monthly interest (juros de mora) pro-rated by days late.
  function cobvAmount(charge, payInDays) {
    var daysLate = payInDays - charge.dueInDays;
    if (daysLate <= 0) {
      var discount = charge.earlyDiscountPct ? charge.amount * charge.earlyDiscountPct : 0;
      return { total: charge.amount - discount, discount: discount, fine: 0, interest: 0, daysLate: 0 };
    }
    var fine = charge.amount * (charge.finePct || 0);
    var interest = charge.amount * ((charge.lateInterestMonthly || 0) / 30) * daysLate;
    return {
      total: charge.amount + fine + interest,
      discount: 0,
      fine: fine,
      interest: interest,
      daysLate: daysLate,
    };
  }

  // Collection cadence (régua de cobrança): the next action depends on where
  // the title sits relative to its due date. Friction delinquency (forgot,
  // expired boleto) is cured by reminders and easy reissue; structural
  // delinquency needs renegotiation or protest. The cadence separates them.
  function collectionAction(receivable) {
    if (receivable.status !== "open") return "—";
    var d = receivable.dueInDays;
    if (d > 3) return "aguardar";
    if (d >= 0) return "lembrete pré-vencimento";
    if (d >= -5) return "lembrete + 2ª via Pix";
    if (d >= -15) return "contato direto + proposta de acordo";
    if (d >= -30) return "negativação / protesto";
    return "cobrança jurídica";
  }

  // Aging buckets for open receivables: where the money is stuck.
  function aging(receivables) {
    var buckets = { current: 0, late1to15: 0, late16to30: 0, lateOver30: 0 };
    receivables.forEach(function (r) {
      if (r.status !== "open") return;
      if (r.dueInDays >= 0) buckets.current += r.amount;
      else if (r.dueInDays >= -15) buckets.late1to15 += r.amount;
      else if (r.dueInDays >= -30) buckets.late16to30 += r.amount;
      else buckets.lateOver30 += r.amount;
    });
    return buckets;
  }

  // Card receivables agenda (agenda de recebíveis): settlement units (URs)
  // grouped by acquirer, brand and settlement date, registered with a BCB
  // registrar (Núclea/CIP, CERC, TAG, B3). Only the unencumbered share
  // (sem gravame) can be anticipated or pledged to a new lender.
  function agendaSummary(receivables) {
    var units = {};
    receivables.forEach(function (r) {
      if (r.type !== "cartao" || r.status !== "open") return;
      var key = r.acquirer + " · " + r.brand + " · D+" + r.dueInDays;
      if (!units[key]) units[key] = { unit: key, gross: 0, encumbered: 0, free: 0 };
      var encumbered = r.amount * (r.encumberedPct || 0);
      units[key].gross += r.amount;
      units[key].encumbered += encumbered;
      units[key].free += r.amount - encumbered;
    });
    return Object.values(units);
  }

  // Risco sacado (reverse factoring / confirming): the supplier anticipates
  // at a rate priced on the anchor buyer's credit, not its own. The saving
  // vs. discounting the duplicate alone is the product's reason to exist;
  // the anchor keeps its payment term and confirms the invoice.
  function riscoSacado(amount, days, anchorMonthlyRate, supplierMonthlyRate) {
    var viaAnchor = anticipation(amount, anchorMonthlyRate, days);
    var onItsOwn = anticipation(amount, supplierMonthlyRate, days);
    return {
      supplierReceives: viaAnchor.net,
      costViaAnchor: viaAnchor.discount,
      costOnItsOwn: onItsOwn.discount,
      supplierSaving: onItsOwn.discount - viaAnchor.discount,
    };
  }

  // Working-capital cycle: DSO (days to collect), DPO (days to pay) and the
  // cash conversion cycle between them, given inventory days. This is the
  // number that connects payables and receivables strategy: every day of
  // DSO removed or DPO added at constant terms is cash released.
  function workingCapital(state) {
    var openReceivables = state.receivables
      .filter(function (r) { return r.status === "open"; })
      .reduce(function (s, r) { return s + r.amount; }, 0);
    var openPayables = state.payables
      .filter(function (p) { return p.status === "pending" || p.status === "approved"; })
      .reduce(function (s, p) { return s + p.amount; }, 0);
    var dso = (openReceivables / state.monthlyRevenue) * 30;
    var dpo = (openPayables / state.monthlyCosts) * 30;
    return {
      dso: dso,
      dpo: dpo,
      inventoryDays: state.inventoryDays,
      cashConversionCycle: dso + state.inventoryDays - dpo,
      cashPerDayOfDso: state.monthlyRevenue / 30,
    };
  }

  var api = {
    formatBRL: formatBRL,
    cobvAmount: cobvAmount,
    collectionAction: collectionAction,
    aging: aging,
    agendaSummary: agendaSummary,
    riscoSacado: riscoSacado,
    workingCapital: workingCapital,
    anticipation: anticipation,
    overdraftCost: overdraftCost,
    earlyPayAnnualizedReturn: earlyPayAnnualizedReturn,
    forecast: forecast,
    approvalTier: approvalTier,
    payableRisks: payableRisks,
    insights: insights,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.Finance = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
