/**
 * Parametrização fiscal do item da NF-e a partir do NCM proposto.
 * Gera sugestões de CST/CSOSN, CEST, CFOP e regimes — todas marcadas como
 * *sugestão a confirmar*, porque dependem de CFOP de origem, UF, regime
 * tributário da empresa e convênios vigentes.
 */
import { Dataset, Record8, Cfop } from './data';
import type { ExtractedItem, ParametrizacaoItemInput } from './extrator-nfe-types';
import { converterItemExtracaoParaParametrizacao } from './extrator-nfe-types';
import { detectarReducoesFiscaisPorNcm, obterFcpPorUf, type RegimeTributario, type DestinacaoMercadoria } from './marco-legal';
import { resolverTributacaoSaida } from './fiscal/matriz-tributaria-saida';

export type Operacao = 'interna' | 'interestadual' | 'importacao' | 'exportacao';
export type Finalidade = 'comercializacao' | 'industrializacao' | 'consumo' | 'ativo';
export type Regime = 'simples' | 'presumido' | 'real';

export type ParamInput = {
  operacao: Operacao; regime: Regime; finalidade: Finalidade;
  ufOrigem?: string; ufDestino?: string;
  st?: boolean;            // produto sujeito a ICMS-ST (empurra o CEST para o campo)
  beneficiado?: boolean;   // isenção/salvo-conduto/convênio
  devolvido?: boolean;     // operação de retorno
  industrial?: boolean;    // estabelecimento industrial/equiparado (IPI)
  crt?: string | number;
  destinatarioContribuinte?: boolean;
  producaoPropria?: boolean;
  empresaSubstitutaSt?: boolean;
  anoBase?: number;
  faixaIsentaPrSimples?: boolean;
};

export type ParamBlock = { titulo: string; codigo?: string; detalhe: string; notas: string[]; confirmar: boolean };
export type Param = {
  blocks: ParamBlock[]; cfops: { c: string; d: string; a: string }[];
  stRequerida: boolean; resumo: string;
};

const CFOP_LABEL: Record<Operacao, Record<Finalidade, string[]>> = {
  interna: {
    comercializacao: ['venda a consumidor', 'venda'],
    industrializacao: ['industrializa', 'beneficiamento'],
    consumo: ['aquisi', 'compra'],
    ativo: ['ativo imobilizado'],
  },
  interestadual: {
    comercializacao: ['venda a consumidor', 'venda'],
    industrializacao: ['industrializa', 'beneficiamento'],
    consumo: ['aquisi', 'compra'],
    ativo: ['ativo imobilizado'],
  },
  importacao: { comercializacao: ['importa'], industrializacao: ['importa'], consumo: ['importa'], ativo: ['importa'] },
  exportacao: { comercializacao: ['exporta'], industrializacao: ['exporta'], consumo: ['exporta'], ativo: ['exporta'] },
};

function pickCfop(cfop: Cfop, operacao: Operacao, finalidade: Finalidade, inSumar = false): { c: string; d: string; a: string }[] {
  const grupos = { interna: ['5'], interestadual: ['6'], importacao: ['3'], exportacao: ['7'] }[operacao];
  const prefixes = operacao === 'interna' ? ['5.1', '5.2', '5.3'] :
    operacao === 'interestadual' ? ['6.1', '6.2', '6.3'] :
      operacao === 'importacao' ? ['3.0', '4.0'] : ['7.1', '7.2', '7.3'];
  const wants = CFOP_LABEL[operacao][finalidade];
  const pool = cfop.filter((r) => grupos.includes(r.g) && prefixes.some((p) => r.c.startsWith(p)));
  let sel = pool.filter((r) => wants.some((w) => r.d.toLowerCase().includes(w)));
  if (!sel.length) sel = pool.filter((r) => /comercializa|venda|adquisi|aquisi/i.test(r.d));
  if (!sel.length) sel = pool;
  // venda a consumidor > venda > remessa; nunca "compra" (entrada)
  // 5.102/6.102 = revenda de mercadoria de terceiros; 5.101/6.101 = produção própria
  const revenda = finalidade === 'comercializacao';
  const order = (r: { c: string; d: string }) => {
    const d = r.d.toLowerCase();
    const num = r.c.replace('.', '');
    if (revenda && /10[2]$/.test(num)) return 0;
    if (!revenda && /10[1]$/.test(num)) return 0;
    if (d.includes('venda')) return 1;
    if (d.includes('remessa')) return 2;
    return 3;
  };
  const base = [...sel].sort((x, y) => order(x) - order(y) || x.c.localeCompare(y.c)).slice(0, inSumar ? 8 : 6);
  return base.map((r) => ({ c: r.c, d: r.d, a: r.a }));
}

