// UI layer (v4). All money math lives in src/finance.js (unit-tested);
// this file renders state, enforces role authority (alçada), keeps one
// scenario state across chart/KPI/prescription, and gives feedback at
// the point of action (toast + undo), with the audit trail as record.

(function () {
  "use strict";
  var F = window.Finance;
  var state = window.SampleData;
  var role = "cfo";
  var scenario = { anticipate: false, delayDays: 0, collectOverdue: false };
  var confirmAnticipation = false;
  var confirmId = null;
  var rejectId = null;

  var roleLabels = {
    cfo: "CFO / Dono — decide e aprova qualquer valor",
    tesouraria: "Tesouraria — dono do caixa, aprova até " + F.formatBRL(state.policy.managerUpTo),
    analista: "Analista — opera as filas, aprova até " + F.formatBRL(state.policy.autoApproveUpTo),
    contador: "Contador externo — somente leitura e exportação",
  };
  var typeLabels = { "pix-cobranca": "Pix cobrança", boleto: "Boleto", cartao: "Recebível de cartão" };
  var tierLabels = { auto: "alçada do analista", manager: "alçada da tesouraria", director: "alçada do CFO" };
  var riskLabels = {
    "duplicate-invoice": "possível duplicidade",
    "bank-account-changed": "conta do fornecedor alterada",
    "amount-outlier": "valor fora do padrão",
  };

  function el(id) { return document.getElementById(id); }
  function sum(items) { return items.reduce(function (s, i) { return s + i.amount; }, 0); }
  function readOnly() { return role === "contador"; }

  // Strong role differentiation with a stable frame: everyone lands on
  // Visão geral (context before operation — the accountant lands on
  // Auditoria), tab order never changes, and profiles differ by visible
  // tabs, KPIs, home content and routed tasks. Permission alone is not
  // an experience; reshuffling navigation is not either.
  var ROLE_CONFIG = {
    cfo: {
      defaultTab: "inicio",
      tabs: ["inicio", "pagar", "receber", "caixa", "auditoria"],
      homeTitle: "Decisões da semana",
      homeSubtitle: "O que precisa da sua decisão — o resto a equipe opera.",
    },
    tesouraria: {
      defaultTab: "inicio",
      tabs: ["inicio", "pagar", "receber", "caixa", "auditoria"],
      homeTitle: "Caixa sob controle?",
      homeSubtitle: "Forecast, cenários e alavancas com custo — seu trabalho é o buraco não acontecer.",
    },
    analista: {
      defaultTab: "inicio",
      tabs: ["inicio", "pagar", "receber", "auditoria"],
      homeTitle: "Suas filas de hoje",
      homeSubtitle: "Exceções primeiro: aprovações dentro da alçada, cobrança e documentos pendentes.",
    },
    contador: {
      defaultTab: "auditoria",
      tabs: ["pagar", "receber", "auditoria"],
      homeTitle: "Auditoria e documentos",
      homeSubtitle: "Somente leitura: trilha completa, documentos fiscais e exportação.",
    },
  };

  function applyRoleLayout() {
    var cfg = ROLE_CONFIG[role];
    // Canonical tab order never changes across profiles (muscle memory,
    // shared screens); profiles differ by landing tab, visibility and
    // content — not by reshuffling navigation.
  
  // (i) progressive disclosure: explanation/methodology on demand.
  // Rule: value, alert, deadline and action never hide behind the (i).
  var infoPop = null;
  function closeInfo() { if (infoPop) { infoPop.remove(); infoPop = null; } }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeInfo(); });
  document.addEventListener("click", function (e) {
    var infoBtn = e.target.closest ? e.target.closest(".info-btn") : null;
    if (infoBtn) {
      var wasOpen = infoPop && infoPop.dataset.for === infoBtn.dataset.info;
      closeInfo();
      if (!wasOpen) {
        infoPop = document.createElement("div");
        infoPop.className = "info-pop";
        infoPop.dataset.for = infoBtn.dataset.info;
        infoPop.textContent = infoBtn.dataset.info;
        document.body.appendChild(infoPop);
        var r = infoBtn.getBoundingClientRect();
        infoPop.style.top = (window.scrollY + r.bottom + 8) + "px";
        infoPop.style.left = Math.max(12, Math.min(window.scrollX + r.left - 12, window.innerWidth - 332)) + "px";
      }
      return;
    }
    if (infoPop && !(e.target.closest && e.target.closest(".info-pop"))) closeInfo();
  });


  // Side panel: full detail on demand, list stays clean.
  function openDrawer(html) {
    el("drawer-body").innerHTML = html;
    el("drawer").hidden = false;
    el("drawer-overlay").hidden = false;
  }
  function closeDrawer() {
    el("drawer").hidden = true;
    el("drawer-overlay").hidden = true;
  }
  function detailRow(label, value) {
    return '<div class="detail-row"><span>' + label + "</span><b>" + value + "</b></div>";
  }
  function payableDetail(p) {
    var risks = F.payableRisks(p, state.payables);
    var tier = F.approvalTier(p.amount, state.policy);
    var riskText = risks.length
      ? risks.map(function (r) { return "⚠ " + riskLabels[r]; }).join("<br>")
      : "✓ Sem alerta de risco";
    return "<h3>" + p.supplier + "</h3>" +
      '<div class="hero-value" style="color:var(--ink);font-size:32px">' + F.formatBRL(p.amount) + "</div>" +
      detailRow("Documento", p.invoice) +
      detailRow("Método", p.method) +
      detailRow("Vencimento", "em " + p.dueInDays + " dias") +
      detailRow("Status", p.status === "approved" ? "Aprovado" : p.forwarded ? "Encaminhado para aprovação" : "Aguardando aprovação") +
      detailRow("Alçada", tierLabels[tier]) +
      (p.match ? detailRow("Conferência pedido×nota×recebimento", p.match) : "") +
      (p.dda ? detailRow("Origem", "Boleto no DDA (débito direto autorizado)") : "") +
      (p.riscoSacado ? detailRow("Risco sacado", "Disponível ao fornecedor") : "") +
      (p.earlyDiscountPct ? detailRow("Desconto por antecipação", (p.earlyDiscountPct * 100).toFixed(1).replace(".", ",") + "%") : "") +
      '<div class="detail-risk">' + riskText + "</div>" +
      '<p class="hint">Ações de aprovar, encaminhar e rejeitar ficam na fila, com a alçada do seu perfil.</p>';
  }
  function receivableDetail(r) {
    var html = "<h3>" + r.payer + "</h3>" +
      '<div class="hero-value" style="color:var(--ink);font-size:32px">' + F.formatBRL(r.amount) + "</div>" +
      detailRow("Tipo", typeLabels[r.type]) +
      detailRow("Vencimento", r.dueInDays < 0 ? "vencido há " + Math.abs(r.dueInDays) + " dias" : "em " + r.dueInDays + " dias");
    if (r.finePct) {
      var today = F.cobvAmount(r, 0);
      html += detailRow("COBV — pagando hoje", F.formatBRL(today.total)) +
        (today.daysLate ? detailRow("Multa + juros", F.formatBRL(today.fine + today.interest)) : "") +
        detailRow("Desconto por antecipação", r.discountPct ? (r.discountPct * 100).toFixed(1).replace(".", ",") + "%" : "—");
    }
    if (r.type === "cartao") {
      var ant = F.anticipation(r.amount, state.anticipationRate, r.dueInDays);
      html += detailRow("Credenciadora · bandeira", (r.acquirer || "—") + " · " + (r.brand || "—")) +
        detailRow("Com gravame", F.formatBRL(r.amount * (r.encumberedPct || 0))) +
        detailRow("Livre para antecipar", F.formatBRL(r.amount * (1 - (r.encumberedPct || 0)))) +
        detailRow("Antecipar hoje libera", F.formatBRL(ant.net) + " (custo " + F.formatBRL(ant.discount) + ")");
    }
    return html;
  }
  document.addEventListener("click", function (e) {
    var pay = e.target.closest ? e.target.closest("[data-detail-payable]") : null;
    var rec = e.target.closest ? e.target.closest("[data-detail-receivable]") : null;
    if (pay) openDrawer(payableDetail(state.payables.find(function (x) { return x.id === pay.dataset.detailPayable; })));
    if (rec) openDrawer(receivableDetail(state.receivables.find(function (x) { return x.id === rec.dataset.detailReceivable; })));
  });
  el("drawer-close").addEventListener("click", closeDrawer);
  el("drawer-overlay").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeDrawer(); });

  document.querySelectorAll(".tabs [data-tab]").forEach(function (btn) {
      btn.style.display = cfg.tabs.indexOf(btn.dataset.tab) >= 0 ? "" : "none";
      btn.style.order = "";
    });
    el("home-title").textContent = cfg.homeTitle;
    el("home-subtitle").textContent = cfg.homeSubtitle;
  }
  function scenarioName() {
    var parts = [];
    if (scenario.delayDays) parts.push("clientes atrasam " + scenario.delayDays + " dias");
    if (scenario.anticipate) parts.push("antecipação de cartão");
    if (scenario.collectOverdue) parts.push("cobrança recupera 70% dos vencidos");
    return parts.length ? "Cenário: " + parts.join(" + ") : "Cenário base";
  }

  function log(action) {
    var time = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    state.auditLog.unshift(time + " — [" + role + "] " + action);
  }

  var toastTimer = null;
  function toast(message, undo) {
    var box = el("toast");
    box.innerHTML = "<span>" + message + "</span>" +
      (undo ? ' <button id="toast-undo">Desfazer</button>' : "");
    box.hidden = false;
    if (undo) {
      el("toast-undo").addEventListener("click", function () {
        undo();
        box.hidden = true;
        render();
      });
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { box.hidden = true; }, 6000);
  }

  function forecastWeeks() {
    return F.forecast(state.balance, state.receivables, state.payables, 13, {
      anticipate: scenario.anticipate,
      delayDays: scenario.delayDays,
      collectOverdue: scenario.collectOverdue,
      anticipationRate: state.anticipationRate,
    });
  }


  // One protagonist per screen, per profile: cash for CFO/treasury,
  // the queue for the analyst, the audit trail for the accountant.
  function renderHero() {
    var rs = F.riskStatus(state);
    var weeks = forecastWeeks();
    var lowest = weeks.reduce(function (m, w) { return w.closingBalance < m.closingBalance ? w : m; }, weeks[0]);
    var pf = F.prescriptiveForecast(state, 13, {});
    var pending = state.payables.filter(function (x) { return x.status === "pending"; });
    var overdue = state.receivables.filter(function (r) { return r.status === "open" && r.type !== "cartao" && r.dueInDays < 0; });
    var max = Math.max.apply(null, weeks.map(function (w) { return w.closingBalance; }).concat([state.safetyBuffer]));
    var min = Math.min.apply(null, weeks.map(function (w) { return w.closingBalance; }).concat([0]));
    var spark = weeks.map(function (w, i) {
      var x = 8 + i * (284 / 12);
      var y = 56 - ((w.closingBalance - min) / (max - min || 1)) * 44;
      return (i === 0 ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    var floorY = 56 - ((state.safetyBuffer - min) / (max - min || 1)) * 44;
    var sparkSvg = '<svg viewBox="0 0 300 64" class="hero-spark" role="img" aria-label="Mini gráfico do forecast de 13 semanas">' +
      '<line x1="8" x2="292" y1="' + floorY + '" y2="' + floorY + '" stroke="#ff8a7a" stroke-dasharray="4 4"/>' +
      '<path d="' + spark + '" fill="none" stroke="#a4eb71" stroke-width="2.5" stroke-linejoin="round"/></svg>';

    var html = "";
    if (role === "cfo" || role === "tesouraria") {
      html = '<div class="hero"><div class="hero-main">' +
        '<div class="hero-label">Saldo livre</div>' +
        '<div class="hero-value">' + F.formatBRL(rs.available) + "</div>" +
        '<div class="hero-note">' + (pf.gap > 0
          ? "Caixa fura o piso de " + F.formatBRL(pf.buffer) + " na semana " + pf.tightWeek + " — buraco de " + F.formatBRL(pf.gap) + ". Pior saldo: " + F.formatBRL(lowest.closingBalance) + "."
          : "Caixa acima do piso de " + F.formatBRL(pf.buffer) + " nas 13 semanas.") + "</div>" +
        (pf.gap > 0 ? '<button class="hero-cta" data-hero-goto="caixa" data-hero-anchor="prescription">Resolver agora</button>' : "") +
        '</div><div class="hero-side">' + sparkSvg +
        '<div class="hero-note">Forecast 13 semanas · linha tracejada = piso</div></div></div>';
    } else if (role === "analista") {
      var mine = pending.filter(function (x) { return F.canApprove(role, x.amount, state.policy).allowed; }).length;
      html = '<div class="hero"><div class="hero-main">' +
        '<div class="hero-label">Sua fila de aprovação</div>' +
        '<div class="hero-value">' + pending.length + " itens</div>" +
        '<div class="hero-note">' + mine + " dentro da sua alçada · " + overdue.length + " vencidos aguardando régua · " +
        rs.pendingDocuments + " documento(s) para liberar " + F.formatBRL(rs.underReview) + ".</div>" +
        '<button class="hero-cta" data-hero-goto="pagar" data-hero-anchor="payables">Abrir minha fila</button>' +
        '</div><div class="hero-side">' + sparkSvg +
        '<div class="hero-note">Caixa aperta na semana ' + pf.tightWeek + " — prescrição com a tesouraria</div></div></div>";
    } else {
      html = '<div class="hero"><div class="hero-main">' +
        '<div class="hero-label">Trilha de auditoria</div>' +
        '<div class="hero-value">' + state.auditLog.length + " ações</div>" +
        '<div class="hero-note">' + (rs.documents.length - rs.pendingDocuments) + " de " + rs.documents.length +
        " documentos fiscais completos · somente leitura.</div>" +
        '<button class="hero-cta" data-hero-goto="auditoria" data-hero-anchor="audit">Abrir auditoria</button>' +
        "</div></div>";
    }
    el("hero").innerHTML = html;
    el("hero").querySelectorAll("[data-hero-goto]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.dataset.heroGoto);
        var t = el(btn.dataset.heroAnchor);
        if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function renderKpis() {
    var open = state.receivables.filter(function (r) { return r.status === "open"; });
    var pending = state.payables.filter(function (p) { return p.status === "pending"; });
    var approved = state.payables.filter(function (p) { return p.status === "approved"; });
    var weeks = forecastWeeks();
    var lowest = weeks.reduce(function (m, w) { return w.closingBalance < m.closingBalance ? w : m; }, weeks[0]);
    var rs = F.riskStatus(state);
    var overdue = open.filter(function (r) { return r.type !== "cartao" && r.dueInDays < 0; });
    var exceptions = pending.filter(function (x) { return F.payableRisks(x, state.payables).length; });
    var kpiSets = {
      cfo: [
        ["Saldo livre", F.formatBRL(rs.available), F.formatBRL(rs.underReview) + " em análise de segurança"],
        ["Pior saldo em 13 semanas", F.formatBRL(lowest.closingBalance), "Semana " + lowest.week + " · " + scenarioName().toLowerCase()],
        ["Só você pode aprovar", String(pending.filter(function (x) { return x.amount > state.policy.managerUpTo; }).length), "acima da alçada da tesouraria"],
        ["Vencidos a cobrar", F.formatBRL(sum(overdue)), overdue.length + " título(s) em régua"],
      ],
      tesouraria: [
        ["Saldo livre", F.formatBRL(rs.available), F.formatBRL(rs.underReview) + " retidos em análise"],
        ["Pior saldo em 13 semanas", F.formatBRL(lowest.closingBalance), "Semana " + lowest.week + " · " + scenarioName().toLowerCase()],
        ["A receber (aberto)", F.formatBRL(sum(open)), open.length + " títulos · Pix, boleto e cartão"],
        ["A pagar (aprovado + pendente)", F.formatBRL(sum(approved) + sum(pending)), pending.length + " aguardando aprovação"],
      ],
      analista: [
        ["Fila de aprovação", String(pending.length), exceptions.length + " com alerta de risco"],
        ["Dentro da sua alçada", String(pending.filter(function (x) { return F.canApprove(role, x.amount, state.policy).allowed; }).length), "até " + F.formatBRL(state.policy.autoApproveUpTo) + " você aprova; resto encaminha"],
        ["Vencidos a cobrar", F.formatBRL(sum(overdue)), overdue.length + " título(s) aguardando régua"],
        ["Documentos pendentes", String(rs.pendingDocuments), "para liberar " + F.formatBRL(rs.underReview) + " em análise"],
      ],
      contador: [
        ["Ações registradas", String(state.auditLog.length), "nesta sessão, com perfil e horário"],
        ["Documentos fiscais", String(rs.documents.length - rs.pendingDocuments) + " de " + rs.documents.length, rs.pendingDocuments + " pendente(s)"],
        ["A receber (aberto)", F.formatBRL(sum(open)), "somente leitura"],
        ["A pagar (aberto)", F.formatBRL(sum(approved) + sum(pending)), "somente leitura"],
      ],
    };
    el("kpis").innerHTML = kpiSets[role].map(function (k) {
      return '<div class="kpi"><div class="label">' + k[0] + '</div><div class="value">' + k[1] +
        '</div><div class="note">' + k[2] + "</div></div>";
    }).join("");
  }

  function renderRisk() {
    var rs = F.riskStatus(state);
    el("risk-status-tag").textContent = rs.status;
    var pct = Math.round(rs.pctUnderReview * 100);
    var docs = rs.documents.map(function (d, i) {
      var canUpload = role === "analista" || role === "contador";
      var action = d.status === "pendente"
        ? (canUpload ? '<button data-doc="' + i + '">Enviar documento</button>'
                     : '<span class="tag status">aguardando o analista</span>')
        : '<span class="tag tier">' + d.status + "</span>";
      return '<div class="doc-row"><span>' + d.name + "</span>" + action + "</div>";
    }).join("");
    el("risk-panel").innerHTML =
      '<div class="row"><div><div class="main">' + F.formatBRL(rs.underReview) + " em análise (" + pct + '% do saldo)</div>' +
      '<div class="meta">Motivo: ' + rs.reasonCategory + " · liberação parcial protegida: " +
      rs.partialRelease.join(" e ") + " · " + rs.humanSla + "</div></div>" +
      '<div class="amount">' + F.formatBRL(rs.available) + " livres</div></div>" +
      '<div class="risk-bar"><div style="width:' + pct + '%"></div></div>' +
      '<div class="meta" style="font-size:12px;color:var(--muted)">Já validado automaticamente (não pedimos o que já temos):</div>' +
      rs.autoValidated.map(function (v) { return '<div class="doc-row"><span>✓ ' + v + '</span></div>'; }).join("") +
      '<div class="meta" style="font-size:12px;color:var(--muted);margin-top:8px">' +
      (rs.pendingDocuments ? rs.pendingDocuments + " documento(s) que só você tem:" : "Nenhum documento faltando.") +
      " · " + rs.deadlineLabel + "</div>" + docs;
    el("risk-panel").querySelectorAll("[data-doc]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var doc = state.riskReview.documents[Number(btn.dataset.doc)];
        doc.status = "enviado";
        log("Documento enviado para análise de segurança: " + doc.name);
        toast("Documento enviado: " + doc.name);
        render();
      });
    });
  }

  function renderQueue() {
    el("queue-role-note").textContent = "· " + roleLabels[role];
    var items = [];
    var pf = F.prescriptiveForecast(state, 13, {}); // queue = real state, not simulation
    if (pf.gap > 0) {
      var noCaixa = role === "analista" || role === "contador";
      items.push({
        title: "Caixa fura o piso na semana " + pf.tightWeek + " — buraco de " + F.formatBRL(pf.gap),
        meta: "Alavanca mais barata: " + pf.levers[0].title.toLowerCase() + " (custo " +
          (pf.levers[0].cost > 0 ? F.formatBRL(pf.levers[0].cost) : "R$ 0") + ")" +
          (noCaixa ? ". Prescrição e execução ficam com a tesouraria." : ". Detalhe na aba Caixa."),
        tab: "caixa", anchor: "prescription", cta: noCaixa ? null : "Ver prescrição",
      });
    }
    state.payables.filter(function (p) { return p.status === "pending"; }).forEach(function (p) {
      var risks = F.payableRisks(p, state.payables);
      var auth = F.canApprove(role, p.amount, state.policy);
      if ((risks.length || auth.allowed) && !(p.forwarded && !auth.allowed)) {
        var group = !auth.allowed ? "Acima da sua alçada — encaminhar ou rejeitar"
          : role === "cfo" && p.amount > state.policy.managerUpTo ? "Só você pode aprovar"
          : role === "cfo" ? "A equipe também pode aprovar"
          : "Dentro da sua alçada";
        items.push({
          group: group,
          title: (risks.length ? "⚠ " : "") + "Aprovar " + p.supplier + " · " + F.formatBRL(p.amount),
          meta: p.invoice + " · vence em " + p.dueInDays + " dias" +
            (risks.length ? " · " + risks.map(function (r) { return riskLabels[r]; }).join(", ") : "") +
            " · " + auth.reason,
          tab: "pagar", anchor: "payables", highlight: p.id, cta: "Abrir fila",
        });
      }
    });
    var rs = F.riskStatus(state);
    if (rs.pendingDocuments > 0) {
      if (role === "analista" || role === "contador") {
        items.push({
          title: "Enviar " + rs.pendingDocuments + " documento(s) para liberar " + F.formatBRL(rs.underReview) + " em análise",
          meta: rs.deadlineLabel + " · " + rs.humanSla +
            (role === "contador" ? " · envio pelo analista, com a nota que você emite" : ""),
          tab: "inicio", anchor: "risk-panel", cta: role === "contador" ? null : "Enviar acima",
        });
      } else {
        items.push({
          title: F.formatBRL(rs.underReview) + " em análise — aguardando documento do analista",
          meta: rs.deadlineLabel + " · você só é acionado se escalar",
          tab: "inicio", anchor: "risk-panel", cta: "Acompanhar",
        });
      }
    }
    var overdue = state.receivables.filter(function (r) {
      return r.status === "open" && r.type !== "cartao" && r.dueInDays < 0 && !r.cadenceSent;
    });
    if (overdue.length && !readOnly()) {
      items.push({
        title: overdue.length + " título(s) vencido(s) aguardando régua — " + F.formatBRL(sum(overdue)),
        meta: overdue.map(function (r) { return r.payer; }).join(", "),
        tab: "receber", anchor: "collection", cta: "Cobrar",
      });
    }
    if (readOnly()) {
      items = items.filter(function (i) { return i.tab !== "caixa"; });
      items.push({
        title: "Exportar trilha de auditoria",
        meta: "Registro completo com perfil e horário de cada ação.",
        tab: "auditoria", anchor: "audit", cta: "Abrir auditoria",
      });
    }
    var groupOrder = ["Só você pode aprovar", "Dentro da sua alçada", "A equipe também pode aprovar", "Acima da sua alçada — encaminhar ou rejeitar"];
    items.sort(function (a, b) {
      return (a.group ? groupOrder.indexOf(a.group) + 1 : 0) - (b.group ? groupOrder.indexOf(b.group) + 1 : 0);
    });
    var lastGroup = null;
    var primaryUsed = false;
    el("decision-queue").innerHTML = items.length ? items.map(function (i) {
      var heading = "";
      if (i.group && i.group !== lastGroup) {
        lastGroup = i.group;
        var count = items.filter(function (x) { return x.group === i.group; }).length;
        heading = '<h3 class="queue-group">' + i.group + " (" + count + ")</h3>";
      }
      // Hierarchy inside the list: the first actionable item is the
      // recommended next action (primary); the rest recede (ghost).
      var isPrimary = i.cta && !primaryUsed;
      if (isPrimary) primaryUsed = true;
      var ctaHtml = i.cta
        ? '<button class="' + (isPrimary ? "approve" : "ghost") + '" data-goto="' + i.tab + '"' + (i.anchor ? ' data-anchor="' + i.anchor + '"' : "") +
          (i.highlight ? ' data-highlight="' + i.highlight + '"' : "") + ">" + i.cta + "</button>"
        : '<span class="tag status">com outra área</span>';
      return heading + '<div class="row"><div><div class="main">' + i.title + '</div><div class="meta">' + i.meta +
        "</div></div>" + ctaHtml + "</div>";
    }).join("") : '<p class="hint">Nada esperando você agora.</p>';
    el("decision-queue").querySelectorAll("[data-goto]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.dataset.goto);
        var target = btn.dataset.anchor ? el(btn.dataset.anchor) : null;
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
          if (btn.dataset.highlight) {
            var row = target.querySelector('[data-row="' + btn.dataset.highlight + '"]');
            if (row) {
              row.classList.add("flash");
              setTimeout(function () { row.classList.remove("flash"); }, 2400);
            }
          }
        } else {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      });
    });
  }

  function renderForecast() {
    var weeks = forecastWeeks();
    var max = Math.max.apply(null, weeks.map(function (w) { return w.closingBalance; }).concat([state.balance, state.safetyBuffer]));
    var min = Math.min.apply(null, weeks.map(function (w) { return w.closingBalance; }).concat([0]));
    var width = 1040, height = 260, padL = 92, padR = 24, padT = 34, padB = 34;
    var stepX = (width - padL - padR) / (weeks.length - 1);
    function y(v) { return height - padB - ((v - min) / (max - min || 1)) * (height - padT - padB); }
    function compact(v) {
      return "R$ " + Math.round(v / 1000) + " mil";
    }
    function weekDate(i) {
      var d = new Date();
      d.setDate(d.getDate() + i * 7);
      return ("0" + d.getDate()).slice(-2) + "/" + ("0" + (d.getMonth() + 1)).slice(-2);
    }
    var points = weeks.map(function (w, i) { return { x: padL + i * stepX, y: y(w.closingBalance), w: w }; });
    var path = points.map(function (p, i) { return (i === 0 ? "M" : "L") + p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
    var area = path + " L" + points[points.length - 1].x + "," + (height - padB) + " L" + points[0].x + "," + (height - padB) + " Z";
    var lowest = weeks.reduce(function (m, w) { return w.closingBalance < m.closingBalance ? w : m; }, weeks[0]);
    var floorY = y(state.safetyBuffer);

    // Y axis: gridlines with values, so the chart answers "how much".
    var ticks = "";
    for (var t = 0; t <= 4; t++) {
      var v = min + (max - min) * t / 4;
      ticks += '<line x1="' + padL + '" x2="' + (width - padR) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#e6eaed"/>' +
        '<text x="' + (padL - 10) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-size="12" fill="#5f6b73">' + compact(v) + "</text>";
    }
    var dots = points.map(function (p, i) {
      var isLow = p.w.week === lowest.week;
      var below = p.w.closingBalance < state.safetyBuffer;
      var labelY = p.y < floorY ? p.y - 14 : p.y + 22;
      return '<circle cx="' + p.x + '" cy="' + p.y + '" r="' + (isLow ? 6 : 4) + '" fill="' + (below ? "#c2271b" : "#0a63d1") + '">' +
        "<title>" + weekDate(i) + " (semana " + p.w.week + "): " + F.formatBRL(p.w.closingBalance) + "</title></circle>" +
        (isLow ? '<text x="' + p.x + '" y="' + labelY + '" text-anchor="middle" font-size="13" font-weight="700" fill="#c2271b">' +
          F.formatBRL(p.w.closingBalance) + " · " + weekDate(i) + "</text>" : "") +
        (i % 2 === 0 ? '<text x="' + p.x + '" y="' + (height - 10) + '" text-anchor="middle" font-size="12" fill="#5f6b73">' + weekDate(i) + "</text>" : "");
    }).join("");

    el("forecast-chart").innerHTML =
      '<svg viewBox="0 0 ' + width + " " + height + '" width="100%" role="img" aria-label="Forecast de saldo semanal, pior saldo ' +
      F.formatBRL(lowest.closingBalance) + " na semana " + lowest.week + '">' +
      '<defs><clipPath id="below-floor"><rect x="' + padL + '" y="' + floorY + '" width="' + (width - padL - padR) + '" height="' + (height - padB - floorY) + '"/></clipPath></defs>' +
      ticks +
      '<path d="' + area + '" fill="rgba(10,99,209,.10)"/>' +
      '<path d="' + area + '" fill="rgba(194,39,27,.16)" clip-path="url(#below-floor)"/>' +
      '<line x1="' + padL + '" x2="' + (width - padR) + '" y1="' + floorY + '" y2="' + floorY + '" stroke="#c2271b" stroke-dasharray="6 5" stroke-width="1.5"/>' +
      '<text x="' + (width - padR) + '" y="' + (floorY - 8) + '" text-anchor="end" font-size="12" font-weight="600" fill="#c2271b">piso de segurança ' +
      F.formatBRL(state.safetyBuffer) + "</text>" +
      '<path d="' + path + '" fill="none" stroke="#0a63d1" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>' + dots + "</svg>";
    var simulating = scenario.anticipate || scenario.delayDays || scenario.collectOverdue;
    el("scenario-label").textContent = scenarioName() +
      (simulating ? " — simulação: nenhum dinheiro se move. Gráfico, indicadores e prescrição usam o mesmo cenário."
                  : " — vencidos fora do forecast (recuperação zero assumida). Simule a cobrança para ver o efeito da régua.");
    el("forecast-note").textContent = scenario.anticipate
      ? "Simulando antecipação a " + (state.anticipationRate * 100).toFixed(1).replace(".", ",") + "% a.m. Para executar de verdade, use a alavanca na prescrição abaixo."
      : "";
  }

  function renderPrescription() {
    // Prescription is about the real state, not the simulated one:
    // simulating that collection works does not collect anything.
    var pf = F.prescriptiveForecast(state, 13, {});
    var pfSim = F.prescriptiveForecast(state, 13, scenario);
    var simulating = scenario.anticipate || scenario.delayDays || scenario.collectOverdue;
    if (pf.gap <= 0) {
      el("prescription").innerHTML = '<p class="hint">No estado real, o caixa fica acima do piso de ' + F.formatBRL(pf.buffer) + " nas 13 semanas. Nenhuma alavanca necessária.</p>";
      return;
    }
    var simNote = simulating
      ? '<p class="hint">' + (pfSim.gap <= 0
          ? "No cenário simulado o buraco fecha — mas simulação não executa nada. A ação real continua sendo uma das alavancas abaixo."
          : "No cenário simulado o buraco seria de " + F.formatBRL(pfSim.gap) + ". A prescrição abaixo é do estado real.") + "</p>"
      : "";
    var leverActions = {
      "cobrar-vencidos": '<button data-goto="receber" data-anchor="collection">Abrir régua de cobrança</button>',
      "antecipar-ur-livre": '<button class="approve" data-execute-anticipation="1">Antecipar agora</button>',
      "negociar-fornecedor": '<button data-lever-request="Renegociação via risco sacado solicitada">Solicitar risco sacado</button>',
      "capital-giro": '<button data-lever-request="Contratação de capital de giro solicitada">Contratar giro</button>',
      "cheque-especial": "",
    };
    var levers = pf.levers.map(function (l, i) {
      var action = leverActions[l.id] || "";
      var confirm = "";
      if (l.id === "antecipar-ur-livre" && confirmAnticipation && !state.anticipationExecuted) {
        var free = F.agendaSummary(state.receivables).reduce(function (sum, u) { return sum + u.free; }, 0);
        var gross = Math.min(free, pf.gap || free);
        var ant = F.anticipation(gross, state.anticipationRate, 30);
        confirm = '<div class="confirm-box" style="color:var(--ink);background:var(--primary-soft);border-color:#c4dcf7">' +
          "Executar de verdade: antecipar " + F.formatBRL(gross) + " da parcela livre a " +
          (state.anticipationRate * 100).toFixed(1).replace(".", ",") + "% a.m. · desconto " + F.formatBRL(ant.discount) +
          " · <b>" + F.formatBRL(ant.net) + " caem hoje</b>. Operação financeira não tem desfazer." +
          '<div class="actions"><button class="approve" data-confirm-anticipation="' + gross + '">Confirmar antecipação</button>' +
          '<button data-cancel-anticipation="1">Voltar</button></div></div>';
      }
      return '<div class="lever"><div><div class="main"><span class="rank">' + (i + 1) + "</span>" + l.title + "</div>" +
        '<div class="meta">' + l.detail + "</div>" +
        (action ? '<div class="actions" style="margin-top:9px">' + action + "</div>" : "") + confirm + "</div>" +
        '<div class="cost">custo <b>' + (l.cost > 0 ? F.formatBRL(l.cost) : "R$ 0") + "</b>cobre " + F.formatBRL(l.covers) + " do buraco</div></div>";
    }).join("");
    el("prescription").innerHTML =
      '<h3 style="margin:16px 0 4px;font-size:14px">Prescrição: fechar o buraco de ' + F.formatBRL(pf.gap) +
      " da semana " + pf.tightWeek + " (estado real)</h3>" + simNote +
      '<p class="hint">Ordenadas da mais barata para a mais cara. Simular é nos toggles acima; executar é aqui.</p>' + levers;
    el("prescription").querySelectorAll("[data-goto]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.dataset.goto);
        var t = el(btn.dataset.anchor);
        if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    el("prescription").querySelectorAll("[data-lever-request]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        log(btn.dataset.leverRequest);
        toast(btn.dataset.leverRequest + " — registrado na auditoria.");
        render();
      });
    });
    el("prescription").querySelectorAll("[data-execute-anticipation]").forEach(function (btn) {
      btn.addEventListener("click", function () { confirmAnticipation = true; render(); });
    });
    el("prescription").querySelectorAll("[data-cancel-anticipation]").forEach(function (btn) {
      btn.addEventListener("click", function () { confirmAnticipation = false; render(); });
    });
    el("prescription").querySelectorAll("[data-confirm-anticipation]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        executeAnticipation(Number(btn.dataset.confirmAnticipation));
      });
    });
  }

  function executeAnticipation(gross) {
    var freeTotal = F.agendaSummary(state.receivables).reduce(function (sum, u) { return sum + u.free; }, 0);
    gross = Math.min(gross, freeTotal);
    if (gross <= 0) return;
    var ant = F.anticipation(gross, state.anticipationRate, 30);
    state.receivables.forEach(function (r) {
      if (r.type !== "cartao" || r.status !== "open") return;
      var encumberedAbs = r.amount * (r.encumberedPct || 0);
      var free = r.amount - encumberedAbs;
      var share = freeTotal ? gross * (free / freeTotal) : 0;
      r.amount = Math.round(r.amount - share);
      r.encumberedPct = r.amount > 0 ? encumberedAbs / r.amount : 0;
      if (r.amount <= encumberedAbs + 1) r.encumberedPct = 1;
    });
    var prev = state.anticipationExecuted || { gross: 0, discount: 0, net: 0 };
    state.anticipationExecuted = {
      gross: prev.gross + gross, discount: prev.discount + ant.discount, net: prev.net + ant.net,
    };
    state.balance += ant.net;
    scenario.anticipate = false;
    el("anticipate-toggle").checked = false;
    confirmAnticipation = false;
    log("Antecipação executada: " + F.formatBRL(gross) + " brutos da parcela livre · desconto " +
      F.formatBRL(ant.discount) + " · " + F.formatBRL(ant.net) + " creditados hoje · restante segue no vencimento");
    toast("Antecipação executada: " + F.formatBRL(ant.net) + " caíram hoje.");
    render();
  }

  function renderPayables() {
    var visible = state.payables.filter(function (p) { return p.status === "pending" || p.status === "approved"; })
      .sort(function (a, b) {
        var ra = F.payableRisks(a, state.payables).length, rb = F.payableRisks(b, state.payables).length;
        return rb - ra || a.dueInDays - b.dueInDays;
      });
    el("payables").innerHTML = visible.map(function (p) {
      var risks = F.payableRisks(p, state.payables);
      var tier = F.approvalTier(p.amount, state.policy);
      var auth = F.canApprove(role, p.amount, state.policy);
      var tags = risks.map(function (r) { return '<span class="tag risk">' + riskLabels[r] + "</span>"; }).join("");
      var actions = "";
      if (p.status === "approved") {
        actions = '<span class="tag tier">aprovado</span>';
      } else if (readOnly()) {
        actions = '<span class="tag status">aguardando aprovação</span>';
      } else if (confirmId === p.id) {
        actions = '<div class="confirm-box">⚠ ' + risks.map(function (r) { return riskLabels[r]; }).join(", ") +
          ". Aprovar mesmo assim registra sua decisão na auditoria." +
          '<div class="actions"><button class="approve" data-confirm="' + p.id + '">Confirmar aprovação</button>' +
          '<button data-cancel="1">Cancelar</button></div></div>';
      } else if (rejectId === p.id) {
        actions = '<div class="confirm-box reject-box">Rejeitar exige motivo — fica registrado na auditoria e quem solicitou é notificado.' +
          '<div class="actions"><select data-reject-reason="' + p.id + '" aria-label="Motivo da rejeição">' +
          '<option value="duplicidade confirmada">Duplicidade confirmada</option>' +
          '<option value="nota divergente do pedido/recebimento">Nota divergente</option>' +
          '<option value="dados bancários não conferem">Dados bancários não conferem</option>' +
          '<option value="solicitação indevida">Solicitação indevida</option></select>' +
          '<button class="approve" data-confirm-reject="' + p.id + '">Confirmar rejeição</button>' +
          '<button data-cancel-reject="1">Voltar</button></div></div>';
      } else if (!auth.allowed && p.forwarded) {
        actions = '<div class="actions"><span class="tag tier">encaminhado — aguardando ' +
          (tier === "manager" ? "tesouraria" : "CFO") + '</span>' +
          '<button data-reject="' + p.id + '">Rejeitar</button></div>';
      } else if (!auth.allowed) {
        // Authority limits approving, not blocking: anyone operating the
        // queue can reject with a reason, whatever the amount.
        actions = '<div class="actions"><button data-forward="' + p.id + '">Encaminhar para aprovação</button>' +
          '<button data-reject="' + p.id + '">Rejeitar</button></div>' +
          '<div class="meta">' + auth.reason + "</div>";
      } else {
        actions = '<div class="actions"><button class="approve" data-approve="' + p.id + '" aria-label="Aprovar ' +
          p.supplier + " " + F.formatBRL(p.amount) + '">Aprovar</button>' +
          '<button data-reject="' + p.id + '">Rejeitar</button></div>';
      }
      var agent = F.policyAgent(p, state.payables);
      var agentLabels = { approve: "Aprovar", review: "Revisar", reject: "Rejeitar" };
      var agentTag = '<div class="agent-rec"><span class="agent-rec-label">Recomendação do agente</span>' +
        '<span class="chip agent-' + agent.recommendation + '">' + agentLabels[agent.recommendation] + "</span></div>" +
        '<div class="meta agent-reason">' + agent.reason + "</div>";
      var chips = '<span class="chip">' + p.invoice + '</span><span class="chip">' + p.method + "</span>" +
        (p.match ? '<span class="chip">conferência: ' + p.match + "</span>" : "") +
        (p.dda ? '<span class="chip">DDA</span>' : "") +
        (p.riscoSacado ? '<span class="chip">risco sacado</span>' : "");
      return '<div class="row table-row" data-row="' + p.id + '">' +
        '<div class="cell-main"><div class="main"><button class="detail-link" data-detail-payable="' + p.id + '">' + p.supplier + "</button></div>" +
        '<div class="chips">' + chips + "</div></div>" +
        '<div class="cell">vence em ' + p.dueInDays + " dias</div>" +
        '<div class="cell">' + (tags || '<span class="chip ok">sem alerta</span>') +
        '<div class="chips"><span class="chip">' + tierLabels[tier] + "</span></div></div>" +
        '<div class="amount">' + F.formatBRL(p.amount) + "</div>" +
        '<div class="cell-actions">' + agentTag + actions + "</div></div>";
    }).join("");
    el("payables").innerHTML = visible.length
      ? '<div class="table-head"><span>Fornecedor</span><span>Vencimento</span><span>Risco · alçada</span><span class="num">Valor</span><span>Ação</span></div>' +
        el("payables").innerHTML
      : '<p class="hint">Nada aguardando aprovação.</p>';

    el("payables").querySelectorAll("[data-approve]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = state.payables.find(function (x) { return x.id === btn.dataset.approve; });
        if (F.payableRisks(p, state.payables).length) { confirmId = p.id; render(); }
        else decide(p, "approved");
      });
    });
    el("payables").querySelectorAll("[data-confirm]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = state.payables.find(function (x) { return x.id === btn.dataset.confirm; });
        confirmId = null;
        decide(p, "approved", true);
      });
    });
    el("payables").querySelectorAll("[data-cancel]").forEach(function (btn) {
      btn.addEventListener("click", function () { confirmId = null; render(); });
    });
    el("payables").querySelectorAll("[data-reject]").forEach(function (btn) {
      btn.addEventListener("click", function () { rejectId = btn.dataset.reject; confirmId = null; render(); });
    });
    el("payables").querySelectorAll("[data-cancel-reject]").forEach(function (btn) {
      btn.addEventListener("click", function () { rejectId = null; render(); });
    });
    el("payables").querySelectorAll("[data-confirm-reject]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var sel = el("payables").querySelector('[data-reject-reason="' + btn.dataset.confirmReject + '"]');
        var p = state.payables.find(function (x) { return x.id === btn.dataset.confirmReject; });
        rejectId = null;
        decide(p, "rejected", false, sel ? sel.value : "");
      });
    });
    el("payables").querySelectorAll("[data-forward]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = state.payables.find(function (x) { return x.id === btn.dataset.forward; });
        p.forwarded = true;
        log("Pagamento encaminhado para aprovação: " + p.supplier + " · " + F.formatBRL(p.amount));
        toast("Encaminhado: " + p.supplier + " · " + F.formatBRL(p.amount), function () {
          p.forwarded = false;
          log("Encaminhamento desfeito: " + p.supplier + " · " + p.invoice);
        });
        render();
      });
    });
  }

  function decide(p, status, withRisk, reason) {
    var previous = p.status;
    p.status = status;
    log((status === "approved" ? "Pagamento aprovado" : "Pagamento rejeitado") +
      (withRisk ? " (com alerta confirmado)" : "") +
      (reason ? " — motivo: " + reason : "") +
      ": " + p.supplier + " · " + p.invoice + " · " + F.formatBRL(p.amount));
    toast((status === "approved" ? "Aprovado" : "Rejeitado") + ": " + p.supplier + " · " + F.formatBRL(p.amount), function () {
      p.status = previous;
      log("Decisão desfeita: " + p.supplier + " · " + p.invoice);
    });
    render();
  }

  function renderReceivables() {
    var open = state.receivables.filter(function (r) { return r.status === "open"; });
    el("receivables").innerHTML = open.map(function (r) {
      var chips = '<span class="chip">' + typeLabels[r.type] + "</span>";
      if (r.type === "cartao") {
        var ant = F.anticipation(r.amount, state.anticipationRate, r.dueInDays);
        chips += '<span class="chip">antecipar libera ' + F.formatBRL(ant.net) + "</span>";
      }
      if (r.finePct) {
        var today = F.cobvAmount(r, 0);
        chips += '<span class="chip">pagando hoje: ' + F.formatBRL(today.total) + "</span>";
      }
      var overdue = r.dueInDays < 0;
      var dueNote = overdue
        ? '<span class="overdue">vencido há ' + Math.abs(r.dueInDays) + " dias</span>"
        : "vence em " + r.dueInDays + " dias";
      var pixBtn = (!readOnly() && r.type === "pix-cobranca")
        ? '<div class="actions" style="margin-top:8px"><button class="ghost" data-simulate-pix="' + r.id + '">Simular chegada do Pix (baixa automática)</button></div>' : "";
      return '<div class="row table-row recv-row"><div class="cell-main"><div class="main"><button class="detail-link" data-detail-receivable="' + r.id + '">' + r.payer + "</button></div>" +
        '<div class="chips">' + chips + "</div>" + pixBtn + '</div><div class="cell">' + dueNote + "</div>" +
        '<div class="amount">' + F.formatBRL(r.amount) + "</div></div>";
    }).join("");
    if (open.length) {
      var ag = F.aging(state.receivables);
      var agTotal = ag.current + ag.late1to15 + ag.late16to30 + ag.lateOver30;
      var conc = F.concentration(state.receivables);
      function seg(value, color, label) {
        if (!value) return "";
        var pct = Math.max(4, Math.round(value / agTotal * 100));
        return '<div class="aging-seg" style="width:' + pct + "%;background:" + color + '" title="' + label + ": " + F.formatBRL(value) + '"></div>';
      }
      var agingHtml = '<div class="aging"><div class="aging-bar">' +
        seg(ag.current, "#a4eb71", "A vencer") + seg(ag.late1to15, "#f0b429", "Vencido 1–15d") +
        seg(ag.late16to30, "#e07b39", "Vencido 16–30d") + seg(ag.lateOver30, "#c2271b", "Vencido +30d") + "</div>" +
        '<div class="chips">' +
        '<span class="chip">a vencer ' + F.formatBRL(ag.current) + "</span>" +
        (ag.late1to15 ? '<span class="chip">1–15d ' + F.formatBRL(ag.late1to15) + "</span>" : "") +
        (ag.late16to30 ? '<span class="chip">16–30d ' + F.formatBRL(ag.late16to30) + "</span>" : "") +
        (ag.lateOver30 ? '<span class="chip">+30d ' + F.formatBRL(ag.lateOver30) + "</span>" : "") +
        (conc.top ? '<span class="chip">maior cliente: ' + conc.top.payer + " · " + Math.round(conc.top.share * 100) + "% do a receber</span>" : "") +
        "</div></div>";
      el("receivables").innerHTML = agingHtml +
        '<div class="table-head recv-head"><span>Cliente</span><span>Vencimento</span><span class="num">Valor</span></div>' +
        el("receivables").innerHTML;
    }
    el("receivables").querySelectorAll("[data-simulate-pix]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var r = state.receivables.find(function (x) { return x.id === btn.dataset.simulatePix; });
        r.status = "paid";
        state.balance += r.amount;
        log("Baixa automática: Pix recebido e conciliado pelo txid " + (r.txid || "—") + " · " + r.payer + " · " + F.formatBRL(r.amount));
        toast("Pix conciliado e baixado: " + r.payer + " · " + F.formatBRL(r.amount), function () {
          r.status = "open"; state.balance -= r.amount;
          log("Baixa desfeita: " + r.payer);
        });
        render();
      });
    });
  }

  function renderWorkingCapital() {
    var wc = F.workingCapital(state);
    el("working-capital").innerHTML = [
      ["Prazo para receber (DSO)", Math.round(wc.dso) + " dias", "Recebíveis abertos ÷ receita mensal"],
      ["Estoque", wc.inventoryDays + " dias", "Premissa da operação"],
      ["Prazo para pagar (DPO)", Math.round(wc.dpo) + " dias", "Contas a pagar abertas ÷ custos mensais"],
      ["Ciclo de conversão de caixa", Math.round(wc.cashConversionCycle) + " dias", "Receber + estoque − pagar"],
    ].map(function (k) {
      return '<div class="kpi"><div class="label">' + k[0] +
        ' <button type="button" class="info-btn" aria-label="Como é calculado" data-info="' + k[2] + '">i</button></div>' +
        '<div class="value">' + k[1] + "</div></div>";
    }).join("");
    el("wc-note").textContent =
      "Cada dia a menos no prazo de recebimento libera cerca de " + F.formatBRL(wc.cashPerDayOfDso) +
      " de caixa — régua de cobrança e Pix cobrança são produto de capital de giro, não só de cobrança.";
  }

  function renderAgenda() {
    var freeTotal = F.agendaSummary(state.receivables).reduce(function (sum, u) { return sum + u.free; }, 0);
    var agendaAction = readOnly() || !freeTotal
      ? (state.anticipationExecuted ? '<p><span class="tag tier">antecipação executada: ' + F.formatBRL(state.anticipationExecuted.net) + " creditados</span></p>" : "")
      : '<div class="buffer-control"><label for="agenda-amount">Antecipar (R$)</label>' +
        '<input id="agenda-amount" type="number" min="0" max="' + Math.round(freeTotal) + '" step="1000" value="' + Math.round(freeTotal) + '" />' +
        '<span class="hint" id="agenda-preview"></span>' +
        '<button class="approve" data-agenda-anticipate="1">Antecipar</button></div>' +
        (state.anticipationExecuted ? '<p><span class="tag tier">já antecipado: ' + F.formatBRL(state.anticipationExecuted.net) + " creditados</span></p>" : "");
    el("agenda").innerHTML = agendaAction + F.agendaSummary(state.receivables).map(function (u) {
      return '<div class="row"><div><div class="main">' + u.unit + "</div>" +
        '<div class="meta">bruto ' + F.formatBRL(u.gross) + " · com gravame " + F.formatBRL(u.encumbered) +
        " · livre " + F.formatBRL(u.free) + "</div></div>" +
        '<div class="amount">' + F.formatBRL(u.free) + " livres</div></div>";
    }).join("");
    var amountInput = el("agenda-amount");
    function agendaPreview() {
      var gross = Math.min(Math.max(0, Number(amountInput.value) || 0), freeTotal);
      var ant = F.anticipation(gross, state.anticipationRate, 30);
      el("agenda-preview").textContent = "de " + F.formatBRL(freeTotal) + " livres · desconto " +
        F.formatBRL(ant.discount) + " · caem hoje " + F.formatBRL(ant.net);
    }
    if (amountInput) { amountInput.addEventListener("input", agendaPreview); agendaPreview(); }
    el("agenda").querySelectorAll("[data-agenda-anticipate]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        executeAnticipation(Number(el("agenda-amount").value) || 0);
      });
    });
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
      var dueNote = r.dueInDays >= 0 ? "vence em " + r.dueInDays + "d" : '<span class="overdue">vencido há ' + Math.abs(r.dueInDays) + "d</span>";
      var steps = plan.steps.map(function (step) {
        return "<li><b>" + step.when + "</b> · " + step.channel + " — " + step.message + "</li>";
      }).join("");
      var tooEarly = r.dueInDays > 3;
      var overdueActions = r.dueInDays < 0 && !readOnly()
        ? '<div class="actions" style="margin-top:8px">' +
          (r.promise
            ? '<span class="tag tier">promessa registrada: paga em ' + r.promise + " dias</span>"
            : '<button data-promise="' + r.id + '">Registrar promessa (+3 dias)</button>') +
          '<button data-agreement="' + r.id + '">Propor acordo 3x</button></div>'
        : "";
      var action = readOnly() ? "" : r.cadenceSent
        ? '<span class="tag tier">enviado e registrado</span>' + overdueActions
        : tooEarly
          ? '<span class="tag status">régua começa 3 dias antes do vencimento</span>'
          : '<div class="actions"><button class="approve" data-cadence="' + r.id + '" aria-label="Enviar próximo passo da régua para ' +
            r.payer + '">Enviar próximo passo (' + plan.nextStep.when + ")</button></div>" + overdueActions;
      return '<div class="row"><div><div class="main">' + r.payer + "</div>" +
        '<div class="meta">' + dueNote + " · perfil: " + profileLabels[plan.profile] +
        " · próximo passo " + plan.nextStep.when + " (" + plan.nextStep.channel + ")" +
        " · valor hoje " + F.formatBRL(plan.amountDueToday) + "</div>" +
        '<details class="plan"><summary>Ver mensagens da régua</summary><ol>' + steps + "</ol></details>" +
        action + "</div>" +
        '<div class="amount">' + F.formatBRL(r.amount) + "</div></div>";
    }).join("");
    el("collection").querySelectorAll("[data-promise]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var r = state.receivables.find(function (x) { return x.id === btn.dataset.promise; });
        r.promise = 3;
        log("Promessa de pagamento registrada: " + r.payer + " · " + F.formatBRL(r.amount) + " · paga em 3 dias; se quebrar, régua escala");
        toast("Promessa registrada: " + r.payer + " paga em 3 dias.");
        render();
      });
    });
    el("collection").querySelectorAll("[data-agreement]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var r = state.receivables.find(function (x) { return x.id === btn.dataset.agreement; });
        var total = F.cobvAmount(r, 0).total;
        var installment = Math.round(total / 3);
        r.status = "agreement";
        for (var i = 1; i <= 3; i++) {
          state.receivables.push({
            id: r.id + "-acordo-" + i, payer: r.payer + " (acordo " + i + "/3)",
            type: "pix-cobranca", amount: i === 3 ? total - installment * 2 : installment,
            dueInDays: i * 30, status: "open", finePct: 0.02, lateInterestMonthly: 0.01,
          });
        }
        log("Acordo fechado: " + r.payer + " · " + F.formatBRL(total) + " em 3x de " + F.formatBRL(installment) + " · novas cobranças emitidas");
        toast("Acordo fechado: " + r.payer + " em 3x de " + F.formatBRL(installment) + ".");
        render();
      });
    });
    el("collection").querySelectorAll("[data-cadence]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var r = state.receivables.find(function (x) { return x.id === btn.dataset.cadence; });
        var plan = F.collectionPlan(r);
        r.cadenceSent = true;
        log("Régua de cobrança " + plan.nextStep.when + " enviada via " + plan.nextStep.channel + ": " + r.payer + " · " + F.formatBRL(plan.amountDueToday));
        toast("Régua enviada: " + r.payer + " (" + plan.nextStep.when + ")");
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
    if (!state.auditLog.length) {
      el("audit").innerHTML = '<li class="hint">Nenhuma ação ainda nesta sessão.</li>';
      return;
    }
    el("audit").innerHTML = state.auditLog.map(function (entry) { return "<li>" + entry + "</li>"; }).join("");
  }

  function switchTab(name) {
  
  // (i) progressive disclosure: explanation/methodology on demand.
  // Rule: value, alert, deadline and action never hide behind the (i).
  var infoPop = null;
  function closeInfo() { if (infoPop) { infoPop.remove(); infoPop = null; } }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeInfo(); });
  document.addEventListener("click", function (e) {
    var infoBtn = e.target.closest ? e.target.closest(".info-btn") : null;
    if (infoBtn) {
      var wasOpen = infoPop && infoPop.dataset.for === infoBtn.dataset.info;
      closeInfo();
      if (!wasOpen) {
        infoPop = document.createElement("div");
        infoPop.className = "info-pop";
        infoPop.dataset.for = infoBtn.dataset.info;
        infoPop.textContent = infoBtn.dataset.info;
        document.body.appendChild(infoPop);
        var r = infoBtn.getBoundingClientRect();
        infoPop.style.top = (window.scrollY + r.bottom + 8) + "px";
        infoPop.style.left = Math.max(12, Math.min(window.scrollX + r.left - 12, window.innerWidth - 332)) + "px";
      }
      return;
    }
    if (infoPop && !(e.target.closest && e.target.closest(".info-pop"))) closeInfo();
  });


  // Side panel: full detail on demand, list stays clean.
  function openDrawer(html) {
    el("drawer-body").innerHTML = html;
    el("drawer").hidden = false;
    el("drawer-overlay").hidden = false;
  }
  function closeDrawer() {
    el("drawer").hidden = true;
    el("drawer-overlay").hidden = true;
  }
  function detailRow(label, value) {
    return '<div class="detail-row"><span>' + label + "</span><b>" + value + "</b></div>";
  }
  function payableDetail(p) {
    var risks = F.payableRisks(p, state.payables);
    var tier = F.approvalTier(p.amount, state.policy);
    var riskText = risks.length
      ? risks.map(function (r) { return "⚠ " + riskLabels[r]; }).join("<br>")
      : "✓ Sem alerta de risco";
    return "<h3>" + p.supplier + "</h3>" +
      '<div class="hero-value" style="color:var(--ink);font-size:32px">' + F.formatBRL(p.amount) + "</div>" +
      detailRow("Documento", p.invoice) +
      detailRow("Método", p.method) +
      detailRow("Vencimento", "em " + p.dueInDays + " dias") +
      detailRow("Status", p.status === "approved" ? "Aprovado" : p.forwarded ? "Encaminhado para aprovação" : "Aguardando aprovação") +
      detailRow("Alçada", tierLabels[tier]) +
      (p.match ? detailRow("Conferência pedido×nota×recebimento", p.match) : "") +
      (p.dda ? detailRow("Origem", "Boleto no DDA (débito direto autorizado)") : "") +
      (p.riscoSacado ? detailRow("Risco sacado", "Disponível ao fornecedor") : "") +
      (p.earlyDiscountPct ? detailRow("Desconto por antecipação", (p.earlyDiscountPct * 100).toFixed(1).replace(".", ",") + "%") : "") +
      '<div class="detail-risk">' + riskText + "</div>" +
      '<p class="hint">Ações de aprovar, encaminhar e rejeitar ficam na fila, com a alçada do seu perfil.</p>';
  }
  function receivableDetail(r) {
    var html = "<h3>" + r.payer + "</h3>" +
      '<div class="hero-value" style="color:var(--ink);font-size:32px">' + F.formatBRL(r.amount) + "</div>" +
      detailRow("Tipo", typeLabels[r.type]) +
      detailRow("Vencimento", r.dueInDays < 0 ? "vencido há " + Math.abs(r.dueInDays) + " dias" : "em " + r.dueInDays + " dias");
    if (r.finePct) {
      var today = F.cobvAmount(r, 0);
      html += detailRow("COBV — pagando hoje", F.formatBRL(today.total)) +
        (today.daysLate ? detailRow("Multa + juros", F.formatBRL(today.fine + today.interest)) : "") +
        detailRow("Desconto por antecipação", r.discountPct ? (r.discountPct * 100).toFixed(1).replace(".", ",") + "%" : "—");
    }
    if (r.type === "cartao") {
      var ant = F.anticipation(r.amount, state.anticipationRate, r.dueInDays);
      html += detailRow("Credenciadora · bandeira", (r.acquirer || "—") + " · " + (r.brand || "—")) +
        detailRow("Com gravame", F.formatBRL(r.amount * (r.encumberedPct || 0))) +
        detailRow("Livre para antecipar", F.formatBRL(r.amount * (1 - (r.encumberedPct || 0)))) +
        detailRow("Antecipar hoje libera", F.formatBRL(ant.net) + " (custo " + F.formatBRL(ant.discount) + ")");
    }
    return html;
  }
  document.addEventListener("click", function (e) {
    var pay = e.target.closest ? e.target.closest("[data-detail-payable]") : null;
    var rec = e.target.closest ? e.target.closest("[data-detail-receivable]") : null;
    if (pay) openDrawer(payableDetail(state.payables.find(function (x) { return x.id === pay.dataset.detailPayable; })));
    if (rec) openDrawer(receivableDetail(state.receivables.find(function (x) { return x.id === rec.dataset.detailReceivable; })));
  });
  el("drawer-close").addEventListener("click", closeDrawer);
  el("drawer-overlay").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeDrawer(); });

  document.querySelectorAll(".tabs [data-tab]").forEach(function (btn) {
      btn.classList.toggle("active", btn.dataset.tab === name);
      btn.setAttribute("aria-selected", btn.dataset.tab === name ? "true" : "false");
    });
    document.querySelectorAll("[data-panel]").forEach(function (panel) {
      panel.hidden = panel.dataset.panel !== name;
    });
  }

  var analystLog = [];
  function analystAnswer(topic) {
    var pf = F.prescriptiveForecast(state, scenario, buffer);
    var conc = F.concentration(state.receivables);
    var overdue = state.receivables.filter(function (r) { return r.status === "open" && r.dueInDays < 0; });
    var overdueTotal = overdue.reduce(function (sum, r) { return sum + r.amount; }, 0);
    if (topic === "caixa") {
      return pf.gap > 0
        ? "O caixa fura o piso de " + F.formatBRL(buffer) + " na semana " + pf.tightWeek + ", com buraco de " +
          F.formatBRL(pf.gap) + " e pior saldo de " + F.formatBRL(pf.worstBalance) +
          ". A causa é descasamento: pagamentos concentrados antes das entradas de cartão. A prescrição na aba Caixa ordena as saídas da mais barata para a mais cara."
        : "Com o estado atual, o caixa não fura o piso de " + F.formatBRL(buffer) +
          " nas próximas 13 semanas. Pior saldo projetado: " + F.formatBRL(pf.worstBalance) + ".";
    }
    if (topic === "devem") {
      return conc.top
        ? "Seu maior devedor é " + conc.top.payer + ": " + F.formatBRL(conc.top.amount) + " (" +
          Math.round(conc.top.share * 100) + "% do a receber). Vencidos somam " + F.formatBRL(overdueTotal) +
          " em " + overdue.length + " títulos — a régua de cobrança está na aba Receber."
        : "Nenhum recebível aberto no momento.";
    }
    if (topic === "antecipar") {
      var free = F.agendaSummary(state.receivables).reduce(function (sum, u) { return sum + u.free; }, 0);
      var ant = F.anticipation(Math.min(pf.gap || free, free), state.anticipationRate, 30);
      return free > 0
        ? "Você tem " + F.formatBRL(free) + " livres na agenda de cartão. Antecipar " + F.formatBRL(ant.gross || Math.min(pf.gap || free, free)) +
          " custa " + F.formatBRL(ant.discount) + " de desconto e credita " + F.formatBRL(ant.net) +
          " hoje — bem mais barato que cheque especial. Dá para antecipar só uma parte, na aba Receber."
        : "Não há parcela livre para antecipar agora — o que existe está com gravame.";
    }
    var pending = state.payables.filter(function (x) { return x.status === "pending"; });
    var flagged = pending.filter(function (x) { return F.payableRisks(x, state.payables).length; });
    return pending.length + " pagamentos aguardam aprovação (" +
      F.formatBRL(pending.reduce(function (sum, x) { return sum + x.amount; }, 0)) + "), " +
      flagged.length + " com alerta do Agente de Políticas. A fila priorizada está na Visão geral e o detalhe em Pagar.";
  }
  function askAnalyst(question, topic) {
    var t = topic || (/caixa|aperto|furo|piso/.test(question.toLowerCase()) ? "caixa"
      : /deve|receb|cliente|vencid/.test(question.toLowerCase()) ? "devem"
      : /antecip/.test(question.toLowerCase()) ? "antecipar" : "aprovar");
    analystLog.push({ q: question, a: analystAnswer(t) });
    renderAnalyst();
  }
  function renderAnalyst() {
    var logEl = el("analyst-log");
    if (!logEl) return;
    logEl.innerHTML = analystLog.map(function (entry) {
      return '<div class="analyst-q">' + entry.q + '</div><div class="analyst-a">' + entry.a + "</div>";
    }).join("");
  }

  function render() {
    applyRoleLayout();
    el("company-name").textContent = state.company + " · " + roleLabels[role];
    renderHero();
    renderKpis();
    renderRisk();
    renderQueue();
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


  // (i) progressive disclosure: explanation/methodology on demand.
  // Rule: value, alert, deadline and action never hide behind the (i).
  var infoPop = null;
  function closeInfo() { if (infoPop) { infoPop.remove(); infoPop = null; } }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeInfo(); });
  document.addEventListener("click", function (e) {
    var infoBtn = e.target.closest ? e.target.closest(".info-btn") : null;
    if (infoBtn) {
      var wasOpen = infoPop && infoPop.dataset.for === infoBtn.dataset.info;
      closeInfo();
      if (!wasOpen) {
        infoPop = document.createElement("div");
        infoPop.className = "info-pop";
        infoPop.dataset.for = infoBtn.dataset.info;
        infoPop.textContent = infoBtn.dataset.info;
        document.body.appendChild(infoPop);
        var r = infoBtn.getBoundingClientRect();
        infoPop.style.top = (window.scrollY + r.bottom + 8) + "px";
        infoPop.style.left = Math.max(12, Math.min(window.scrollX + r.left - 12, window.innerWidth - 332)) + "px";
      }
      return;
    }
    if (infoPop && !(e.target.closest && e.target.closest(".info-pop"))) closeInfo();
  });


  // Side panel: full detail on demand, list stays clean.
  function openDrawer(html) {
    el("drawer-body").innerHTML = html;
    el("drawer").hidden = false;
    el("drawer-overlay").hidden = false;
  }
  function closeDrawer() {
    el("drawer").hidden = true;
    el("drawer-overlay").hidden = true;
  }
  function detailRow(label, value) {
    return '<div class="detail-row"><span>' + label + "</span><b>" + value + "</b></div>";
  }
  function payableDetail(p) {
    var risks = F.payableRisks(p, state.payables);
    var tier = F.approvalTier(p.amount, state.policy);
    var riskText = risks.length
      ? risks.map(function (r) { return "⚠ " + riskLabels[r]; }).join("<br>")
      : "✓ Sem alerta de risco";
    return "<h3>" + p.supplier + "</h3>" +
      '<div class="hero-value" style="color:var(--ink);font-size:32px">' + F.formatBRL(p.amount) + "</div>" +
      detailRow("Documento", p.invoice) +
      detailRow("Método", p.method) +
      detailRow("Vencimento", "em " + p.dueInDays + " dias") +
      detailRow("Status", p.status === "approved" ? "Aprovado" : p.forwarded ? "Encaminhado para aprovação" : "Aguardando aprovação") +
      detailRow("Alçada", tierLabels[tier]) +
      (p.match ? detailRow("Conferência pedido×nota×recebimento", p.match) : "") +
      (p.dda ? detailRow("Origem", "Boleto no DDA (débito direto autorizado)") : "") +
      (p.riscoSacado ? detailRow("Risco sacado", "Disponível ao fornecedor") : "") +
      (p.earlyDiscountPct ? detailRow("Desconto por antecipação", (p.earlyDiscountPct * 100).toFixed(1).replace(".", ",") + "%") : "") +
      '<div class="detail-risk">' + riskText + "</div>" +
      '<p class="hint">Ações de aprovar, encaminhar e rejeitar ficam na fila, com a alçada do seu perfil.</p>';
  }
  function receivableDetail(r) {
    var html = "<h3>" + r.payer + "</h3>" +
      '<div class="hero-value" style="color:var(--ink);font-size:32px">' + F.formatBRL(r.amount) + "</div>" +
      detailRow("Tipo", typeLabels[r.type]) +
      detailRow("Vencimento", r.dueInDays < 0 ? "vencido há " + Math.abs(r.dueInDays) + " dias" : "em " + r.dueInDays + " dias");
    if (r.finePct) {
      var today = F.cobvAmount(r, 0);
      html += detailRow("COBV — pagando hoje", F.formatBRL(today.total)) +
        (today.daysLate ? detailRow("Multa + juros", F.formatBRL(today.fine + today.interest)) : "") +
        detailRow("Desconto por antecipação", r.discountPct ? (r.discountPct * 100).toFixed(1).replace(".", ",") + "%" : "—");
    }
    if (r.type === "cartao") {
      var ant = F.anticipation(r.amount, state.anticipationRate, r.dueInDays);
      html += detailRow("Credenciadora · bandeira", (r.acquirer || "—") + " · " + (r.brand || "—")) +
        detailRow("Com gravame", F.formatBRL(r.amount * (r.encumberedPct || 0))) +
        detailRow("Livre para antecipar", F.formatBRL(r.amount * (1 - (r.encumberedPct || 0)))) +
        detailRow("Antecipar hoje libera", F.formatBRL(ant.net) + " (custo " + F.formatBRL(ant.discount) + ")");
    }
    return html;
  }
  document.addEventListener("click", function (e) {
    var pay = e.target.closest ? e.target.closest("[data-detail-payable]") : null;
    var rec = e.target.closest ? e.target.closest("[data-detail-receivable]") : null;
    if (pay) openDrawer(payableDetail(state.payables.find(function (x) { return x.id === pay.dataset.detailPayable; })));
    if (rec) openDrawer(receivableDetail(state.receivables.find(function (x) { return x.id === rec.dataset.detailReceivable; })));
  });
  el("drawer-close").addEventListener("click", closeDrawer);
  el("drawer-overlay").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeDrawer(); });

  document.querySelectorAll(".tabs [data-tab]").forEach(function (btn) {
    btn.addEventListener("click", function () { switchTab(btn.dataset.tab); });
  });

  el("role-select").addEventListener("change", function (event) {
    role = event.target.value;
    confirmId = null;
    log("Perfil alterado para " + role);
    toast("Agora você está vendo como: " + roleLabels[role]);
    applyRoleLayout();
    switchTab(ROLE_CONFIG[role].defaultTab);
    render();
  });

  el("anticipate-toggle").addEventListener("change", function (event) {
    scenario.anticipate = event.target.checked;
    log("Cenário: antecipação " + (scenario.anticipate ? "ligada" : "desligada"));
    render();
  });
  el("buffer-input").addEventListener("change", function (event) {
    var v = Math.max(0, Number(event.target.value) || 0);
    state.safetyBuffer = v;
    log("Piso de segurança alterado para " + F.formatBRL(v));
    toast("Piso de segurança: " + F.formatBRL(v) + " — prescrição recalculada.");
    render();
  });
  el("collect-toggle").addEventListener("change", function (event) {
    scenario.collectOverdue = event.target.checked;
    log("Cenário: recuperação de vencidos " + (scenario.collectOverdue ? "ligada" : "desligada"));
    render();
  });
  el("stress-toggle").addEventListener("change", function (event) {
    scenario.delayDays = event.target.checked ? 15 : 0;
    log("Cenário: atraso de clientes " + (scenario.delayDays ? "de 15 dias ligado" : "desligado"));
    render();
  });

  el("new-charge").addEventListener("input", function (event) {
    var form = new FormData(event.currentTarget);
    var amount = Number(form.get("amount")), days = Number(form.get("dueInDays"));
    el("charge-preview").textContent = amount > 0
      ? "Prévia: cobrança Pix de " + F.formatBRL(amount) + " vencendo em " + (days || 0) +
        " dias, com multa de 2% e juros de 1% a.m. calculados na leitura do QR Code."
      : "";
  });
  document.querySelectorAll("[data-question]").forEach(function (btn) {
    btn.addEventListener("click", function () { askAnalyst(btn.textContent, btn.dataset.question); });
  });
  el("analyst-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var q = el("analyst-input").value.trim();
    if (!q) return;
    el("analyst-input").value = "";
    askAnalyst(q);
  });
  el("new-charge").addEventListener("submit", function (event) {
    event.preventDefault();
    if (readOnly()) { toast("Perfil somente leitura: emissão desabilitada."); return; }
    var form = new FormData(event.target);
    var charge = {
      id: "r" + Date.now(),
      payer: String(form.get("payer")),
      type: "pix-cobranca",
      amount: Number(form.get("amount")),
      dueInDays: Number(form.get("dueInDays")),
      status: "open",
      finePct: 0.02,
      lateInterestMonthly: 0.01,
    };
    state.receivables.push(charge);
    log("Cobrança Pix emitida: " + charge.payer + " · " + F.formatBRL(charge.amount) + " · vence em " + charge.dueInDays + " dias");
    toast("Cobrança emitida: " + charge.payer + " · " + F.formatBRL(charge.amount));
    event.target.reset();
    el("charge-preview").textContent = "";
    render();
  });

  el("export-audit").addEventListener("click", function () {
    var blob = new Blob([state.auditLog.join("\n") || "Sem ações nesta sessão."], { type: "text/plain" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "trilha-de-auditoria.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  render();
})();
