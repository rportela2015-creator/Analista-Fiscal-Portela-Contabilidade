import { esc } from '@/lib/html';
import { PORTELA_HEADER_CSS, renderHeaderPortela } from '@/lib/relatorio-header';
import { formatarCnpj } from '@/lib/fiscal/perfil-tributario';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import type { DestinacaoMercadoria, RegimeTributario } from '@/lib/marco-legal';
import {
  calcularComparativoSplitPayment,
  type CrtEmitente,
  type ComparativoRegimesResultado,
  type PerfilClienteSaida,
  type ResultadoDetalhado,
} from '@/lib/precificacao';

export interface DadosLaudoPrecificacao {
  modo: 'resumido' | 'detalhado';
  itemAtual: any;
  cfopExibicao: string;
  destinacao: DestinacaoMercadoria;
  crtEmitente: CrtEmitente;
  regime: RegimeTributario;
  perfilSaida?: PerfilClienteSaida;
  empresaAtiva?: { razaoSocial?: string; cnpj?: string; uf?: string } | null;
  ufOrigem: string;
  ufDestino: string;
  ano: number;
  quantidade?: number;
  despesasVarPct?: number;
  compCusto: any;
  resultado: ResultadoDetalhado;
  comparativo: ComparativoRegimesResultado;
  custosFixosTotais: number;
  tipoEstabelecimento: 'comercio' | 'industria';
  beneficiosFiscais: any;
  analiseSimplesHibrido: any;
}

function formatarRegimeRotulo(regime: RegimeTributario): string {
  switch (regime) {
    case 'simples':
      return 'Simples Nacional';
    case 'simples_hibrido':
      return 'Simples Híbrido';
    case 'real':
      return 'Lucro Real';
    default:
      return 'Lucro Presumido';
  }
}

function formatarCfopPonto(cfop?: string): string {
  const dig = String(cfop || '').replace(/\D/g, '');
  if (dig.length === 4) return `${dig[0]}.${dig.slice(1)}`;
  return cfop || '5.102';
}