export function parameterize(rec: Record8, ds: Dataset, p: ParamInput): Param {
  const t = rec.ipi;
  const importado = p.operacao === 'importacao';
  const stByCest = (rec.cest || []).length > 0;
  const st = p.st ?? stByCest;
  const blocks: ParamBlock[] = [];
  const notas: string[] = [];

  const ssot = resolverTributacaoSaida({
    ncm: rec.d8,
    descricao: rec.desc,
    regime: p.regime,
    crt: p.crt,
    ufOrigem: p.ufOrigem,
    ufDestino: p.ufDestino,
    operacao: p.operacao,
    finalidade: p.finalidade,
    producaoPropria: p.producaoPropria ?? p.finalidade === 'industrializacao',
    destinatarioContribuinte: p.destinatarioContribuinte ?? p.finalidade !== 'consumo',
    temSt: st,
    empresaSubstitutaSt: p.empresaSubstitutaSt,
    possuiBeneficioOuIsencao: p.beneficiado,
    industrialEquiparado: p.industrial,
    ipiAliquotaPct: rec.ipi,
    ipiNt: rec.ipi_nt === 1,
    anoBase: p.anoBase ?? 2026,
    sujeitoImpostoSeletivo: rec.is === 1,
    faixaIsentaPrSimples: p.faixaIsentaPrSimples,
  });

  // ---------------- ICMS / CSOSN (SSOT: 3 dígitos SN/MEI, SEMPRE 2 dígitos Regime Normal)
  if (ssot.ehSimplesOuMei) {
    const code = ssot.cstOuCsosnIcms;
    blocks.push({
      titulo: ssot.ehMei ? 'ICMS — CSOSN (MEI)' : 'ICMS — CSOSN (Simples Nacional)',
      codigo: `CSOSN ${code}`,
      detalhe:
        code === '500'
          ? 'Substituído: ICMS cobrado anteriormente por substituição tributária (DAS zerado na parcela ICMS).'
          : code === '202' || code === '201'
          ? 'Substituto tributário no Simples Nacional com retenção de ICMS-ST na operação.'
          : code === '400'
          ? 'Não tributada / isenta no Simples Nacional (art. 2º, Resolução CGSN nº 140/2018).'
          : 'CSOSN 102 — Tributada pelo Simples Nacional sem permissão de crédito (recolhimento unificado no DAS).',
      notas: [
        'No Simples, o ICMS-ST já retido usa CSOSN 500 (sem destaque próprio; CFOP 5405/6405).',
        'MEI (CRT 4) jamais destaca permissão de crédito (não utiliza CSOSN 101/201).',
      ],
      confirmar: true,
    });
  } else {
    const code = ssot.cstOuCsosnIcms;
    const nome =
      code === '60'
        ? 'Cobrada anteriormente por substituição tributária'
        : code === '10'
        ? 'Tributada e com cobrança do ICMS por substituição tributária'
        : code === '40'
        ? 'Isenta (convênio / benefício estadual)'
        : code === '41'
        ? 'Não tributada (exportação / imunidade)'
        : code === '20'
        ? 'Com redução de base de cálculo'
        : 'Tributada integralmente';
    blocks.push({
      titulo: 'ICMS — CST (Regime Normal)',
      codigo: `CST ${code}`,
      detalhe: `${nome} · origem ${importado ? '2 (estrangeira)' : '0 (nacional)'}`,
      notas: [
        `Alíquota interestadual de referência para produto ${importado ? 'importado ou estrangeiro' : 'nacional'}: ${importado ? '4%' : '12%'} (EC 87/2015 e Res. SF 22/2019;${p.ufDestino ? ` destino ${p.ufDestino}` : ''}) — confirmar com o regime do estado de origem.`,
        st ? 'ST aplicável: utilizar CST 60 (substituído) ou CST 10 (substituto) sempre com 2 dígitos oficiais.' : 'Sem ST identificada para o cenário informado.',
        'FCP: devido na ST interestadual para o estado de destino quando houver previsão estadual.',
      ],
      confirmar: true,
    });
  }

  // ---------------- IPI (SEMPRE 2 dígitos oficiais; cEnq 999 em campo separado)
  {
    const code = ssot.cstIpi;
    const aliq = rec.ipi_nt ? 'NT' : t === null ? 'sem registro na TIPI consultada' : `${t}%`;
    blocks.push({
      titulo: 'IPI',
      codigo: `CST IPI ${code}`,
      detalhe:
        (code === '50'
          ? `Tributada — alíquota de referência ${aliq}`
          : code === '49' || code === '55'
          ? 'Saída com suspensão/isenção/imunidade'
          : 'Saída não tributada (revenda comercial / Simples Nacional / NT)') +
        ` · cEnq ${ssot.cEnqIpi}`,
      notas: [
        `Alíquota extraída da TIPI vigente para ${rec.ncm}: ${aliq}. Enquadramento cEnq: ${ssot.cEnqIpi} (não confundir com CST de 2 dígitos).`,
        importado ? 'Na importação, o IPI incide sobre valor aduaneiro + II + AFRMM (art. 5º, §2º, Lei 7.940/1989).' : '',
        p.industrial && !ssot.ehSimplesOuMei ? 'Estabelecimento equiparado a industrial deve apurar IPI próprio.' : '',
      ].filter(Boolean),
      confirmar: true,
    });
  }

  // ---------------- PIS / COFINS (SSOT: CST 04 monofásico, 06 cesta zero, 08 exportação, 49 SN, 01 LP/LR)
  {
    const cclass = ssot.orientacaoPisCofins;
    blocks.push({
      titulo: 'PIS / COFINS',
      codigo: cclass,
      detalhe: `Regime ${ssot.regimePisCofins} — ${ssot.orientacaoPisCofins}`,
      notas: [
        ssot.regimePisCofins === 'MONOFASICO' && ssot.ehSimplesOuMei
          ? 'Atenção PGDAS-D: informar a receita desta mercadoria na linha "Com tributação monofásica de PIS/COFINS" para exclusão automática no DAS.'
          : 'Monofasia (Leis 10.147/00, 10.485/02 e 13.097/15) e Cesta Básica (Lei 10.925/04) alteram para CST 04/06 conforme o NCM.',
        importado ? 'Aplicáveis PIS-Importação e COFINS-Importação (Lei 10.865/2004).' : '',
        `Imposto Seletivo (${p.anoBase ?? 2026}): ${ssot.statusImpostoSeletivo}.`,
      ].filter(Boolean),
      confirmar: true,
    });
  }

  // ---------------- CEST / ST
  blocks.push({
    titulo: 'CEST / Substituição Tributária',
    codigo: st && (rec.cest || []).length ? (rec.cest || []).join(' , ') : 'sem CEST aplicável',
    detalhe: st && (rec.cest || []).length
      ? `Item sujeito a ST: ${(rec.cestD || rec.cestS) || 'validar MVA e protocolo na UF de destino'}`
      : 'Sem incidência de ICMS-ST confirmada para este cenário.',
    notas: [
      rec.cestD ? `Descrição oficial do CEST: ${rec.cestD}` : '',
      st && (rec.cest || []).length ? 'Preencher CEST no bloco prod/CEST quando sujeito à ST (Convênio ICMS 142/2018).' : '',
    ].filter(Boolean),
    confirmar: st,
  });

  // ---------------- CFOP (SSOT 4 dígitos canônicos)
  const cfopsBase = pickCfop(ds.cfop, p.operacao, p.finalidade);
  const matchSsot = ds.cfop.find((r) => r.c.replace(/\./g, '') === ssot.cfop);
  const descSsot =
    matchSsot?.d ||
    (ssot.cfop === '6405'
      ? 'Venda de mercadoria adquirida ou recebida de terceiros com ICMS retido anteriormente por substituição tributária (interestadual)'
      : ssot.cfop === '6108'
      ? 'Venda de mercadoria adquirida ou recebida de terceiros, destinada a não contribuinte (interestadual)'
      : ssot.cfop === '5405'
      ? 'Venda de mercadoria adquirida ou recebida de terceiros em operação sujeita ao regime de substituição tributária, na condição de contribuinte substituído'
      : `Operação de saída canônica CFOP ${ssot.cfop}`);
  const cfops = [
    { c: ssot.cfop, d: descSsot, a: matchSsot?.a || '' },
    ...cfopsBase
      .map((r) => ({ ...r, c: r.c.replace(/\./g, '') }))
      .filter((r) => r.c !== ssot.cfop),
  ].slice(0, 6);
  if (p.devolvido) notas.push('Operação de retorno: usar o CFOP espelho (1.201/2.201/5.201/6.201 ou 5.411/6.411 conforme o caso) e referenciar a NF de origem.');

  blocks.push({
    titulo: 'CFOP sugerido', codigo: cfops[0]?.c,
    detalhe: cfops.map((c) => `${c.c} — ${c.d}`).slice(0, 3).join(' · '),
    notas: [`Âmbito considerado: ${p.operacao === 'interna' ? 'mesmo estado' : p.operacao === 'interestadual' ? 'interestadual' : p.operacao === 'importacao' ? 'aquisição/importação do exterior' : 'exportação'}${p.ufOrigem ? ` · origem ${p.ufOrigem}` : ''}${p.ufDestino ? ` · destino ${p.ufDestino}` : ''}`,
      'CFOP canônico de 4 dígitos alinhado entre NF-e, De-Para, Lote ERP e Simulação.'],
    confirmar: false,
  });

  // ---------------- Ex-tarifario / defesa comercial
  {
    const notas2: string[] = [];
    if (rec.extarif) notas2.push('Existem NCM-Ex (exceção tarifária) para a posição: o II pode cair para BIT (0%–2%) para bens de capital/informática — verificar a lista vigente do Gecex antes de declarar o importador.');
    if (rec.excecao) notas2.push(`Exceção nacional registrada: ${rec.excecao}.`);
    if (rec.bitbk) notas2.push(`Marcador ${rec.bitbk}: bem de capital (BK) ou de informática/telecomunicações (BIT) — análise de mérito no Gecex para II reduzido.`);
    if (notas2.length) blocks.push({
      titulo: 'Defesa comercial / Ex-tarifário', codigo: rec.extarif ? 'NCM-Ex ativo' : undefined,
      detalhe: `II declarado ${rec.ii === null ? '—' : rec.ii + '%'} · TEC Mercosul ${rec.tec === null ? '—' : rec.tec + '%'}`,
      notas: notas2, confirmar: true,
    });
  }

  const resumo =
    `NCM ${rec.ncm} · ${rec.lvl === 'subitem' ? 'subitem' : 'item'} da posição ${rec.path[1] || ''} · ` +
    `IPI ${rec.ipi_nt ? 'NT' : (t ?? '—')}% · II ${rec.ii ?? '—'}% · ` +
    `CEST ${stByCest ? (rec.cest || [])[0] : 'não listado'} · regime ${p.regime} · operação ${p.operacao}`;

  return { blocks, cfops, stRequerida: stByCest, resumo };
}

