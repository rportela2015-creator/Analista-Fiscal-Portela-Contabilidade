/**
 * Gerador puro (DEP-1) de Espelho de Conferência HTML Imprimível da GR-PR (NPF nº 073/2010).
 *
 * Segurança:
 * - Meta CSP restritiva (`default-src 'none'; style-src 'unsafe-inline'; img-src data:;`).
 * - Escape completo HTML (`esc()`) em 100% dos campos dinâmicos (anti-XSS).
 * - Zero `<script>`, zero handlers inline (`onclick`, etc.).
 * - Declaração explícita de que NÃO é guia oficial e NÃO possui código de barras.
 */

import { DecimalHalfEven } from '../math/decimal-fiscal';
import {
  INSTRUCAO_PORTAL_PAGAMENTOS_PR,
  URL_INSTRUCOES_GRPR_SEFA_PR,
  URL_PORTAL_GNRE_NACIONAL,
  URL_PORTAL_PAGAMENTOS_PR,
  URL_RECEITA_PR,
  type ResultadoCamposGrPr,
} from './guia-grpr-campos';

export interface MetadadosEspelhoGrPr {
  numeroNota?: string;
  serieNota?: string;
  chaveAcesso?: string;
  razaoSocial?: string;
  ufOrigem?: string;
  ufDestino?: string;
  geradoEm?: string;
}

