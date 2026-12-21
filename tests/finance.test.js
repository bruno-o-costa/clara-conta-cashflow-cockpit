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
