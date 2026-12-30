# Sistema Adega do LC + LC Cell

Sistema web com dois negócios num só lugar. A troca entre eles fica no seletor do topo da tela.

- **Adega do LC:** compras e entradas, estoque, vendas, lucro por custo médio, clientes, fornecedores, financeiro, preços do mercado, relatórios e recibos. O foco é uísque e gin.
- **LC Cell (Lucas Carvalho, manutenção de iPhones):** ordens de serviço, calculadora de conserto com mão de obra sugerida, serviços feitos e lucro (acumulado e separado para outra conta), serviços e preços, taxas da maquininha e recibos.

Cada negócio tem os **próprios clientes**, com numeração própria a partir de 0001: um não aparece no outro.

## Como rodar

Requisito: **Node.js 22.13 ou mais novo**. O banco SQLite já vem embutido no Node, então não há nada nativo para compilar.

```bash
npm install
npm start
```

Abra **http://localhost:3000**. No primeiro acesso, o sistema pede para criar a conta do administrador.

No Windows, dá para abrir com um duplo clique em `iniciar.bat`.

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `3000` | Porta do servidor |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` para acessar de outros aparelhos da rede (celular, outro computador) |
| `DATA_DIR` | `./data` | Pasta do banco de dados e dos backups |

## Onde ficam os dados

- Banco: `data/gestao.db`
- Backups automáticos: `data/backups/`. É feito um por dia, e o sistema guarda os últimos 15 (o número pode ser mudado em Configurações).
- Em **Configurações → Backup**, o administrador baixa uma cópia na hora ou restaura um arquivo. Antes de restaurar, o sistema salva uma cópia de segurança do estado atual.

## Como os números são calculados

- **Custo de cada garrafa:** o preço de compra mais a parcela do frete e das despesas da compra. Essa parcela é dividida entre os itens na proporção do valor de cada um.
- **Custo médio ponderado:** cada produto + volume tem o próprio custo médio, recalculado a cada entrada. Exemplo: 10 garrafas a R$ 95 e depois 10 a R$ 102 dão custo médio de R$ 98,50.
- **Lucro da venda:** valor da venda menos o custo médio do item **no momento da venda**, e não o preço da compra mais recente. O custo de cada venda fica gravado, então o histórico não muda quando chegam compras novas.
- **Lucro líquido estimado:** lucro bruto − despesas operacionais − perdas/avarias ± ajustes de inventário.
- **Compras não são despesa:** viram custo só quando as garrafas são vendidas. O total investido aparece separado.

## Regras de estoque

- Toda compra soma ao estoque, toda venda subtrai, e cada movimento gera um registro no histórico (`stock_movements`).
- Venda maior que o estoque: no modo padrão, o sistema registra sozinho a entrada da quantidade que faltava, e o estoque nunca fica negativo. No modo "autorizar" (Configurações), é preciso a autorização de um administrador, que fica registrada.
- Ajustes e perdas não podem deixar o estoque negativo.
- **Cancelar uma venda** devolve as garrafas pelo mesmo custo com que saíram.
- **Cancelar uma compra** retira as garrafas pelo custo com que entraram. Só é possível se elas ainda estiverem em estoque.
- Nada é apagado: vendas e compras canceladas continuam no histórico. Produtos e fornecedores com movimentação podem ser desativados, mas não excluídos.

## Cartão de crédito e débito

- **Adega:** as taxas da maquininha (débito e crédito de 1x a 12x) ficam em **Configurações → Cartão de crédito e débito**. Na venda, você escolhe as parcelas e se repassa a taxa ao cliente.
  - **Taxa repassada:** o cliente paga o valor com a taxa, e a loja recebe o valor cheio.
  - **Taxa paga pela loja:** ela entra sozinha nas despesas ("Taxas de cartão") e sai do lucro líquido. Se a venda for cancelada, a despesa sai junto.
- **LC Cell:** as taxas ficam em **Serviços e preços**. A taxa sai do lucro do serviço.

## Recibos

- **Cupom 80 mm** (impressora térmica, preto e branco) ou **folha A4** (com as cores de cada marca, o carimbo "PAGO" e o valor por extenso).
- Enviar pelo WhatsApp: em texto, ou como PDF (Imprimir → "Salvar como PDF").
- São recibos, **sem valor fiscal**. Nota fiscal de verdade exige um emissor autorizado (NFC-e para a adega, NFS-e para o LC Cell).

## Notificações

O sino do topo mostra os avisos de cada negócio:

- **Adega:** estoque baixo ou zerado.
- **LC Cell:** OS pronta para retirada, OS parada e orçamento aguardando aprovação.

Dá para marcar como lido, limpar ou restaurar os limpos. Se a situação mudar, o aviso volta.

## Perfis de acesso

| Perfil | Pode |
|---|---|
| Administrador | Tudo: usuários, configurações, backup e autorização de venda sem estoque |
| Gerente | Vendas, compras, estoque, produtos, fornecedores, financeiro, relatórios e registro de operações |
| Vendedor | Registrar vendas e consultar estoque e produtos, sem ver custos nem lucro |

Toda operação fica registrada com usuário, data e detalhes (Configurações → Registro de operações).

## Relatórios

Demonstrativo de resultado, vendas, itens vendidos, compras, lucro por produto / produto e volume / marca / tamanho / categoria, posição de estoque, movimentações, despesas e compras por fornecedor. Os filtros vão de "hoje" até período personalizado, e a exportação sai em **PDF** e **Excel**.

## Testes

```bash
npm test
```

Testes de integração da API cobrem compra, custo médio, frete rateado, venda, desconto, estoque negativo, cancelamentos, perdas, financeiro, relatórios, permissões, clientes por negócio, cartão (parcelas e taxas), LC Cell (ordens, serviços feitos, lucro separado), notificações e backup.

Para um backup manual: `node scripts/backup.mjs`.

## Estrutura

```
server.js            servidor Express
src/db.js            schema SQLite e conexão
src/seed.js          catálogo inicial (categorias, marcas, linhas e volumes usuais)
src/inventory.js     movimentação de estoque e custo médio ponderado
src/analytics.js     resultado, lucro por dimensão e séries temporais
src/reports.js       relatórios e exportação PDF/Excel
src/routes/          API REST (repairs.js = LC Cell, customers.js = clientes por negócio)
public/              frontend (HTML, CSS e módulos JS, sem etapa de build)
scripts/backup.mjs   backup manual do banco
test/                testes de integração
CLAUDE.md            visão geral, regras do dono e convenções (para quem for mexer no código)
```
