# Learning log — what I knew, what I learned, what I still don't

This prototype was built in December 2026 specifically for a Product
Director process at a Latin American corporate payments platform, covering
a payment account (Pix), payables and receivables in Brazil.

My background is cards, digital banking, Pix/Open Finance and BaaS. B2B
payables and receivables are my honest gap: I have led the rails and the
account side, not the AP/AR operation of a finance team. Rather than hide
that, I used the build to close part of it. This log records how.

## What I already knew from the rails side

- Pix and Open Finance product mechanics, limits, fraud controls and BCB
  rule-making, from leading CaaS/Open Finance/Pix at a large bank.
- Card issuing/processing economics and BaaS partnerships, from the
  processor side.
- P&L ownership, pricing and unit economics at consumer scale.

## What I learned building this

- **Pix cobrança com vencimento (COBV) is a different product from a Pix
  transfer.** The dynamic QR code carries debtor, due date, fine, late
  interest and early-payment discount, and the amount is computed when the
  payer reads the code. The txid is what makes reconciliation automatic
  instead of spreadsheet archaeology. Implemented in `cobvAmount`.
- **Collections is a cadence problem before it is a credit problem.**
  Friction delinquency (forgot, expired boleto, no easy reissue) dominates
  the first days overdue and is cured by reminders and a Pix reissue;
  structural delinquency needs renegotiation, negativação/protesto and
  legal. The régua in `collectionAction` encodes that escalation.
- **Card receivables are registered assets, not acquirer promises.** Since
  the BCB receivables-registration regime, settlement units (URs) are
  recorded with authorized registrars (Núclea/CIP, CERC, TAG, B3); the
  merchant controls who sees the agenda (opt-in) and only the unencumbered
  share can be anticipated or pledged elsewhere. Modeled in
  `agendaSummary`.
- **Risco sacado prices the anchor, not the supplier.** In reverse
  factoring the supplier anticipates at a rate based on the buyer's credit
  after the buyer confirms the invoice, keeping its own payment term. The
  saving vs. discounting alone is the product. Modeled in `riscoSacado`.
  (Accounting and tax treatment in Brazil is contested — Americanas made
  that famous — so transparency of the obligation is a product feature,
  not a footnote.)
- **Payables controls live before payment.** Three-way match (purchase
  order × NF-e × goods receipt), DDA boleto visibility against the CNPJ,
  duplicate-invoice and supplier bank-account-change flags, and approval
  tiers are the control layer; paying is the easy part.
- **Duplicata escritural changes the receivables game in 2026–2028.**
  Book-entry duplicates (Lei 13.775/2018, BCB Res. 339/2023) began
  operating in 2026 with B3, CERC and Núclea as escrituradoras; financial
  institutions will only negotiate mercantile receivables in this form,
  phased by issuer size from 2027. Whoever owns the account where the
  duplicate is issued, accepted and paid owns the credit data.
- **DSO/DPO/CCC is the shared language.** Every day of DSO removed
  releases roughly a day of revenue in cash. That sentence connects
  collections product decisions to the CFO's working-capital target.

## What I still don't know (and would hire/learn first)

- ERP integration reality: CNAB remessa/retorno still runs much of Brazil's
  AP/AR; API coverage by ERP and bank is uneven, and onboarding a finance
  team is a change-management sale, not a feature launch.
- Boleto economics in detail: registration fees, protest costs and timing,
  and when hybrid boleto+Pix beats pure Pix cobrança by segment.
- Credit underwriting on receivables: dilution, returns, chargebacks and
  concentration limits by payer — the loss drivers behind anticipation
  pricing.
- How Clara Conta customers actually behave today: which line brings the
  account, where reconciliation still breaks, and what the current owners
  have already tried. That is week-one listening, not assumption.

## Sources used

- Pix cobrança / dynamic QR: Mercado Pago and Pluggy explainers on COBV,
  built on the BCB Pix API specification.
- Receivables registration: Cielo and Stone explainers; B3 operations
  manual for card receivables (BCB Res. 264, CMN Res. 4.734).
- Duplicata escritural: Neofin/Akrual analyses of Lei 13.775/2018 and BCB
  Res. 339/2023, 540/2025.
- Risco sacado: FECAP and CVM circular references; Qive/Rivet market
  explainers.
- Open Finance payment initiation for AP: Openi/Alcance explainers.
