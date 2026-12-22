const { test } = require("node:test");
const assert = require("node:assert/strict");
const F = require("../src/finance.js");
const state = require("../src/data.js");

test("anticipation discounts at the monthly rate, pro-rated by days", () => {
  const r = F.anticipation(100000, 0.02, 30);
  assert.ok(Math.abs(r.net - 100000 / 1.02) < 0.01);
  assert.ok(Math.abs(r.discount - (100000 - 100000 / 1.02)) < 0.01);
});

test("anticipation is a no-op for zero days or zero amount", () => {
  assert.equal(F.anticipation(50000, 0.02, 0).net, 50000);
  assert.equal(F.anticipation(0, 0.02, 30).discount, 0);
});

test("anticipating card receivables is far cheaper than overdraft", () => {
  const ant = F.anticipation(261200, 0.019, 30).discount;
  const od = F.overdraftCost(261200, 0.079, 30);
  assert.ok(ant < od / 3, `anticipation ${ant} should be < 1/3 of overdraft ${od}`);
});

test("early-pay discount annualizes above CDI for the sample supplier", () => {
  const ret = F.earlyPayAnnualizedReturn(0.02, 4);
  assert.ok(ret > state.cdiAnnual);
  assert.equal(F.earlyPayAnnualizedReturn(0, 10), 0);
});

test("forecast buckets inflows and outflows by week and tracks balance", () => {
  const weeks = F.forecast(
    100000,
    [{ amount: 50000, dueInDays: 3, status: "open" }],
    [{ amount: 20000, dueInDays: 10, status: "approved" }],
    4,
    {}
  );
  assert.equal(weeks[0].closingBalance, 150000);
  assert.equal(weeks[1].closingBalance, 130000);
  assert.equal(weeks[3].closingBalance, 130000);
});

test("forecast with anticipation pulls receivables to today at net value", () => {
  const weeks = F.forecast(
    0,
    [{ amount: 100000, dueInDays: 28, status: "open" }],
    [],
    6,
    { anticipate: true, anticipationRate: 0.02 }
  );
  assert.ok(weeks[0].inflow < 100000 && weeks[0].inflow > 97000);
  assert.equal(weeks[4].inflow, 0);
});

test("rejected and paid payables do not move the forecast", () => {
  const weeks = F.forecast(
    100000,
    [],
    [
      { amount: 90000, dueInDays: 1, status: "rejected" },
      { amount: 90000, dueInDays: 1, status: "paid" },
    ],
    2,
    {}
  );
  assert.equal(weeks[0].closingBalance, 100000);
});

test("approval tiers follow the policy thresholds", () => {
  assert.equal(F.approvalTier(3000, state.policy), "auto");
  assert.equal(F.approvalTier(30000, state.policy), "manager");
  assert.equal(F.approvalTier(90000, state.policy), "director");
});

test("duplicate invoice and bank-account change are flagged", () => {
  const dup = state.payables.find((p) => p.id === "p3");
  assert.ok(F.payableRisks(dup, state.payables).includes("duplicate-invoice"));
  const changed = state.payables.find((p) => p.id === "p4");
  assert.ok(F.payableRisks(changed, state.payables).includes("bank-account-changed"));
  const clean = state.payables.find((p) => p.id === "p2");
  assert.deepEqual(F.payableRisks(clean, state.payables), []);
});

test("COBV computes discount early and fine plus interest late", () => {
  const charge = { amount: 100000, dueInDays: 10, finePct: 0.02, lateInterestMonthly: 0.01, earlyDiscountPct: 0.01 };
  assert.equal(F.cobvAmount(charge, 5).total, 99000);
  const late = F.cobvAmount(charge, 25);
  assert.equal(late.daysLate, 15);
  assert.equal(late.fine, 2000);
  assert.ok(Math.abs(late.interest - 500) < 0.01);
  assert.ok(Math.abs(late.total - 102500) < 0.01);
});

test("collection cadence escalates with days overdue", () => {
  const at = (dueInDays) => F.collectionAction({ status: "open", dueInDays });
  assert.equal(at(10), "aguardar");
  assert.equal(at(2), "lembrete pré-vencimento");
  assert.equal(at(-3), "lembrete + 2ª via Pix");
  assert.equal(at(-10), "contato direto + proposta de acordo");
  assert.equal(at(-20), "negativação / protesto");
  assert.equal(at(-45), "cobrança jurídica");
});