export function gerarHtmlLaudoPrecificacao(dados: DadosLaudoPrecificacao): string {
  const {
    modo,
    itemAtual,
    cfopExibicao,
    destinacao,
    crtEmitente,
    regime,
    perfilSaida,
    empresaAtiva,
    ufOrigem,
    ufDestino,
    ano,
    quantidade,
    despesasVarPct,
    compCusto,
    resultado,
    comparativo,
    custosFixosTotais,
    tipoEstabelecimento,
    beneficiosFiscais,
    analiseSimplesHibrido,
  } = dados;

  const relMarg = resultado.relatorioMargens;
  const qtdEfetiva =
    quantidade && quantidade > 0
      ? quantidade
      : relMarg?.quantidade && relMarg.quantidade > 0
      ? relMarg.quantidade
      : itemAtual?.quantidade > 0
      ? Number(itemAtual.quantidade)
      : 1;
  const despVarPctEfetivo = despesasVarPct ?? relMarg?.despesasVariaveisPct ?? 0;
  const tribDentroVal = relMarg?.tributosVendaPorDentro ?? resultado.preco.vICMS;
  const ivaDualSemIs = relMarg?.ivaDualPorFora ?? resultado.preco.vCBS + resultado.preco.vIBS;
  const isVal = resultado.preco.vIS ?? relMarg?.impostoSeletivoValor ?? 0;
  const custoUnitVal =
    relMarg?.custoUnitarioReal ?? compCusto.custoUnitarioReal ?? resultado.entrada.custoLiquido;

  const splitComp =
    resultado.comparativoSplitPayment ??
    calcularComparativoSplitPayment({
      vNF: resultado.preco.precoFinal,
      cbsValor: resultado.preco.vCBS,
      ibsValor: resultado.preco.vIBS,
      regime,
      anoApuracao: ano,
      quantidade: qtdEfetiva,
    });

  const perfilEfetivo: PerfilClienteSaida =
    perfilSaida ?? relMarg?.perfilSaida ?? 'B2B';
  const nomeRegimeAtivo = formatarRegimeRotulo(regime);
  const ctxEmp = itemAtual?.itemAuditado?.contextoEmpresa;
  const empresaNomeHeader =
    empresaAtiva?.razaoSocial?.trim() ||
    ctxEmp?.razaoSocial ||
    '';
  const empresaUfHeader = (empresaAtiva?.uf || ctxEmp?.uf || ufOrigem || 'PR').toUpperCase();
  const empresaCnpjRaw = empresaAtiva?.cnpj || ctxEmp?.cnpj || '';
  const empresaCnpjHeader = empresaCnpjRaw ? `${formatarCnpj(empresaCnpjRaw)} (${empresaUfHeader})` : '';
  const empresaRegimeHeader = `${nomeRegimeAtivo} · UF ${empresaUfHeader}`;

  const isStCadeiaEncerrada =
    beneficiosFiscais?.icms?.convenioSelecionado === 'ST_RETIDA_ANTERIORMENTE' ||
    beneficiosFiscais?.icms?.cstIcmsSugerido === '500' ||
    beneficiosFiscais?.icms?.cstIcmsSugerido === '60' ||
    beneficiosFiscais?.icms?.csosnSugerido === '500' ||
    String(itemAtual?.csosn || '') === '500' ||
    String(itemAtual?.cstIcms || '') === '60' ||
    Boolean(itemAtual?.temSt);
  const isSimplesCadeia = regime === 'simples' || regime === 'simples_hibrido';
  const cfopSaidaFormatado = formatarCfopPonto(
    beneficiosFiscais?.icms?.cfopSaidaSugerido ||
      resultado.cfopVendaDestinatario ||
      (isStCadeiaEncerrada ? '5405' : '5102')
  );
  const b2bCreditoVal = relMarg?.creditoTransferidoClienteB2B ?? 0;
  const custoEfetivoClienteB2BVal =
    relMarg?.custoEfetivoClienteB2B ??
    new DecimalHalfEven(resultado.preco.precoFinal)
      .minus(b2bCreditoVal)
      .toDecimalPlaces(2)
      .toNumber();
  const isSimulacaoComparativaHibrido =
    Boolean(analiseSimplesHibrido?.simulacaoComparativa) ||
    (regime !== 'simples' && regime !== 'simples_hibrido');

  const fatMensalRef = Number(
    analiseSimplesHibrido?.faturamentoMensalReferencia ??
      (analiseSimplesHibrido?.aliquotaDasOriginalPct > 0 && analiseSimplesHibrido?.valorDasSemExpurgo > 0
        ? (analiseSimplesHibrido.valorDasSemExpurgo / analiseSimplesHibrido.aliquotaDasOriginalPct) * 100
        : 0)
  );
  const aliqAnoHibrido = Number(
    analiseSimplesHibrido?.aliquotaIbsCbsAnoSelecionadoPct ??
      analiseSimplesHibrido?.creditoB2bHibridoPct ??
      26.5
  );
  const aliqPlena2033 = Number(analiseSimplesHibrido?.aliquotaIbsCbsPlena2033Pct ?? 26.5);
  const cenarioPleno2033 = analiseSimplesHibrido?.cenarioPleno2033;

  const vrl = relMarg?.analiseVrlEArbitramento?.valorRealizavelLiquido ?? 0;
  const reqImpairment = relMarg?.analiseVrlEArbitramento?.requerProvisaoImpairment ?? false;
  const provImpairment = relMarg?.analiseVrlEArbitramento?.valorProvisaoUnitaria ?? 0;
  const custoArbitrado = relMarg?.analiseVrlEArbitramento?.custoArbitradoRir2018 ?? 0;
  const pecVol = relMarg?.pontoEquilibrioContabil?.pecVolume ?? 0;
  const pecVal = relMarg?.pontoEquilibrioContabil?.pecValor ?? 0;
  const mcUnit = relMarg?.margemContribuicaoUnitaria ?? 0;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">
  <title>Laudo Pericial de Precificação & Custo Real - ${esc(itemAtual.codigo)} (${modo.toUpperCase()})</title>
  <style>
    ${PORTELA_HEADER_CSS}
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #1e293b; margin: 0; padding: 24px; background: #fff; line-height: 1.45; }
    .meta-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; margin-bottom: 20px; font-size: 12.5px; overflow-wrap: anywhere; word-break: break-word; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 20px; }
    .card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 14px; background: #fff; margin-bottom: 16px; overflow-wrap: anywhere; word-break: break-word; }
    .card-bloco-a { background: #fff5f5; border: 1.5px solid #fecdd3; border-radius: 6px; padding: 14px; margin-bottom: 16px; overflow-wrap: anywhere; word-break: break-word; }
    .card-bloco-a h2 { margin: 0 0 10px; font-size: 14px; color: #991b1b; border-bottom: 1px solid #fecdd3; padding-bottom: 6px; }
    .card-bloco-b { background: #f0fdf4; border: 1.5px solid #bbf7d0; border-radius: 6px; padding: 14px; margin-bottom: 16px; overflow-wrap: anywhere; word-break: break-word; }
    .card-bloco-b h2 { margin: 0 0 10px; font-size: 14px; color: #166534; border-bottom: 1px solid #bbf7d0; padding-bottom: 6px; }
    .card-bloco-c { background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 16px; margin-bottom: 20px; overflow-wrap: anywhere; word-break: break-word; }
    .card-bloco-c h2 { margin: 0 0 12px; font-size: 15px; color: #0f172a; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
    .quadro-bloco-a-total { background: #fee2e2; border: 2px solid #e11d48; border-radius: 6px; padding: 10px 12px; margin-top: 10px; display: flex; justify-content: space-between; align-items: center; color: #9f1239; font-weight: 800; font-size: 13px; }
    .quadro-bloco-a-unit { background: #ffe4e6; border: 2px solid #f43f5e; border-radius: 6px; padding: 10px 12px; margin-top: 8px; display: flex; justify-content: space-between; align-items: center; color: #881337; font-weight: 800; font-size: 13px; }
    .quadro-bloco-b-vnf { background: #dcfce7; border: 2px solid #16a34a; border-radius: 6px; padding: 10px 12px; margin: 8px 0; display: flex; justify-content: space-between; align-items: center; color: #14532d; font-weight: 800; font-size: 13.5px; }
    .exec-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; margin-top: 10px; }
    .exec-card-red { background: #fff1f2; border: 2px solid #f43f5e; border-radius: 8px; padding: 14px; text-align: center; }
    .exec-card-green { background: #f0fdf4; border: 2px solid #22c55e; border-radius: 8px; padding: 14px; text-align: center; }
    .exec-card-blue { background: #eff6ff; border: 2px solid #3b82f6; border-radius: 8px; padding: 14px; text-align: center; }
    .exec-val { font-size: 24px; font-weight: 900; line-height: 1.2; margin: 4px 0; font-variant-numeric: tabular-nums; }
    .exec-lbl { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; }
    .exec-sub { font-size: 10.5px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { padding: 6px 8px; border-bottom: 1px solid #f1f5f9; white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
    th { text-align: left; background: #f8fafc; color: #475569; font-size: 11px; text-transform: uppercase; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .highlight-green { color: #15803d; font-weight: 700; }
    .highlight-red { color: #b91c1c; font-weight: 600; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; text-transform: uppercase; }
    .badge-blue { background: #eff6ff; color: #1e40af; border: 1px solid #bfdbfe; }
    .badge-green { background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; }
    .badge-amber { background: #fffbeb; color: #b45309; border: 1px solid #fde68a; }
    .badge-purple { background: #faf5ff; color: #7e22ce; border: 1px solid #e9d5ff; }
    .footer { margin-top: 28px; border-top: 1px solid #e2e8f0; padding-top: 10px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
      tr, .exec-grid { break-inside: avoid; page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 16px; text-align: right; font-size: 12px; color: #475569;">
    Para imprimir ou salvar em PDF, utilize <strong>Ctrl+P</strong> (ou Cmd+P) no navegador.
  </div>

  ${renderHeaderPortela({
    titulo: 'Laudo Pericial de Precificação & Custo de Aquisição Real',
    subtitulo: modo === 'resumido'
      ? 'Resumo Executivo Gerencial · NBC TG 16 / OT CFC 01/2026'
      : 'Auditoria Fiscal & Contábil Detalhada · NBC TG 16 / OT CFC 01/2026',
    documentoRef: `ITEM ${itemAtual.codigo} | CALENDÁRIO FISCAL ${ano}`,
    ...(empresaNomeHeader ? { empresaNome: empresaNomeHeader } : {}),
    ...(empresaCnpjHeader ? { empresaCnpj: empresaCnpjHeader } : {}),
    ...(empresaNomeHeader ? { empresaRegime: empresaRegimeHeader } : {}),
  })}

  <div class="meta-box">
    <strong>Item:</strong> ${esc(itemAtual.codigo)} — ${esc(itemAtual.descricao)} |
    <strong>NCM:</strong> ${esc(itemAtual.ncm)} |
    <strong>Rastreabilidade CFOP:</strong> ${esc(cfopExibicao)} |
    <strong>Destinação:</strong> ${esc(destinacao.toUpperCase())} |
    <strong>Perfil Saída:</strong> ${esc(perfilEfetivo === 'B2C' ? 'B2C Consumidor Final (indFinal = 1)' : 'B2B Contribuinte (indFinal = 0)')} |
    <strong>CRT Fornecedor:</strong> ${esc(String(crtEmitente) === 'simples_hibrido' ? 'Simples Híbrido (IBS/CBS Por Fora)' : crtEmitente)} |
    <strong>Regime Adquirente:</strong> ${esc(nomeRegimeAtivo.toUpperCase())} |
    <strong>Fluxo:</strong> ${esc(ufOrigem)} ➔ ${esc(ufDestino)}
  </div>

  <div class="grid">
    <div class="card-bloco-a">
      <h2>Bloco A — Custo de Aquisição Real (NBC TG 16 / CPC 16)</h2>
      <table>
        <tbody>
          <tr><td>Valor Bruto dos Produtos (vProd)</td><td class="num">R$ ${compCusto.valorProdutoBruto.toFixed(2)}</td></tr>
          <tr><td>(-) Descontos Incondicionais</td><td class="num highlight-green">- R$ ${compCusto.descontosIncondicionais.toFixed(2)}</td></tr>
          <tr><td>(+) Frete, Seguro e Despesas Acessórias</td><td class="num">+ R$ ${compCusto.freteSeguroOutros.toFixed(2)}</td></tr>
          <tr><td>(+) Tributos Não Recuperáveis (IPI, ST, II, IS, trib. não creditados)</td><td class="num highlight-red">+ R$ ${compCusto.tributosNaoRecuperaveis.total.toFixed(2)}</td></tr>
          <tr><td>(-) Impostos a Recuperar (ICMS, PIS/COFINS, CBS, IBS)</td><td class="num highlight-green">- R$ ${compCusto.impostosARecuperar.totalImpostosRecuperaveis.toFixed(2)}</td></tr>
        </tbody>
      </table>
      <div class="quadro-bloco-a-total">
        <span>Custo de Aquisição Real Total:</span>
        <span style="font-size: 15px;">R$ ${compCusto.custoAquisicaoReal.toFixed(2)}</span>
      </div>
      <div class="quadro-bloco-a-unit">
        <span>Custo Unitário Efetivo:</span>
        <span style="font-size: 15px;">R$ ${compCusto.custoUnitarioReal.toFixed(2)} / un</span>
      </div>
    </div>

    <div class="card-bloco-b">
      <h2>Bloco B — Formação de Preço e Demonstração de Resultados</h2>
      <table>
        <tbody>
          <tr><td>Preço de Venda Líquido (vProdLiq)</td><td class="num" style="font-weight: 700;">R$ ${resultado.preco.vProdLiq.toFixed(2)}</td></tr>
          <tr><td>(+) Tributos por Dentro (ICMS / DAS)</td><td class="num">+ R$ ${tribDentroVal.toFixed(2)}</td></tr>
          <tr><td>(+) IVA Dual por Fora (CBS: R$ ${resultado.preco.vCBS.toFixed(2)} + IBS: R$ ${resultado.preco.vIBS.toFixed(2)})</td><td class="num">+ R$ ${ivaDualSemIs.toFixed(2)}</td></tr>
          ${isVal > 0 ? `<tr><td>(+) Imposto Seletivo (IS — MP nº 1.399/2026)</td><td class="num highlight-red">+ R$ ${isVal.toFixed(2)}</td></tr>` : ''}
        </tbody>
      </table>
      <div class="quadro-bloco-b-vnf">
        <span>Preço de Venda Final na Nota (vNF):</span>
        <span style="font-size: 16px;">R$ ${resultado.preco.precoFinal.toFixed(2)}</span>
      </div>
      <table>
        <tbody>
          <tr><td>Receita Líquida Unitária (vProdLiq)</td><td class="num" style="font-weight: 600;">R$ ${resultado.preco.vProdLiq.toFixed(2)}</td></tr>
          <tr><td>(-) Custo Unitário Efetivo (CPC 16)</td><td class="num highlight-red">- R$ ${custoUnitVal.toFixed(2)}</td></tr>
          <tr><td>(-) Despesas Variáveis / Operacionais / Comissão (${despVarPctEfetivo.toFixed(1)}%)</td><td class="num highlight-red">- R$ ${resultado.resultado.despesasVariaveis.toFixed(2)}</td></tr>
          <tr><td>(-) Provisão de IRPJ e CSLL (${esc(regime)})</td><td class="num highlight-red">- R$ ${resultado.resultado.irpjCsll.toFixed(2)}</td></tr>
          <tr style="background: #f0fdf4; font-weight: 700;"><td>(=) Margem Líquida Real Realizada</td><td class="num" style="color: #16a34a;">R$ ${resultado.resultado.lucroLiquido.toFixed(2)} (${resultado.resultado.margemRealizadaPct.toFixed(1)}%)</td></tr>
          <tr><td>Margem de Contribuição Unitária</td><td class="num">R$ ${mcUnit.toFixed(2)} (${resultado.resultado.indiceMcPct.toFixed(1)}%)</td></tr>
          <tr><td>Crédito Fiscal Transferido para Cliente B2B${relMarg?.creditoB2bFundamentoLegal ? ` <span style="font-size: 10.5px; color: #475569;">(${esc(relMarg.creditoB2bFundamentoLegal)})</span>` : ''}</td><td class="num highlight-green">R$ ${b2bCreditoVal.toFixed(2)}</td></tr>
          <tr><td>Custo Efetivo Líquido para o Cliente B2B</td><td class="num" style="font-weight: 700; color: #1d4ed8;">R$ ${custoEfetivoClienteB2BVal.toFixed(2)}</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h2>Demonstração Financeira e Fiscal: Com Split Payment × Sem Split Payment</h2>
    <p style="margin: 0 0 10px; font-size: 11.5px; color: #475569;">${esc(splitComp.motivoLegal)}</p>
    <table>
      <thead>
        <tr>
          <th scope="col">Indicador Financeiro / Fiscal</th>
          <th scope="col" class="num">Com Split Payment (Unit.)</th>
          <th scope="col" class="num">Sem Split Payment (Unit.)</th>
          <th scope="col" class="num">Com Split (Lote ${qtdEfetiva} un)</th>
          <th scope="col" class="num">Sem Split (Lote ${qtdEfetiva} un)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Retenção Bancária no Ato (CBS + IBS)</td>
          <td class="num highlight-red">R$ ${splitComp.comSplitPayment.splitRetidoBancarioUnit.toFixed(2)}</td>
          <td class="num">R$ 0.00</td>
          <td class="num highlight-red">R$ ${splitComp.comSplitPayment.splitRetidoBancarioLote.toFixed(2)}</td>
          <td class="num">R$ 0.00</td>
        </tr>
        <tr>
          <td>Valor Líquido Recebido no Ato</td>
          <td class="num" style="font-weight: 700;">R$ ${splitComp.comSplitPayment.valorLiquidoRecebidoNoAtoUnit.toFixed(2)}</td>
          <td class="num highlight-green">R$ ${splitComp.semSplitPayment.valorLiquidoRecebidoNoAtoUnit.toFixed(2)}</td>
          <td class="num" style="font-weight: 700;">R$ ${splitComp.comSplitPayment.valorLiquidoRecebidoNoAtoLote.toFixed(2)}</td>
          <td class="num highlight-green">R$ ${splitComp.semSplitPayment.valorLiquidoRecebidoNoAtoLote.toFixed(2)}</td>
        </tr>
        <tr>
          <td>Saldo IBS/CBS Guia no Vencimento</td>
          <td class="num highlight-green">R$ ${splitComp.comSplitPayment.saldoIbsCbsGuiaVencimentoUnit.toFixed(2)}</td>
          <td class="num highlight-red">R$ ${splitComp.semSplitPayment.saldoIbsCbsGuiaVencimentoUnit.toFixed(2)}</td>
          <td class="num highlight-green">R$ ${splitComp.comSplitPayment.saldoIbsCbsGuiaVencimentoLote.toFixed(2)}</td>
          <td class="num highlight-red">R$ ${splitComp.semSplitPayment.saldoIbsCbsGuiaVencimentoLote.toFixed(2)}</td>
        </tr>
        <tr>
          <td>Diferença de Caixa Imediato (Δ Caixa)</td>
          <td colspan="2" class="num highlight-red">Unitário: R$ ${splitComp.deltaCaixaImediatoUnit.toFixed(2)}</td>
          <td colspan="2" class="num highlight-red">Lote: R$ ${splitComp.deltaCaixaImediatoLote.toFixed(2)}</td>
        </tr>
        <tr>
          <td>Impacto no Crédito do Cliente B2B</td>
          <td colspan="2" style="font-size: 11px;"><strong>Com Split:</strong> ${esc(splitComp.comSplitPayment.descricaoCreditoClienteB2B)}</td>
          <td colspan="2" style="font-size: 11px;"><strong>Sem Split:</strong> ${esc(splitComp.semSplitPayment.descricaoCreditoClienteB2B)}</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div class="card-bloco-c">
    <h2>Bloco C — Resumo Executivo Gerencial</h2>
    <div class="exec-grid">
      <div class="exec-card-red">
        <div class="exec-lbl" style="color: #be123c;">Custo Efetivo de Entrada Unitário</div>
        <div class="exec-val" style="color: #9f1239;">R$ ${compCusto.custoUnitarioReal.toFixed(2)}</div>
        <div class="exec-sub" style="color: #be123c;">Líquido de Impostos (CPC 16)</div>
      </div>
      <div class="exec-card-green">
        <div class="exec-lbl" style="color: #15803d;">Margem Líquida Realizada (%)</div>
        <div class="exec-val" style="color: #14532d;">${resultado.resultado.margemRealizadaPct.toFixed(1)}%</div>
        <div class="exec-sub" style="color: #166534;">R$ ${resultado.resultado.lucroLiquido.toFixed(2)} / un</div>
      </div>
      <div class="exec-card-blue">
        <div class="exec-lbl" style="color: #1d4ed8;">Preço de Venda Sugerido (vNF)</div>
        <div class="exec-val" style="color: #1e40af;">R$ ${resultado.preco.precoFinal.toFixed(2)}</div>
        <div class="exec-sub" style="color: #2563eb;">vProd Líquido + Tributos</div>
      </div>
    </div>
  </div>

  <div class="card">
    <h2>Comparativo Estratégico nos 4 Regimes Tributários</h2>
    <table>
      <thead>
        <tr>
          <th scope="col">Regime Tributário</th>
          <th scope="col" class="num">Custo Real (Unit.)</th>
          <th scope="col" class="num">Custo Total Lote (Qtd)</th>
          <th scope="col" class="num">Preço Final (vNF)</th>
          <th scope="col" class="num">Crédito B2B</th>
          <th scope="col" class="num">Custo Efetivo B2B</th>
          <th scope="col" class="num">Margem Líquida (R$)</th>
          <th scope="col" class="num">Margem Líquida (%)</th>
        </tr>
      </thead>
      <tbody>
        ${(['simples', 'simples_hibrido', 'presumido', 'real'] as RegimeTributario[])
          .map((reg) => {
            const info = comparativo.regimes[reg];
            const isMaiorMargem = comparativo.melhorMargemLiquida.regime === reg;
            const isMelhorB2B = comparativo.melhorCompetitividadeB2B.regime === reg;
            const nomeRegime =
              reg === 'simples'
                ? 'Simples Nacional'
                : reg === 'simples_hibrido'
                ? 'Simples Híbrido'
                : reg === 'presumido'
                ? 'Lucro Presumido'
                : 'Lucro Real';
            const custoUnitReg = info.custoUnitarioReal ?? info.custoAquisicaoReal;
            const custoLoteReg = info.custoTotalReal ?? info.custoAquisicaoReal;
            const qtdReg = info.quantidade ?? qtdEfetiva;

            return `<tr>
            <td>
              <strong>${esc(nomeRegime)}</strong>
              ${isMaiorMargem ? '<span class="badge badge-green">🏆 Maior Margem</span>' : ''}
              ${isMelhorB2B ? '<span class="badge badge-blue">💼 Melhor B2B</span>' : ''}
            </td>
            <td class="num">R$ ${custoUnitReg.toFixed(2)}</td>
            <td class="num">R$ ${custoLoteReg.toFixed(2)} <span style="font-size: 10px; color: #64748b;">(× ${qtdReg})</span></td>
            <td class="num">R$ ${info.precoVendaFinalNota.toFixed(2)}</td>
            <td class="num highlight-green">R$ ${info.creditoTransferidoClienteB2B.toFixed(2)}</td>
            <td class="num" style="font-weight: 600;">R$ ${new DecimalHalfEven(info.precoVendaFinalNota).minus(info.creditoTransferidoClienteB2B).toDecimalPlaces(2).toFixed(2)}</td>
            <td class="num">R$ ${info.margemLiquidaValor.toFixed(2)}</td>
            <td class="num highlight-green">${info.margemLiquidaPct.toFixed(1)}%</td>
          </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  </div>

  ${
    modo === 'detalhado'
      ? `
  <div class="card">
    <h2>Governança Contábil, Ponto de Equilíbrio & Limites Fiscais (CPC 16 / RIR 2018)</h2>
    <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; font-size: 12px;">
      <div style="background: #f8fafc; padding: 10px; border-radius: 4px; border: 1px solid #e2e8f0;">
        <strong>Teste VRL & Impairment:</strong><br/>
        Custo Real: R$ ${compCusto.custoUnitarioReal.toFixed(2)}/un<br/>
        VRL: R$ ${vrl.toFixed(2)}/un<br/>
        ${
          reqImpairment
            ? `<span style="color: #b91c1c; font-weight: 700;">⚠️ Impairment Exigido: R$ ${provImpairment.toFixed(2)}/un</span>`
            : '<span style="color: #15803d; font-weight: 700;">✅ Em Conformidade (Sem Provisão)</span>'
        }
      </div>
      <div style="background: #f8fafc; padding: 10px; border-radius: 4px; border: 1px solid #e2e8f0;">
        <strong>Ponto de Equilíbrio (PEC):</strong><br/>
        Custos Fixos Totais: R$ ${custosFixosTotais.toFixed(2)}<br/>
        PEC em Volume: ${pecVol.toFixed(0)} unidades<br/>
        PEC em Faturamento: R$ ${pecVal.toFixed(2)}
      </div>
      <div style="background: #f8fafc; padding: 10px; border-radius: 4px; border: 1px solid #e2e8f0;">
        <strong>Arbitramento Fiscal (RIR/2018):</strong><br/>
        Atividade: ${esc(tipoEstabelecimento.toUpperCase())}<br/>
        Custo Arbitrado: R$ ${custoArbitrado.toFixed(2)} (${tipoEstabelecimento === 'industria' ? '80%' : '70%'} do PV)<br/>
        Base Legal: Art. 309 Decreto 9.580/2018
      </div>
    </div>
  </div>

  <div class="card">
    <h2>Benefícios Fiscais Detectados (Reforma LC 214/25 & RICMS/PR - CONFAZ)</h2>
    <div class="grid">
      <div>
        <strong style="color: #0b3d91;">Reforma Tributária (IBS/CBS):</strong>
        <div style="font-size: 11.5px; margin-top: 4px;">
          <div><strong>cClassTrib:</strong> ${esc(beneficiosFiscais.reforma.cClassTrib || 'A_CONFIRMAR')}</div>
          <div><strong>CST IBS/CBS:</strong> ${esc(/^\d{3}$/.test(String(beneficiosFiscais.reforma.cstIbsCbs || '')) ? `CST ${beneficiosFiscais.reforma.cstIbsCbs}` : 'A_CONFIRMAR')}</div>
          <div><strong>Redução de Alíquota:</strong> ${esc(beneficiosFiscais.reforma.reducaoIbsCbsPct)}%</div>
          <div><strong>Enquadramento:</strong> ${esc(beneficiosFiscais.reforma.tema)} (${esc(beneficiosFiscais.reforma.normaId)})</div>
          <div><strong>Grupo NT 2025.002:</strong> ${beneficiosFiscais.reforma.exigeTribRegular ? '<span class="badge badge-green">&lt;gTribRegular&gt; Exigido</span>' : '<span class="badge badge-blue">Tributação Normal</span>'}</div>
        </div>
      </div>
      <div>
        <strong style="color: #1d4ed8;">ICMS Paraná & Convênios CONFAZ:</strong>
        <div style="font-size: 11.5px; margin-top: 4px;">
          ${
            isStCadeiaEncerrada
              ? isSimplesCadeia
                ? `
          <div><strong>Regime / Enquadramento:</strong> CSOSN 500 (ST retida anteriormente — cadeia encerrada)</div>
          <div><strong>Alíquota Própria na Saída:</strong> <strong class="highlight-green">0%</strong> (ICMS retido na etapa anterior)</div>
          <div><strong>Código CSOSN ICMS:</strong> CSOSN 500 | <strong>FCP Destino:</strong> 0% | <strong>CFOP Saída:</strong> ${esc(cfopSaidaFormatado)}</div>
          <div style="margin-top: 4px;"><span class="badge badge-green">✅ Cadeia Tributária Encerrada (LC 123/06 &amp; RICMS/PR)</span></div>
          `
                : `
          <div><strong>Regime / Enquadramento:</strong> CST 60 (ICMS cobrado anteriormente por ST — cadeia encerrada)</div>
          <div><strong>Alíquota Própria na Saída:</strong> <strong class="highlight-green">0%</strong> (ICMS retido na etapa anterior)</div>
          <div><strong>CST ICMS Sugerido:</strong> CST 60 | <strong>FCP Destino:</strong> 0% | <strong>CFOP Saída:</strong> ${esc(cfopSaidaFormatado)}</div>
          <div style="margin-top: 4px;"><span class="badge badge-green">✅ Cadeia Tributária Encerrada (Art. 15 Anexo IX RICMS/PR)</span></div>
          `
              : `
          <div><strong>Regime / Convênio:</strong> ${esc(beneficiosFiscais.icms.convenioSelecionado)} (${esc(beneficiosFiscais.icms.normaId)})</div>
          <div><strong>Alíquota Nominal ➔ Efetiva:</strong> ${esc(beneficiosFiscais.icms.aliqNominalPct)}% ➔ <strong class="highlight-green">${esc(beneficiosFiscais.icms.aliqEfetivaPct)}%</strong></div>
          ${beneficiosFiscais.icms.pRedBC > 0 ? `<div><strong>Redução de Base (pRedBC):</strong> ${esc(beneficiosFiscais.icms.pRedBC)}%</div>` : ''}
          ${beneficiosFiscais.icms.diferimentoPct > 0 ? `<div><strong>Diferimento:</strong> ${esc(beneficiosFiscais.icms.diferimentoPct)}%</div>` : ''}
          ${beneficiosFiscais.icms.cBenefSugerido ? `<div><strong>cBenef PR Sugerido:</strong> ${esc(beneficiosFiscais.icms.cBenefSugerido)}</div>` : ''}
          <div><strong>${isSimplesCadeia ? 'CSOSN ICMS Sugerido' : 'CST ICMS Sugerido'}:</strong> ${isSimplesCadeia ? `CSOSN ${esc(beneficiosFiscais.icms.csosnSugerido || beneficiosFiscais.icms.cstIcmsSugerido)}` : `CST ${esc(beneficiosFiscais.icms.cstIcmsSugerido)}`} | <strong>FCP Destino:</strong> ${Number(beneficiosFiscais.icms.fcpDestinoPct) > 0 ? `+${esc(beneficiosFiscais.icms.fcpDestinoPct)}%` : '0%'} | <strong>CFOP Saída:</strong> ${esc(cfopSaidaFormatado)}</div>
          <div style="margin-top: 4px;">
            ${beneficiosFiscais.icms.dispensaEstornoEntrada
              ? '<span class="badge badge-green">✅ Dispensa Legal de Estorno na Entrada</span>'
              : '<span class="badge badge-amber">⚠️ Exige Estorno Proporcional (Anexo II)</span>'}
          </div>
          `
          }
        </div>
      </div>
    </div>
    ${beneficiosFiscais.difal ? `
      <div style="margin-top: 10px; padding: 8px 12px; background: #faf5ff; border: 1px solid #e9d5ff; border-radius: 4px; font-size: 11.5px;">
        <strong>Apuração do DIFAL (EC 87/2015 & LC 190/2022):</strong>
        Metodologia: <strong>${esc(beneficiosFiscais.difal.metodologia === 'base_dupla' ? 'Base Dupla (R$ ' + beneficiosFiscais.difal.baseCalculo.toFixed(2) + ')' : 'Base Única')}</strong> |
        DIFAL Líquido: <strong>R$ ${esc(beneficiosFiscais.difal.valorDifalLiquido.toFixed(2))}</strong> |
        FCP Destino: <strong>R$ ${esc(beneficiosFiscais.difal.valorFcpDestino.toFixed(2))}</strong> |
        Total Devido: <strong class="highlight-red">R$ ${esc(beneficiosFiscais.difal.valorTotalDevidoDestino.toFixed(2))}</strong>
      </div>
    ` : ''}
  </div>

  <div class="card">
    <h2>Diagnóstico Estratégico do Simples Híbrido (Ponto de Inflexão & Break-Even) ${isSimulacaoComparativaHibrido ? `<span class="badge badge-amber">Simulação Comparativa (Empresa Ativa: ${esc(nomeRegimeAtivo)})</span>` : ''}</h2>
    <p style="margin: 0 0 10px; font-size: 11.5px; color: #475569;">
      ${fatMensalRef > 0 ? `<strong>Simulação Mensal de Referência: R$ ${fatMensalRef.toFixed(2)}/mês</strong> | ` : ''}
      <strong>Cenário do Ano Selecionado (${ano}):</strong> IBS/CBS ${aliqAnoHibrido.toFixed(2)}%
      vs. <strong>Cenário Pleno 2033:</strong> ${aliqPlena2033.toFixed(1)}%
    </p>
    <div class="grid">
      <div>
        <div style="font-size: 11.5px;">
          <div><strong>DAS Tradicional (Sem Expurgo):</strong> R$ ${esc(analiseSimplesHibrido.valorDasSemExpurgo.toFixed(2))} (${esc(analiseSimplesHibrido.aliquotaDasOriginalPct.toFixed(2))}%)</div>
          <div><strong>Fator de Expurgo PIS/COFINS/ICMS:</strong> -${esc(analiseSimplesHibrido.fatorExpurgoDasPct)}%</div>
          <div><strong>DAS Híbrido Reduzido:</strong> R$ ${esc(analiseSimplesHibrido.valorDasComExpurgo.toFixed(2))} (${esc(analiseSimplesHibrido.aliquotaDasAjustadaPct.toFixed(2))}%)</div>
          <div><strong>Economia Bruta no DAS:</strong> <strong class="highlight-green">R$ ${esc(analiseSimplesHibrido.economiaDas.toFixed(2))}</strong></div>
          <div><strong>Débito IBS/CBS Venda (${ano} — ${aliqAnoHibrido.toFixed(2)}%):</strong> R$ ${esc(analiseSimplesHibrido.debitoIbsCbsVenda.toFixed(2))}</div>
          <div><strong>Crédito IBS/CBS Compras:</strong> -R$ ${esc(analiseSimplesHibrido.creditoEntradaAproveitado.toFixed(2))}</div>
          <div><strong>Saldo IBS/CBS a Pagar (${ano}):</strong> R$ ${esc(analiseSimplesHibrido.saldoIbsCbsAPagar.toFixed(2))}</div>
          <div><strong>Carga Tributária Total Híbrido (${ano}):</strong> <strong>R$ ${esc(analiseSimplesHibrido.cargaTributariaTotal.toFixed(2))}</strong></div>
          ${cenarioPleno2033 ? `<div style="margin-top: 4px; color: #475569;"><strong>Referência Cenário Pleno 2033 (26,5%):</strong> Carga Total R$ ${esc(cenarioPleno2033.cargaTributariaTotal.toFixed(2))} | Vencedor 2033: ${esc(cenarioPleno2033.pontoInflexao.regimeVencedor)}</div>` : ''}
        </div>
      </div>
      <div>
        <div style="font-size: 11.5px;">
          <div><strong>Crédito B2B Transferido (Tradicional):</strong> ${esc(analiseSimplesHibrido.creditoB2bTradicionalPct)}% (Restrito)</div>
          <div><strong>Crédito B2B Transferido (Híbrido · ${ano}):</strong> <strong class="highlight-green">${esc(analiseSimplesHibrido.creditoB2bHibridoPct)}% (Pleno 2033: ${aliqPlena2033.toFixed(1)}%)</strong></div>
          <div><strong>Ganho de Competitividade PJ:</strong> +${esc(analiseSimplesHibrido.ganhoCompetitividadeB2bPct)}% (R$ ${esc(analiseSimplesHibrido.ganhoCompetitividadeB2bValor.toFixed(2))}/mês)</div>
          <div style="margin-top: 8px;">
            <strong>Ponto de Inflexão (Compras com Crédito p/ Empate):</strong>
            <span class="badge badge-purple" style="font-size: 11px;">${esc(analiseSimplesHibrido.pontoInflexao.creditoMinimoEntradaParaEmpatePct)}% da Receita</span>
          </div>
          <div style="margin-top: 8px;">
            ${analiseSimplesHibrido.pontoInflexao.regimeVencedor === 'simples_hibrido'
              ? '<span class="badge badge-green" style="font-size: 11.5px;">🏆 RECOMENDADO: SIMPLES HÍBRIDO</span>'
              : '<span class="badge badge-blue" style="font-size: 11.5px;">🛡️ RECOMENDADO: SIMPLES TRADICIONAL</span>'}
          </div>
          <div style="margin-top: 6px; font-style: italic; color: #475569;">
            ${esc(analiseSimplesHibrido.pontoInflexao.justificativa)}
          </div>
        </div>
      </div>
    </div>
  </div>

  <div class="card">
    <h2>Fundamentação Legal & Alertas Periciais</h2>
    <div style="font-size: 11px; color: #475569;">
      ${resultado.baseLegal.map((b) => `<div><strong>${esc(b.norma)}</strong> (${esc(b.dispositivo)}): ${esc(b.tema)} — <em>Status: ${esc(b.status)}</em></div>`).join('')}
      ${resultado.alertas.map((a) => `<div style="margin-top: 4px; color: #b45309;">⚠️ ${esc(a)}</div>`).join('')}
    </div>
  </div>
  `
      : ''
  }

  <div class="footer">
    <div>Contabilidade Portela · Laudo Pericial de Precificação v2.0</div>
    <div>Soberania de Dados Local-First · Documento Válido para Instrução Fiscal e Gerencial</div>
  </div>
</body>
</html>`;
}
