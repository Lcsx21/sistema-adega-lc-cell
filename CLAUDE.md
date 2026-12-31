# Sistema Adega do LC + LC Cell

Sistema de gestão de dois negócios do mesmo dono, num só app. A interface e as respostas ao usuário são em **português do Brasil**.

- **Adega do LC** (tema dourado): bebidas, principalmente uísque e gin. Cobre estoque, entradas, vendas, lucro por custo médio ponderado, clientes, fornecedores, financeiro, preços do mercado, relatórios PDF/Excel, permissões e backup.
- **LC Cell** (Lucas Carvalho, manutenção de iPhones; tema preto e azul elétrico): ordens de serviço, calculadora de conserto, serviços feitos e lucro (com "separar lucro" para outra conta), serviços e preços, taxas da maquininha e clientes.

O seletor de negócio fica no topo. A escolha é guardada em `localStorage` (`gb.biz`), e o tema é aplicado por `body[data-biz="cell"]`.

## Regras do dono (não quebrar)

- Todos os botões devem funcionar. Nada de dados fictícios no lugar de dados reais.
- **Não** apagar funcionalidades, **não** alterar cálculos financeiros existentes, **não** remover dados do banco, **não** quebrar rotas, **não** remover botões que funcionam.
- **Nunca** colocar menção a IA nem "Co-Authored-By: Claude" em código, telas, commits ou textos.
- Recibos são "Documento sem valor fiscal". Não remover o aviso nem fingir nota fiscal. Para virar NF-e/NFC-e/NFS-e de verdade, é preciso emissor autorizado; o assunto foi discutido e está pendente de decisão do dono (CNPJ, regime, certificado).

## Como rodar e testar

- Node 22.13+ (em uso: Node 26), ESM, `node:sqlite`, Express, frontend em JS puro sem build (hash router).
- `npm start` sobe em http://127.0.0.1:3000 (`PORT`, `HOST`, `DATA_DIR` mudam isso). No Windows, também dá para usar `iniciar.bat`.
- `npm test` roda `node --test test/` (integração da API, banco temporário). **Todos devem passar antes de entregar.**
- `node scripts/backup.mjs` faz um backup manual.
- Atalhos para o dono: `../Sistema Adega do LC e LC Cell/` (workspace do VS Code, `.bat`, LEIA-ME).
- Repositório git no GitHub (privado): https://github.com/Lcsx21/sistema-adega-lc-cell, branch main. O banco (`data/`), `node_modules` e `.env` ficam fora (.gitignore). Commits sem menção a IA.

### Teste no navegador (padrão usado)

