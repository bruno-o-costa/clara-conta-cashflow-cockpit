# Product notes — decisions, metrics, risks

## Why a forecast, not a balance

A balance tells a finance team where they are. A forecast tells them what to
do this week: which supplier to pay early, which receivable to anticipate,
which week needs a conversation with the bank. Every screen in this
prototype exists to move one of three numbers the account owner is
accountable for: deposits, payment volume and revenue per account.

## Decisions and trade-offs

- **Anticipation priced against overdraft, not against zero.** Customers do
  not compare anticipation with doing nothing; they compare it with cheque
  especial and with delaying suppliers. Showing the honest alternative is
  both better product and better conversion.
- **Early-pay return annualized vs. CDI.** A 2% discount for paying 4 days
  early looks small until it is expressed as an annual rate next to the
  yield on idle cash. Same math, decision-grade framing.
- **Risk flags before approval, not reports after payment.** Duplicate
  invoices and supplier bank-account changes are the two most common AP
  fraud/error patterns. They belong in the approval queue, in red, before
  money moves — with the approval tier (auto / manager / director) visible
  on the same row.
- **Explainable insights.** Rule-based, numbers shown. An LLM layer can
  phrase and prioritize later; the underlying claims must stay auditable by
  the customer's finance team and by our own risk and compliance teams.
- **Audit trail as UI.** Every approve/reject/issue action is recorded and
  visible. In a regulated payment account, "who approved this, when" is a
  feature customers ask for in the first enterprise sales call.

## Metrics I would put on the weekly review

Per product line, one target each, plus one view of the whole account:

- **Account & Pix:** active accounts, average deposits per account, Pix
  volume per account, % of accounts receiving into the account (the
  compounding metric).
- **Payables:** payables volume, % paid via Pix vs. boleto, approval cycle
  time, duplicate/fraud flags caught pre-payment.
- **Receivables:** issued volume by rail (Pix cobrança, boleto, card),
  anticipation take-rate and yield, delinquency on boleto.
- **Whole account:** revenue per account, deposits, NPS of the finance
  operator (not only the buyer), support contacts per 1k transactions.

## Risks and regulatory perimeter (Brazil)

- Pix operations sit under BCB rules: limits, fraud monitoring, MED
  (special return mechanism) and participant obligations shape product
  decisions, not just engineering ones.
- Boleto requires registration and clear delinquency/protest policy;
  receivables anticipation touches the receivables registry and, when it
  becomes credit, underwriting and provisioning discipline.
- Supplier bank-account change is a social-engineering vector: confirmation
  must happen out-of-band, and the product should make the safe path the
  easy path.
- Open Finance data improves the forecast and underwriting, and brings
  consent, purpose and data-protection obligations with it.

## What would change my mind

- If customers keep receivables elsewhere despite the account, the
  compounding thesis is wrong and the account is a commodity — then the
  bet should move to payables automation or credit, whichever shows
  retention.
- If anticipation take-rate stays low at honest pricing, the constraint is
  trust or timing, not price — interview before discounting.
