'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ItemDetailDrawer } from '@/components/ui';
import { getRegraFiscalPorId } from '@/lib/fiscal/estoque-cbs-normas';
import { validarChaveNfeModulo11 } from '@/lib/fiscal/mapeador-colunas-erp';
import type { ResumoProdutoEstoqueCbs } from '@/lib/fiscal/estoque-cbs-consolidacao';
import type {
  CondicaoEstadoBem,
  DecisaoTipoItem0506,
  OrigemAquisicaoEstoque,
  RegimeEntradaPisCofins,
  SaneamentoFinoParcelaInput,
  TipoFornecedorEstoque,
} from '@/lib/types/credito-estoque';
import { DESC_EST_OPCOES, fmtBrlEstoque, fmtNumEstoque, formatarDataBr, toDecEstoque } from './estoque-cbs-formatters';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

export interface LinhaParcelaDrawerInput {
  parcelaId: string;
  inventarioItemId: string;
  sku: string;
  descricao: string;
  ncm: string;
  tipoItemSped: string;
  origemAquisicao: string;
  modalidade: string;
  unidade: string;
  chaveDoc: string;
  status: string;
  motivo: string;
  regraId: string;
  vTot: string;
  estImp: string;
  vElegivel: string;
  cbsLegal: string;
  potencialRecuperavel: string;
  alertaSemTransito: boolean;
}

export interface EstoqueSaneamentoDrawerProps {
  estado: CreditEstoqueEstadoHook;
  produtoDrawer: ResumoProdutoEstoqueCbs | null;
  parcelaDrawerDireta: LinhaParcelaDrawerInput | null;
  isOpen: boolean;
  onClose: () => void;
}

type AbaDrawer = 'memoria' | 'saneamento';

const TIPOS_ITEM_OPTIONS = [
  ['00', '00 — Mercadoria para Revenda'],
  ['01', '01 — Matéria-Prima'],
  ['02', '02 — Embalagem'],
  ['03', '03 — Produto em Processo'],
  ['04', '04 — Produto Acabado'],
  ['05', '05 — Subproduto (Pendente Analise)'],
  ['06', '06 — Produto Intermediário (Pendente Analise)'],
  ['07', '07 — Uso e Consumo (Excluído)'],
  ['08', '08 — Ativo Imobilizado (Excluído)'],
  ['09', '09 — Serviços (Excluído)'],
  ['10', '10 — Outros Insumos (Excluído)'],
  ['99', '99 — Outras'],
] as const;