test("aging separates current from overdue buckets", () => {
  const age = F.aging(state.receivables);
  assert.ok(age.current > 0);
  assert.equal(age.late1to15, 38700);
  assert.equal(age.late16to30, 52100);
  assert.equal(age.lateOver30, 0);
});

test("agenda summary splits encumbered from free card receivables", () => {
  const units = F.agendaSummary(state.receivables);
  assert.equal(units.length, 2);
  const visa = units.find((u) => u.unit.includes("Visa"));
  assert.equal(visa.gross, 142800);
  assert.ok(Math.abs(visa.encumbered - 57120) < 0.01);
  assert.ok(Math.abs(visa.free - 85680) < 0.01);
});

test("risco sacado is cheaper for the supplier than discounting alone", () => {
  const rs = F.riscoSacado(100000, 60, state.anchorRate, state.supplierOwnRate);
  assert.ok(rs.costViaAnchor < rs.costOnItsOwn);
  assert.ok(rs.supplierSaving > 3000);
  assert.ok(rs.supplierReceives > 97000);
});

test("working capital connects DSO, DPO and the cash cycle", () => {
  const wc = F.workingCapital(state);
  assert.ok(wc.dso > 20 && wc.dso < 30);
  assert.ok(wc.dpo > 15 && wc.dpo < 25);
  assert.ok(Math.abs(wc.cashConversionCycle - (wc.dso + wc.inventoryDays - wc.dpo)) < 0.001);
  assert.ok(wc.cashPerDayOfDso > 30000);
});

test("insights explain themselves with numbers", () => {
  const list = F.insights(state);
  assert.ok(list.length >= 3);
  list.forEach((i) => {
    assert.ok(i.title.length > 0 && i.body.length > 0);
  });
  assert.ok(list.some((i) => i.kind === "risk"));
  assert.ok(list.some((i) => i.kind === "receivables"));
});

test("prescriptive forecast sizes the gap and ranks levers by cost", () => {
  const pf = F.prescriptiveForecast(state, 13, {});
  assert.equal(pf.tightWeek, 3);
  assert.ok(pf.gap > 0, "buffer above the tight-week balance creates a gap");
  assert.ok(Math.abs(pf.gap - (state.safetyBuffer - pf.minBalance)) < 0.01);
  const ids = pf.levers.map((l) => l.id);
  assert.equal(ids[ids.length - 1], "cheque-especial", "overdraft is always the last lever");
  const costs = pf.levers.map((l) => (l.covers > 0 ? l.cost / l.covers : Infinity));
  assert.deepEqual(costs, [...costs].sort((a, b) => a - b), "levers sorted by cost per real covered");
  pf.levers.forEach((l) => assert.ok(l.detail.length > 0 && l.covers > 0));
});

test("prescriptive forecast stress: clients paying 15 days late widens the gap", () => {
  const base = F.prescriptiveForecast(state, 13, {});
  const stressed = F.prescriptiveForecast(state, 13, { delayDays: 15 });
  assert.ok(stressed.minBalance <= base.minBalance);
  assert.ok(stressed.gap >= base.gap);
});

test("anticipating only free UR share is cheaper than overdraft for the gap", () => {
  const pf = F.prescriptiveForecast(state, 13, {});
  const ant = pf.levers.find((l) => l.id === "antecipar-ur-livre");
  const od = pf.levers.find((l) => l.id === "cheque-especial");
  assert.ok(ant && od && ant.cost < od.cost);
});

test("WhatsApp collection plan profiles the debtor and writes the messages", () => {
  const forgot = F.collectionPlan(state.receivables.find((r) => r.id === "r7")); // -9d
  assert.equal(forgot.profile, "sem-caixa");
  const structural = F.collectionPlan(state.receivables.find((r) => r.id === "r8")); // -24d
  assert.equal(structural.profile, "estrutural");
  assert.equal(structural.nextStep.when, "D+15");
  const all = forgot.steps.map((s) => s.message).join(" ");
  assert.ok(all.includes("SAIR"), "opt-out present");
  assert.ok(all.includes("2ª via"), "reissue path present");
  assert.ok(forgot.amountDueToday > 38700, "fine and interest included in amount due today");
});

