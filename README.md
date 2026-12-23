# Clara Conta (prototype)

Conta, pagamentos e recebíveis com IA · protótipo independente

A working prototype of the product I would want a Brazilian company to open
every morning: its payment account, its payables and its receivables in one
place, with a 13-week cash forecast that reacts to every decision.

Built in December 2026 as a hands-on product exercise, with AI coding
assistance, on sample data. Independent prototype — no affiliation with
Clara, no real customer data, no production rails.

**Live demo:** https://bruno-o-costa.github.io/clara-conta-cashflow-cockpit/

## The product thesis

Corporate cards win the spend. The account wins the company. A business that
receives Pix charges, boletos and card settlements into the same account it
pays suppliers from stops reconciling three systems — and the platform earns
deposits, payment volume and the data to underwrite credit on receivables.

The three product lines only compound if the customer sees them as one cash
position. So the home screen is not a balance; it is a forecast, plus the
decisions that change it:

- **Account & Pix** — balance, per-user Pix limits, approval policy by amount.
- **Payables** — approval queue with the three classic AP risk patterns
  flagged before payment: duplicate invoice, supplier bank-account change,
  amount outlier vs. that supplier's history.
- **Receivables** — Pix cobrança, boleto and card settlements, with
  anticipation priced transparently against the alternative the customer
  actually has (overdraft), not against zero. Aging and client
  concentration sit on top of the queue; a payment promise or agreement
  is a state, not a note; Pix charges reconcile themselves by txid when
  the money lands; and anticipation from the UR agenda is partial and
  editable — anticipate the size of the hole, not the whole agenda.
- **AI that shows its work** — a policy agent reviews each payment
  against the company's rules and explains, in plain language, why it
  needs attention; a financial analyst answers questions over the
  company's own cash data. Both are labeled simulations in this
  prototype, and the product rule mirrors the market's: AI signals and
  explains, people decide and move money.
- **Prescriptive forecast (v3)** — 13 weeks against a safety buffer
  (payroll + rent + taxes); when cash dips below it, the product ranks the
  levers that close the gap by cost in BRL per real covered: collect
  overdue titles, anticipate only the unencumbered share of card URs,
  renegotiate supplier terms, working-capital line, overdraft last.
  A stress toggle delays client payments by 15 days.
- **WhatsApp collection cadence (v3)** — messages written out, tone by
  debtor profile (forgot / no cash / structural), one-tap reissue, opt-out,
  every send recorded in the audit trail.
- **Risk transparency (v3)** — the #1 complaint against PJ accounts is
  silent blocking. The prototype shows the PLD/KYC review legibly: reason
  category, deadline, missing documents, partial release protecting
  payroll and taxes, human SLA — without promising unblocking.
- **Insights with the math shown** — every recommendation names its numbers:
  early-pay discount annualized vs. CDI, anticipation cost vs. cheque
  especial, the week cash gets tight. An AI layer the finance team cannot
  audit is an AI layer they switch off.

## Who it is for — UX decisions (v4)

The interface carries no pitch; this section does. Discovery showed the
#1 complaint against PJ accounts is silent blocking, and that free
account + unlimited Pix is a commodity. The product therefore optimizes
for decision, not data display, across four roles — switchable in the
header ("Ver como"), because authority (alçada) is a product rule, not
a label:

- **CFO / owner** — decides: free vs. under-review balance, tight week,
  prescription, approvals waiting on them.
- **Treasury** — owns cash: consistent scenarios (one state drives
  chart, KPIs and prescription), levers priced in BRL, card agenda.
- **Analyst** — operates queues: exceptions first, risk-proportional
  confirmation, forward instead of approve above their authority.
- **External accountant** — read-only: audit trail and export.

Tabs (Visão geral / Pagar / Receber / Caixa / Auditoria) instead of one long
page; home is a prioritized decision queue per role; exhaustive detail
(cadence messages, UR agenda, working capital, audit) sits one layer
down. Feedback happens at the point of action (toast + undo); the audit
trail is the record, not the feedback.

Design decisions after user testing (Dec 22, 2026), each validated before
the next: one protagonist block per profile on the home screen; fixed
color meaning (red = risk/overdue, amber = under review, green =
resolved, blue = action only); three button levels with a single primary
per list; chart paints the below-floor area, labels values and real
dates; desktop queues are tables with short chips, mobile is its own
layout (2x2 KPIs, sticky one-line nav); explanation hides behind (i)
buttons and a side detail panel — value, alert, deadline and action
never do. Simulation is labeled as simulation and never hides the
prescription: the prescription and decision queue always reflect the
real state, and levers execute from the prescription itself. Authority
limits approving, not blocking: anyone operating the queue can reject
with a reason at any amount. The safety floor is a stated recommendation
(payroll + rent + taxes), editable by the manager.

## Run it

Fastest: open the [live demo](https://bruno-o-costa.github.io/clara-conta-cashflow-cockpit/).

Locally, no build step and no dependencies — serve the folder (opening
`index.html` directly will not load the separate CSS/JS in every browser):

```bash
python3 -m http.server 8000
# http://localhost:8000
```

## Test it

The money math lives in `src/finance.js` as pure functions, separated from
the UI so it can be tested without a browser:

```bash
npm test        # node --test tests/finance.test.js
```

Covered: anticipation discounting, overdraft comparison, early-pay
annualized return, weekly forecast bucketing (with and without
anticipation), approval tiers, duplicate/bank-change risk flags,
aging buckets, client concentration ranking, policy-agent
recommendations, and insight generation.

## Structure

```
index.html          page shell
styles.css          styling, no framework
src/data.js         fictional company, payables, receivables
src/finance.js      pure financial logic (tested)
src/app.js          rendering + interactions + audit trail
tests/              node:test suite for finance.js
docs/product-notes.md  decisions, metrics, risks, next steps
docs/learning-log.md   what I knew, what I learned building this, open gaps
docs/guia-de-estudo.md study notes (PT-BR) behind the learning log
docs/glossario.md      PT-BR glossary of domain acronyms (AP, AR, UR...)
```

## What I deliberately left out

- **Real rails.** Pix, boleto and card settlement are simulated. In
  production each line has its own regulatory perimeter (BCB Pix rules,
  boleto registration, receivables registry) and its own failure modes;
  pretending otherwise in a prototype would be dishonest.
- **A backend.** State lives in memory; every action writes to an audit
  trail in the UI because in a payment account the audit trail *is* a
  product feature, not a log file.
- **A framework.** Vanilla JS keeps the prototype reviewable end-to-end in
  one sitting — the point is product and financial logic, not tooling.

## Next steps if this were real

1. Open Finance ingestion so the forecast includes accounts held elsewhere —
   the forecast is only trusted if it is complete.
2. Receivables-backed credit limits priced from actual settlement history,
   with anticipation as the first, simplest credit product.
3. Payables automation from invoice capture (NF-e) with the approval policy
   and risk flags above as the control layer.
4. PF/MEI account expansion reusing the same forecast core with a different
   policy and limits model.

See `docs/product-notes.md` for the reasoning, target metrics and risks.