1. Copie o banco real com `VACUUM INTO` (conexão `readOnly`) para uma pasta temporária e crie um admin temporário só na cópia.
2. Suba um segundo servidor com `DATA_DIR=<cópia> PORT=3998 node server.js`.
3. Use puppeteer-core com o Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`) e tire prints.
4. Apague a cópia no fim.

## Cuidados com o banco real (`data/gestao.db`)

- **Antes de mexer em dados reais, faça um backup** com `VACUUM INTO` em `data/backups/antes-de-<assunto>-<data>.db`.
- As migrações ficam em `migrate()` (`src/db.js`) e só acrescentam: `ALTER TABLE ADD COLUMN` e `CREATE ... IF NOT EXISTS`. Quando é preciso recriar uma tabela (CHECK/UNIQUE), siga o padrão já existente: backup automático, `foreign_keys = OFF`, tabela nova, cópia, troca e `foreign_key_check`.
- Configurações novas entram em `DEFAULT_SETTINGS` (gravadas com `INSERT OR IGNORE`).
- Alterações feitas por script entram no `audit_log` com `user_name = 'Sistema'`.
- Depois de mudar o servidor, reinicie o processo `node server.js` da porta 3000.

## Arquitetura

```
server.js                 Express, CSP (default-src 'self'; img-src 'self' data:), sessão
src/db.js                 schema, migrate(), DEFAULT_SETTINGS, serviços padrão do LC Cell
src/auth.js               perfis (admin, gerente, vendedor) e PERMS; quem não tem costs.view não vê custo/lucro
src/inventory.js          movimentação de estoque e custo médio ponderado
src/analytics.js          resultado (pnl), lucro por dimensão, séries
src/routes/sales.js       vendas da adega (cliente, nº da compra do cliente, cartão: parcelas e taxa)
src/routes/repairs.js     LC Cell: config, serviços, ordens, entrega, /quick, /ledger, /transfers
src/routes/customers.js   clientes POR NEGÓCIO (?biz=adega|cell), createCustomer(f, user, biz)
src/routes/finance.js     financeiro, despesas, /notifications (+ read/clear/restore)
src/routes/system.js      /settings (taxas da adega: card_fees, debit_fee), usuários, backup
public/js/app.js          layout, PAGES (biz: adega|cell|both), seletor de negócio, sino de notificações
public/js/brand.js        logos (adega dourada; LC Cell = monograma LC com raio azul), banners
public/js/receipt.js      recibo de venda (80 mm P&B e A4 com cor da marca), extenso(), carimbo PAGO
public/js/os-receipt.js   documento do LC Cell (orçamento, OS, comprovante, recibo de serviço)
public/js/cell.js         status das OS, taxas/parcelas (withFee, isCredit), campo de cliente
public/css/app.css        tema por variáveis (--gold*, --acc-rgb, --tint-*); body[data-biz="cell"] troca para azul
```

As requisições que não são GET exigem o cabeçalho `X-Requested-With: gestao-bebidas` (o `api.js` já envia).

## Regras de negócio importantes

- **Lucro da venda** = total − custo médio no momento da venda (gravado na venda). Compras não são despesa.
- **Cartão na adega**: taxas em Configurações (débito e crédito de 1x a 12x).
  - **Repassada:** o cliente paga `total / (1 − taxa)` e a venda guarda `amount_charged`.
  - **Paga pela loja:** vira despesa automática "Taxas de cartão" ligada à venda (`expenses.sale_id`). Cancelar a venda remove essa despesa.
  - O total e o lucro bruto da venda não mudam.
- **Venda agendada (adega)**: `sales.schedule_status` ('agendada' | 'entregue' | NULL), `paid` (0 = paga na entrega) e `delivered_at`.
  - O estoque sai na hora (fica reservado) e a venda conta nos relatórios na data marcada (`sale_date`).
  - Rotas: `GET /api/sales/scheduled`, `POST /api/sales/:id/reschedule` (muda a data da venda, da saída do estoque e da taxa do cartão; os valores não mudam), `/:id/paid` e `/:id/deliver` (com `move_date`, a venda passa para o dia da entrega).
  - Enquanto está agendada, o documento é o **comprovante de agendamento** (data em destaque, "a pagar na entrega" ou "pago antecipado", canhoto da loja no A4). Depois de entregue, volta a ser o recibo normal.
  - O sino avisa quando a venda está atrasada, é para hoje ou é para amanhã.
- **Cartão no LC Cell**: taxas em Configurações com o LC Cell escolhido (`cell_card_fees`, `cell_debit_fee`). A taxa sai do lucro do serviço.
- **Configurações por loja** (`settings.js`): com a adega escolhida aparecem identidade, loja e listas, recibo, catálogo, cartão e Google Shopping da adega (`#adegaCfg`); com o LC Cell, `public/js/pages/cell-settings.js` (dados do recibo/OS, mensagem de aparelho pronto, taxas; `PUT /api/repairs/config`) em `#cellCfg`. Conta, usuários, backup (com `auto_backup_keep`) e registro de operações valem para as duas. Os painéis da outra loja ficam no DOM com `hidden` (o JS usa os ids).
- **Clientes separados por negócio**: `customers.biz` e `UNIQUE(biz, code)`, com numeração própria a partir de 0001. A venda usa só clientes da adega; OS e serviço rápido usam só clientes do LC Cell.
- **Calculadora / orçamento (LC Cell)** (`public/js/pages/cell-calc.js`): ao digitar o aparelho ("13" = "iPhone 13"), mostra as peças dele na tabela de preços (só fornecedores em uso), por serviço; tocar numa peça preenche a linha (mesmo serviço troca a peça; `fill`/`reset` em `serviceLines`). "Enviar orçamento" (WhatsApp do cliente opcional) e "Copiar" montam a mensagem sem custo, fornecedor nem lucro. No celular, barra fixa com o total enquanto o resultado está fora da tela.
- **Mão de obra sugerida (LC Cell)**: max(mínimo do serviço, peça × % do serviço), padrão 30%, arredondada para cima em múltiplos de R$ 5.
- **Notificações**: são calculadas na hora (estoque baixo ou zerado na adega; OS pronta, parada há 3 dias ou mais, ou orçamento esperando há 1 dia ou mais no LC Cell).
  - Lidas e limpas ficam por usuário em `notification_state`.
  - A chave muda quando a situação muda, e o aviso volta.
