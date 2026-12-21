# Guia de estudo — payables e receivables B2B (Brasil)

Objetivo: sair do "conheço os rails" para "consigo defender decisão de
produto nas três linhas" na entrevista e no case. Ordem de estudo = ordem
de probabilidade de cair na conversa.

## 1. Receivables — como a empresa recebe

### Pix cobrança (COBV)
- QR dinâmico único por cobrança, com txid, devedor identificado,
  vencimento, multa, juros de mora e desconto por antecipação calculados
  na leitura do código — não na emissão.
- Diferença para QR estático: estático é atalho para a chave, sem
  identificação nem encargos; conciliação vira manual.
- Pergunta de produto: quando Pix cobrança substitui o boleto e quando o
  híbrido (boleto registrado + QR Pix no mesmo título) ganha? Resposta:
  boleto ainda carrega DDA, protesto e hábito do pagador corporativo;
  Pix ganha em liquidação imediata, custo e baixa automática.

### Boleto registrado e DDA
- Boleto registrado gera retorno (CNAB/API) para baixa automática com
  juros/desconto; DDA mostra ao pagador os boletos emitidos contra o CNPJ
  dele — é canal de distribuição e de controle ao mesmo tempo.
- Inadimplência friccional (esquecimento, boleto vencido, 2ª via difícil)
  vs. estrutural (sem caixa): a régua de cobrança trata a primeira com
  lembrete e reemissão Pix; a segunda com acordo, negativação/protesto e
  jurídico.

### Recebíveis de cartão e registro
- UR (unidade de recebíveis): agrupamento por CNPJ, arranjo,
  credenciadora e data de liquidação, registrado em registradora
  autorizada (Núclea/CIP, CERC, TAG, B3) sob Res. BCB 264 / CMN 4.734.
- Opt-in: o lojista decide quem vê a agenda. Gravame: parcela já dada em
  garantia/antecipada não pode ser negociada de novo — só a livre.
- Antecipação avulsa vs. pré-contratada (automática); cancelamento da
  automática tem prazo regulado. Crédito garantido por recebíveis usa a
  mesma agenda.

### Duplicata escritural
- Lei 13.775/2018 + Res. BCB 339/2023; sistemas operando desde 2026
  (B3, CERC, Núclea). Instituições financeiras só negociarão recebíveis
  mercantis nessa forma, escalonado por porte do sacador a partir de 2027.
- Tese: quem emite/aceita/paga a duplicata dentro da conta dona o dado de
  crédito B2B — é a fronteira nova de receivables, não o boleto.

## 2. Payables — como a empresa paga

### Controles antes do pagamento
- Three-way match: pedido de compra × NF-e × recebimento da mercadoria.
  Divergência de valor/quantidade trava antes da aprovação.
- Fraudes clássicas: nota duplicada, troca de conta bancária do
  fornecedor (engenharia social), fornecedor fantasma. Flags na fila de
  aprovação, confirmação out-of-band para troca de conta.
- Alçadas: aprovação automática até X, gerente até Y, diretor acima —
  com segregação de função (quem lança não aprova).

### Execução e integração
- Pix (lote/API), boleto via DDA, TED residual, guias/impostos.
- ERP é o sistema de registro; CNAB remessa/retorno ainda domina, APIs e
  iniciação de pagamento via Open Finance são a fronteira. Onboarding é
  venda de mudança de processo para o time financeiro.

### Risco sacado / supply chain finance
- Fornecedor antecipa precificado no crédito do comprador âncora, que
  confirma a nota e mantém o prazo. Sem coobrigação do fornecedor
  (diferença para desconto de duplicata).
- Contábil/tributário é disputado (caso Americanas; IOF suspenso por
  liminar em 2025/2026): transparência da obrigação é feature.
- Produto: confirmar nota é o ato que cria o ativo financiável — quem
  controla a confirmação controla o programa.

## 3. Capital de giro — a linguagem comum
- DSO (dias para receber), DIO (estoque), DPO (dias para pagar);
  ciclo de conversão = DSO + DIO − DPO.
- Cada dia de DSO ≈ um dia de receita em caixa liberado. Alongar DPO sem
  sufocar fornecedor = risco sacado/desconto dinâmico bem desenhado.
- Métricas por linha: depósitos e volume Pix por conta; volume e ciclo
  de aprovação em payables; volume emitido, take-rate de antecipação e
  inadimplência em receivables; receita por conta no todo.

## Perguntas prováveis e esqueleto de resposta
1. "Você nunca operou AP/AR. Por que você?"
   → Gap declarado; rails, conta e P&L são meus; construí o protótipo
   para fechar o gap de mecânica e aqui está o learning log; os owners
   de cada linha trazem a profundidade operacional que eu vou contratar
   e desafiar com número.
2. "Pix cobrança mata o boleto?"
   → Não no B2B corporativo de imediato: DDA, protesto e hábito; híbrido
   é a transição; Pix ganha onde conciliação e liquidação importam.
3. "Onde está o dinheiro em receivables?"
   → Antecipação e crédito sobre agenda/duplicata, precificado com dado
   de liquidação próprio; emissão é aquisição, crédito é margem — com
   disciplina de diluição/concentração.
4. "Como você sequencia as três linhas em 90 dias?"
   → Conta/Pix como base de depósitos, receivables para trazer o
   recebimento para dentro (compounding), payables para fechar o ciclo
   e virar sistema de registro do financeiro.