function esc(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtBrl(n: number): string {
  const d = new DecimalHalfEven(Number.isFinite(n) ? n : 0).toDecimalPlaces(2);
  return `R$ ${d.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function gerarEspelhoConferenciaGrPrHtml(
  resultado: ResultadoCamposGrPr,
  meta: MetadadosEspelhoGrPr = {}
): string {
  const c = resultado.campos;
  const dataGeracao = meta.geradoEm || new Date().toISOString();
  const razao = meta.razaoSocial || resultado.razaoSocialContribuinte;
  const rotaUf = `${meta.ufOrigem || 'SP'} → ${meta.ufDestino || 'PR'}`;
  const alertaDivergencia = resultado.divergenciaCnpj
    ? `<div class="alert alert-danger"><strong>Atenção — CNPJ Divergente Confirmado:</strong> O documento legalmente obrigado permanece ${esc(c.campo04DocumentoIdentificacao)} (destinatário do XML).</div>`
    : '';
  const alertaAtraso = resultado.emAtraso && resultado.avisoAtraso
    ? `<div class="alert alert-warn"><strong>Guia em Atraso:</strong> ${esc(resultado.avisoAtraso)}</div>`
    : '';

  const linhasCampos: Array<[string, string, string]> = [
    ['01', 'Código da Receita', c.campo01CodigoReceita],
    ['02', 'Data de Vencimento', c.campo02DataVencimento],
    ['03', 'CAD/ICMS/PR (Inscrição Estadual)', c.campo03CadIcms],
    ['04', 'CNPJ/CPF (Obrigado no XML)', c.campo04DocumentoIdentificacao],
    ['05', 'Período de Referência', c.campo05PeriodoReferencia],
    ['06', 'Número do Documento', c.campo06NumeroDocumento],
    ['07', 'Código do Município (Anexo II / IBGE)', c.campo07CodigoMunicipio],
    ['08', 'Código do Produto (Anexo III/VI)', c.campo08CodigoProduto],
    ['09', 'Valor da Receita', c.campo09ValorReceita],
    ['10', 'Valor da Multa', c.campo10ValorMulta],
    ['11', 'Valor do Acréscimo Financeiro', c.campo11AcrescimoFinanceiro],
    ['12', 'Valor dos Juros', c.campo12ValorJuros],
    ['13', 'Total a Recolher', c.campo13TotalRecolher],
  ];

  const rowsHtml = linhasCampos
    .map(
      ([num, label, val]) =>
        `<tr><th scope="row" class="num">${esc(num)}</th><td>${esc(label)}</td><td class="mono val">${esc(val)}</td></tr>`
    )
    .join('\n');

  const itensLista = resultado.itensSelecionados.length > 0
    ? resultado.itensSelecionados.map((n) => `#${esc(n)}`).join(', ')
    : 'Nenhum item selecionado';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;" />
  <title>Espelho de Conferência GR-PR — NF-e ${esc(meta.numeroNota || 'S/N')}</title>
  <style>
    :root { --olive-dark: #3A4A1E; --olive: #5B7B35; --bg: #F7F7F4; --card: #FFFFFF; --ink: #1B2418; --muted: #556150; --border: #CFD6C6; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: var(--ink); background: var(--bg); font-size: 13px; line-height: 1.45; }
    .sheet { max-width: 900px; margin: 0 auto; background: var(--card); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    .header { background: var(--olive-dark); color: #FFFFFF; padding: 18px 22px; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
    .header h1 { margin: 0; font-size: 18px; letter-spacing: 0.2px; }
    .header .sub { font-size: 12px; opacity: 0.9; margin-top: 4px; }
    .banner { background: #FEF3C7; color: #78350F; border-bottom: 2px solid #D97706; padding: 10px 22px; font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: 0.4px; }
    .content { padding: 20px 22px; }
    .block { margin-bottom: 18px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
    .block h2 { margin: 0; padding: 9px 14px; font-size: 13px; background: #EEF1E8; color: var(--olive-dark); border-bottom: 1px solid var(--border); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 18px; padding: 12px 14px; }
    .field-label { display: block; font-size: 11px; color: var(--muted); text-transform: uppercase; }
    .field-val { font-weight: 600; word-break: break-word; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { padding: 7px 12px; border-bottom: 1px solid #E5EAE0; text-align: left; vertical-align: top; }
    th.num { width: 48px; text-align: center; color: var(--olive-dark); background: #F5F7F2; }
    td.val { font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .obs { padding: 12px 14px; background: #FAFAF7; font-size: 12px; color: var(--ink); }
    .alert { margin-bottom: 14px; padding: 10px 14px; border-radius: 6px; font-size: 12px; }
    .alert-danger { background: #FEE2E2; color: #7F1D1D; border: 1px solid #DC2626; }
    .alert-warn { background: #FEF3C7; color: #78350F; border: 1px solid #D97706; }
    .steps { margin: 0; padding: 12px 14px 12px 30px; font-size: 12px; }
    .steps li { margin-bottom: 5px; }
    .footer { padding: 12px 22px; background: #F3F5EF; border-top: 1px solid var(--border); font-size: 11px; color: var(--muted); }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .sheet { border: none; border-radius: 0; max-width: none; }
      .header { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .banner { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1>Espelho de Conferência — GR-PR (Paraná)</h1>
        <div class="sub">Contabilidade Portela · MargemReal · NPF REPR nº 37/2026 (revoga/substitui NPF nº 073/2010) &amp; NPF nº 024/2016</div>
      </div>
      <div class="mono" style="text-align:right;font-size:11.5px;">
        <div>NF-e ${esc(meta.numeroNota || 'S/N')} · Série ${esc(meta.serieNota || '1')}</div>
        <div>Gerado em: ${esc(dataGeracao)}</div>
      </div>
    </header>
    <div class="banner">
      ESPELHO DE CONFERÊNCIA — NÃO É GUIA OFICIAL DE ARRECADAÇÃO · SEM CÓDIGO DE BARRAS
    </div>
    <div class="content">
      ${alertaDivergencia}
      ${alertaAtraso}

      <section class="block" aria-label="Identificação da Operação">
        <h2>1. Identificação da Operação &amp; Contribuinte</h2>
        <div class="grid">
          <div><span class="field-label">Razão Social (XML)</span><span class="field-val">${esc(razao)}</span></div>
          <div><span class="field-label">CNPJ Obrigado (XML)</span><span class="field-val mono">${esc(c.campo04DocumentoIdentificacao)}</span></div>
          <div><span class="field-label">Rota UF</span><span class="field-val">${esc(rotaUf)}</span></div>
          <div><span class="field-label">Modalidade Selecionada</span><span class="field-val">${esc(resultado.guiaDocumento)} · ${esc(resultado.modalidade)}</span></div>
          <div style="grid-column:1 / -1;"><span class="field-label">Chave de Acesso NF-e</span><span class="field-val mono">${esc(meta.chaveAcesso || 'Não informada')}</span></div>
          <div style="grid-column:1 / -1;"><span class="field-label">Enquadramento do Código</span><span class="field-val">${esc(resultado.rotuloCodigoReceita)}</span></div>
        </div>
      </section>

      <section class="block" aria-label="Campos Oficiais GR-PR">
        <h2>2. Campos Oficiais GR-PR (01 a 13 + Observações)</h2>
        <table>
          <thead>
            <tr>
              <th scope="col" class="num">Nº</th>
              <th scope="col">Campo (NPF nº 073/2010)</th>
              <th scope="col" style="text-align:right;">Valor Assistido</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        <div class="obs"><strong>Observações:</strong> ${esc(c.observacoes)}</div>
      </section>

      <section class="block" aria-label="Itens Abrangidos e Base">
        <h2>3. Itens Abrangidos &amp; Base de Cálculo</h2>
        <div class="grid">
          <div><span class="field-label">Itens Selecionados</span><span class="field-val mono">${itensLista}</span></div>
          <div><span class="field-label">Base de Cálculo${resultado.baseCalculoEhEstimada ? ' (Estimada Prop.)' : ''}</span><span class="field-val mono">${esc(fmtBrl(resultado.baseCalculoSelecionada))}</span></div>
          <div><span class="field-label">Origem da Data do Prazo</span><span class="field-val">${esc(resultado.origemDataPrazo)}</span></div>
          <div><span class="field-label">Valor da Receita (Campo 09)</span><span class="field-val mono">${esc(c.campo09ValorReceita)}</span></div>
        </div>
      </section>

      <section class="block" aria-label="Aviso Legal e Próximos Passos">
        <h2>4. Aviso Legal &amp; Próximos Passos no Portal Oficial</h2>
        <ol class="steps">
          <li>Acesse o Portal de Pagamentos do PR (${esc(URL_PORTAL_PAGAMENTOS_PR)}). ${esc(INSTRUCAO_PORTAL_PAGAMENTOS_PR)}.</li>
          <li>Para declarações DeSTDA / EFD ou conta corrente fiscal, acesse o Receita/PR (${esc(URL_RECEITA_PR)}).</li>
          <li>Para emissão manual de GNRE (rede bancária conveniada, sem PIX no PR), utilize ${esc(URL_PORTAL_GNRE_NACIONAL)}.</li>
          <li>Confirme o código de receita vigente para o regime do contribuinte (instruções: ${esc(URL_INSTRUCOES_GRPR_SEFA_PR)}).</li>
          <li>Preencha os Campos 01 a 13 conferindo data de entrada física, multa, acréscimo financeiro e juros em caso de atraso.</li>
        </ol>
      </section>
    </div>
    <footer class="footer">${esc(resultado.avisoObrigatorio)}</footer>
  </main>
</body>
</html>`;
}