/** Precisa preencher os atributos do Catálogo de Produtos (DUIMP/DU-E/LPCO). */
export function catalogChecklist(rec: Record8, ds: Dataset) {
  const codigos = ds.attrs.codigos;
  return (rec.attrs || []).map(([i, obrig, modalidade]) => {
    const code = codigos[i];
    const def = ds.attrs.defs[code];
    return {
      code, obrig: obrig === 1, modalidade: modalidade === 0 ? 'Importação' : 'Exportação',
      nome: def?.n || code, forma: def?.f || '', orientacao: def?.o || '', orgaos: def?.g || '',
      dominios: def?.d || [],
    };
  }).sort((a, b) => (b.obrig ? 1 : 0) - (a.obrig ? 1 : 0));
}

export type DiagnosticoParametrizacao = {
  item: ParametrizacaoItemInput;
  bloqueantes: string[];
  alertas: string[];
  conferido: boolean;
};

/**
 * Parametriza em lote múltiplos itens extraídos de NF-e para integração ERP,
 * detectando em O(1) reduções de IBS/CBS, CSTs, Diferimento Parcial e FCP.
 * Suporta tanto ExtractedItem (NF-e bruta) quanto ParametrizacaoItemInput.
 */
export function parametrizarLoteNfe(
  itens: (ExtractedItem | ParametrizacaoItemInput)[],
  opcoes?: {
    ufOrigem?: string;
    ufDestino?: string;
    regimeDestinatario?: RegimeTributario;
    destinacao?: DestinacaoMercadoria;
    marco?: any;
  }
): {
  itensParametrizados: ParametrizacaoItemInput[];
  diagnosticos: DiagnosticoParametrizacao[];
  totalBloqueantes: number;
  totalAlertas: number;
} {
  const itensParametrizados: ParametrizacaoItemInput[] = [];
  const diagnosticos: DiagnosticoParametrizacao[] = [];
  let totalBloqueantes = 0;
  let totalAlertas = 0;

  for (const it of itens) {
    const isParamItem = 'codigoProduto' in it && 'cfopEntradaSugerido' in it;
    const param: ParametrizacaoItemInput = isParamItem
      ? (it as ParametrizacaoItemInput)
      : converterItemExtracaoParaParametrizacao(it as ExtractedItem, opcoes);

    itensParametrizados.push(param);

    const bloqueantes: string[] = [];
    const alertas: string[] = [];

    if (!param.ncm || param.ncm.length !== 8) {
      bloqueantes.push(`NCM inválido ou ausente no item ${param.codigoProduto}`);
    }
    if (!param.cfopEntradaSugerido) {
      bloqueantes.push(`CFOP de entrada não definido para o CFOP de origem ${param.cfopOrigem}`);
    }
    if (param.reducaoIbsCbsPct > 0 && !param.cClassTribSugerido) {
      alertas.push(`Item com redução de ${param.reducaoIbsCbsPct}% sem cClassTrib definido`);
    }
    if (param.beneficioIcmsPr) {
      alertas.push(`Benefício ICMS/PR detectado: ${param.beneficioIcmsPr}`);
    }

    totalBloqueantes += bloqueantes.length;
    totalAlertas += alertas.length;

    diagnosticos.push({
      item: param,
      bloqueantes,
      alertas,
      conferido: bloqueantes.length === 0,
    });
  }

  return {
    itensParametrizados,
    diagnosticos,
    totalBloqueantes,
    totalAlertas,
  };
}

