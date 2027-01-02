'use client';

import { useId, useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { Dataset, Reforma, loadDataset, loadReforma } from '@/lib/data';
import {
  RegimeSaidaLote,
  ContextoSaidaLote,
  LinhaLoteErp,
  avaliarConfiancaDescricaoNcm,
  gerarParametrizacaoErpResumida,
  exportarLoteErpCSV,
  construirPayloadRelatorioErpLote,
} from '@/lib/lote-erp';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { resolverContextoEmpresaNaData } from '@/lib/types/item-fiscal-auditado';
import {
  KpiStrip,
  StickyActionBar,
  ProgressiveSection,
  LegalCitationBlock,
  type KpiItemData,
  type NormativeCitation,
} from '@/components/ui';
import {
  fromLoteCsv,
  type ItemDeParaFiscal,
  type OpcaoIbsCbsSugerida,
  type RelatorioDeParaConsolidado,
  type SugestaoClassificacaoCandidato,
} from '@/lib/fiscal/de-para';
import { buscarDecisaoPersistida } from '@/lib/fiscal/de-para/adaptadores';
import { useCatalogoSaneamento } from '@/lib/hooks/useCatalogoSaneamento';
import {
  gerarChaveProdutoSaneamento,
  type DecisaoSaneamentoProduto,
} from '@/lib/types/persistencia-fiscal';
import {
  DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
  resolverRastreabilidadeSnapshot,
} from '@/lib/fiscal/saneamento-ncm';
import PainelDeParaFiscal, {
  type ErroExportacaoDePara,
  type FormatoExportacaoDePara,
  type ParametrosGranularesConfirmados,
} from './relatorios/PainelDeParaFiscal';
import AuditoriaErpV4Panel from './lote/AuditoriaErpV4Panel';

interface ItemEntradaBruto {
  id: number;
  codigo: string;
  descricao: string;
  ncmInformado?: string;
}

const REGIMES_OPCOES: { valor: RegimeSaidaLote; rotulo: string; descricao: string }[] = [
  { valor: 'simples', rotulo: 'Simples Nacional (DAS - CSOSN)', descricao: 'ICMS e IBS/CBS integrados no DAS. CSOSN 102/500.' },
  { valor: 'simples_hibrido', rotulo: 'Simples Híbrido (ICMS Simples + IBS/CBS Por Fora)', descricao: 'ICMS no Simples com apropriação e destaque de IBS/CBS regular.' },
  { valor: 'presumido', rotulo: 'Lucro Presumido (Regime Normal - Cumulativo)', descricao: 'PIS 0.65%, COFINS 3.00% em 2026. CST ICMS 00/20/60.' },
  { valor: 'real', rotulo: 'Lucro Real (Regime Normal - Não Cumulativo)', descricao: 'PIS 1.65%, COFINS 7.60% em 2026. CST ICMS 00/20/60.' },
];

const ANOS_OPCOES: (2026 | 2027 | 2029 | 2033)[] = [2026, 2027, 2029, 2033];

const UFS_BRASIL = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA',
  'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN',
  'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
];

/** CSV mínimo: aspas duplas RFC-4180, separador ; ou , ou tab */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  const sep = text.slice(0, 4000).split('\n').slice(0, 3).join('\n');
  const delim = (sep.match(/\t/g) || []).length > (sep.match(/;/g) || []).length ? '\t'
    : (sep.match(/;/g) || []).length >= (sep.match(/,/g) || []).length ? ';' : ',';

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else { q = false; }
      } else { cell += c; }
      continue;
    }
    if (c === '"') { q = true; continue; }
    if (c === delim) { row.push(cell); cell = ''; continue; }
    if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    if (c === '\r') continue;
    cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const esc = (s: string) => `"${(s ?? '').replace(/"/g, '""')}"`;

const LOTE_CBENEF_SENTINELAS = new Set(['', '—', 'SEM_CBENEF', 'SEMCBENEF', 'A_CONFIRMAR']);
const LOTE_CCLASSTRIB_PENDENTES = new Set(['', 'A_CONFIRMAR', 'A CONFIRMAR', 'ANEXO_IX_PENDENTE']);

/**
 * Helper puro para aplicar parâmetros `PARA` recomendados em uma linha do Lote CSV:
 * - Atualiza campos cadastrais/tributários recomendados sem violar DEP-6.
 * - Se `enquadramentoPendente === true` / `cClassTrib` pendente, mantém `cClassTrib: ''`.
 */
export function aplicarParametrizacaoDeParaNaLinhaLote(
  linha: LinhaLoteErp,
  itemDePara: ItemDeParaFiscal
): LinhaLoteErp {
  const getPara = (campoNome: string): string =>
    (itemDePara.camposComparativos.find((c) => c.campo === campoNome)?.valorRecomendado || '').trim();

  const ncmRecDig = (itemDePara.ncmRecomendado || getPara('NCM')).replace(/\D/g, '');
  const cestRec = getPara('CEST');
  const cfopRec = getPara('CFOP').replace(/\D/g, '');
  const cstRec = getPara('CST/CSOSN').replace(/\D/g, '');
  const cBenefRec = getPara('cBenef');

  const ref = itemDePara.aliquotasVigentes.reformaTributaria;
  const cClassLimpo = (ref.cClassTrib || '').trim();
  const ehPendente = Boolean(
    ref.enquadramentoPendente || LOTE_CCLASSTRIB_PENDENTES.has(cClassLimpo.toUpperCase())
  );

  return {
    ...linha,
    ncm: ncmRecDig.length === 8 ? ncmRecDig : linha.ncm,
    cest: cestRec && cestRec !== '—' ? cestRec : linha.cest,
    cfopSaida: cfopRec.length === 4 ? cfopRec : linha.cfopSaida,
    cstOuCsosnIcms: cstRec.length >= 2 ? cstRec : linha.cstOuCsosnIcms,
    cBenefPr:
      cBenefRec && !LOTE_CBENEF_SENTINELAS.has(cBenefRec.toUpperCase())
        ? cBenefRec
        : linha.cBenefPr,
    cstIbsCbs: ehPendente ? linha.cstIbsCbs || '' : ref.cstIbsCbs || linha.cstIbsCbs,
    cClassTrib: ehPendente ? '' : cClassLimpo,
    redIbsCbsPct: ehPendente ? linha.redIbsCbsPct : ref.reducaoIbsCbsPct,
    enquadramentoPendente: ehPendente,
    aderenciaErpPct: Math.max(linha.aderenciaErpPct, ehPendente ? 85 : 95),
  };
}

