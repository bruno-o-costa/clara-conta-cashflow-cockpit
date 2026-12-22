// UI layer. All money math lives in src/finance.js (unit-tested);
// this file only renders state and wires user actions back into it.

(function () {
  "use strict";
  var F = window.Finance;
  var state = window.SampleData;
  var anticipate = false;
  var stress = false;

  var typeLabels = {
    "pix-cobranca": "Pix cobrança",
    boleto: "Boleto",
    cartao: "Recebível de cartão",
  };
  var tierLabels = {
    auto: "aprovação automática",
    manager: "aprova gerente",
    director: "aprova diretor",
  };
  var riskLabels = {
    "duplicate-invoice": "possível duplicidade",
    "bank-account-changed": "conta do fornecedor alterada",
    "amount-outlier": "valor fora do padrão",
  };

  function el(id) { return document.getElementById(id); }
  function sum(items) { return items.reduce(function (s, i) { return s + i.amount; }, 0); }

  function log(action) {
    var time = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    state.auditLog.unshift(time + " — " + action);
  }

  function renderKpis() {
    var openReceivables = state.receivables.filter(function (r) { return r.status === "open"; });
    var pending = state.payables.filter(function (p) { return p.status === "pending"; });
    var approved = state.payables.filter(function (p) { return p.status === "approved"; });
    var weeks = F.forecast(state.balance, state.receivables, state.payables, 13, {
      anticipate: anticipate,
      anticipationRate: state.anticipationRate,
    });
    var lowest = weeks.reduce(function (m, w) { return w.closingBalance < m.closingBalance ? w : m; }, weeks[0]);

    el("kpis").innerHTML = [
      ["Saldo em conta", F.formatBRL(state.balance), "Limite Pix por usuário: " + F.formatBRL(state.pixLimitPerUser)],
      ["A receber (aberto)", F.formatBRL(sum(openReceivables)), openReceivables.length + " títulos · Pix, boleto e cartão"],
      ["A pagar (aprovado + pendente)", F.formatBRL(sum(approved) + sum(pending)), pending.length + " aguardando aprovação"],
      ["Pior saldo em 13 semanas", F.formatBRL(lowest.closingBalance), "Semana " + lowest.week + (anticipate ? " · com antecipação" : " · sem antecipação")],
    ].map(function (k) {
      return '<div class="kpi"><div class="label">' + k[0] + '</div><div class="value">' + k[1] +
        '</div><div class="note">' + k[2] + "</div></div>";
    }).join("");
  }

  function renderForecast() {
    var weeks = F.forecast(state.balance, state.receivables, state.payables, 13, {
      anticipate: anticipate,
      anticipationRate: state.anticipationRate,
    });
    var max = Math.max.apply(null, weeks.map(function (w) { return w.closingBalance; }).concat([state.balance]));
    var width = 1040, height = 210, pad = 34;
    var stepX = (width - pad * 2) / (weeks.length - 1);
    var points = weeks.map(function (w, i) {
      var x = pad + i * stepX;
      var y = height - 28 - (Math.max(w.closingBalance, 0) / max) * (height - 60);
      return { x: x, y: y, w: w };
    });
    var path = points.map(function (p, i) { return (i === 0 ? "M" : "L") + p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
    var dots = points.map(function (p) {
      return '<circle cx="' + p.x + '" cy="' + p.y + '" r="4" fill="#0a7c66">' +
        "<title>Semana " + p.w.week + ": " + F.formatBRL(p.w.closingBalance) + "</title></circle>" +
        '<text x="' + p.x + '" y="' + (height - 8) + '" text-anchor="middle" font-size="11" fill="#5b6b82">S' + p.w.week + "</text>";
    }).join("");
    el("forecast-chart").innerHTML =
      '<svg viewBox="0 0 ' + width + " " + height + '" width="100%" role="img" aria-label="Forecast de saldo semanal">' +
      '<path d="' + path + '" fill="none" stroke="#0a7c66" stroke-width="2.5"/>' + dots + "</svg>";

    var cardTotal = sum(state.receivables.filter(function (r) { return r.type === "cartao" && r.status === "open"; }));
    el("forecast-note").textContent = anticipate
      ? "Antecipando " + F.formatBRL(cardTotal) + " de recebíveis de cartão a " +
        (state.anticipationRate * 100).toFixed(1).replace(".", ",") + "% a.m.: o caixa sobe hoje e o custo aparece no desconto."
      : "Ligue a antecipação para ver o efeito de trazer os recebíveis de cartão para hoje.";
  }


  function renderRisk() {
    var rs = F.riskStatus(state);
    el("risk-status-tag").textContent = rs.status + " · prazo " + rs.deadlineHours + "h";
    var pct = Math.round(rs.pctUnderReview * 100);
    var docs = rs.documents.map(function (d, i) {
      var action = d.status === "pendente"
        ? '<button data-doc="' + i + '">Enviar documento</button>'
        : '<span class="tag tier">' + d.status + "</span>";
      return '<div class="doc-row"><span>' + d.name + "</span>" + action + "</div>";
    }).join("");
    el("risk-panel").innerHTML =
      '<div class="row"><div><div class="main">' + F.formatBRL(rs.underReview) + " em análise (" + pct + '% do saldo)</div>' +
      '<div class="meta">Motivo: ' + rs.reasonCategory + " · disponível agora: " + F.formatBRL(rs.available) +
      " · liberação parcial protegida: " + rs.partialRelease.join(" e ") + " · " + rs.humanSla + "</div></div>" +
      '<div class="amount">' + F.formatBRL(rs.available) + " livres</div></div>" +
      '<div class="risk-bar"><div style="width:' + pct + '%"></div></div>' +
      '<div class="meta" style="font-size:12px;color:var(--muted)">' + rs.pendingDocuments + " documento(s) faltando para concluir a análise:</div>" + docs;
    el("risk-panel").querySelectorAll("[data-doc]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var doc = state.riskReview.documents[Number(btn.dataset.doc)];
        doc.status = "enviado";
        log("Documento enviado para análise de risco: " + doc.name);
        render();
      });
    });
  }

  function renderPrescription() {
    var pf = F.prescriptiveForecast(state, 13, { delayDays: stress ? 15 : 0 });
    if (pf.gap <= 0) {
      el("prescription").innerHTML = '<p class="hint">Caixa acima do piso de segurança (' + F.formatBRL(pf.buffer) + ") em todas as 13 semanas. Nenhuma alavanca necessária.</p>";
      return;
    }
    var levers = pf.levers.map(function (l, i) {
      return '<div class="lever"><div><div class="main"><span class="rank">' + (i + 1) + "</span>" + l.title + "</div>" +
        '<div class="meta">' + l.detail + "</div></div>" +
        '<div class="cost"><b>' + (l.cost > 0 ? F.formatBRL(l.cost) : "R$ 0") + "</b>cobre " + F.formatBRL(l.covers) + "</div></div>";
    }).join("");
    el("prescription").innerHTML =
      '<h3 style="margin:16px 0 4px;font-size:14px">Prescrição: fechar o buraco de ' + F.formatBRL(pf.gap) +
      " da semana " + pf.tightWeek + " (saldo " + F.formatBRL(pf.minBalance) + " vs. piso de " + F.formatBRL(pf.buffer) + ")</h3>" +
      '<p class="hint">Alavancas ordenadas por custo em reais por real coberto. Cheque especial por último, sempre.</p>' + levers;
  }

  function renderPayables() {
    var visible = state.payables.filter(function (p) { return p.status === "pending" || p.status === "approved"; });
    el("payables").innerHTML = visible.map(function (p) {
      var risks = F.payableRisks(p, state.payables);
      var tier = F.approvalTier(p.amount, state.policy);
      var tags = risks.map(function (r) { return '<span class="tag risk">' + riskLabels[r] + "</span>"; }).join("");
      var actions = p.status === "pending"
        ? '<div class="actions"><button class="approve" data-approve="' + p.id + '">Aprovar</button>' +
          '<button data-reject="' + p.id + '">Rejeitar</button></div>'
        : '<span class="tag status">aprovado</span>';
      var matchNote = p.match ? " · match pedido×NF×recebimento: " + p.match : "";
      var ddaNote = p.dda ? " · boleto no DDA" : "";
      var rsNote = p.riscoSacado ? " · risco sacado disponível ao fornecedor" : "";
      return '<div class="row"><div><div class="main">' + p.supplier + tags + "</div>" +
        '<div class="meta">' + p.invoice + " · " + p.method + " · vence em " + p.dueInDays + " dias" +
        matchNote + ddaNote + rsNote + " · " +
        '<span class="tag tier">' + tierLabels[tier] + "</span></div>" + actions + "</div>" +
        '<div class="amount">' + F.formatBRL(p.amount) + "</div></div>";
    }).join("") || '<p class="hint">Nada aguardando aprovação.</p>';

    el("payables").querySelectorAll("[data-approve]").forEach(function (btn) {
      btn.addEventListener("click", function () { decide(btn.dataset.approve, "approved"); });
    });
    el("payables").querySelectorAll("[data-reject]").forEach(function (btn) {
      btn.addEventListener("click", function () { decide(btn.dataset.reject, "rejected"); });
    });
  }

  function decide(id, status) {
    var p = state.payables.find(function (x) { return x.id === id; });
    if (!p) return;
    p.status = status;
    log((status === "approved" ? "Pagamento aprovado" : "Pagamento rejeitado") + ": " +
      p.supplier + " · " + p.invoice + " · " + F.formatBRL(p.amount));
    render();
  }

  function renderReceivables() {
    var open = state.receivables.filter(function (r) { return r.status === "open"; });
    el("receivables").innerHTML = open.map(function (r) {
      var extra = "";
      if (r.type === "cartao") {
        var ant = F.anticipation(r.amount, state.anticipationRate, r.dueInDays);
        extra = " · antecipar hoje libera " + F.formatBRL(ant.net) + " (custo " + F.formatBRL(ant.discount) + ")";
      }
      var dueNote = r.dueInDays >= 0 ? "vence em " + r.dueInDays + " dias" : "vencido há " + Math.abs(r.dueInDays) + " dias";
      var cobvNote = "";
      if (r.finePct) {
        var today = F.cobvAmount(r, 0);
        cobvNote = " · pagando hoje: " + F.formatBRL(today.total) +
          (today.daysLate ? " (multa " + F.formatBRL(today.fine) + " + juros " + F.formatBRL(today.interest) + ")" : "");
      }
      var txidNote = r.txid ? " · txid " + r.txid : "";
      return '<div class="row"><div><div class="main">' + r.payer + "</div>" +
        '<div class="meta">' + typeLabels[r.type] + " · " + dueNote + txidNote + cobvNote + extra + "</div></div>" +
        '<div class="amount">' + F.formatBRL(r.amount) + "</div></div>";
    }).join("");
  }

  function renderWorkingCapital() {
    var wc = F.workingCapital(state);
    el("working-capital").innerHTML = [
      ["DSO — dias para receber", Math.round(wc.dso) + " dias", "Recebíveis abertos ÷ receita mensal"],
      ["Estoque", wc.inventoryDays + " dias", "Premissa da operação"],
      ["DPO — dias para pagar", Math.round(wc.dpo) + " dias", "Payables abertos ÷ custos mensais"],
      ["Ciclo de conversão de caixa", Math.round(wc.cashConversionCycle) + " dias", "DSO + estoque − DPO"],
    ].map(function (k) {
      return '<div class="kpi"><div class="label">' + k[0] + '</div><div class="value">' + k[1] +
        '</div><div class="note">' + k[2] + "</div></div>";
    }).join("");
    el("wc-note").textContent =
      "Cada dia de DSO a menos libera cerca de " + F.formatBRL(wc.cashPerDayOfDso) +
      " de caixa — é por isso que régua de cobrança e Pix cobrança são produto de capital de giro, não só de cobrança.";
  }

  function renderAgenda() {
    el("agenda").innerHTML = F.agendaSummary(state.receivables).map(function (u) {
      return '<div class="row"><div><div class="main">' + u.unit + "</div>" +
        '<div class="meta">bruto ' + F.formatBRL(u.gross) + " · com gravame " + F.formatBRL(u.encumbered) +
        " · livre " + F.formatBRL(u.free) + "</div></div>" +
        '<div class="amount">' + F.formatBRL(u.free) + "</div></div>";
    }).join("");
  }

  function renderCollection() {
    var profileLabels = {
      "preventivo": "preventivo",
      "esqueceu": "provável esquecimento",
      "sem-caixa": "provável falta de caixa",
      "estrutural": "estrutural — precisa de acordo",
    };
    var open = state.receivables
      .filter(function (r) { return r.status === "open" && r.type !== "cartao"; })
      .sort(function (a, b) { return a.dueInDays - b.dueInDays; });
    el("collection").innerHTML = open.map(function (r) {
      var plan = F.collectionPlan(r);
      var dueNote = r.dueInDays >= 0 ? "vence em " + r.dueInDays + "d" : "vencido há " + Math.abs(r.dueInDays) + "d";
      var steps = plan.steps.map(function (step) {
        return "<li><b>" + step.when + "</b> · " + step.channel + " — " + step.message + "</li>";
      }).join("");
      var sent = r.cadenceSent ? '<span class="tag tier">lembrete enviado e registrado</span>' : "";
      return '<div class="row"><div><div class="main">' + r.payer + sent + "</div>" +
        '<div class="meta">' + dueNote + " · perfil: " + profileLabels[plan.profile] +
        " · próximo passo " + plan.nextStep.when + " (" + plan.nextStep.channel + ")" +
        " · valor hoje " + F.formatBRL(plan.amountDueToday) + "</div>" +
        '<details class="plan"><summary>Ver mensagens da régua</summary><ol>' + steps + "</ol></details>" +
        '<div class="actions"><button class="approve" data-cadence="' + r.id + '">Enviar próximo lembrete</button></div></div>' +
        '<div class="amount">' + F.formatBRL(r.amount) + "</div></div>";
    }).join("");
    el("collection").querySelectorAll("[data-cadence]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var r = state.receivables.find(function (x) { return x.id === btn.dataset.cadence; });
        var plan = F.collectionPlan(r);
        r.cadenceSent = true;
        log("Régua de cobrança " + plan.nextStep.when + " enviada via " + plan.nextStep.channel + ": " + r.payer + " · " + F.formatBRL(plan.amountDueToday));
        render();
      });
    });
  }

  function renderInsights() {
    el("insights").innerHTML = F.insights(state).map(function (i) {
      return '<article class="insight ' + i.kind + '"><h3>' + i.title + "</h3><p>" + i.body + "</p></article>";
    }).join("");
  }

  function renderAudit() {
    if (!state.auditLog.length) return;
    el("audit").innerHTML = state.auditLog.map(function (entry) { return "<li>" + entry + "</li>"; }).join("");
  }

  function render() {
    el("company-name").textContent = state.company + " · conta PJ, payables e receivables num lugar só";
    renderKpis();
    renderRisk();
    renderForecast();
    renderPrescription();
    renderWorkingCapital();
    renderPayables();
    renderReceivables();
    renderAgenda();
    renderCollection();
    renderInsights();
    renderAudit();
  }

  el("anticipate-toggle").addEventListener("change", function (event) {
    anticipate = event.target.checked;
    log(anticipate ? "Simulação de antecipação ligada" : "Simulação de antecipação desligada");
    render();
  });

  el("stress-toggle").addEventListener("change", function (event) {
    stress = event.target.checked;
    log(stress ? "Cenário de estresse ligado: clientes atrasam 15 dias" : "Cenário de estresse desligado");
    render();
  });

  el("new-charge").addEventListener("submit", function (event) {
    event.preventDefault();
    var form = new FormData(event.target);
    var charge = {
      id: "r" + Date.now(),
      payer: String(form.get("payer")),
      type: "pix-cobranca",
      amount: Number(form.get("amount")),
      dueInDays: Number(form.get("dueInDays")),
      status: "open",
    };
    state.receivables.push(charge);
    log("Cobrança Pix emitida: " + charge.payer + " · " + F.formatBRL(charge.amount) +
      " · vence em " + charge.dueInDays + " dias");
    event.target.reset();
    render();
  });

  render();
})();