export default function EstoqueSaneamentoDrawer({
  estado,
  produtoDrawer,
  parcelaDrawerDireta,
  isOpen,
  onClose,
}: EstoqueSaneamentoDrawerProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO
  const uid = useId();
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const [abaAtiva, setAbaAtiva] = useState<AbaDrawer>('memoria');
  const [parcelaSelecionadaId, setParcelaSelecionadaId] = useState<string>('');

  const [tipoItemSped, setTipoItemSped] = useState<string>('00');
  const [decisao0506, setDecisao0506] = useState<DecisaoTipoItem0506>('PENDENTE');
  const [indProp, setIndProp] = useState<0 | 1 | 2>(0);
  const [condicaoBem, setCondicaoBem] = useState<CondicaoEstadoBem>('NOVO');
  const [origemAquisicao, setOrigemAquisicao] = useState<OrigemAquisicaoEstoque>('NACIONAL');
  const [tipoFornecedor, setTipoFornecedor] = useState<TipoFornecedorEstoque>('PJ_REGIME_NORMAL');
  const [regimeEntrada, setRegimeEntrada] = useState<RegimeEntradaPisCofins>('CUMULATIVO');
  const [pctElegivel, setPctElegivel] = useState<string>('1');
  const [chaveDoc, setChaveDoc] = useState<string>('');
  const [confirmarChaveAlt, setConfirmarChaveAlt] = useState<boolean>(false);
  const [docIdoneo, setDocIdoneo] = useState<boolean>(false);
  const [descEstCodigo, setDescEstCodigo] = useState<string>('');
  const [codCta, setCodCta] = useState<string>('');
  const [cstPis, setCstPis] = useState<string>('50');
  const [cstCofins, setCstCofins] = useState<string>('50');
  const [justificativa, setJustificativa] = useState<string>('');
  const [responsavel, setResponsavel] = useState<string>('Contador Responsável');
  const [erroValidacaoForm, setErroValidacaoForm] = useState<string | null>(null);

  const camadasParcelas = useMemo(() => {
    const completo = estado.loteCompleto;
    if (!completo) return [] as Array<Record<string, unknown>>;
    if (parcelaDrawerDireta) {
      const p = completo.parcelas.find((x) => String(x.id ?? '') === parcelaDrawerDireta.parcelaId);
      return p ? [p] : [];
    }
    if (produtoDrawer) {
      return completo.parcelas.filter(
        (x) => String(x.inventario_item_id ?? '') === produtoDrawer.inventario_item_id
      );
    }
    return [];
  }, [estado.loteCompleto, parcelaDrawerDireta, produtoDrawer]);

  const parcelaIdEfetiva = useMemo(() => {
    if (parcelaSelecionadaId && camadasParcelas.some((p) => String(p.id ?? '') === parcelaSelecionadaId)) {
      return parcelaSelecionadaId;
    }
    if (parcelaDrawerDireta?.parcelaId) return parcelaDrawerDireta.parcelaId;
    return String(camadasParcelas[0]?.id ?? '');
  }, [camadasParcelas, parcelaDrawerDireta?.parcelaId, parcelaSelecionadaId]);

  const registroParcelaAtual = useMemo(
    () => camadasParcelas.find((p) => String(p.id ?? '') === parcelaIdEfetiva) ?? null,
    [camadasParcelas, parcelaIdEfetiva]
  );

  const registroItemAtual = useMemo(() => {
    const completo = estado.loteCompleto;
    if (!completo) return null;
    const itemId =
      produtoDrawer?.inventario_item_id ??
      String(registroParcelaAtual?.inventario_item_id ?? parcelaDrawerDireta?.inventarioItemId ?? '');
    return completo.itens.find((it) => String(it.id ?? '') === itemId) ?? null;
  }, [estado.loteCompleto, parcelaDrawerDireta?.inventarioItemId, produtoDrawer?.inventario_item_id, registroParcelaAtual]);

  const detalheImportacaoAtual = useMemo(() => {
    if (!estado.loteCompleto || !parcelaIdEfetiva) return null;
    return (
      estado.loteCompleto.detalhesImportacao.find(
        (d) => String(d.parcela_id ?? '') === parcelaIdEfetiva
      ) ?? null
    );
  }, [estado.loteCompleto, parcelaIdEfetiva]);

  const composicoesItemAtual = useMemo(() => {
    if (!estado.loteCompleto || !registroItemAtual) return [];
    const itemId = String(registroItemAtual.id ?? '');
    return estado.loteCompleto.composicoes.filter(
      (c) => String(c.inventario_item_id ?? '') === itemId
    );
  }, [estado.loteCompleto, registroItemAtual]);

  const historicoOverridesSku = useMemo(() => {
    const skuAlvo = produtoDrawer?.sku ?? parcelaDrawerDireta?.sku;
    if (!skuAlvo) return [];
    return estado.trilhaOverrides.filter(
      (ov) => ov.sku === skuAlvo || (parcelaIdEfetiva && ov.parcela_id === parcelaIdEfetiva)
    );
  }, [estado.trilhaOverrides, parcelaDrawerDireta?.sku, parcelaIdEfetiva, produtoDrawer?.sku]);

  useEffect(() => {
    if (!isOpen) {
      setAbaAtiva('memoria');
      setErroValidacaoForm(null);
      return;
    }
    if (parcelaDrawerDireta?.parcelaId) {
      setParcelaSelecionadaId(parcelaDrawerDireta.parcelaId);
    } else if (camadasParcelas[0]?.id) {
      setParcelaSelecionadaId(String(camadasParcelas[0].id));
    }
  }, [camadasParcelas, isOpen, parcelaDrawerDireta?.parcelaId]);

  useEffect(() => {
    if (!registroParcelaAtual && !registroItemAtual) return;
    const meta =
      registroParcelaAtual?.metadata_json && typeof registroParcelaAtual.metadata_json === 'object'
        ? (registroParcelaAtual.metadata_json as Record<string, unknown>)
        : {};
    setTipoItemSped(String(registroItemAtual?.tipo_item_sped ?? '00'));
    const decMeta = String(meta.decisao_tipo_item_05_06 ?? 'PENDENTE').toUpperCase();
    setDecisao0506(
      decMeta === 'ELEGIVEL' || decMeta === 'INELEGIVEL' ? decMeta : 'PENDENTE'
    );
    const indN = Number(registroItemAtual?.ind_prop ?? 0);
    setIndProp(indN === 1 ? 1 : indN === 2 ? 2 : 0);
    setCondicaoBem(
      String(registroItemAtual?.condicao_estado_bem ?? 'NOVO').toUpperCase() === 'USADO'
        ? 'USADO'
        : 'NOVO'
    );
    setOrigemAquisicao(
      String(registroParcelaAtual?.origem_aquisicao ?? 'NACIONAL').toUpperCase() === 'IMPORTADO'
        ? 'IMPORTADO'
        : 'NACIONAL'
    );
    setTipoFornecedor(
      String(registroParcelaAtual?.tipo_fornecedor ?? 'PJ_REGIME_NORMAL') as TipoFornecedorEstoque
    );
    setRegimeEntrada(
      String(registroParcelaAtual?.regime_entrada_pis_cofins ?? 'CUMULATIVO') as RegimeEntradaPisCofins
    );
    setPctElegivel(String(registroParcelaAtual?.pct_elegivel_abertura ?? '1'));
    setChaveDoc(String(registroParcelaAtual?.chave_doc ?? ''));
    setConfirmarChaveAlt(Boolean(meta.confirmar_chave_alternativa));
    setDocIdoneo(Boolean(registroParcelaAtual?.doc_fiscal_idoneo));
    setDescEstCodigo(String(registroParcelaAtual?.desc_est_codigo ?? ''));
    setCodCta(String(registroItemAtual?.cod_cta ?? ''));
    setCstPis(String(registroParcelaAtual?.cst_pis ?? '50'));
    setCstCofins(String(registroParcelaAtual?.cst_cofins ?? '50'));
    setJustificativa('');
    setErroValidacaoForm(null);
  }, [parcelaIdEfetiva, registroItemAtual, registroParcelaAtual]);

  const handleDrawerTabKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const ordem: AbaDrawer[] = ['memoria', 'saneamento'];
      const idx = ordem.indexOf(abaAtiva);
      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % ordem.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + ordem.length) % ordem.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = ordem.length - 1;
      if (nextIdx !== null) {
        e.preventDefault();
        setAbaAtiva(ordem[nextIdx]);
        const tabs = tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
        tabs?.[nextIdx]?.focus();
      }
    },
    [abaAtiva]
  );

  const handleSalvar = useCallback(
    async (reapurar: boolean) => {
      if (!parcelaIdEfetiva) return;
      const justLimpa = justificativa.trim();
      const respLimpo = responsavel.trim();
      if (justLimpa.length < 10) {
        setErroValidacaoForm(
          'Justificativa fiscal obrigatória com mínimo de 10 caracteres (Dec. 12.955/2026, art. 606 §§ 3º–4º).'
        );
        return;
      }
      if (respLimpo.length < 2) {
        setErroValidacaoForm('Informe o responsável pela decisão fiscal (mínimo 2 caracteres).');
        return;
      }
      const pctNum = Number(pctElegivel.replace(',', '.'));
      if (!Number.isFinite(pctNum) || pctNum < 0 || pctNum > 1) {
        setErroValidacaoForm('Percentual elegível de abertura deve estar entre 0 e 1 (ex.: 0.70).');
        return;
      }
      setErroValidacaoForm(null);

      const payload: SaneamentoFinoParcelaInput = {
        tipo_item_sped: tipoItemSped,
        ind_prop: indProp,
        condicao_estado_bem: condicaoBem,
        origem_aquisicao: origemAquisicao,
        tipo_fornecedor: tipoFornecedor,
        regime_entrada_pis_cofins: regimeEntrada,
        pct_elegivel_abertura: pctElegivel.replace(',', '.'),
        chave_doc: chaveDoc.trim() || null,
        doc_fiscal_idoneo: docIdoneo || confirmarChaveAlt,
        desc_est_codigo: descEstCodigo.trim() || null,
        cod_cta: codCta.trim() || null,
        cst_pis: cstPis.trim() || null,
        cst_cofins: cstCofins.trim() || null,
        decisao_tipo_item_05_06:
          tipoItemSped === '05' || tipoItemSped === '06' ? decisao0506 : undefined,
        confirmar_chave_alternativa: confirmarChaveAlt,
        justificativa: justLimpa,
        responsavel: respLimpo,
        reapurarAposSalvar: reapurar,
      };

      const res = await estado.sanearParcelaFina(parcelaIdEfetiva, payload);
      if (res) {
        setJustificativa('');
      }
    },
    [
      chaveDoc,
      codCta,
      condicaoBem,
      confirmarChaveAlt,
      cstCofins,
      cstPis,
      decisao0506,
      descEstCodigo,
      docIdoneo,
      estado,
      indProp,
      justificativa,
      origemAquisicao,
      parcelaIdEfetiva,
      pctElegivel,
      regimeEntrada,
      responsavel,
      tipoFornecedor,
      tipoItemSped,
    ]
  );

  const ehRascunho = estado.loteCompleto?.lote.status_lote === 'RASCUNHO';
  const skuDisplay = produtoDrawer?.sku ?? parcelaDrawerDireta?.sku ?? '';
  const descDisplay = produtoDrawer?.descricao_item ?? parcelaDrawerDireta?.descricao ?? '';
  const statusDisplay = ehRascunho
    ? 'AGUARDANDO APURAÇÃO'
    : (produtoDrawer?.status_consolidado ?? parcelaDrawerDireta?.status ?? 'PENDENTE_ANALISE');
  const modalidadeDisplay =
    produtoDrawer?.modalidade_aliquota ?? parcelaDrawerDireta?.modalidade ?? 'AD_VALOREM';
  const unidadeDisplay =
    produtoDrawer?.unidade_calculo ?? parcelaDrawerDireta?.unidade ?? 'UN';
  const regraIdPrincipal =
    produtoDrawer?.regraIds[0] ?? parcelaDrawerDireta?.regraId ?? '';
  const regraNorm = regraIdPrincipal ? getRegraFiscalPorId(regraIdPrincipal) : null;
  const motivosDisplay =
    produtoDrawer?.motivos.join(', ') ?? parcelaDrawerDireta?.motivo ?? '-';

  const vTotDisplay = produtoDrawer?.v_tot ?? parcelaDrawerDireta?.vTot ?? '0';
  const estImpDisplay = produtoDrawer?.est_imp ?? parcelaDrawerDireta?.estImp ?? '0';
  const vElegivelDisplay = produtoDrawer?.v_elegivel ?? parcelaDrawerDireta?.vElegivel ?? '0';
  const cbsDisplay = produtoDrawer?.cbs_total_legal ?? parcelaDrawerDireta?.cbsLegal ?? '0';
  const potencialDisplay =
    produtoDrawer?.credito_potencial_pendente ?? parcelaDrawerDireta?.potencialRecuperavel ?? '0';

  const metaAtual =
    registroParcelaAtual?.metadata_json && typeof registroParcelaAtual.metadata_json === 'object'
      ? (registroParcelaAtual.metadata_json as Record<string, unknown>)
      : {};
  const digChaveAtual = chaveDoc.replace(/\D/g, '');
  const mod11ValidoAtual =
    digChaveAtual.length === 44 && validarChaveNfeModulo11(digChaveAtual);
  const chaveDvInvalido =
    Boolean(metaAtual.chave_dv_invalido) || (digChaveAtual.length > 0 && !mod11ValidoAtual);

  const chaveDocDisplay =
    chaveDoc ||
    String(registroParcelaAtual?.chave_doc ?? parcelaDrawerDireta?.chaveDoc ?? '') ||
    String(detalheImportacaoAtual?.numero_di_duimp ?? '');
  const metaExtra =
    registroParcelaAtual?.metadata_json && typeof registroParcelaAtual.metadata_json === 'object'
      ? (registroParcelaAtual.metadata_json as Record<string, unknown>)
      : {};
  const cstPisEntDisplay = String(
    registroParcelaAtual?.cst_pis_entrada ?? metaExtra.cst_pis_entrada ?? ''
  );
  const cstCofinsEntDisplay = String(
    registroParcelaAtual?.cst_cofins_entrada ?? metaExtra.cst_cofins_entrada ?? ''
  );
  const dtAquisicaoDisplay = String(
    registroParcelaAtual?.dt_aquisicao ?? metaExtra.dt_aquisicao ?? ''
  );
  const emTransitoDisplay = Boolean(
    registroParcelaAtual?.em_transito ?? metaExtra.em_transito
  );
  const expurgoMoGgfDisplay = String(
    registroParcelaAtual?.custo_mo_ggf_expurgo ?? metaExtra.custo_mo_ggf_expurgo ?? ''
  );
  const devPreEnvioDisplay = String(
    registroParcelaAtual?.valor_devolucao_pre_envio ?? metaExtra.valor_devolucao_pre_envio ?? ''
  );
  const statusLote = estado.loteCompleto?.lote.status_lote ?? 'RASCUNHO';
  const loteBloqueado = statusLote === 'APROVADO' || statusLote === 'TRANSMITIDO';
  const busy = Boolean(estado.acaoEmAndamento);
  const temItemParaExibir = Boolean(produtoDrawer || parcelaDrawerDireta);

  return (
    <ItemDetailDrawer
      isOpen={isOpen && temItemParaExibir}
      onClose={onClose}
      title={temItemParaExibir ? `SKU ${skuDisplay} — ${statusDisplay}` : 'Detalhe Fiscal'}
      subtitle={descDisplay}
    >
      {temItemParaExibir && (
        <div
          data-testid="conteudo-drawer-parcela"
          style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '12.5px' }}
        >
          {/* Sub-abas do Drawer */}
          <div
            ref={tabListRef}
            role="tablist"
            aria-label="Visões do item e saneamento fino"
            onKeyDown={handleDrawerTabKeyDown}
            style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
          >
            <button
              type="button"
              role="tab"
              id={`${uid}-tab-mem`}
              data-testid="drawer-tab-memoria"
              aria-selected={abaAtiva === 'memoria'}
              aria-controls={`${uid}-panel-mem`}
              tabIndex={abaAtiva === 'memoria' ? 0 : -1}
              onClick={() => setAbaAtiva('memoria')}
              className={`${abaAtiva === 'memoria' ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '6px 12px', fontSize: '12px' }}
            >
              Memória &amp; Rastreabilidade
            </button>
            <button
              type="button"
              role="tab"
              id={`${uid}-tab-san`}
              data-testid="drawer-tab-saneamento"
              aria-selected={abaAtiva === 'saneamento'}
              aria-controls={`${uid}-panel-san`}
              tabIndex={abaAtiva === 'saneamento' ? 0 : -1}
              onClick={() => setAbaAtiva('saneamento')}
              className={`${abaAtiva === 'saneamento' ? 'st-btn-primary' : 'st-btn-secondary'} st-touch-target`}
              style={{ minHeight: '44px', padding: '6px 12px', fontSize: '12px' }}
            >
              Saneamento Fino (Persistido)
            </button>
          </div>

          {abaAtiva === 'memoria' ? (
            <div
              role="tabpanel"
              id={`${uid}-panel-mem`}
              aria-labelledby={`${uid}-tab-mem`}
              tabIndex={0}
              style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
            >
              <div className="card" style={{ padding: '10px 12px' }}>
                <div>
                  <strong>NCM / Tipo SPED:</strong>{' '}
                  <span className="mono">
                    {produtoDrawer?.ncm ?? parcelaDrawerDireta?.ncm} /{' '}
                    {produtoDrawer?.tipo_item_sped ?? parcelaDrawerDireta?.tipoItemSped}
                  </span>
                </div>
                <div>
                  <strong>Modalidade / Camadas:</strong> {modalidadeDisplay} ·{' '}
                  {camadasParcelas.length} parcela(s)
                </div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginTop: '4px' }}>
                  <strong>Chave DF-e / DI:</strong>{' '}
                  <span className="mono">{chaveDocDisplay || 'Ausente'}</span>
                  {Boolean(metaAtual.chave_dv_invalido) && !Boolean(metaAtual.confirmar_chave_alternativa) && (
                    <span className="badge amber">DV Mod-11 Inválido</span>
                  )}
                  {Boolean(metaAtual.confirmar_chave_alternativa) && (
                    <span className="badge blue">Chave Alternativa Confirmada</span>
                  )}
                </div>
                {(cstPisEntDisplay || cstCofinsEntDisplay || dtAquisicaoDisplay || emTransitoDisplay || expurgoMoGgfDisplay || devPreEnvioDisplay) && (
                  <div className="small muted" style={{ marginTop: '6px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {(cstPisEntDisplay || cstCofinsEntDisplay) && (
                      <span>CST Entrada: <strong className="mono">{cstPisEntDisplay || '-'}/{cstCofinsEntDisplay || '-'}</strong></span>
                    )}
                    {dtAquisicaoDisplay && (
                      <span>Aquisição: <strong className="mono">{formatarDataBr(dtAquisicaoDisplay)}</strong></span>
                    )}
                    {emTransitoDisplay && <span className="badge blue">Em Trânsito (Q3)</span>}
                    {expurgoMoGgfDisplay && (
                      <span>Expurgo MOD/GGF: <strong>{fmtBrlEstoque(expurgoMoGgfDisplay)}</strong></span>
                    )}
                    {devPreEnvioDisplay && (
                      <span>Dev. Pré-Envio: <strong>{fmtBrlEstoque(devPreEnvioDisplay)}</strong></span>
                    )}
                  </div>
                )}
              </div>

              <div className="card" style={{ padding: '10px 12px' }}>
                <div>
                  <strong>Regra Fiscal Aplicada:</strong>{' '}
                  <span className="mono">{regraIdPrincipal || '-'}</span>
                </div>
                <div>
                  <strong>Motivo Detalhado:</strong>{' '}
                  <span className="mono">{motivosDisplay}</span>
                </div>
                {regraNorm && (
                  <p className="small muted" style={{ margin: '6px 0 0' }}>
                    <strong>{regraNorm.fundamento_legal}:</strong> {regraNorm.descricao}
                  </p>
                )}
              </div>

              <div className="card" style={{ padding: '10px 12px' }}>
                <div>
                  <strong>Valor Total (v_tot):</strong>{' '}
                  {modalidadeDisplay === 'AD_REM'
                    ? `${fmtNumEstoque(vTotDisplay, 4)} ${unidadeDisplay}`
                    : fmtBrlEstoque(vTotDisplay)}
                </div>
                <div>
                  <strong>Glosa / Exclusão (est_imp):</strong>{' '}
                  {ehRascunho
                    ? '—'
                    : modalidadeDisplay === 'AD_REM'
                      ? `${fmtNumEstoque(estImpDisplay, 4)} ${unidadeDisplay}`
                      : fmtBrlEstoque(estImpDisplay)}
                </div>
                <div>
                  <strong>Base Elegível (v_elegivel):</strong>{' '}
                  {ehRascunho
                    ? '—'
                    : modalidadeDisplay === 'AD_REM'
                      ? `${fmtNumEstoque(vElegivelDisplay, 4)} ${unidadeDisplay}`
                      : fmtBrlEstoque(vElegivelDisplay)}
                </div>
                <div>
                  <strong>Crédito CBS Legal:</strong>{' '}
                  {ehRascunho ? (
                    <span>—</span>
                  ) : (
                    <strong style={{ color: 'var(--ok)' }}>{fmtBrlEstoque(cbsDisplay)}</strong>
                  )}
                </div>
                {!ehRascunho && toDecEstoque(potencialDisplay).gt(0) && (
                  <div>
                    <strong>Crédito Potencial Recuperável:</strong>{' '}
                    <strong style={{ color: 'var(--warn)' }}>{fmtBrlEstoque(potencialDisplay)}</strong>
                  </div>
                )}
                {parcelaDrawerDireta?.alertaSemTransito || produtoDrawer?.alertaSemTransito ? (
                  <div className="badge amber" style={{ marginTop: '6px' }}>
                    Processo judicial sem trânsito em julgado — mantida regra padrão sem F159
                  </div>
                ) : null}
              </div>

              {detalheImportacaoAtual && (
                <div className="card" style={{ padding: '10px 12px' }}>
                  <strong>Detalhe DI / DUIMP:</strong>{' '}
                  <span className="mono">
                    {String(detalheImportacaoAtual.numero_di_duimp ?? '-')} (
                    {formatarDataBr(String(detalheImportacaoAtual.data_importacao ?? ''))})
                  </span>
                  <div className="small muted">
                    PIS-Imp: {fmtBrlEstoque(detalheImportacaoAtual.pis_imp_efetivamente_pago)} · Cofins Bruta:{' '}
                    {fmtBrlEstoque(detalheImportacaoAtual.cofins_imp_paga_bruta)}
                  </div>
                </div>
              )}

              {composicoesItemAtual.length > 0 && (
                <div className="card" style={{ padding: '10px 12px' }}>
                  <strong>Composição Industrial (BOM MP/Embalagem):</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                    {composicoesItemAtual.map((comp, idx) => (
                      <li key={String(comp.id ?? idx)}>
                        <span className="mono">{String(comp.tipo_componente)}</span> —{' '}
                        {String(comp.descricao_componente)}:{' '}
                        {fmtBrlEstoque(comp.custo_empregado)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {historicoOverridesSku.length > 0 && (
                <div className="card" style={{ padding: '10px 12px' }}>
                  <strong>Histórico de Overrides Persistidos ({historicoOverridesSku.length}):</strong>
                  <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                    {historicoOverridesSku.map((ov, idx) => (
                      <li key={`${ov.timestamp}-${ov.campo}-${idx}`} style={{ marginBottom: '4px' }}>
                        <span className="mono">{ov.campo}</span>: {ov.antes} → {ov.depois} ·{' '}
                        <em>{ov.justificativa}</em> ({ov.responsavel})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div
              role="tabpanel"
              id={`${uid}-panel-san`}
              aria-labelledby={`${uid}-tab-san`}
              tabIndex={0}
              style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
            >
              {loteBloqueado && (
                <div
                  role="status"
                  className="card"
                  style={{ borderLeft: '4px solid var(--warn)', color: 'var(--warn)' }}
                >
                  Lote em status <strong>{statusLote}</strong>: alterações bloqueadas (409) para preservar trilha WORM.
                </div>
              )}

              {camadasParcelas.length > 1 && (
                <div>
                  <label htmlFor={`${uid}-sel-camada`} className="f">
                    Camada / Parcela para Saneamento ({camadasParcelas.length})
                  </label>
                  <select
                    id={`${uid}-sel-camada`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={parcelaIdEfetiva}
                    onChange={(e) => setParcelaSelecionadaId(e.target.value)}
                    disabled={loteBloqueado || busy}
                  >
                    {camadasParcelas.map((p, idx) => (
                      <option key={String(p.id ?? idx)} value={String(p.id ?? '')}>
                        Camada {idx + 1} · {String(p.origem_aquisicao ?? '')} ·{' '}
                        {fmtBrlEstoque(p.custo_irpj_parcela)} ({String(p.status_elegibilidade ?? '')})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '8px' }}>
                <div>
                  <label htmlFor={`${uid}-sf-tipo-item`} className="f">Tipo Item SPED</label>
                  <select
                    id={`${uid}-sf-tipo-item`}
                    data-testid="select-saneamento-tipo-item"
                    style={{ minHeight: '44px', width: '100%' }}
                    value={tipoItemSped}
                    onChange={(e) => setTipoItemSped(e.target.value)}
                    disabled={loteBloqueado || busy}
                  >
                    {TIPOS_ITEM_OPTIONS.map(([cod, rotulo]) => (
                      <option key={cod} value={cod}>{rotulo}</option>
                    ))}
                  </select>
                </div>

                {(tipoItemSped === '05' || tipoItemSped === '06') && (
                  <div>
                    <label htmlFor={`${uid}-sf-dec-0506`} className="f">Decisão Tipo 05/06</label>
                    <select
                      id={`${uid}-sf-dec-0506`}
                      data-testid="select-saneamento-decisao-0506"
                      style={{ minHeight: '44px', width: '100%' }}
                      value={decisao0506}
                      onChange={(e) => setDecisao0506(e.target.value as DecisaoTipoItem0506)}
                      disabled={loteBloqueado || busy}
                    >
                      <option value="PENDENTE">PENDENTE (Quarentena)</option>
                      <option value="ELEGIVEL">ELEGIVEL (Aprovar Enquadramento)</option>
                      <option value="INELEGIVEL">INELEGIVEL (Glosar Item)</option>
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor={`${uid}-sf-ind-prop`} className="f">Posse (IND_PROP)</label>
                  <select
                    id={`${uid}-sf-ind-prop`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={indProp}
                    onChange={(e) => setIndProp(Number(e.target.value) as 0 | 1 | 2)}
                    disabled={loteBloqueado || busy}
                  >
                    <option value={0}>0 — Próprio em poder</option>
                    <option value={1}>1 — Próprio em terceiros</option>
                    <option value={2}>2 — Terceiros em poder</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-cond`} className="f">Condição do Bem</label>
                  <select
                    id={`${uid}-sf-cond`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={condicaoBem}
                    onChange={(e) => setCondicaoBem(e.target.value as CondicaoEstadoBem)}
                    disabled={loteBloqueado || busy}
                  >
                    <option value="NOVO">NOVO</option>
                    <option value="USADO">USADO</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-origem`} className="f">Origem Aquisição</label>
                  <select
                    id={`${uid}-sf-origem`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={origemAquisicao}
                    onChange={(e) => setOrigemAquisicao(e.target.value as OrigemAquisicaoEstoque)}
                    disabled={loteBloqueado || busy}
                  >
                    <option value="NACIONAL">NACIONAL</option>
                    <option value="IMPORTADO">IMPORTADO</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-forn`} className="f">Tipo Fornecedor</label>
                  <select
                    id={`${uid}-sf-forn`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={tipoFornecedor}
                    onChange={(e) => setTipoFornecedor(e.target.value as TipoFornecedorEstoque)}
                    disabled={loteBloqueado || busy}
                  >
                    <option value="PJ_REGIME_NORMAL">PJ_REGIME_NORMAL</option>
                    <option value="PJ_SIMPLES_NACIONAL">PJ_SIMPLES_NACIONAL</option>
                    <option value="PESSOA_FISICA">PESSOA_FISICA</option>
                    <option value="EXTERIOR">EXTERIOR</option>
                    <option value="COOPERATIVA">COOPERATIVA</option>
                    <option value="PRODUTOR_RURAL">PRODUTOR_RURAL</option>
                    <option value="OUTRO">OUTRO</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-regime`} className="f">Regime Entrada PIS/Cofins</label>
                  <select
                    id={`${uid}-sf-regime`}
                    data-testid="select-saneamento-regime-entrada"
                    style={{ minHeight: '44px', width: '100%' }}
                    value={regimeEntrada}
                    onChange={(e) => setRegimeEntrada(e.target.value as RegimeEntradaPisCofins)}
                    disabled={loteBloqueado || busy}
                  >
                    <option value="CUMULATIVO">CUMULATIVO</option>
                    <option value="SIMPLES_NACIONAL_2026">SIMPLES_NACIONAL_2026 (ADI RFB 10/2026)</option>
                    <option value="NAO_CUMULATIVO">NAO_CUMULATIVO</option>
                    <option value="TRIBUTADO_INTEGRAL_NC">TRIBUTADO_INTEGRAL_NC (Glosa — já creditado NC)</option>
                    <option value="MISTO_RATEIO">MISTO_RATEIO</option>
                    <option value="ST_MONOFASICO">ST_MONOFASICO</option>
                    <option value="ALIQUOTA_ZERO">ALIQUOTA_ZERO</option>
                    <option value="ISENTO">ISENTO</option>
                    <option value="SUSPENSO">SUSPENSO</option>
                    <option value="IMUNE">IMUNE</option>
                    <option value="SEM_INCIDENCIA">SEM_INCIDENCIA</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-pct`} className="f">% Elegível Abertura (0..1)</label>
                  <input
                    id={`${uid}-sf-pct`}
                    data-testid="input-saneamento-pct-elegivel"
                    style={{ minHeight: '44px', width: '100%' }}
                    value={pctElegivel}
                    onChange={(e) => setPctElegivel(e.target.value)}
                    disabled={loteBloqueado || busy}
                  />
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-descest`} className="f">DESC_EST (Anexo V)</label>
                  <select
                    id={`${uid}-sf-descest`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={descEstCodigo}
                    onChange={(e) => setDescEstCodigo(e.target.value)}
                    disabled={loteBloqueado || busy}
                  >
                    <option value="">Automático</option>
                    {DESC_EST_OPCOES.map((opt) => (
                      <option key={opt.codigo} value={opt.codigo}>{opt.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-codcta`} className="f">Conta Contábil (COD_CTA)</label>
                  <input
                    id={`${uid}-sf-codcta`}
                    style={{ minHeight: '44px', width: '100%' }}
                    value={codCta}
                    onChange={(e) => setCodCta(e.target.value)}
                    disabled={loteBloqueado || busy}
                  />
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-cstpis`} className="f">CST PIS</label>
                  <input
                    id={`${uid}-sf-cstpis`}
                    style={{ minHeight: '44px', width: '100%' }}
                    maxLength={2}
                    value={cstPis}
                    onChange={(e) => setCstPis(e.target.value)}
                    disabled={loteBloqueado || busy}
                  />
                </div>

                <div>
                  <label htmlFor={`${uid}-sf-cstcofins`} className="f">CST Cofins</label>
                  <input
                    id={`${uid}-sf-cstcofins`}
                    style={{ minHeight: '44px', width: '100%' }}
                    maxLength={2}
                    value={cstCofins}
                    onChange={(e) => setCstCofins(e.target.value)}
                    disabled={loteBloqueado || busy}
                  />
                </div>
              </div>

              <div>
                <label htmlFor={`${uid}-sf-chave`} className="f">Chave DF-e (44 dígitos)</label>
                <input
                  id={`${uid}-sf-chave`}
                  data-testid="input-saneamento-chave-doc"
                  className="mono"
                  style={{ minHeight: '44px', width: '100%' }}
                  value={chaveDoc}
                  onChange={(e) => setChaveDoc(e.target.value)}
                  disabled={loteBloqueado || busy}
                />
                {chaveDvInvalido && (
                  <p className="small" style={{ color: 'var(--ink)', margin: '4px 0 0' }}>
                    DV Módulo 11 inválido na chave atual; corrija a chave ou confirme abaixo como chave alternativa/simulação.
                  </p>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {chaveDvInvalido && (
                  <label
                    htmlFor={`${uid}-sf-conf-alt`}
                    style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
                  >
                    <input
                      id={`${uid}-sf-conf-alt`}
                      data-testid="checkbox-confirmar-chave-alternativa"
                      type="checkbox"
                      checked={confirmarChaveAlt}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setConfirmarChaveAlt(checked);
                        if (checked) {
                          setDocIdoneo(true);
                        }
                      }}
                      disabled={loteBloqueado || busy}
                      style={{ width: '18px', height: '18px' }}
                    />
                    <span>Confirmar chave alternativa/simulação (DV)</span>
                  </label>
                )}

                <label
                  htmlFor={`${uid}-sf-idoneo`}
                  style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}
                >
                  <input
                    id={`${uid}-sf-idoneo`}
                    type="checkbox"
                    checked={docIdoneo}
                    onChange={(e) => setDocIdoneo(e.target.checked)}
                    disabled={loteBloqueado || busy}
                    style={{ width: '18px', height: '18px' }}
                  />
                  <span>Documento fiscal idôneo (Art. 606/610)</span>
                </label>
              </div>

              <div>
                <label htmlFor={`${uid}-sf-justificativa`} className="f">
                  Justificativa Fiscal Obrigatória (mín. 10 caracteres — Art. 606 §§ 3º–4º)
                </label>
                <textarea
                  id={`${uid}-sf-justificativa`}
                  data-testid="textarea-justificativa-saneamento"
                  rows={3}
                  style={{ width: '100%', padding: '8px', minHeight: '64px' }}
                  value={justificativa}
                  onChange={(e) => setJustificativa(e.target.value)}
                  disabled={loteBloqueado || busy}
                  aria-invalid={Boolean(erroValidacaoForm && justificativa.trim().length < 10)}
                  aria-describedby={erroValidacaoForm ? `${uid}-sf-erro` : `${uid}-sf-just-count`}
                  placeholder="Descreva a base técnica e documental desta alteração..."
                />
                <div id={`${uid}-sf-just-count`} className="small muted" style={{ marginTop: '2px' }}>
                  {justificativa.trim().length}/500 caracteres{' '}
                  {justificativa.trim().length > 0 && justificativa.trim().length < 10
                    ? '(faltam ' + (10 - justificativa.trim().length) + ')'
                    : ''}
                </div>
              </div>

              <div>
                <label htmlFor={`${uid}-sf-resp`} className="f">Responsável Técnico</label>
                <input
                  id={`${uid}-sf-resp`}
                  data-testid="input-responsavel-saneamento"
                  style={{ minHeight: '44px', width: '100%' }}
                  value={responsavel}
                  onChange={(e) => setResponsavel(e.target.value)}
                  disabled={loteBloqueado || busy}
                  aria-invalid={Boolean(erroValidacaoForm && responsavel.trim().length < 2)}
                  aria-describedby={erroValidacaoForm ? `${uid}-sf-erro` : undefined}
                />
              </div>

              {erroValidacaoForm && (
                <div
                  id={`${uid}-sf-erro`}
                  role="alert"
                  aria-live="assertive"
                  data-testid="erro-validacao-saneamento-drawer"
                  className="card"
                  style={{ borderLeft: '4px solid var(--bad)', color: 'var(--bad)', padding: '8px 10px' }}
                >
                  {erroValidacaoForm}
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
                <button
                  type="button"
                  data-testid="btn-salvar-saneamento-fino"
                  className="st-btn-secondary st-touch-target"
                  disabled={loteBloqueado || busy || !parcelaIdEfetiva}
                  onClick={() => void handleSalvar(false)}
                  style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
                >
                  Salvar Escolha
                </button>
                <button
                  type="button"
                  data-testid="btn-salvar-recalcular-saneamento"
                  className="st-btn-primary st-touch-target"
                  disabled={loteBloqueado || busy || !parcelaIdEfetiva}
                  onClick={() => void handleSalvar(true)}
                  style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
                >
                  {estado.acaoEmAndamento === 'SANEAMENTO_FINO'
                    ? 'Salvando e Recalculando...'
                    : 'Salvar e Recalcular Lote'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </ItemDetailDrawer>
  );
}