export default function Lote() {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO (Sem retornos condicionais antes)
  const campoIdPrefix = useId();
  const { nivel, isGerencial, isOperacional, isSenior } = useNivelOperacional();
  const { empresaAtiva, perfilAtivo } = useEmpresaAtiva();

  const [ds, setDs] = useState<Dataset | null>(null);
  const [reforma, setReforma] = useState<Reforma | null>(null);
  const [itensEntrada, setItensEntrada] = useState<ItemEntradaBruto[]>([]);
  const [linhasProcessadas, setLinhasProcessadas] = useState<LinhaLoteErp[]>([]);
  const [nomeArquivo, setNomeArquivo] = useState('');
  const [pasteTexto, setPasteTexto] = useState('');
  const [csvBrutoV4, setCsvBrutoV4] = useState('');
  const [painelV4Aberto, setPainelV4Aberto] = useState(false);

  // Parâmetros de Saída para o ERP
  const [regimeSaida, setRegimeSaida] = useState<RegimeSaidaLote>('simples');
  const [ufOrigem, setUfOrigem] = useState('PR');
  const [ufDestino, setUfDestino] = useState('PR');
  const [finalidadeSaida, setFinalidadeSaida] = useState<'revenda' | 'consumidor_final' | 'industrializacao'>('revenda');
  const [anoCalendario, setAnoCalendario] = useState<2026 | 2027 | 2029 | 2033>(2027);

  // Estados de Processamento e Carregamento
  const [processando, setProcessando] = useState(false);
  const [processandoIaNcm, setProcessandoIaNcm] = useState(false);
  const [processandoIaErp, setProcessandoIaErp] = useState(false);
  const [progressoPct, setProgressoPct] = useState(0);
  const [mensagemStatus, setMensagemStatus] = useState<string | null>(null);
  const [erroIaLote, setErroIaLote] = useState<string | null>(null);
  const [erroRelatorioErp, setErroRelatorioErp] = useState<string | null>(null);
  const [bloqueioHardcodedErp, setBloqueioHardcodedErp] = useState<{
    mensagem: string;
    formato: 'html' | 'txt';
  } | null>(null);
  const [gerandoRelatorioErp, setGerandoRelatorioErp] = useState(false);
  const [exportandoDeParaFormato, setExportandoDeParaFormato] = useState<FormatoExportacaoDePara | null>(null);
  const [erroExportacaoDePara, setErroExportacaoDePara] = useState<ErroExportacaoDePara | null>(null);
  const [filtroTexto, setFiltroTexto] = useState('');
  const [ncmOriginalPorLinhaId, setNcmOriginalPorLinhaId] = useState<Record<number, string>>({});
  const [acertosSessaoLocal, setAcertosSessaoLocal] = useState<
    Record<string, DecisaoSaneamentoProduto>
  >({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const {
    acertosPorChave,
    salvandoChave,
    salvarAcerto,
    reverterAcerto,
  } = useCatalogoSaneamento(empresaAtiva?.id);

  const acertosEfetivosPorChave = useMemo(
    () => (empresaAtiva?.id ? acertosPorChave : acertosSessaoLocal),
    [empresaAtiva?.id, acertosPorChave, acertosSessaoLocal]
  );

  // Sincronização com Ano-Calendário global da topbar
  useEffect(() => {
    try {
      const salvo = Number(localStorage.getItem('portela_ano_calendario_v1'));
      if (ANOS_OPCOES.includes(salvo as (typeof ANOS_OPCOES)[number])) {
        setAnoCalendario(salvo as 2026 | 2027 | 2029 | 2033);
      }
    } catch { /* sem storage */ }
    const onAnoChanged = (ev: Event) => {
      const ano = Number((ev as CustomEvent<{ ano?: number }>).detail?.ano);
      if (ANOS_OPCOES.includes(ano as (typeof ANOS_OPCOES)[number])) {
        setAnoCalendario(ano as 2026 | 2027 | 2029 | 2033);
      }
    };
    window.addEventListener('ano_calendario_global_changed', onAnoChanged);
    return () => window.removeEventListener('ano_calendario_global_changed', onAnoChanged);
  }, []);

  // Sincronização inicial com Empresa Ativa (bitemporal via resolverContextoEmpresaNaData)
  useEffect(() => {
    if (empresaAtiva) {
      const ctxBitemporal = resolverContextoEmpresaNaData({
        empresaAtiva,
        perfilFallback: perfilAtivo,
      });
      if (ctxBitemporal.uf) setUfOrigem(ctxBitemporal.uf);
      setRegimeSaida(ctxBitemporal.regimeMotor);
    }
  }, [empresaAtiva, perfilAtivo]);

  // Efeito 1: Carrega Dataset NCM Siscomex
  useEffect(() => {
    loadDataset()
      .then(async (d) => {
        setDs(d);
        await d.pronto;
      })
      .catch((err) => console.error('Falha ao carregar dataset NCM:', err));
  }, []);

  // Efeito 2: Carrega Tabelas Oficiais da Reforma
  useEffect(() => {
    loadReforma()
      .then(setReforma)
      .catch((err) => console.error('Falha ao carregar tabelas da reforma:', err));
  }, []);

  // Contexto Atual de Saída para o Lote
  const contextoAtual: ContextoSaidaLote = useMemo(() => ({
    regimeSaida,
    ufOrigem,
    ufDestino,
    finalidadeSaida,
    anoCalendario,
  }), [regimeSaida, ufOrigem, ufDestino, finalidadeSaida, anoCalendario]);

  // Função interna para re-parametrizar uma lista de linhas mantendo eventuais NCMs e reconciliações IA já ajustados
  const recalcularLinhas = useCallback(
    (linhasBase: LinhaLoteErp[], ctx: ContextoSaidaLote, dataset: Dataset, ref?: Reforma | null) => {
      return linhasBase.map((l) => {
        const itemParaParam = {
          codigo: l.codigo,
          descricao: l.descricao,
          ncm: l.ncm,
          confiancaNcmPct: l.confiancaNcmPct,
          origemNcm: l.origemNcm,
        };
        const recalculada = gerarParametrizacaoErpResumida(itemParaParam, ctx, dataset, ref);
        const preservarIa = l.origemParam === 'IA_ASSISTIDA';
        const usarReformaIa = preservarIa && recalculada.enquadramentoPendente && Boolean(l.cClassTrib);
        return {
          ...recalculada,
          id: l.id,
          descricaoNcm: l.descricaoNcm || recalculada.descricaoNcm,
          cstIbsCbs: usarReformaIa ? l.cstIbsCbs : recalculada.cstIbsCbs,
          cClassTrib: usarReformaIa ? l.cClassTrib : recalculada.cClassTrib,
          redIbsCbsPct: usarReformaIa ? l.redIbsCbsPct : recalculada.redIbsCbsPct,
          enquadramentoPendente: usarReformaIa ? Boolean(l.enquadramentoPendente) : recalculada.enquadramentoPendente,
          justificativaEnquadramento: usarReformaIa ? l.justificativaEnquadramento : recalculada.justificativaEnquadramento,
          origemParam: preservarIa ? 'IA_ASSISTIDA' : recalculada.origemParam,
          aderenciaErpPct: preservarIa ? Math.max(95, recalculada.aderenciaErpPct) : recalculada.aderenciaErpPct,
        };
      });
    },
    []
  );

  // Efeito 3: Recalcula parâmetros instantaneamente ao mudar qualquer seletor da Barra de Configuração
  useEffect(() => {
    if (!ds || linhasProcessadas.length === 0) return;
    setLinhasProcessadas((atuais) => recalcularLinhas(atuais, contextoAtual, ds, reforma));
  }, [contextoAtual, ds, reforma, recalcularLinhas]);

  const empresaCnaeInfoLote = useMemo(() => {
    const extCod = (c?: string | { codigo?: string; descricao?: string } | null): string =>
      typeof c === 'string' ? c : c?.codigo || '';
    const extDesc = (c?: string | { codigo?: string; descricao?: string } | null): string =>
      typeof c === 'string' ? c : c?.descricao || '';
    const cnaePrincipal = extCod(empresaAtiva?.cnaePrincipal);
    const cnaesSecundarios = Array.isArray(empresaAtiva?.cnaesSecundarios)
      ? empresaAtiva.cnaesSecundarios.map(extCod).filter(Boolean)
      : undefined;
    const atividade = extDesc(empresaAtiva?.cnaePrincipal) || undefined;
    return { cnaePrincipal: cnaePrincipal || undefined, cnaesSecundarios, atividade };
  }, [empresaAtiva]);

  // Projeção reativa de linhas do Lote com decisões persistidas no Catálogo (DEP-6 e troca regime/UF preservados)
  const linhasEfetivas = useMemo<LinhaLoteErp[]>(() => {
    if (!linhasProcessadas.length) return linhasProcessadas;
    if (!acertosEfetivosPorChave || Object.keys(acertosEfetivosPorChave).length === 0) {
      return linhasProcessadas;
    }
    return linhasProcessadas.map((l) => {
      const ncmBase = ncmOriginalPorLinhaId[l.id] || l.ncm;
      const dec = buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: l.codigo,
        ncmOriginal: ncmBase,
        descricao: l.descricao,
      });
      if (!dec) return l;

      const recalc = ds
        ? gerarParametrizacaoErpResumida(
          {
            codigo: l.codigo,
            descricao: l.descricao,
            ncm: dec.ncmSaneadoSaida,
            confiancaNcmPct: 98,
            origemNcm: 'MOTOR',
          },
          contextoAtual,
          ds,
          reforma
        )
        : null;
      const cClass = (dec.cClassTribSelecionado || '').trim();
      const temCClass = cClass.length === 6;

      const cBenefDec = String(dec.cBenefSelecionado || '').trim().toUpperCase();
      const regimePermiteCBenef = !['simples', 'simples_hibrido'].includes(contextoAtual.regimeSaida);
      const usarBeneficioDec = regimePermiteCBenef && Boolean(cBenefDec && cBenefDec !== 'SEM_CBENEF');

      return {
        ...(recalc ? { ...recalc, id: l.id, descricaoNcm: recalc.descricaoNcm || l.descricaoNcm } : l),
        ncm: dec.ncmSaneadoSaida || l.ncm,
        cest: recalc ? (dec.cestSelecionado || recalc.cest) : dec.cestSelecionado,
        cfopSaida: recalc ? recalc.cfopSaida : dec.cfopSaidaSelecionado || l.cfopSaida,
        cstOuCsosnIcms: usarBeneficioDec && dec.cstCsosnSaidaSelecionado
          ? dec.cstCsosnSaidaSelecionado
          : recalc
            ? recalc.cstOuCsosnIcms
            : dec.cstCsosnSaidaSelecionado || l.cstOuCsosnIcms,
        cBenefPr: usarBeneficioDec
          ? cBenefDec
          : recalc
            ? recalc.cBenefPr
            : dec.cBenefSelecionado || l.cBenefPr,
        cstIbsCbs: temCClass
          ? dec.cstIbsCbsSelecionado || recalc?.cstIbsCbs || l.cstIbsCbs
          : '',
        cClassTrib: temCClass ? cClass : '',
        enquadramentoPendente: !temCClass,
        confiancaNcmPct: 98,
        aderenciaErpPct: Math.max(
          recalc?.aderenciaErpPct ?? l.aderenciaErpPct,
          temCClass ? 98 : 90
        ),
      };
    });
  }, [linhasProcessadas, acertosEfetivosPorChave, ncmOriginalPorLinhaId, ds, contextoAtual, reforma]);

  // Interpretação de texto ou arquivo CSV
  const processarTextoEntrada = useCallback((txt: string, nome = '') => {
    const rows = parseCsv(txt);
    if (!rows.length) return;

    const head = rows[0].map((h) => h.trim().toLowerCase());
    const idxDesc = head.findIndex((h) => ['descricao', 'descrição', 'produto', 'desc', 'nome', 'item'].some((c) => h.includes(c)));
    const idxCod = head.findIndex((h) => ['codigo', 'código', 'cod', 'sku', 'ref', 'id'].some((c) => h.includes(c)));
    const idxNcm = head.findIndex((h) => ['ncm', 'sh', 'classificacao', 'classificação'].some((c) => h.includes(c)));

    let corpo = rows;
    const temCabecalho = idxDesc >= 0 || idxCod >= 0 || idxNcm >= 0;
    if (temCabecalho) {
      corpo = rows.slice(1);
    }

    const colDescEfetiva = idxDesc >= 0 ? idxDesc : 1 < rows[0].length ? 1 : 0;
    const colCodEfetiva = idxCod >= 0 ? idxCod : 0;
    const colNcmEfetiva = idxNcm >= 0 ? idxNcm : -1;

    const novosItens: ItemEntradaBruto[] = corpo
      .map((r, i) => {
        const desc = (r[colDescEfetiva] || r.find((x) => x.trim().length > 3) || '').trim();
        const cod = (idxCod >= 0 ? r[colCodEfetiva] : r[0] !== desc ? r[0] : `ITEM-${i + 1}`).trim();
        const ncmInf = colNcmEfetiva >= 0 && r[colNcmEfetiva] ? r[colNcmEfetiva].trim() : undefined;
        return {
          id: i + 1,
          codigo: cod || `ITEM-${i + 1}`,
          descricao: desc,
          ncmInformado: ncmInf,
        };
      })
      .filter((it) => it.descricao.length > 0);

    setItensEntrada(novosItens);
    setNomeArquivo(nome);
    setCsvBrutoV4(txt);
    setLinhasProcessadas([]);
    setNcmOriginalPorLinhaId({});
    setErroExportacaoDePara(null);
    setMensagemStatus(`Carregados ${novosItens.length} produto(s). Pronto para parametrização.`);
  }, []);

  // Processamento Determinístico Inicial em Lote
  const executarParametrizacaoLote = useCallback(async () => {
    if (!ds || !itensEntrada.length) return;
    setProcessando(true);
    setProgressoPct(0);
    setMensagemStatus('Classificando e gerando parâmetros de saída para ERP...');

    const resultado: LinhaLoteErp[] = [];
    const ncmsOriginaisMap: Record<number, string> = {};
    const total = itensEntrada.length;
    const passo = Math.max(1, Math.floor(total / 50));

    for (let i = 0; i < total; i++) {
      const it = itensEntrada[i];
      const avaliacaoNcm = avaliarConfiancaDescricaoNcm(it.descricao, it.ncmInformado, ds);
      ncmsOriginaisMap[it.id] = avaliacaoNcm.ncm;

      const linhaGerada = gerarParametrizacaoErpResumida(
        {
          codigo: it.codigo,
          descricao: it.descricao,
          ncm: avaliacaoNcm.ncm,
          confiancaNcmPct: avaliacaoNcm.confiancaNcmPct,
          origemNcm: 'MOTOR',
        },
        contextoAtual,
        ds,
        reforma
      );

      linhaGerada.id = it.id;
      linhaGerada.descricaoNcm = avaliacaoNcm.descricaoNcm;
      resultado.push(linhaGerada);

      if (i % passo === 0 || i === total - 1) {
        setProgressoPct(Math.round(((i + 1) / total) * 100));
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    setNcmOriginalPorLinhaId(ncmsOriginaisMap);
    setLinhasProcessadas(resultado);
    setProcessando(false);
    setMensagemStatus(`Concluído: ${resultado.length} item(ns) parametrizados.`);
  }, [ds, itensEntrada, contextoAtual, reforma]);

  // Ação 1: Classificar NCMs com baixa confiança (<= 85%) via IA
  const classificarNcmsComIa = useCallback(async (itensAlvo?: LinhaLoteErp[]) => {
    if (!ds) return;
    const alvos = itensAlvo || linhasProcessadas.filter((l) => l.confiancaNcmPct <= 85);
    if (!alvos.length) {
      setMensagemStatus('Todos os itens já possuem confiança NCM > 85%.');
      return;
    }

    setProcessandoIaNcm(true);
    setErroIaLote(null);
    setMensagemStatus(`Enviando ${alvos.length} item(ns) para classificação pericial via IA...`);

    const mapaAtualizados = new Map<number, { ncm: string; descNcm: string; conf: number }>();
    let erroGlobalFatal: string | null = null;
    const errosItens: string[] = [];

    for (const item of alvos) {
      try {
        const resp = await fetch('/api/classificar-ia', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            descricao: item.descricao,
            contextoOperacao: `Saída / ${contextoAtual.regimeSaida} / Destino ${contextoAtual.ufDestino}`,
          }),
        });

        const data = await resp.json().catch(() => null);
        if (!resp.ok) {
          const msgErro =
            data?.error || `Falha ao classificar NCM por IA (HTTP ${resp.status}).`;
          const erroProvedorGlobal =
            [401, 403, 429, 502, 503, 504].includes(resp.status) ||
            [
              'AI_AUTH_BILLING_ERROR',
              'AI_QUOTA_EXCEEDED',
              'AI_UNAVAILABLE',
              'AI_TIMEOUT',
              'RATE_LIMIT_EXCEEDED',
            ].includes(String(data?.codigo || ''));
          if (erroProvedorGlobal) {
            erroGlobalFatal = msgErro;
            break;
          }
          errosItens.push(`${item.codigo}: ${msgErro}`);
          continue;
        }

        const d8 = String(data?.ncm || '').replace(/\D/g, '');
        if (d8.length === 8) {
          const recOficial = ds.byD8?.get(d8);
          mapaAtualizados.set(item.id, {
            ncm: recOficial ? recOficial.ncm : d8,
            descNcm: recOficial ? recOficial.desc.replace(/^[-–\s]+/, '') : (data?.descricaoNcm || ''),
            conf: 95,
          });
        } else {
          errosItens.push(
            `${item.codigo}: resposta sem NCM oficial válido (recebido "${String(data?.ncm || '')}").`
          );
        }
      } catch (err: any) {
        const msgRede = err?.message || 'Erro de rede ao consultar /api/classificar-ia.';
        erroGlobalFatal = msgRede;
        console.warn(`Falha na IA NCM para item ${item.codigo}:`, err);
        break;
      }
    }

    // Atualiza apenas os itens efetivamente resolvidos, preservando todos os resultados determinísticos
    if (mapaAtualizados.size > 0) {
      setLinhasProcessadas((atuais) => {
        return atuais.map((linha) => {
          const atualizacao = mapaAtualizados.get(linha.id);
          if (!atualizacao) return linha;

          const novaLinha = gerarParametrizacaoErpResumida(
            {
              codigo: linha.codigo,
              descricao: linha.descricao,
              ncm: atualizacao.ncm,
              confiancaNcmPct: atualizacao.conf,
              origemNcm: 'GEMINI_IA',
            },
            contextoAtual,
            ds,
            reforma
          );
          novaLinha.id = linha.id;
          novaLinha.descricaoNcm = atualizacao.descNcm;
          return novaLinha;
        });
      });
    }

    setProcessandoIaNcm(false);
    if (erroGlobalFatal) {
      setErroIaLote(erroGlobalFatal);
      setMensagemStatus(
        `IA NCM interrompida (${mapaAtualizados.size} de ${alvos.length} resolvido(s); classificações determinísticas preservadas).`
      );
    } else if (errosItens.length > 0 && mapaAtualizados.size === 0) {
      setErroIaLote(
        `Nenhum NCM foi atualizado pela IA (${errosItens.slice(0, 2).join(' | ')}). Classificações determinísticas preservadas.`
      );
      setMensagemStatus(`IA concluiu com avisos: 0 de ${alvos.length} NCM(s) atualizado(s).`);
    } else if (errosItens.length > 0) {
      setErroIaLote(`Avisos parciais na IA NCM: ${errosItens.slice(0, 2).join(' | ')}`);
      setMensagemStatus(`IA concluiu a resolução de ${mapaAtualizados.size} de ${alvos.length} NCM(s).`);
    } else {
      setMensagemStatus(`IA concluiu a resolução de ${mapaAtualizados.size} NCM(s).`);
    }
  }, [ds, linhasProcessadas, contextoAtual, reforma]);

  // Ação 2: Codificação Assistida por IA para itens com aderência ERP <= 85%
  const codificarErpComIa = useCallback(async (itensAlvo?: LinhaLoteErp[]) => {
    const alvos = itensAlvo || linhasProcessadas.filter((l) => l.aderenciaErpPct <= 85);
    if (!alvos.length) {
      setMensagemStatus('Todos os itens já possuem aderência de ERP > 85%.');
      return;
    }

    setProcessandoIaErp(true);
    setErroIaLote(null);
    setMensagemStatus(`Codificando ${alvos.length} item(ns) com especialista fiscal IA...`);

    const chunkSize = 20;
    const mapaErpIa = new Map<number, any>();
    let erroGlobalFatal: string | null = null;

    for (let i = 0; i < alvos.length; i += chunkSize) {
      const loteSlice = alvos.slice(i, i + chunkSize);
      try {
        const resp = await fetch('/api/codificar-erp-ia', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itens: loteSlice.map((l) => ({
              codigo: l.codigo,
              descricao: l.descricao,
              ncm: l.ncm,
              regimeSaida: l.regimeSaida,
              ufOrigem: l.ufOrigem,
              ufDestino: l.ufDestino,
              finalidadeSaida: l.finalidadeSaida,
              anoCalendario: contextoAtual.anoCalendario,
              parametrosAtuais: {
                cest: l.cest,
                cfopSaida: l.cfopSaida,
                cstOuCsosnIcms: l.cstOuCsosnIcms,
                cBenefPr: l.cBenefPr,
                aliqIcmsNominalPct: l.aliqIcmsNominalPct,
                redBcIcmsPct: l.redBcIcmsPct,
                cstPisCofins: l.cstPisCofins,
                aliqPisPct: l.aliqPisPct,
                aliqCofinsPct: l.aliqCofinsPct,
                cstIbsCbs: l.cstIbsCbs,
                cClassTrib: l.cClassTrib,
                redIbsCbsPct: l.redIbsCbsPct,
              },
            })),
          }),
        });

        const data = await resp.json().catch(() => null);
        if (!resp.ok) {
          erroGlobalFatal =
            data?.error || `Falha na codificação ERP assistida por IA (HTTP ${resp.status}).`;
          break;
        }

        if (Array.isArray(data?.itens) && data.itens.length > 0) {
          data.itens.forEach((retornoItem: any) => {
            const porIndice =
              typeof retornoItem?.index === 'number' && retornoItem.index >= 0 && retornoItem.index < loteSlice.length
                ? loteSlice[retornoItem.index]
                : undefined;
            const linhaOriginal =
              porIndice || loteSlice.find((l) => l.codigo === retornoItem?.codigo);
            if (linhaOriginal && retornoItem?.origemParam === 'IA_ASSISTIDA') {
              mapaErpIa.set(linhaOriginal.id, retornoItem);
            }
          });
        } else {
          erroGlobalFatal =
            'O provedor de IA não retornou itens válidos para codificação ERP. Parâmetros determinísticos preservados.';
          break;
        }
      } catch (err: any) {
        erroGlobalFatal = err?.message || 'Erro de comunicação ao consultar /api/codificar-erp-ia.';
        console.warn('Falha na chamada /api/codificar-erp-ia:', err);
        break;
      }
    }

    if (mapaErpIa.size > 0) {
      setLinhasProcessadas((atuais) => {
        return atuais.map((linha) => {
          const ia = mapaErpIa.get(linha.id);
          if (!ia) return linha;
          return {
            ...linha,
            cest: ia.cest ?? linha.cest,
            cfopSaida: ia.cfopSaida ?? linha.cfopSaida,
            cstOuCsosnIcms: ia.cstOuCsosnIcms ?? linha.cstOuCsosnIcms,
            cBenefPr: ia.cBenefPr ?? linha.cBenefPr,
            aliqIcmsNominalPct: ia.aliqIcmsNominalPct ?? linha.aliqIcmsNominalPct,
            redBcIcmsPct: ia.redBcIcmsPct ?? linha.redBcIcmsPct,
            mvaOriginalPct: ia.mvaOriginalPct ?? linha.mvaOriginalPct,
            cstPisCofins: ia.cstPisCofins ?? linha.cstPisCofins,
            aliqPisPct: ia.aliqPisPct ?? linha.aliqPisPct,
            aliqCofinsPct: ia.aliqCofinsPct ?? linha.aliqCofinsPct,
            cstIbsCbs: ia.cstIbsCbs !== undefined ? ia.cstIbsCbs : linha.cstIbsCbs,
            cClassTrib: ia.cClassTrib !== undefined ? ia.cClassTrib : linha.cClassTrib,
            redIbsCbsPct: ia.redIbsCbsPct !== undefined ? ia.redIbsCbsPct : linha.redIbsCbsPct,
            enquadramentoPendente:
              typeof ia.enquadramentoPendente === 'boolean'
                ? ia.enquadramentoPendente
                : linha.enquadramentoPendente,
            justificativaEnquadramento:
              ia.justificativaIa || linha.justificativaEnquadramento,
            aderenciaErpPct: ia.aderenciaErpPct ?? 95,
            requerCodificacaoIaErp: Boolean(ia.requerCodificacaoIaErp),
            origemParam: 'IA_ASSISTIDA',
            statusErp:
              ia.statusErp || 'PRONTO_PARAMETRIZAR (Reconciliado por IA)',
          };
        });
      });
    }

    setProcessandoIaErp(false);
    if (erroGlobalFatal) {
      setErroIaLote(erroGlobalFatal);
      setMensagemStatus(
        `Codificação ERP por IA interrompida (${mapaErpIa.size} de ${alvos.length} item(ns) aplicado(s); parametrização determinística preservada).`
      );
    } else if (mapaErpIa.size === 0) {
      setErroIaLote(
        'A IA não aplicou alterações válidas sobre os itens selecionados. Parametrização determinística preservada.'
      );
      setMensagemStatus('Codificação ERP assistida por IA aplicada em 0 item(ns).');
    } else {
      setMensagemStatus(`Codificação ERP assistida por IA aplicada em ${mapaErpIa.size} item(ns).`);
    }
  }, [linhasProcessadas, contextoAtual]);

  // Ação 3: Exportar Relatório Resumido de ERP (HTML ou TXT via /api/parametrizacao-relatorio, respeitando HTTP 503)
  const gerarRelatorioResumidoErp = useCallback(
    async (formato: 'html' | 'txt', permitirSimulacaoHardcoded = false) => {
      if (linhasEfetivas.length === 0) return;
      setGerandoRelatorioErp(true);
      setErroRelatorioErp(null);
      if (!permitirSimulacaoHardcoded) {
        setBloqueioHardcodedErp(null);
      }

      try {
        const payload = construirPayloadRelatorioErpLote(
          linhasEfetivas,
          contextoAtual,
          empresaAtiva
        );
        const resp = await fetch('/api/parametrizacao-relatorio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payload,
            mode: 'resumido',
            format: formato,
            asAttachment: true,
            permitirSimulacaoHardcoded,
          }),
        });

        if (resp.status === 503) {
          const errData = await resp.json().catch(() => null);
          if (errData?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
            setBloqueioHardcodedErp({
              mensagem:
                errData.error ||
                'Laudo oficial bloqueado: snapshot RFB/Reforma em modo hardcoded sem tabela oficial validada.',
              formato,
            });
            return;
          }
          throw new Error(errData?.error || 'Serviço de relatório ERP temporariamente indisponível (HTTP 503).');
        }

        if (!resp.ok) {
          const errData = await resp.json().catch(() => null);
          throw new Error(errData?.error || `Falha ao gerar relatório resumido ERP (HTTP ${resp.status}).`);
        }

        const conteudo = await resp.text();
        const sufixo = permitirSimulacaoHardcoded ? '_rascunho_hardcoded' : '';
        const nome = `parametrizacao_erp_resumido_lote_${contextoAtual.regimeSaida}_${contextoAtual.anoCalendario}${sufixo}.${formato}`;
        const mime =
          formato === 'html'
            ? 'text/html;charset=utf-8;'
            : 'text/plain;charset=utf-8;';
        const blob = new Blob([conteudo], { type: mime });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', nome);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setBloqueioHardcodedErp(null);
        setMensagemStatus(`Relatório Resumido de ERP (${formato.toUpperCase()}) gerado para ${linhasEfetivas.length} item(ns).`);
      } catch (err: any) {
        setErroRelatorioErp(err?.message || 'Erro ao gerar Relatório Resumido de ERP.');
      } finally {
        setGerandoRelatorioErp(false);
      }
    },
    [linhasEfetivas, contextoAtual, empresaAtiva]
  );

  // Relatório De-Para Unificado (memoizado para volume real 648 a 2.000+ itens)
  const relatorioDeParaLote = useMemo<RelatorioDeParaConsolidado | null>(() => {
    if (linhasProcessadas.length === 0) return null;
    const trace = resolverRastreabilidadeSnapshot({
      mode: 'deterministico-local',
      snapshotSha256: ds?.meta?.versao || 'N/A',
      normasVigentes: [
        ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
        ...(ds?.meta?.ncm_ato &&
          !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) => n.includes(ds.meta.ncm_ato))
          ? [ds.meta.ncm_ato]
          : []),
      ],
    });

    return fromLoteCsv(linhasProcessadas, {
      ...contextoAtual,
      empresaRazaoSocial: empresaAtiva?.razaoSocial,
      empresaCnpj: empresaAtiva?.cnpj,
      ds,
      reforma,
      decisoesPersistidas: acertosEfetivosPorChave,
      ncmOriginalPorId: ncmOriginalPorLinhaId,
      cnaePrincipal: empresaCnaeInfoLote.cnaePrincipal,
      cnaesSecundarios: empresaCnaeInfoLote.cnaesSecundarios,
      atividade: empresaCnaeInfoLote.atividade,
      rastreabilidadeSnapshot: trace,
    });
  }, [
    linhasProcessadas,
    contextoAtual,
    empresaAtiva,
    empresaCnaeInfoLote,
    acertosEfetivosPorChave,
    ncmOriginalPorLinhaId,
    ds,
    reforma,
  ]);

  const handleExportarDeParaLote = useCallback(
    async (formato: FormatoExportacaoDePara, permitirSimulacaoHardcoded = false) => {
      if (!relatorioDeParaLote || linhasEfetivas.length === 0) return;
      setExportandoDeParaFormato(formato);
      setErroExportacaoDePara(null);

      const nomePadraoPorFormato: Record<FormatoExportacaoDePara, string> = {
        'de-para-html': `relatorio_de_para_lote_${contextoAtual.regimeSaida}_${contextoAtual.anoCalendario}.html`,
        'de-para-txt': `relatorio_de_para_lote_${contextoAtual.regimeSaida}_${contextoAtual.anoCalendario}.txt`,
        'de-para-csv': `csv_de_para_auditoria_lote_${contextoAtual.regimeSaida}_${contextoAtual.anoCalendario}.csv`,
        'carga-erp-csv': `csv_carga_erp_lote_${contextoAtual.regimeSaida}_${contextoAtual.anoCalendario}.csv`,
      };

      try {
        const payload = construirPayloadRelatorioErpLote(
          linhasEfetivas,
          contextoAtual,
          empresaAtiva
        );
        const resp = await fetch(
          `/api/parametrizacao-relatorio?format=${encodeURIComponent(formato)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              payload,
              mode: 'resumido',
              format: formato,
              trilha: 'LOTE_CADASTRO',
              linhasLote: linhasEfetivas,
              relatorioDePara: relatorioDeParaLote,
              asAttachment: true,
              permitirSimulacaoHardcoded: Boolean(permitirSimulacaoHardcoded),
            }),
          }
        );

        if (resp.status === 503) {
          const errData = await resp.json().catch(() => null);
          if (errData?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
            setErroExportacaoDePara({
              codigo: 'RTC_HARDCODED_BLOQUEADO',
              mensagem:
                errData.error ||
                'Laudo oficial bloqueado: snapshot RFB/Reforma em modo hardcoded sem tabela oficial validada.',
              bloqueioHardcoded: true,
              formatoBloqueado: formato,
            });
            return;
          }
          setErroExportacaoDePara({
            codigo: errData?.codigo,
            mensagem:
              errData?.error ||
              'Serviço de relatório De-Para temporariamente indisponível (HTTP 503).',
          });
          return;
        }

        if (!resp.ok) {
          const errData = await resp.json().catch(() => null);
          setErroExportacaoDePara({
            codigo: errData?.codigo,
            mensagem:
              errData?.error ||
              `Falha ao exportar De-Para do lote (${formato}) — HTTP ${resp.status}.`,
          });
          return;
        }

        const blob = await resp.blob();
        const cd = resp.headers.get('content-disposition') || '';
        const matchNome = cd.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
        const nome = matchNome?.[1]?.trim() || nomePadraoPorFormato[formato];
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', nome);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMensagemStatus(
          `Exportação De-Para (${formato}) concluída para ${linhasEfetivas.length} item(ns).`
        );
      } catch (err: any) {
        setErroExportacaoDePara({
          mensagem: err?.message || 'Erro ao exportar relatório De-Para do lote.',
        });
      } finally {
        setExportandoDeParaFormato(null);
      }
    },
    [relatorioDeParaLote, linhasEfetivas, contextoAtual, empresaAtiva]
  );

  const handleEscolherSugestaoLote = useCallback(
    async (
      itemDePara: ItemDeParaFiscal,
      sugestao: SugestaoClassificacaoCandidato,
      opcaoIbsCbs?: OpcaoIbsCbsSugerida
    ) => {
      const matchId = itemDePara.id.match(/^LOTE_CADASTRO-(\d+)-/);
      const idNum = matchId ? Number(matchId[1]) : NaN;
      const linhaAlvo =
        linhasProcessadas.find((l) => l.id === idNum) ||
        linhasProcessadas.find((l) => l.codigo === itemDePara.codigoProduto);
      const ncmBase = (
        (linhaAlvo ? ncmOriginalPorLinhaId[linhaAlvo.id] || linhaAlvo.ncm : '') ||
        itemDePara.ncmAtual ||
        ''
      ).replace(/\D/g, '');
      const chaveProduto = gerarChaveProdutoSaneamento({
        codigoProduto: itemDePara.codigoProduto,
        ncmOriginal: ncmBase,
        descricao: itemDePara.descricaoProduto,
      });
      const justificativa =
        sugestao.evidenciaLegal.join(' | ') ||
        `Classificação determinística NCM ${sugestao.ncmFormatado || sugestao.ncm}`;

      if (empresaAtiva?.id) {
        const salvo = await salvarAcerto({
          chaveProduto,
          codigoProduto: itemDePara.codigoProduto,
          descricao: itemDePara.descricaoProduto,
          sentidoOrigem: 'CADASTRO_LOTE',
          ncmEscrituradoEntrada: ncmBase,
          ncmSaneadoSaida: sugestao.ncm,
          cestSelecionado: sugestao.cestSugerido || '',
          cfopSaidaSelecionado: sugestao.cfopSaidaSugerido || '',
          cstCsosnSaidaSelecionado: sugestao.cstCsosnSaidaSugerido || '',
          cBenefSelecionado: sugestao.cBenefSugerido || 'SEM_CBENEF',
          // DEP-6: manter '' quando pendente
          cstIbsCbsSelecionado: opcaoIbsCbs?.cstIbsCbs || '',
          cClassTribSelecionado: opcaoIbsCbs?.cClassTrib || '',
          origemDecisao: 'SUGESTAO_DETERMINISTICA',
          justificativaLegal: justificativa,
        });
        if (!salvo) {
          throw new Error('Não foi possível persistir o acerto no catálogo da empresa.');
        }
      } else {
        const agora = new Date().toISOString();
        setAcertosSessaoLocal((prev) => ({
          ...prev,
          [chaveProduto]: {
            id: `sessao-${chaveProduto}`,
            empresaId: 'sessao-local',
            chaveProduto,
            codigoProduto: itemDePara.codigoProduto,
            descricao: itemDePara.descricaoProduto,
            sentidoOrigem: 'CADASTRO_LOTE',
            ncmEscrituradoEntrada: ncmBase,
            ncmSaneadoSaida: sugestao.ncm,
            cestSelecionado: sugestao.cestSugerido || '',
            cfopSaidaSelecionado: sugestao.cfopSaidaSugerido || '',
            cstCsosnSaidaSelecionado: sugestao.cstCsosnSaidaSugerido || '',
            cBenefSelecionado: sugestao.cBenefSugerido || 'SEM_CBENEF',
            cstIbsCbsSelecionado: opcaoIbsCbs?.cstIbsCbs || '',
            cClassTribSelecionado: opcaoIbsCbs?.cClassTrib || '',
            origemDecisao: 'SUGESTAO_DETERMINISTICA',
            justificativaLegal: justificativa,
            confirmadoEm: agora,
          },
        }));
      }

      setMensagemStatus(
        `Acerto persistido para ${itemDePara.codigoProduto}: NCM ${sugestao.ncmFormatado || sugestao.ncm}.`
      );
    },
    [linhasProcessadas, ncmOriginalPorLinhaId, empresaAtiva?.id, salvarAcerto]
  );

  const handleReverterAcertoLote = useCallback(
    async (itemDePara: ItemDeParaFiscal) => {
      const matchId = itemDePara.id.match(/^LOTE_CADASTRO-(\d+)-/);
      const idNum = matchId ? Number(matchId[1]) : NaN;
      const linhaAlvo =
        linhasProcessadas.find((l) => l.id === idNum) ||
        linhasProcessadas.find((l) => l.codigo === itemDePara.codigoProduto);
      const ncmBase = (
        (linhaAlvo ? ncmOriginalPorLinhaId[linhaAlvo.id] || linhaAlvo.ncm : '') ||
        itemDePara.ncmAtual ||
        ''
      ).replace(/\D/g, '');
      const existente = buscarDecisaoPersistida(acertosEfetivosPorChave, {
        codigoProduto: itemDePara.codigoProduto,
        ncmOriginal: ncmBase,
        descricao: itemDePara.descricaoProduto,
      });

      if (existente) {
        if (empresaAtiva?.id) {
          const ok = await reverterAcerto(existente.chaveProduto);
          if (!ok) {
            throw new Error('Não foi possível reverter o acerto no catálogo da empresa.');
          }
        } else {
          setAcertosSessaoLocal((prev) => {
            const next = { ...prev };
            delete next[existente.chaveProduto];
            return next;
          });
        }
      }
      setMensagemStatus(`Acerto revertido para ${itemDePara.codigoProduto}.`);
    },
    [linhasProcessadas, ncmOriginalPorLinhaId, acertosEfetivosPorChave, empresaAtiva?.id, reverterAcerto]
  );

  const handleConfirmarCamposGranularesLote = useCallback(
    async (itemDePara: ItemDeParaFiscal, valores: ParametrosGranularesConfirmados) => {
      const matchId = itemDePara.id.match(/^LOTE_CADASTRO-(\d+)-/);
      const idNum = matchId ? Number(matchId[1]) : NaN;
      const linhaAlvo =
        linhasProcessadas.find((l) => l.id === idNum) ||
        linhasProcessadas.find((l) => l.codigo === itemDePara.codigoProduto);
      const ncmBase = (
        (linhaAlvo ? ncmOriginalPorLinhaId[linhaAlvo.id] || linhaAlvo.ncm : '') ||
        itemDePara.ncmAtual ||
        ''
      ).replace(/\D/g, '');
      const ncmSaidaFinal =
        valores.ncmSaida.replace(/\D/g, '') ||
        itemDePara.ncmRecomendado.replace(/\D/g, '') ||
        ncmBase;
      const chaveProduto = gerarChaveProdutoSaneamento({
        codigoProduto: itemDePara.codigoProduto,
        ncmOriginal: ncmBase,
        descricao: itemDePara.descricaoProduto,
      });

      if (empresaAtiva?.id) {
        const salvo = await salvarAcerto({
          chaveProduto,
          codigoProduto: itemDePara.codigoProduto,
          descricao: itemDePara.descricaoProduto,
          sentidoOrigem: 'CADASTRO_LOTE',
          ncmEscrituradoEntrada: ncmBase,
          ncmSaneadoSaida: ncmSaidaFinal,
          cestSelecionado: valores.cestSelecionado,
          cfopSaidaSelecionado: valores.cfopSaidaSelecionado,
          cstCsosnSaidaSelecionado: valores.cstCsosnSaidaSelecionado,
          cBenefSelecionado: valores.cBenefSelecionado,
          cstIpiSelecionado: valores.cstIpiSelecionado,
          cstPisCofinsSelecionado: valores.cstPisCofinsSelecionado,
          cstIbsCbsSelecionado: valores.cClassTribSelecionado ? valores.cstIbsCbsSelecionado : '',
          cClassTribSelecionado: valores.cClassTribSelecionado,
          origemDecisao: 'MANUAL_CONTADOR',
          justificativaLegal: valores.justificativaLegal,
        });
        if (!salvo) {
          throw new Error('Não foi possível persistir confirmação granular no catálogo da empresa.');
        }
      } else {
        const agora = new Date().toISOString();
        setAcertosSessaoLocal((prev) => ({
          ...prev,
          [chaveProduto]: {
            id: `sessao-${chaveProduto}`,
            empresaId: 'sessao-local',
            chaveProduto,
            codigoProduto: itemDePara.codigoProduto,
            descricao: itemDePara.descricaoProduto,
            sentidoOrigem: 'CADASTRO_LOTE',
            ncmEscrituradoEntrada: ncmBase,
            ncmSaneadoSaida: ncmSaidaFinal,
            cestSelecionado: valores.cestSelecionado,
            cfopSaidaSelecionado: valores.cfopSaidaSelecionado,
            cstCsosnSaidaSelecionado: valores.cstCsosnSaidaSelecionado,
            cBenefSelecionado: valores.cBenefSelecionado,
            cstIpiSelecionado: valores.cstIpiSelecionado,
            cstPisCofinsSelecionado: valores.cstPisCofinsSelecionado,
            cstIbsCbsSelecionado: valores.cClassTribSelecionado ? valores.cstIbsCbsSelecionado : '',
            cClassTribSelecionado: valores.cClassTribSelecionado,
            origemDecisao: 'MANUAL_CONTADOR',
            justificativaLegal: valores.justificativaLegal,
            confirmadoEm: agora,
          },
        }));
      }

      setMensagemStatus(
        `Parâmetros granulares confirmados para ${itemDePara.codigoProduto} (CFOP ${valores.cfopSaidaSelecionado}).`
      );
    },
    [linhasProcessadas, ncmOriginalPorLinhaId, empresaAtiva?.id, salvarAcerto]
  );

  const handleAcaoItemDeParaLote = useCallback(
    (itemDePara: ItemDeParaFiscal) => {
      const matchId = itemDePara.id.match(/^LOTE_CADASTRO-(\d+)-/);
      const idNum = matchId ? Number(matchId[1]) : NaN;
      const linhaAlvo =
        linhasEfetivas.find((l) => l.id === idNum) ||
        linhasEfetivas.find((l) => l.codigo === itemDePara.codigoProduto);
      if (!linhaAlvo) return;

      if (linhaAlvo.confiancaNcmPct <= 85) {
        void classificarNcmsComIa([linhaAlvo]);
        return;
      }
      if (linhaAlvo.aderenciaErpPct <= 85) {
        void codificarErpComIa([linhaAlvo]);
        return;
      }

      setLinhasProcessadas((atuais) =>
        atuais.map((l) =>
          l.id === linhaAlvo.id
            ? aplicarParametrizacaoDeParaNaLinhaLote(l, itemDePara)
            : l
        )
      );
      setMensagemStatus(
        `Parâmetros De-Para revisados/aplicados no item ${linhaAlvo.codigo} (NCM ${linhaAlvo.ncm}).`
      );
    },
    [linhasEfetivas, classificarNcmsComIa, codificarErpComIa]
  );

  // Contadores e Resumo Executivo
  const resumo = useMemo(() => {
    if (!linhasEfetivas.length) return null;
    const total = linhasEfetivas.length;
    const prontosNcm = linhasEfetivas.filter((l) => l.confiancaNcmPct > 85).length;
    const requerIaNcm = linhasEfetivas.filter((l) => l.confiancaNcmPct <= 85).length;
    const requerIaErp = linhasEfetivas.filter((l) => l.aderenciaErpPct <= 85).length;
    const iaAssistidos = linhasEfetivas.filter((l) => l.origemParam === 'IA_ASSISTIDA').length;

    return { total, prontosNcm, requerIaNcm, requerIaErp, iaAssistidos };
  }, [linhasEfetivas]);

  const resumoV4Lote = useMemo(() => {
    if (!relatorioDeParaLote?.itens.length) {
      return { autoV4: 0, condicionadasV4: 0, beneficiosAplicados: 0 };
    }
    let autoV4 = 0;
    let condicionadasV4 = 0;
    let beneficiosAplicados = 0;
    for (const it of relatorioDeParaLote.itens) {
      if (it.enquadramentoV4?.status === 'AUTO') autoV4++;
      else if (it.enquadramentoV4?.status === 'CONDICIONADA') condicionadasV4++;
      if (it.beneficioFiscalAplicado) beneficiosAplicados++;
    }
    return { autoV4, condicionadasV4, beneficiosAplicados };
  }, [relatorioDeParaLote]);

  // Filtragem na Tabela
  const linhasFiltradas = useMemo(() => {
    if (!filtroTexto.trim()) return linhasEfetivas;
    const t = filtroTexto.toLowerCase();
    return linhasEfetivas.filter(
      (l) =>
        l.codigo.toLowerCase().includes(t) ||
        l.descricao.toLowerCase().includes(t) ||
        l.ncm.includes(t) ||
        l.cfopSaida.includes(t) ||
        l.cstOuCsosnIcms.includes(t)
    );
  }, [linhasEfetivas, filtroTexto]);

  // Faixa de KPIs Executivos e Operacionais (tabular-nums)
  const kpiItems = useMemo<KpiItemData[]>(() => {
    const totalItens = linhasEfetivas.length || itensEntrada.length || 0;
    const prontosNcm = resumo?.prontosNcm ?? 0;
    const requerAtencao = (resumo?.requerIaNcm ?? 0) + (resumo?.requerIaErp ?? 0);
    const taxaProntidao = totalItens > 0 ? Math.round(((totalItens - requerAtencao) / totalItens) * 100) : 0;

    return [
      {
        id: 'kpi-lote-total',
        label: 'Total de Itens do Lote',
        value: totalItens > 0 ? `${totalItens} itens` : '0 itens',
        subValue: nomeArquivo ? `Arquivo: ${nomeArquivo}` : 'Aguardando importação',
        trafficLight: totalItens > 0 ? 'info' : 'info',
        statusLabel: 'Volume',
        tooltipText: 'Quantidade total de mercadorias no arquivo ou lote colado',
      },
      {
        id: 'kpi-lote-classificados',
        label: 'Classificados / NCM Validado',
        value: totalItens > 0 ? `${prontosNcm} itens` : '0 itens',
        subValue: totalItens > 0 ? `${Math.round((prontosNcm / totalItens) * 100)}% aderência > 85%` : 'Aguardando processamento',
        trafficLight: prontosNcm === totalItens && totalItens > 0 ? 'success' : prontosNcm > 0 ? 'warning' : 'info',
        statusLabel: totalItens === 0 ? 'Aguardando' : prontosNcm === totalItens ? '100% Validado' : 'Parcial',
        trend: totalItens > 0 ? (prontosNcm > 0 ? 'up' : 'down') : undefined,
        trendValue: totalItens > 0 ? `${Math.round((prontosNcm / totalItens) * 100)}%` : undefined,
      },
      {
        id: 'kpi-lote-divergencias',
        label: 'Divergências / Requer IA',
        value: requerAtencao > 0 ? `${requerAtencao} pendente(s)` : '0 pendências',
        subValue: requerAtencao > 0
          ? `${resumo?.requerIaNcm || 0} NCM fraco · ${resumo?.requerIaErp || 0} ERP pendente`
          : 'Nenhum conflito detectado',
        trafficLight: requerAtencao === 0 && totalItens > 0 ? 'success' : requerAtencao > 0 ? 'warning' : 'info',
        statusLabel: totalItens === 0 ? 'Sem pendências' : requerAtencao === 0 ? 'Regular' : 'Ação Necessária',
      },
      {
        id: 'kpi-lote-prontidao',
        label: 'Taxa de Prontidão ERP',
        value: totalItens > 0 ? `${taxaProntidao}%` : '—',
        subValue: `Regime: ${regimeSaida.toUpperCase()} · Ano: ${anoCalendario}`,
        trafficLight: totalItens === 0 ? 'info' : taxaProntidao >= 90 ? 'success' : taxaProntidao >= 60 ? 'warning' : 'danger',
        statusLabel: totalItens === 0 ? 'Aguardando lote' : taxaProntidao >= 90 ? 'Pronto para Faturamento' : 'Incompleto',
        trend: totalItens > 0 ? (taxaProntidao >= 90 ? 'up' : 'down') : undefined,
        tooltipText: 'Percentual de itens prontos com CST, CFOP, alíquotas e códigos fiscais consolidados',
      },
    ];
  }, [linhasEfetivas, itensEntrada, resumo, nomeArquivo, regimeSaida, anoCalendario]);

  // Citações Normativas para o Lote
  const citacoesNormativas = useMemo<NormativeCitation[]>(() => {
    return [
      {
        id: 'cit-lote-confaz',
        norma: 'Ajuste SINIEF 07/2005 & Guia Prático EFD ICMS/IPI',
        artigo: 'Registro 0200 — Tabela de Identificação do Item',
        ementa: 'Obrigatoriedade de NCM de 8 dígitos, CEST e codificação uniforme para a escrituração fiscal digital.',
        esfera: 'federal',
        statusVigencia: 'vigente',
      },
      {
        id: 'cit-lote-reforma',
        norma: 'Lei Complementar nº 214/2025',
        artigo: 'Art. 11 e Anexo I — Classificação Tributária cClassTrib',
        ementa: 'Definição da situação tributária da operação para apuração do IBS e CBS na saída.',
        esfera: 'federal',
        statusVigencia: 'vigente',
      },
    ];
  }, []);

  return (
    <>
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Auditoria em Lote</h2>
            <span className="st-badge-norma">CSV / ERP</span>
            <span className="st-badge-norma">Corte 85%</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Processamento massivo de SKUs com triagem de confiança NCM e parametrização de saída.
          </p>
        </div>
      </div>

      {!empresaAtiva && (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'var(--accent-amber-subtle)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: 'var(--warn)',
            borderRadius: 6,
            padding: '8px 14px',
            marginBottom: 14,
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          ⚠️ Nenhuma empresa ativa selecionada: auditoria em lote operando com UF/regime padrão até a seleção cadastral.
        </div>
      )}

      <div style={{ marginBottom: 16 }}>
        <KpiStrip
          items={kpiItems}
          level={nivel}
          showConsolidatedTrafficLightBar={Boolean(resumo && resumo.total > 0)}
          proportions={(() => {
            if (!resumo || resumo.total <= 0) {
              return { regularPct: 0, warningPct: 0, riskPct: 0 };
            }
            const regularPct = Math.max(
              0,
              Math.round(
                ((resumo.total - Math.min(resumo.total, resumo.requerIaNcm + resumo.requerIaErp)) /
                  resumo.total) *
                  100
              )
            );
            const riskPct = Math.round((resumo.requerIaNcm / resumo.total) * 100);
            const warningPct = Math.max(0, 100 - regularPct - riskPct);
            return { regularPct, warningPct, riskPct };
          })()}
        />
      </div>

      <div className="card">
        {/* Cabeçalho do Módulo */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, textTransform: 'none', fontSize: 16, color: 'var(--ink)' }}>Parametrização em Lote de ERP (CSV Inteligente)</h3>
            <p className="hint" style={{ margin: '4px 0 0 0' }}>
              Classificação automatizada com validação Descrição x NCM (corte de 85%), parametrização determinística de saída e <b>Codificação Assistida por IA</b> para o ERP.
            </p>
          </div>
          {linhasEfetivas.length > 0 && (
            <a
              className="btn st-touch-target tabular-nums"
              style={{ textDecoration: 'none', background: 'var(--portela-brand-cta)', color: 'var(--portela-cta-ink)', borderColor: 'var(--portela-brand-cta)', minHeight: '44px', display: 'inline-flex', alignItems: 'center' }}
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(exportarLoteErpCSV(linhasEfetivas))}`}
              download={`lote-parametrizacao-erp-${contextoAtual.regimeSaida}-${contextoAtual.anoCalendario}.csv`}
            >
              ⬇️ Baixar CSV Resumido para ERP ({linhasEfetivas.length} itens)
            </a>
          )}
        </div>

        {/* BARRA DE CONFIGURAÇÃO DE SAÍDA (RECALCULA TUDO INSTANTANEAMENTE) */}
        <div style={{ marginTop: 16 }}>
          <ProgressiveSection
            id="sec-lote-contexto-saida"
            title="Contexto Tributário de Saída para o Lote"
            subtitle="Regime de apuração, UFs de origem/destino e ano-calendário da transição"
            minLevel="operacional"
            currentLevel={nivel}
            defaultExpanded={false}
            onDemandTriggerLabel="Configurar Contexto Tributário de Saída (Regime / UFs / Ano)"
          >
            <div
              style={{
                marginTop: 8,
                padding: '14px 16px',
                background: 'var(--bg-surface-subtle)',
                borderRadius: 8,
                border: '1px solid var(--border-medium)',
              }}
            >
              <div style={{ fontSize: '0.85rem', fontWeight: 700, color: 'var(--ink)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                ⚙️ Contexto de Saída da Mercadoria (Regime Tributário &amp; Fisco)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
                {/* Regime Tributário */}
                <div>
                  <label htmlFor={`${campoIdPrefix}-regime-saida`} style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    Regime Tributário de Saída:
                  </label>
                  <select
                    id={`${campoIdPrefix}-regime-saida`}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-medium)', fontSize: '0.82rem', fontWeight: 600 }}
                    value={regimeSaida}
                    onChange={(e) => setRegimeSaida(e.target.value as RegimeSaidaLote)}
                  >
                    {REGIMES_OPCOES.map((r) => (
                      <option key={r.valor} value={r.valor}>
                        {r.rotulo}
                      </option>
                    ))}
                  </select>
                </div>

                {/* UF Origem */}
                <div>
                  <label htmlFor={`${campoIdPrefix}-uf-origem`} style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    UF Origem (Emitente):
                  </label>
                  <select
                    id={`${campoIdPrefix}-uf-origem`}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-medium)', fontSize: '0.82rem' }}
                    value={ufOrigem}
                    onChange={(e) => setUfOrigem(e.target.value)}
                  >
                    {UFS_BRASIL.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf} {uf === 'PR' ? '(Paraná)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* UF Destino */}
                <div>
                  <label htmlFor={`${campoIdPrefix}-uf-destino`} style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    UF Destino (Operação):
                  </label>
                  <select
                    id={`${campoIdPrefix}-uf-destino`}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-medium)', fontSize: '0.82rem' }}
                    value={ufDestino}
                    onChange={(e) => setUfDestino(e.target.value)}
                  >
                    {UFS_BRASIL.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf} {uf === 'PR' ? '(Operação Interna)' : '(Interestadual)'}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Finalidade */}
                <div>
                  <label htmlFor={`${campoIdPrefix}-finalidade-saida`} style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    Finalidade da Saída:
                  </label>
                  <select
                    id={`${campoIdPrefix}-finalidade-saida`}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-medium)', fontSize: '0.82rem' }}
                    value={finalidadeSaida}
                    onChange={(e) => setFinalidadeSaida(e.target.value as any)}
                  >
                    <option value="revenda">Revenda / Comercialização</option>
                    <option value="consumidor_final">Venda a Consumidor Final</option>
                    <option value="industrializacao">Saída para Industrialização</option>
                  </select>
                </div>

                {/* Ano Calendário */}
                <div>
                  <label htmlFor={`${campoIdPrefix}-ano-calendario`} style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                    Ano Calendário (Reforma):
                  </label>
                  <select
                    id={`${campoIdPrefix}-ano-calendario`}
                    className="tabular-nums"
                    style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-medium)', fontSize: '0.82rem', fontWeight: 600 }}
                    value={anoCalendario}
                    onChange={(e) => setAnoCalendario(Number(e.target.value) as any)}
                  >
                    {ANOS_OPCOES.map((ano) => (
                      <option key={ano} value={ano}>
                        {ano} {ano === 2026 ? '(Transição Teste IBS 0,1% / CBS 0,9%)' : ano === 2027 ? '(CBS Plena + Extinção PIS/COFINS)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </ProgressiveSection>
        </div>

        {/* ONBOARDING EDUCATIVO NEUTRO QUANDO VAZIO */}
        {itensEntrada.length === 0 && linhasEfetivas.length === 0 && (
          <div
            data-testid="lote-onboarding-vazio"
            role="status"
            aria-live="polite"
            style={{
              marginTop: 14,
              padding: '16px 18px',
              borderRadius: 8,
              background: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-medium)',
            }}
          >
            <div style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--ink)', marginBottom: 8 }}>
              Como auditar seu catálogo em lote (3 passos)
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: 10,
                fontSize: '0.8rem',
                color: 'var(--ink-2)',
              }}
            >
              <div style={{ padding: '10px 12px', borderRadius: 6, background: 'var(--bg-surface-card)', border: '1px solid var(--border-subtle)' }}>
                <strong style={{ color: 'var(--ink)', display: 'block', marginBottom: 2 }}>1. Enviar planilha CSV/TSV/TXT</strong>
                <span>Importe o arquivo CSV/TSV/TXT ou cole os produtos no campo abaixo (código, descrição e NCM opcional).</span>
              </div>
              <div style={{ padding: '10px 12px', borderRadius: 6, background: 'var(--bg-surface-card)', border: '1px solid var(--border-subtle)' }}>
                <strong style={{ color: 'var(--ink)', display: 'block', marginBottom: 2 }}>2. Revisar divergências NCM/CEST/DEP-6</strong>
                <span>Confira itens com confiança &le; 85%, códigos pendentes e hipóteses de tributação na saída.</span>
              </div>
              <div style={{ padding: '10px 12px', borderRadius: 6, background: 'var(--bg-surface-card)', border: '1px solid var(--border-subtle)' }}>
                <strong style={{ color: 'var(--ink)', display: 'block', marginBottom: 2 }}>3. Exportar carga ERP</strong>
                <span>Baixe o CSV resumido ou o relatório De-Para auditado para atualizar seu emissor fiscal.</span>
              </div>
            </div>
          </div>
        )}

        {/* ÁREA DE CARGA DE DADOS (ARQUIVO OU TEXTO COLADO) */}
        <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.tsv,.txt"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              processarTextoEntrada(await f.text(), f.name);
            }}
          />
          <button
            className="btn ghost st-touch-target"
            type="button"
            onClick={() => fileInputRef.current?.click()}
            style={{ border: '1px dashed var(--accent-blue)', color: 'var(--accent-blue)', minHeight: '44px' }}
          >
            📂 Selecionar Planilha CSV / TSV
          </button>

          <button
            className="btn"
            type="button"
            onClick={executarParametrizacaoLote}
            disabled={!itensEntrada.length || processando || !ds}
            style={{ minHeight: '44px' }}
          >
            {processando ? (
              <>
                <span className="spin" /> Parametrizando {progressoPct}%
              </>
            ) : (
              `⚡ Parametrizar ${itensEntrada.length || 0} Produto(s)`
            )}
          </button>

          {itensEntrada.length > 0 && (
            <button
              className="mini"
              type="button"
              style={{ minHeight: '44px', padding: '8px 14px' }}
              onClick={() => {
                setItensEntrada([]);
                setLinhasProcessadas([]);
                setPasteTexto('');
                setCsvBrutoV4('');
                setMensagemStatus(null);
                setErroIaLote(null);
                setErroRelatorioErp(null);
                setBloqueioHardcodedErp(null);
                setErroExportacaoDePara(null);
                setExportandoDeParaFormato(null);
              }}
            >
              Limpar
            </button>
          )}
        </div>

        {/* Caixa de Texto Colado */}
        <textarea
          aria-label="Colar lista de produtos do lote para parametrização"
          style={{ marginTop: 10, minHeight: 64, fontSize: '0.82rem' }}
          placeholder={'Ou cole os produtos aqui (uma linha por produto):\nExemplo 1 (sem NCM): PROD-01; Café torrado em grãos\nExemplo 2 (com NCM): PROD-02; Notebook i7 16GB; 8471.30.12'}
          value={pasteTexto}
          onChange={(e) => setPasteTexto(e.target.value)}
        />
        {pasteTexto.trim().length > 0 && (
          <div style={{ marginTop: 6 }}>
            <button
              className="mini"
              type="button"
              style={{ minHeight: '44px', padding: '8px 14px' }}
              onClick={() => processarTextoEntrada(pasteTexto, 'colado')}
            >
              Usar texto colado ({pasteTexto.split(/\n/).filter(Boolean).length} linhas)
            </button>
          </div>
        )}

        {/* Mensagem de Status */}
        {mensagemStatus && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 10,
              padding: '8px 12px',
              minHeight: '44px',
              display: 'flex',
              alignItems: 'center',
              background: 'var(--accent-blue-subtle)',
              color: 'var(--accent-blue)',
              borderRadius: 6,
              fontSize: '0.82rem',
              border: '1px solid rgba(59, 130, 246, 0.35)',
            }}
          >
            ℹ️ {mensagemStatus}
          </div>
        )}

        {/* Alerta explícito de erro nas chamadas IA (preserva determinístico) */}
        {erroIaLote && (
          <div
            role="alert"
            aria-live="polite"
            style={{
              marginTop: 10,
              padding: '10px 14px',
              background: 'var(--accent-crimson-subtle)',
              color: 'var(--ink)',
              borderRadius: 6,
              fontSize: '0.82rem',
              border: '1px solid var(--border-crimson)',
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--bad)', marginBottom: 4 }}>
              ⛔ Falha no Motor de IA (Resultados determinísticos preservados)
            </div>
            <div>{erroIaLote}</div>
          </div>
        )}

        {/* Alerta de erro geral do Relatório Resumido ERP */}
        {erroRelatorioErp && (
          <div
            role="alert"
            aria-live="polite"
            style={{
              marginTop: 10,
              padding: '10px 14px',
              background: 'var(--accent-crimson-subtle)',
              color: 'var(--bad)',
              borderRadius: 6,
              fontSize: '0.82rem',
              border: '1px solid var(--border-crimson)',
            }}
          >
            ⛔ {erroRelatorioErp}
          </div>
        )}

        {/* Alerta de bloqueio hardcoded (HTTP 503 RTC_HARDCODED_BLOQUEADO) */}
        {bloqueioHardcodedErp && (
          <div
            role="alert"
            aria-live="polite"
            style={{
              marginTop: 10,
              padding: '12px 14px',
              background: 'var(--accent-crimson-subtle)',
              color: 'var(--ink)',
              borderRadius: 6,
              fontSize: '0.82rem',
              border: '1px solid var(--border-crimson)',
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--bad)', marginBottom: 4 }}>
              ⛔ Laudo Oficial Bloqueado (HTTP 503 — RTC_HARDCODED_BLOQUEADO)
            </div>
            <div style={{ marginBottom: 10 }}>{bloqueioHardcodedErp.mensagem}</div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--ink-2)' }}>
                Sincronize via <b>npm run rfb:refresh</b> ou gere um rascunho explícito abaixo:
              </span>
              <button
                type="button"
                className="st-btn-secondary st-touch-target"
                style={{
                  background: 'var(--accent-crimson-subtle)',
                  color: 'var(--bad)',
                  borderColor: 'var(--border-crimson)',
                  fontSize: '0.78rem',
                  padding: '6px 12px',
                  minHeight: '44px',
                }}
                onClick={() => gerarRelatorioResumidoErp(bloqueioHardcodedErp.formato, true)}
                disabled={gerandoRelatorioErp}
              >
                ⚠️ Gerar Rascunho Não Oficial (Hardcoded)
              </button>
            </div>
          </div>
        )}

        {/* PAINEL DE CONTADORES E BOTÕES DE AÇÃO DE IA */}
        {resumo && (
          <div
            style={{
              marginTop: 14,
              padding: '12px 14px',
              background: 'var(--bg-surface-card)',
              borderRadius: 8,
              border: '1px solid var(--border-medium)',
              boxShadow: '0 1px 3px rgba(0,0,0,0.16)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="badge grey tabular-nums" style={{ background: 'var(--bg-surface-subtle)', color: 'var(--ink)', border: '1px solid var(--border-medium)' }}>
                  Total: {resumo.total}
                </span>
                <span className="badge alta tabular-nums">
                  ✅ NCM Seguro (&gt;85%): {resumo.prontosNcm}
                </span>
                {resumo.requerIaNcm > 0 && (
                  <span className="badge media tabular-nums">
                    🤖 NCM a Revisar (≤85%): {resumo.requerIaNcm}
                  </span>
                )}
                {resumo.requerIaErp > 0 && (
                  <span className="badge baixa tabular-nums">
                    ⚠️ Aderência ERP &le;85%: {resumo.requerIaErp}
                  </span>
                )}
                {resumo.iaAssistidos > 0 && (
                  <span className="badge blue tabular-nums">
                    ✨ IA Assistidos: {resumo.iaAssistidos}
                  </span>
                )}
                {resumoV4Lote.autoV4 > 0 && (
                  <span data-testid="badge-lote-v4-auto" className="badge alta tabular-nums">
                    ✓ v4 AUTO: {resumoV4Lote.autoV4}
                  </span>
                )}
                {resumoV4Lote.condicionadasV4 > 0 && (
                  <span data-testid="badge-lote-v4-condicionada" className="badge blue tabular-nums">
                    ⚖️ Hipóteses v4 (DEP-6): {resumoV4Lote.condicionadasV4}
                  </span>
                )}
                {resumoV4Lote.beneficiosAplicados > 0 && (
                  <span data-testid="badge-lote-beneficios-aplicados" className="badge ok tabular-nums">
                    🏷️ Benefícios Aplicados: {resumoV4Lote.beneficiosAplicados}
                  </span>
                )}
              </div>

              {/* BOTÕES DE DISPARO DE IA */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {resumo.requerIaNcm > 0 && (
                  <button
                    className="st-btn-secondary st-touch-target"
                    type="button"
                    style={{ background: 'var(--accent-amber-subtle)', color: 'var(--warn)', borderColor: 'rgba(245, 158, 11, 0.4)', fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
                    onClick={() => classificarNcmsComIa()}
                    disabled={processandoIaNcm}
                  >
                    {processandoIaNcm ? <span className="spin" /> : '🤖 Classificar NCMs (≤85%) com Gemini IA'}
                  </button>
                )}

                {resumo.requerIaErp > 0 && (
                  <button
                    className="st-btn-secondary st-touch-target"
                    type="button"
                    style={{ background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', borderColor: 'rgba(59, 130, 246, 0.4)', fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
                    onClick={() => codificarErpComIa()}
                    disabled={processandoIaErp}
                  >
                    {processandoIaErp ? <span className="spin" /> : '✨ Codificação Assistida por IA (ERP)'}
                  </button>
                )}

                <button
                  className="st-btn-secondary st-touch-target"
                  type="button"
                  style={{ background: 'var(--accent-emerald-glow)', color: 'var(--ok)', borderColor: 'var(--border-accent)', fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
                  onClick={() => gerarRelatorioResumidoErp('html')}
                  disabled={gerandoRelatorioErp}
                  title="Gerar Relatório Resumido de Parametrização ERP (HTML)"
                >
                  {gerandoRelatorioErp ? <span className="spin" /> : '📄 Relatório Resumido ERP (HTML)'}
                </button>

                <button
                  className="st-btn-secondary st-touch-target"
                  type="button"
                  style={{ background: 'var(--bg-surface-subtle)', color: 'var(--ink)', borderColor: 'var(--border-medium)', fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
                  onClick={() => gerarRelatorioResumidoErp('txt')}
                  disabled={gerandoRelatorioErp}
                  title="Gerar Relatório Resumido de Parametrização ERP (TXT)"
                >
                  📝 Relatório Resumido ERP (TXT)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PAINEL DE-PARA UNIFICADO (LOTE_CADASTRO — Paginação 50, Filtro Inicial PENDENTES) */}
        {relatorioDeParaLote && relatorioDeParaLote.itens.length > 0 && (
          <PainelDeParaFiscal
            relatorio={relatorioDeParaLote}
            titulo="Painel De-Para de Conformidade — Auditoria em Lote (CSV)"
            itensPorPagina={50}
            filtroInicial="PENDENTES"
            onExportar={handleExportarDeParaLote}
            exportandoFormato={exportandoDeParaFormato}
            erroExportacao={erroExportacaoDePara}
            onAcaoItem={handleAcaoItemDeParaLote}
            labelAcaoItem="Revisar / Aplicar Item"
            acertosPersistidos={acertosEfetivosPorChave}
            salvandoItemChave={salvandoChave}
            onEscolherSugestao={handleEscolherSugestaoLote}
            onConfirmarCamposGranulares={handleConfirmarCamposGranularesLote}
            onReverterAcerto={handleReverterAcertoLote}
          />
        )}

        {/* TABELA DE PARAMETRIZAÇÃO GERENCIAL RESUMIDA DO ERP */}
        {linhasEfetivas.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
              <span className="tabular-nums" style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--ink)' }}>
                📋 Parâmetros Gerenciais Calculados para o ERP ({linhasFiltradas.length} de {linhasEfetivas.length})
              </span>
              <input
                type="text"
                aria-label="Filtrar tabela do lote por código, descrição, NCM ou CFOP"
                placeholder="🔍 Filtrar por código, descrição, NCM ou CFOP..."
                style={{ padding: '6px 10px', fontSize: '0.8rem', width: 260, borderRadius: 6, border: '1px solid var(--border-medium)', minHeight: '44px' }}
                value={filtroTexto}
                onChange={(e) => setFiltroTexto(e.target.value)}
              />
            </div>

            <div className="scroll" style={{ border: '1px solid var(--border-medium)', borderRadius: 8 }}>
              <table className="tb" style={{ fontSize: '0.78rem' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-surface-subtle)' }}>
                    <th>Código</th>
                    <th style={{ minWidth: 180 }}>Descrição</th>
                    <th>NCM</th>
                    <th>Conf. NCM</th>
                    <th>CFOP Saída</th>
                    <th>CST / CSOSN</th>
                    <th>cBenef (PR)</th>
                    <th>ICMS Nom. / Red. / Efet.</th>
                    <th>CEST / MVA</th>
                    <th>PIS/COFINS</th>
                    <th>IBS/CBS (cClassTrib)</th>
                    <th>Aderência ERP</th>
                    <th>Ações Rápidas</th>
                  </tr>
                </thead>
                <tbody>
                  {linhasFiltradas.map((l) => {
                    const ncmBaixo = l.confiancaNcmPct <= 85;
                    const erpBaixo = l.aderenciaErpPct <= 85;

                    return (
                      <tr key={l.id} style={{ background: erpBaixo ? 'var(--accent-amber-subtle)' : undefined }}>
                        <td className="mono tabular-nums" style={{ fontWeight: 600 }}>{l.codigo}</td>
                        <td>
                          <div style={{ fontWeight: 500 }}>{l.descricao}</div>
                          {l.descricaoNcm && (
                            <div style={{ fontSize: '0.7rem', color: 'var(--ink-2)' }} title={l.descricaoNcm}>
                              {l.descricaoNcm.slice(0, 48)}...
                            </div>
                          )}
                        </td>
                        <td className="mono tabular-nums" style={{ fontWeight: 700 }}>{l.ncm || '—'}</td>
                        <td>
                          <span
                            className={`badge tabular-nums ${l.confiancaNcmPct >= 86 ? 'alta' : l.confiancaNcmPct >= 60 ? 'media' : 'baixa'}`}
                            title={`Origem: ${l.origemNcm}`}
                          >
                            {l.confiancaNcmPct}% {l.origemNcm === 'GEMINI_IA' ? '✨' : ''}
                          </span>
                        </td>
                        <td className="mono tabular-nums" style={{ fontWeight: 600, color: 'var(--accent-blue)' }}>{l.cfopSaida}</td>
                        <td className="mono tabular-nums" style={{ fontWeight: 600 }}>{l.cstOuCsosnIcms}</td>
                        <td className="mono tabular-nums" style={{ fontSize: '0.72rem' }}>{l.cBenefPr}</td>
                        <td className="tabular-nums">
                          {l.aliqIcmsNominalPct}% / {l.redBcIcmsPct}% / <b>{l.cargaIcmsEfetivaPct}%</b>
                        </td>
                        <td className="mono tabular-nums">
                          {l.cest || '—'} {l.mvaOriginalPct > 0 ? `(${l.mvaOriginalPct}%)` : ''}
                        </td>
                        <td className="tabular-nums">
                          CST {l.cstPisCofins} ({l.aliqPisPct}% / {l.aliqCofinsPct}%)
                        </td>
                        <td className="tabular-nums">
                          {l.cClassTrib ? (
                            <div>
                              <span>
                                CST {l.cstIbsCbs || '—'}{' '}
                                <span className="mono tabular-nums" style={{ fontSize: '0.72rem' }}>
                                  ({l.cClassTrib})
                                </span>{' '}
                                {l.aliqCbsEfetivaPct + l.aliqIbsEfetivaPct}%
                              </span>
                              {(l.requerConferenciaAnexoIX || l.enquadramentoPendente) && (
                                <div style={{ marginTop: 2 }}>
                                  <span
                                    className="badge media"
                                    style={{ fontSize: '0.68rem' }}
                                    title={l.justificativaEnquadramento || undefined}
                                  >
                                    ⚠️ {l.requerConferenciaAnexoIX ? 'Anexo IX LC 214 pendente' : 'cClassTrib a confirmar'}
                                  </span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span
                              className="badge media"
                              style={{ fontSize: '0.68rem' }}
                              title={l.justificativaEnquadramento || 'Enquadramento IBS/CBS pendente de conferência fiscal'}
                            >
                              ⚠️ {l.requerConferenciaAnexoIX ? 'Anexo IX LC 214 pendente' : 'cClassTrib a confirmar'}
                            </span>
                          )}
                        </td>
                        <td>
                          <span className={`badge tabular-nums ${l.aderenciaErpPct >= 86 ? 'alta' : 'baixa'}`}>
                            {l.aderenciaErpPct}%
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 4 }}>
                            {ncmBaixo && (
                              <button
                                className="mini st-touch-target"
                                type="button"
                                style={{ background: 'var(--accent-amber-subtle)', color: 'var(--warn)', border: '1px solid rgba(245, 158, 11, 0.4)', minHeight: '44px' }}
                                onClick={() => classificarNcmsComIa([l])}
                                disabled={processandoIaNcm}
                                title="Classificar NCM com Gemini IA"
                              >
                                🤖 NCM
                              </button>
                            )}
                            {erpBaixo && (
                              <button
                                className="mini st-touch-target"
                                type="button"
                                style={{ background: 'var(--accent-blue-subtle)', color: 'var(--accent-blue)', border: '1px solid rgba(59, 130, 246, 0.4)', minHeight: '44px' }}
                                onClick={() => codificarErpComIa([l])}
                                disabled={processandoIaErp}
                                title="Codificar ERP com IA"
                              >
                                ✨ ERP
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* AUDITORIA V4 · 6 CLASSES, FAMILIAS & DIFF ERP */}
        <div
          data-testid="secao-auditoria-erp-v4-lote"
          style={{
            marginTop: 16,
            padding: '12px 14px',
            borderRadius: 8,
            border: '1px solid var(--border-medium)',
            background: 'var(--bg-surface-subtle)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <strong style={{ fontSize: 14, color: 'var(--ink)' }}>
                Auditoria v4 · 6 Classes, Famílias &amp; Diff ERP
              </strong>
              <p className="hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
                Triagem de divergências ERP (Risco P1 / Oportunidade P2), perguntas por família com prova documental, Diff aprovado e reimportação.
              </p>
            </div>
            <button
              type="button"
              data-testid="btn-toggle-auditoria-erp-v4"
              aria-expanded={painelV4Aberto}
              aria-controls={`${campoIdPrefix}-painel-auditoria-v4`}
              className="st-btn-secondary st-touch-target"
              onClick={() => setPainelV4Aberto((v) => !v)}
              style={{ minHeight: '44px', padding: '8px 14px' }}
            >
              {painelV4Aberto ? '▲ Recolher Auditoria v4' : '▼ Abrir Auditoria v4 · 6 Classes & Diff ERP'}
            </button>
          </div>
          <div
            id={`${campoIdPrefix}-painel-auditoria-v4`}
            hidden={!painelV4Aberto}
            style={{ display: painelV4Aberto ? 'block' : 'none', marginTop: 12 }}
          >
            {painelV4Aberto && (
              <AuditoriaErpV4Panel
                csvInicial={csvBrutoV4}
                empresaId={empresaAtiva?.id || 'EMP-LOTE'}
                empresaNome={empresaAtiva?.razaoSocial || 'Empresa em Lote'}
                regimeEmpresa={regimeSaida}
                ufJurisdicao={ufOrigem}
                dataFatoGerador={`${anoCalendario}-06-01`}
                cenarioAliquotaInicial={anoCalendario >= 2033 ? 'PLENA_2033' : 'TRANSICAO_2027'}
                datasetNcm={ds}
                reforma={reforma}
              />
            )}
          </div>
        </div>

        {/* FUNDAMENTAÇÃO NORMATIVA DO LOTE */}
        <div style={{ marginTop: 14 }}>
          <ProgressiveSection
            id="sec-lote-fundamentacao"
            title="Embasamento Legal do Lote"
            subtitle="Critérios de escrituração do Registro 0200 e matriz de tributação de saída"
            minLevel="senior"
            currentLevel={nivel}
            defaultExpanded={false}
            onDemandTriggerLabel="Visualizar Fundamentação Legal do Lote (SPED / LC 214)"
            badge={<span className="badge amber" style={{ fontSize: '10px' }}>Nível Sênior</span>}
          >
            <div style={{ marginTop: 8 }}>
              <LegalCitationBlock
                title="Dispositivos Normativos para Parametrização em Lote"
                citations={citacoesNormativas}
                defaultCollapsed={false}
              />
            </div>
          </ProgressiveSection>
        </div>
      </div>

      <StickyActionBar
        primaryAction={{
          label: linhasEfetivas.length > 0
            ? `⬇️ Baixar CSV para ERP (${linhasEfetivas.length} itens)`
            : itensEntrada.length > 0
              ? (processando ? 'Processando Lote...' : '⚙️ Processar Lote no Motor Fiscal')
              : 'Importar Arquivo CSV / Colar Itens',
          onClick: () => {
            if (linhasEfetivas.length > 0) {
              const csvContent = exportarLoteErpCSV(linhasEfetivas);
              const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.setAttribute('download', `lote-parametrizacao-erp-${contextoAtual.regimeSaida}-${contextoAtual.anoCalendario}.csv`);
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } else if (itensEntrada.length > 0) {
              executarParametrizacaoLote();
            } else {
              fileInputRef.current?.click();
            }
          },
          loading: processando || processandoIaNcm || processandoIaErp,
          disabled: processando || processandoIaNcm || processandoIaErp,
          title: 'Ação primária de processamento em lote',
        }}
        secondaryActions={[
          ...(linhasProcessadas.length > 0
            ? [
              ...(resumo?.requerIaNcm
                ? [
                  {
                    id: 'sec-ia-ncm',
                    label: `✦ Resolver ${resumo.requerIaNcm} NCMs (IA)`,
                    onClick: () => classificarNcmsComIa(),
                    disabled: processandoIaNcm,
                  },
                ]
                : []),
              ...(resumo?.requerIaErp
                ? [
                  {
                    id: 'sec-ia-erp',
                    label: `✦ Codificar ${resumo.requerIaErp} ERP (IA)`,
                    onClick: () => codificarErpComIa(),
                    disabled: processandoIaErp,
                  },
                ]
                : []),
              {
                id: 'sec-relatorio-erp-html',
                label: '📄 Relatório Resumido ERP (HTML)',
                onClick: () => gerarRelatorioResumidoErp('html'),
                disabled: gerandoRelatorioErp,
              },
              {
                id: 'sec-reprocessar',
                label: 'Reprocessar Lote',
                onClick: () => executarParametrizacaoLote(),
                disabled: processando,
              },
            ]
            : itensEntrada.length > 0
              ? [
                {
                  id: 'sec-limpar-itens',
                  label: 'Limpar Itens',
                  onClick: () => {
                    setItensEntrada([]);
                    setNomeArquivo('');
                    setPasteTexto('');
                    setCsvBrutoV4('');
                    setLinhasProcessadas([]);
                  },
                },
              ]
              : []),
        ]}
        contextBadge={
          <span>
            {empresaAtiva ? <b>{empresaAtiva.razaoSocial} · </b> : null}
            Regime: <b>{regimeSaida.toUpperCase()}</b> · Ano: <b>{anoCalendario}</b> · Origem: <b>{ufOrigem}</b> → Destino: <b>{ufDestino}</b>
          </span>
        }
        statusMessage={mensagemStatus || undefined}
      />
    </>
  );
}