- **Recibos**: o cupom de 80 mm é preto e branco (impressora térmica); o A4 usa as cores da marca, o carimbo PAGO e o valor por extenso.
  - **Cupom colorido** (aba da pré-visualização, `ribbonHtml` em receipt.js): o cupom de 80 mm com as cores da marca, numa bobina com bordas picotadas.
  - **Baixar PDF**: `public/js/snapshot.js` transforma o HTML em SVG (foreignObject, com CSS, fontes e logo embutidos), desenha num canvas e monta um PDF de uma página do tamanho da bobina (JPEG). No celular, abre o compartilhar.
- **Catálogo online** (`src/routes/storefront.js`, `public/loja/`): página pública com os produtos ativos com preço (modo "estoque" = só com estoque; "todos" = sem estoque aparece como "sob consulta"). O cliente monta o pedido e envia pelo WhatsApp (`catalog_whatsapp`, ou `store_phone`). A página pede confirmação de 18 anos ou mais.
  - Nunca expõe custo nem lucro, e só mostra a quantidade se `catalog_show_qty` estiver ativo. Não grava nada.
  - `/api/loja` fica antes do login. A página aparece em `/loja/` no sistema e num **servidor só do catálogo** na porta PORT+1 (3001), que não tem nenhuma outra rota. É essa porta que pode ir para a internet.
  - Configuração: Configurações → Catálogo online (`catalog_*`; `catalog_public_url` é o link público).
