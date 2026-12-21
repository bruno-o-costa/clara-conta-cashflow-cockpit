// UI layer. All money math lives in src/finance.js (unit-tested);
// this file only renders state and wires user actions back into it.

(function () {
  "use strict";
  var F = window.Finance;
  var state = window.SampleData;
  var anticipate = false;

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
    var weeks = F.forecast(state.balance, state.receivables, state.payables, 12, {
      anticipate: anticipate,
      anticipationRate: state.anticipationRate,
    });
    var lowest = weeks.reduce(function (m, w) { return w.closingBalance < m.closingBalance ? w : m; }, weeks[0]);

    el("kpis").innerHTML = [
      ["Saldo em conta", F.formatBRL(state.balance), "Limite Pix por usuário: " + F.formatBRL(state.pixLimitPerUser)],
      ["A receber (aberto)", F.formatBRL(sum(openReceivables)), openReceivables.length + " títulos · Pix, boleto e cartão"],
      ["A pagar (aprovado + pendente)", F.formatBRL(sum(approved) + sum(pending)), pending.length + " aguardando aprovação"],
      ["Pior saldo em 12 semanas", F.formatBRL(lowest.closingBalance), "Semana " + lowest.week + (anticipate ? " · com antecipação" : " · sem antecipação")],
    ].map(function (k) {
      return '<div class="kpi"><div class="label">' + k[0] + '</div><div class="value">' + k[1] +
        '</div><div class="note">' + k[2] + "</div></div>";
    }).join("");
  }

  function renderForecast() {
    var weeks = F.forecast(state.balance, state.receivables, state.payables, 12, {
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
    var open = state.receivables
      .filter(function (r) { return r.status === "open" && r.type !== "cartao"; })
      .sort(function (a, b) { return a.dueInDays - b.dueInDays; });
    el("collection").innerHTML = open.map(function (r) {
      var dueNote = r.dueInDays >= 0 ? "vence em " + r.dueInDays + "d" : "vencido há " + Math.abs(r.dueInDays) + "d";
      return '<div class="row"><div><div class="main">' + r.payer + "</div>" +
        '<div class="meta">' + dueNote + " · próxima ação: " + F.collectionAction(r) + "</div></div>" +
        '<div class="amount">' + F.formatBRL(r.amount) + "</div></div>";
    }).join("");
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
    renderForecast();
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
