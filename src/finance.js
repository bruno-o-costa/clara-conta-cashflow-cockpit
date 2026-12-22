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
        var isCard = r.type === "cartao" || !r.type;
        var due = r.dueInDays + (!isCard && opts.delayDays ? opts.delayDays : 0);
        var pull = opts.anticipate && isCard;
        // Overdue titles (dueInDays < 0) never land in a future week, so the
        // base scenario implicitly assumes zero recovery — stated in the UI.
        // opts.collectOverdue simulates the cadence working: 70% recovered
        // in week 1, same assumption as the prescription lever.
        var collect = opts.collectOverdue && !isCard && r.dueInDays < 0;
        var effectiveDay = pull || collect ? 0 : due;
        if (Math.floor(effectiveDay / 7) === w) {
          inflow += pull
            ? anticipation(r.amount, opts.anticipationRate || 0.019, r.dueInDays).net
            : collect ? r.amount * 0.7 : r.amount;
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

  // Policy agent (simulated AI in this prototype: deterministic rules over
  // sample data; in production a model over the client's own history).
  // It recommends and explains; the human decides — money never moves alone.
  function policyAgent(payable, allPayables) {
    var risks = payableRisks(payable, allPayables);
    if (risks.indexOf("duplicate-invoice") >= 0) {
      return { recommendation: "reject", reason: "duplicidade provável: a nota " + payable.invoice +
        " já consta aprovada para " + payable.supplier + ". Recomendo rejeitar e confirmar com o fornecedor." };
    }
    if (risks.indexOf("bank-account-changed") >= 0) {
      return { recommendation: "review", reason: "dados bancários do fornecedor alterados recentemente — padrão clássico de fraude de boleto. Recomendo confirmar por canal conhecido antes de aprovar." };
    }
    if (risks.indexOf("amount-outlier") >= 0) {
      return { recommendation: "review", reason: "valor muito acima do histórico deste fornecedor. Recomendo revisar a nota e o contrato antes de aprovar." };
    }
    return { recommendation: "approve", reason: "sem alertas: nota, método e histórico consistentes com a política. Recomendo aprovar dentro da alçada." };
  }

  // Rule-based, explainable insights. Every insight names the numbers behind
  // it: an AI layer the finance team cannot audit is an AI layer they disable.
  function insights(state) {
    var out = [];
    var openReceivables = state.receivables.filter(function (r) { return r.status === "open"; });
    var pendingPayables = state.payables.filter(function (p) { return p.status === "pending"; });

    var cardReceivables = openReceivables.filter(function (r) { return r.type === "cartao"; });
    var cardTotal = cardReceivables.reduce(function (s, r) { return s + r.amount; }, 0);
    // Only the free parcel (sem gravame) can be anticipated — same base as
    // the prescription lever, so insight and prescription never disagree.
    var freeCard = agendaSummary(state.receivables).reduce(function (sum, u) { return sum + u.free; }, 0);
    if (freeCard > 0) {
      var avgDays =
        cardReceivables.reduce(function (s, r) { return s + r.dueInDays * r.amount; }, 0) / cardTotal;
      var ant = anticipation(freeCard, state.anticipationRate, avgDays);
      var od = overdraftCost(freeCard, state.overdraftRate, avgDays);
      out.push({
        kind: "receivables",
        title: "Antecipar a parcela livre do cartão custa " + formatBRL(ant.discount),
        body:
          formatBRL(freeCard) + " livres de gravame (de " + formatBRL(cardTotal) +
          " em recebíveis de cartão) vencem em média em " + Math.round(avgDays) +
          " dias. Antecipar a " + (state.anticipationRate * 100).toFixed(1).replace(".", ",") +
          "% a.m. libera " + formatBRL(ant.net) + " hoje; cobrir o mesmo valor no cheque especial custaria " +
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
    var seen = {};
    return out.filter(function (i) {
      if (seen[i.title]) return false;
      seen[i.title] = true;
      return true;
    });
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

  // Client concentration: who holds the receivables risk.
  function concentration(receivables) {
    var byPayer = {};
    var total = 0;
    receivables.forEach(function (r) {
      if (r.status !== "open" || r.type === "cartao") return;
      byPayer[r.payer] = (byPayer[r.payer] || 0) + r.amount;
      total += r.amount;
    });
    var ranked = Object.keys(byPayer).map(function (payer) {
      return { payer: payer, amount: byPayer[payer], share: total ? byPayer[payer] / total : 0 };
    }).sort(function (a, b) { return b.amount - a.amount; });
    return { total: total, ranked: ranked, top: ranked[0] || null };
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


  // Prescriptive forecast (v3, discovery-driven): a chart that only shows
  // the hole is not a product. Given a safety buffer (payroll + rent +
  // taxes), find the tight week, size the gap, and rank the levers that
  // close it by cost in BRL per real covered — cheapest first, overdraft
  // (cheque especial) always last. Every lever names its numbers.
  function prescriptiveForecast(state, weeks, options) {
    var opts = options || {};
    var buckets = forecast(state.balance, state.receivables, state.payables, weeks || 13, {
      delayDays: opts.delayDays || 0,
      anticipate: !!opts.anticipate,
      collectOverdue: !!opts.collectOverdue,
      anticipationRate: state.anticipationRate,
    });
    var tight = buckets.reduce(function (m, w) {
      return w.closingBalance < m.closingBalance ? w : m;
    }, buckets[0]);
    var buffer = state.safetyBuffer || 0;
    var gap = Math.max(0, buffer - tight.closingBalance);
    var horizonDays = Math.max(tight.week * 7, 7);

    var freeCard = agendaSummary(state.receivables).reduce(function (s, u) { return s + u.free; }, 0);
    var cardDays = 30;
    var ant = anticipation(Math.min(freeCard, gap || freeCard), state.anticipationRate, cardDays);

    var overdue = aging(state.receivables);
    var overdueTotal = overdue.late1to15 + overdue.late16to30 + overdue.lateOver30;
    var expectedRecovery = overdueTotal * 0.7; // cadence recovery assumption, stated in UI

    var negotiable = state.payables
      .filter(function (x) { return x.status === "pending" && x.dueInDays >= 0 && x.dueInDays <= horizonDays; })
      .reduce(function (s, x) { return s + x.amount; }, 0);

    var levers = [
      {
        id: "cobrar-vencidos",
        title: "Cobrar vencidos com a régua de WhatsApp",
        covers: Math.min(expectedRecovery, gap),
        cost: 0,
        detail: formatBRL(overdueTotal) + " vencidos · 70% de recuperação via régua = " + formatBRL(expectedRecovery) + ", custo zero.",
      },
      {
        id: "antecipar-ur-livre",
        title: "Antecipar só a parcela livre das URs de cartão",
        covers: Math.min(ant.net, gap),
        cost: ant.discount,
        detail: formatBRL(freeCard) + " livres · antecipar a " + (state.anticipationRate * 100).toFixed(1).replace(".", ",") + "% a.m.",
      },
      {
        id: "negociar-fornecedor",
        title: "Renegociar vencimento de fornecedores da janela",
        covers: Math.min(negotiable, gap),
        cost: 0,
        detail: formatBRL(negotiable) + " vencem até o aperto · +15 dias via risco sacado, fornecedor pago à vista.",
      },
      {
        id: "capital-giro",
        title: "Capital de giro pré-aprovado",
        covers: gap,
        cost: overdraftCost(gap, state.workingCapitalRate || 0.021, horizonDays),
        detail: "Giro a " + ((state.workingCapitalRate || 0.021) * 100).toFixed(1).replace(".", ",") + "% a.m. no período do aperto.",
      },
      {
        id: "cheque-especial",
        title: "Cheque especial (último recurso)",
        covers: gap,
        cost: overdraftCost(gap, state.overdraftRate, horizonDays),
        detail: (state.overdraftRate * 100).toFixed(1).replace(".", ",") + "% a.m. — a mais cara. Está aqui pra ser evitada.",
      },
    ].filter(function (l) { return gap === 0 || l.covers > 0; });

    levers.sort(function (a, b) {
      var ca = a.covers > 0 ? a.cost / a.covers : Infinity;
      var cb = b.covers > 0 ? b.cost / b.covers : Infinity;
      return ca - cb;
    });

    return { buckets: buckets, tightWeek: tight.week, minBalance: tight.closingBalance, buffer: buffer, gap: gap, levers: levers };
  }

  // WhatsApp collection plan (v3): the cadence Brazilian finance teams
  // actually run, from the company's own number, with the message written
  // out — tone depends on why the client has not paid (forgot vs. no cash
  // vs. structural), every message carries the payment link/2ª via and an
  // opt-out, and every send is recorded. Friction delinquency is cured by
  // making payment one tap; structural delinquency needs an agreement.
  function collectionPlan(receivable) {
    var d = receivable.dueInDays;
    var profile = d >= 0 ? "preventivo" : d >= -5 ? "esqueceu" : d >= -15 ? "sem-caixa" : "estrutural";
    var amount = formatBRL(cobvAmount(receivable, 0).total);
    var firstName = receivable.payer.split(" ")[0];
    var steps = [
      { when: "D-3", channel: "WhatsApp da empresa", message: "Olá, " + firstName + "! Lembrete amigável: a cobrança de " + amount + " vence em breve. Pague pelo Pix copia e cola do link ou peça a 2ª via aqui mesmo. Responda SAIR para não receber lembretes." },
      { when: "D0", channel: "WhatsApp da empresa", message: "Oi, " + firstName + ", hoje vence a cobrança de " + amount + ". O Pix já vem com multa/juros calculados na leitura, sem surpresa. Precisa de 2ª via? Responda 2." },
      { when: "D+3", channel: "WhatsApp da empresa", message: firstName + ", notamos que a cobrança de " + amount + " ainda está aberta — acontece! Segue nova via Pix válida hoje. Se já pagou, desconsidere e nos envie o comprovante." },
      { when: "D+7", channel: "WhatsApp + e-mail", message: "Olá, " + firstName + ". Para não acumular juros sobre os " + amount + ", podemos parcelar ou reagendar? Responda com a melhor data que a gente monta a proposta." },
      { when: "D+15", channel: "Contato humano", message: "Conversa direta com o financeiro: entender se é disputa, falta de caixa ou processo interno, e registrar o acordo na conta." },
      { when: "D+30", channel: "Negativação/protesto (com aviso prévio)", message: "Último aviso antes de negativação/protesto, com o valor atualizado e canal de acordo aberto." },
    ];
    var nextIndex = d > 3 ? 0 : d >= 0 ? 1 : d >= -5 ? 2 : d >= -15 ? 3 : d >= -30 ? 4 : 5;
    return { profile: profile, amountDueToday: cobvAmount(receivable, 0).total, steps: steps, nextStep: steps[nextIndex] };
  }

  // Risk transparency (v3): the #1 complaint in social listening is not
  // the block itself (PLD/KYC monitoring is a legal duty) — it is silence:
  // no reason, no deadline, no human, payroll trapped. This model makes
  // the review legible: what is under review, why (category), until when,
  // which documents are missing, what partial release protects (payroll
  // and taxes), and the human SLA. It never promises unblocking.
  function riskStatus(state) {
    var review = state.riskReview || {};
    var underReview = review.amountUnderReview || 0;
    var available = Math.max(0, state.balance - underReview);
    var docs = review.documents || [];
    var pendingDocs = docs.filter(function (d) { return d.status !== "enviado" && d.status !== "aprovado"; });
    var complete = pendingDocs.length === 0 && docs.length > 0;
    return {
      status: complete ? "documentação completa — em conferência" : (review.status || "sem análise ativa"),
      autoValidated: review.autoValidated || [],
      // Deadline is dynamic: most of the wait is missing information.
      // Once the client completes what only they have, the estimate
      // collapses from 48h to the human-review SLA.
      deadlineLabel: complete
        ? "conclusão estimada em até 4h úteis"
        : "prazo de até " + (review.deadlineHours || 48) + "h — cai quando a documentação completar",
      reasonCategory: review.reasonCategory || null,
      underReview: underReview,
      available: available,
      pctUnderReview: state.balance > 0 ? underReview / state.balance : 0,
      deadlineHours: review.deadlineHours || null,
      documents: docs,
      pendingDocuments: pendingDocs.length,
      partialRelease: review.partialRelease || [],
      humanSla: review.humanSla || null,
    };
  }

  // Role-based approval authority (alçada): the profile switcher is not
  // cosmetic — it changes what the person may do. Analyst approves up to
  // the auto threshold and forwards the rest; treasury up to manager
  // threshold; CFO any amount; external accountant is read-only.
  function canApprove(role, amount, policy) {
    if (role === "contador") return { allowed: false, reason: "perfil somente leitura" };
    if (role === "cfo") return { allowed: true, reason: "alçada total" };
    if (role === "tesouraria") {
      return amount <= policy.managerUpTo
        ? { allowed: true, reason: "dentro da alçada da tesouraria" }
        : { allowed: false, reason: "acima da alçada da tesouraria — encaminhar ao CFO" };
    }
    return amount <= policy.autoApproveUpTo
      ? { allowed: true, reason: "dentro da alçada do analista" }
      : { allowed: false, reason: "acima da alçada do analista — encaminhar" };
  }

  var api = {
    formatBRL: formatBRL,
    cobvAmount: cobvAmount,
    collectionAction: collectionAction,
    aging: aging,
    concentration: concentration,
    agendaSummary: agendaSummary,
    riscoSacado: riscoSacado,
    workingCapital: workingCapital,
    anticipation: anticipation,
    overdraftCost: overdraftCost,
    earlyPayAnnualizedReturn: earlyPayAnnualizedReturn,
    forecast: forecast,
    approvalTier: approvalTier,
    payableRisks: payableRisks,
    policyAgent: policyAgent,
    insights: insights,
    prescriptiveForecast: prescriptiveForecast,
    collectionPlan: collectionPlan,
    riskStatus: riskStatus,
    canApprove: canApprove,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.Finance = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