- **Fotos dos produtos**: tabela `product_photos` (BLOB, `version` = sha1 curto). `PUT/DELETE /api/products/:id/photo` (data URL, confere a assinatura do arquivo, até 700 KB); o navegador reduz para 900 px antes de enviar (lê como data URL, porque a CSP não aceita `blob:`). Foto pública em `/api/loja/foto/:id?v=`; aparece em Produtos, no editar e no catálogo (sem foto, a garrafa desenhada).
- **Lista de reposição** (Estoque → Reposição, `GET /api/stock/restock?days&lookback`, `public/js/pages/restock.js`): pedir = ceil(vendas/dia × dias) + mínimo − saldo. Agrupa pelo fornecedor da última entrada; a quantidade é editável e a lista vai pelo WhatsApp do fornecedor ou é copiada. Custo só com costs.view.
- **Aviso de aparelho pronto (LC Cell)**: ao mudar a OS para pronto, abre o aviso com a mensagem `cell_ready_msg` (Configurações do LC Cell; {nome}, {aparelho}, {os}, {valor}, {link}, {loja}, {endereco}). Abrir o WhatsApp grava `ready_notified_at` (`POST /api/repairs/orders/:id/notified`); sair de pronto zera. O sino diz se o cliente ainda não foi avisado.
- **Link de acompanhamento da OS**: `repair_orders.public_token`; página `public/acompanhar/` (`/acompanhar/?t=` no sistema, `/os/:token` no servidor público). `GET /api/os/:token` não mostra custo, lucro, IMEI, telefone nem sobrenome. Sem `catalog_public_url`, o link só abre no computador da loja e a linha {link} sai da mensagem.
- **Tabela de preços por aparelho (LC Cell)**: `repair_prices` (aparelho, serviço, qualidade, custo da peça, fornecedor, link, data da pesquisa). `GET/POST/PUT/DELETE /api/repairs/prices`; a mão de obra é calculada na hora pela regra do serviço (`laborFor` em repairs.js = `suggestLabor` em cell.js) e quem não tem costs.view só vê o valor a cobrar. Fica em Serviços e preços (`public/js/pages/cell-prices.js`); "Calcular" abre a calculadora já preenchida (`gb.calcDraft`). Os preços iniciais vêm de `scripts/precos-pecas-iphone.mjs` (pesquisa de 29/12/2026 em X3, Skytech, JF, Central Selling e Shopcel; não sobrescreve linhas existentes). Fornecedor de Nova Iguaçu: `scripts/fornecedor-papo-reto.mjs` (Papo Reto Cell Peças, loja Km 32; lê o sitemap, só peças de iPhone dos aparelhos da tabela, `--dry` simula; qualidade que já existe de outro fornecedor vira "<qualidade> (Papo Reto)"; 194 linhas gravadas em 29/12/2026). O robô compara endereços ignorando `www.`. **Fornecedores arquivados**: `cell_suppliers_off` (lista JSON; `ACTIVE_SUPPLIER_SQL`/`suppliersOff` em db.js). Ficam guardados, mas saem da tabela (filtro Fornecedor → Arquivados mostra), do robô, do Mercado Livre e do sino; `PUT /api/repairs/suppliers {off}`, na tela em Configurar do robô → Fornecedores consultados. Desde 29/12/2026, a pedido do dono, só a Papo Reto (Nova Iguaçu) está em uso; X3, Skytech, JF, Central Selling e Shopcel estão arquivados.
- **Robô do WhatsApp (LC Cell)** (`src/wa-bot.js`, `src/routes/whatsapp.js`, tela `public/js/pages/cell-whatsapp.js`, menu Operação → Robô do WhatsApp): responde orçamentos com a tabela de preços. Valor = "Cobrar (Pix)" (peça + `laborFor`) arredondado para cima de R$ 5, "a partir de" (menor valor por aparelho e serviço; tela mostra padrão e OLED), só fornecedores em uso. Nunca mostra custo, fornecedor ou mão de obra. Entende o modelo e o conserto em texto livre ("tela do 12 pm") ou pelo menu numerado; defeito que precisa de avaliação (molhou, placa, não liga), modelo sem preço ou "atendente" chamam o técnico, e o robô fica quieto 12 h naquela conversa (ou até "menu"). Tabelas `wa_sessions` (etapa por telefone, `human_until`) e `wa_messages`; `sim = 1` são os testes do simulador (`POST /api/whatsapp/simulate`, `/simulate/reset`), que não entram em `GET /conversations`. Configuração: `cell_wa_number` (desde 30/12/2026: (21) 92052-7630, número novo só do robô), `cell_wa_greeting`, `cell_wa_handoff`. **Ainda não está ligado ao WhatsApp**: falta a API oficial da Meta (WhatsApp Cloud API; webhook público + token em `integrations`). Não usar bibliotecas não oficiais que leem QR Code (risco de banir o número).
- **Página do cliente do LC Cell** (`public/lc/`; `/lc/` no sistema e no servidor público 3001; dados em `GET /api/lc/`, antes do login, `cellSiteData` em storefront.js): consulta de valor por modelo e conserto (mesmo `priceBook` do robô do WhatsApp: "a partir de", tela padrão/OLED; nunca custo, fornecedor ou mão de obra), botão "Agendar pelo WhatsApp" com a mensagem pronta que o robô entende ("Quero fazer: iPhone X, troca de tela"), "Acompanhe seu conserto" (aceita o link ou o código da OS e abre `/acompanhar/?t=`) e dados da loja (endereço com link do mapa, `cell_hours` se preenchido, WhatsApp = `cell_wa_number` ou `cell_phone`, Instagram). Não é formulário: tudo termina no WhatsApp. Só lê, não grava nada. **Consertos oferecidos** (`cell_public_services`, lista JSON; vazia = todos; `offeredServices()` em wa-bot.js, checkboxes na tela do robô): valem para o robô e a página; pedido de outro conserto recebe "No momento a loja faz troca de ..." e o menu. Desde 30/12/2026, a pedido do dono: só Troca de tela, Troca de bateria e Troca de vidro traseiro. OS, calculadora e tabela continuam com todos os serviços.
- **Página do cliente online + pedidos do site** (GitHub Pages: https://lcsx21.github.io/sistema-adega-lc-cell/, pasta `docs/` gerada por `node scripts/site-build.mjs`; Supabase projeto `lc-cell-site`, ref egkxxpxinahzgruwwmej). A página online lê `site_prices` (anon só lê) e grava em `site_requests` (anon só insere as colunas do formulário; não lê). O sistema da loja (`src/site-sync.js`, a cada minuto com o servidor ligado) chama as funções `site_push_prices`, `site_pull` e `site_ack` com a senha `site_secret` (em `integrations`; no Supabase só o hash sha256 em `site_secret`): envia `cellSiteData()` quando muda, grava os pedidos em `site_requests` local (`remote_id` único) e só depois tira da caixa. Tela **Pedidos do site** (`public/js/pages/cell-site.js`, `/api/site/*`): responder no WhatsApp, abrir na calculadora, atendido/descartado; sino `siteRequest`. A página local (`/lc/`) grava direto por `POST /api/lc/pedido` (limite por IP, campo escondido anti-spam). Online não tem "Acompanhe seu conserto" (a OS só existe no computador). Depois de mudar `public/lc/`, rode o site-build e faça commit de `docs/`.
- **Robô de preços** (`src/price-bot.js`, iniciado em server.js): a cada 10 min verifica se `cell_bot_enabled` e se já passou de `cell_bot_hour` sem rodar hoje; então abre o link (`url`) de cada linha de `repair_prices`, uma página por vez (`PRICE_BOT_PAUSE_MS`, padrão 1,5 s), e lê o preço do produto DA PÁGINA (JSON-LD com o mesmo endereço; Nuvemshop: `LS.variants`/`nuvemshop:price`, escolhendo a variação mais perto do custo atual; Loja Integrada: primeiro `itemprop=price`). Mudança até `cell_bot_max_pct` (40%) é aplicada e vai para `repair_price_history`; acima disso fica `bot_status=revisar` (sino + `POST /prices/:id/apply` com `ignore`). Rotas: `GET/PUT /api/repairs/bot`, `POST /api/repairs/bot/run`, `GET /prices/:id/history`. Mercado Livre não entra: a API de busca responde 403 sem conta de desenvolvedor. X3 bloqueia curl, mas aceita o fetch do Node.
- **Mercado Livre no robô** (`src/ml.js`): só pela API oficial, com o aplicativo do dono (Client ID/Secret em `integrations`, tabela que nenhuma rota devolve; `/api/settings` é lido por todos). Token por client_credentials ou, se recusado, pelo código de autorização colado (redirect https://www.google.com); renova com refresh_token. Busca `/sites/MLB/search` por linha (`searchQuery`), filtra título (modelo exato, peça, novo, sem acessório) e guarda `ml_min`/`ml_median`/`ml_count`/`ml_url`; NÃO muda o custo, só com "usar" (`POST /prices/:id/use-ml`). Não raspar o site do Mercado Livre (termos de uso).

## Estado (28/12/2026)

- Os dados reais (vendas, clientes, OS) ficam só no banco `data/gestao.db`, fora do git. Nunca copie nomes de clientes para arquivos do repositório (ele é público).
- As taxas de cartão dos dois negócios ainda estão zeradas: o dono precisa preencher.
- Os dados da adega no recibo (CNPJ, endereço, telefone, Instagram) estão vazios. O LC Cell tem WhatsApp (21) 92052-7630 (desde 30/12/2026 é o mesmo número da loja e do robô; o antigo era (21) 99328-1782) e endereço Rua Peru, 93. O telefone da adega (`store_phone`) continua 21993281782.
- Pendente de decisão do dono: nota fiscal de verdade e uma chave da SerpApi para os preços do mercado.