test("risk status separates available from under-review and counts documents", () => {
  const rs = F.riskStatus(state);
  assert.equal(rs.underReview, 120000);
  assert.equal(rs.available, state.balance - 120000);
  assert.equal(rs.pendingDocuments, 1);
  assert.ok(rs.partialRelease.includes("folha de pagamento"));
  assert.ok(rs.pctUnderReview > 0.2 && rs.pctUnderReview < 0.3);
});

test("role authority: analyst forwards, treasury caps, CFO approves, accountant read-only", () => {
  assert.equal(F.canApprove("analista", 3000, state.policy).allowed, true);
  assert.equal(F.canApprove("analista", 30000, state.policy).allowed, false);
  assert.equal(F.canApprove("tesouraria", 30000, state.policy).allowed, true);
  assert.equal(F.canApprove("tesouraria", 90000, state.policy).allowed, false);
  assert.equal(F.canApprove("cfo", 900000, state.policy).allowed, true);
  assert.equal(F.canApprove("contador", 100, state.policy).allowed, false);
});

test("one state: delay and anticipation move forecast and prescription together", () => {
  const base = F.prescriptiveForecast(state, 13, {});
  const delayed = F.prescriptiveForecast(state, 13, { delayDays: 15 });
  const both = F.prescriptiveForecast(state, 13, { delayDays: 15, anticipate: true });
  assert.ok(delayed.minBalance < base.minBalance);
  assert.ok(both.minBalance > delayed.minBalance, "anticipation lifts the tight week in the same scenario");
  const chart = F.forecast(state.balance, state.receivables, state.payables, 13, {
    delayDays: 15, anticipate: true, anticipationRate: state.anticipationRate,
  });
  assert.equal(Math.round(Math.min(...chart.map((w) => w.closingBalance))), Math.round(both.minBalance));
});


test("risk review only asks for what the institution does not have, deadline collapses when complete", () => {
  const rs = F.riskStatus(state);
  assert.ok(rs.autoValidated.length >= 2);
  assert.ok(!rs.documents.some((d) => /comprovante/i.test(d.name)), "no redundant Pix receipt request");
  assert.ok(rs.deadlineLabel.includes("48h"));
  const complete = JSON.parse(JSON.stringify(state));
  complete.riskReview.documents.forEach((d) => { d.status = "enviado"; });
  const done = F.riskStatus(complete);
  assert.equal(done.pendingDocuments, 0);
  assert.ok(done.deadlineLabel.includes("4h úteis"));
  assert.ok(done.status.includes("documentação completa"));
});

test("overdue titles are excluded from base forecast; collectOverdue simulates 70% recovery in week 1", () => {
  const base = F.forecast(state.balance, state.receivables, state.payables, 13, {});
  const collected = F.forecast(state.balance, state.receivables, state.payables, 13, { collectOverdue: true });
  const overdueTotal = state.receivables
    .filter((r) => r.status === "open" && r.type !== "cartao" && r.dueInDays < 0)
    .reduce((s, r) => s + r.amount, 0);
  assert.ok(overdueTotal > 0);
  assert.equal(Math.round(collected[0].inflow - base[0].inflow), Math.round(overdueTotal * 0.7));
  const pf = F.prescriptiveForecast(state, 13, { collectOverdue: true });
  const pfBase = F.prescriptiveForecast(state, 13, {});
  assert.ok(pf.gap < pfBase.gap, "effective collection shrinks the gap");
});

test("concentration ranks clients by open receivables share", () => {
  const conc = F.concentration(state.receivables);
  assert.ok(conc.top);
  assert.ok(conc.top.share > 0 && conc.top.share < 1);
  assert.equal(conc.ranked[0].payer, conc.top.payer);
  const sumShares = conc.ranked.reduce((s, r) => s + r.share, 0);
  assert.ok(Math.abs(sumShares - 1) < 0.001);
});

test("policy agent recommends reject/review/approve with reasons", () => {
  const dup = state.payables.find((p) => F.payableRisks(p, state.payables).includes("duplicate-invoice"));
  if (dup) assert.equal(F.policyAgent(dup, state.payables).recommendation, "reject");
  const clean = state.payables.find((p) => F.payableRisks(p, state.payables).length === 0);
  assert.equal(F.policyAgent(clean, state.payables).recommendation, "approve");
  assert.ok(F.policyAgent(clean, state.payables).reason.length > 10);
});
