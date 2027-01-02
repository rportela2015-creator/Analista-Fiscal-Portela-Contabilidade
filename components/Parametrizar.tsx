'use client';

/**
 * PARAMETRIZAÇÃO DE ERP — Orquestrador modular dos cenários, cadastro de item,
 * maqueta XML, Painel De-Para de Conformidade e exportação de laudos ERP.
 */
import React, { useMemo, useState } from 'react';
import type { ParametrizacaoItemInput } from '@/lib/extrator-nfe-types';
import type { ParametrosErpItem } from '@/lib/relatorio-erp';
import { useNivelOperacional } from '@/lib/hooks/useNivelOperacional';
import { useEmpresaAtiva } from '@/lib/hooks/useEmpresaAtiva';
import { useCatalogoSaneamento } from '@/lib/hooks/useCatalogoSaneamento';
import { ProgressiveSection, LegalCitationBlock, StickyActionBar } from '@/components/ui';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import {
  fromParametrizacaoErp,
  type RelatorioDeParaConsolidado,
} from '@/lib/fiscal/de-para';
import { reconciliarRelatorioComAcertos } from '@/lib/fiscal/de-para/adaptadores';
import PainelDeParaFiscal, {
  type ErroExportacaoDePara,
  type FormatoExportacaoDePara,
} from './relatorios/PainelDeParaFiscal';
import type { ContextoDecisaoV4Parametrizacao } from './auditoria/PainelEnquadramentoV4Card';
import {
  CITACOES_NORMATIVAS_PARAMETRIZAR, DEFAULT_NORMAS_VIGENTES_SANEAMENTO, baixarBlobArquivo,
  enriquecerItensDeParaParametrizacao, exportarLoteParametrizadoCsv, exportarLoteParametrizadoJson,
  extrairPayloadErp, limparDigitosNcm, montarPayloadExportacaoDePara, obterRotuloRegimeResumo, resolverRastreabilidadeSnapshot,
} from './parametrizar/parametrizar-helpers';
import { useParametrizarEstado } from './parametrizar/useParametrizarEstado';
import ParametrizarLoteCard from './parametrizar/ParametrizarLoteCard';
import ParametrizarCenarioFormCard from './parametrizar/ParametrizarCenarioFormCard';
import ParametrizarItemSugestoesCard from './parametrizar/ParametrizarItemSugestoesCard';
import ParametrizarResultadoErpCard from './parametrizar/ParametrizarResultadoErpCard';
import ParametrizarModalRelatorio from './parametrizar/ParametrizarModalRelatorio';

export { normalizarDescricaoCpc16, gerarChaveCanonicaCustoCpc16, resolverVinculoItemLoteAtivo, aplicarParametrizacaoDeParaNoItem } from './parametrizar/parametrizar-helpers';
export interface ParametrizarProps {
  itensImportados?: ParametrizacaoItemInput[];
  itensAuditados?: ItemFiscalAuditado[];
  decisaoV4Inicial?: ContextoDecisaoV4Parametrizacao | null;
}
export default function Parametrizar({ itensImportados, itensAuditados, decisaoV4Inicial }: ParametrizarProps = {}) {
  const { nivel } = useNivelOperacional();
  const { empresaAtiva, perfilAtivo } = useEmpresaAtiva();
  const { acertosPorChave, salvandoChave, salvarAcerto, reverterAcerto } = useCatalogoSaneamento(empresaAtiva?.id);
  const [exportandoDeParaFormato, setExportandoDeParaFormato] = useState<FormatoExportacaoDePara | null>(null);
  const [erroExportacaoDePara, setErroExportacaoDePara] = useState<ErroExportacaoDePara | null>(null);
  const st = useParametrizarEstado({ itensImportados, itensAuditados, decisaoV4Inicial, empresaAtiva, perfilAtivo, acertosPorChave, salvarAcerto, reverterAcerto });

  const relatorioDeParaErp = useMemo<RelatorioDeParaConsolidado | null>(() => {
    if (!st.ds || !st.p) return null;
    const usaLoteOriginal = st.loteItens && st.loteItens.length > 0;
    const itensFonte: (ParametrizacaoItemInput | ParametrosErpItem)[] = usaLoteOriginal
      ? st.loteItens.map((it, idx) => {
          const aud = it.itemAuditado || st.loteAuditados[idx];
          const ncmOrig = limparDigitosNcm(
            aud?.ncmEscrituradoEntrada || st.ncmOriginalPorIdx[idx] || it.ncm
          );
          return {
            ...it,
            ncm: ncmOrig || it.ncm,
            ...(aud && !it.itemAuditado ? { itemAuditado: aud } : {}),
          };
        })
      : extrairPayloadErp(
          st.ctx,
          st.ncmBaseChaveAtiva && st.ncmBaseChaveAtiva.length === 8
            ? st.ds.byD8.get(st.ncmBaseChaveAtiva) || st.rec
            : st.rec,
          st.p,
          st.texto,
          empresaAtiva?.razaoSocial
        ).itens;
    if (!itensFonte || itensFonte.length === 0) return null;

    const ufDestinoEfetiva = st.ctx.operacao === 'interna' ? st.ctx.ufEmi : st.ctx.ufDest;
    const anoRef = st.ctx.anoReforma || 2027;
    const trace = resolverRastreabilidadeSnapshot({
      mode: 'deterministico-local',
      snapshotSha256: st.ds.meta?.versao || st.erp?.sha256 || 'N/A',
      normasVigentes: [
        ...DEFAULT_NORMAS_VIGENTES_SANEAMENTO,
        ...(st.ds.meta?.ncm_ato &&
        !DEFAULT_NORMAS_VIGENTES_SANEAMENTO.some((n) => n.includes(st.ds!.meta.ncm_ato))
          ? [st.ds.meta.ncm_ato]
          : []),
      ],
    });

    const baseRel = fromParametrizacaoErp(itensFonte, {
      empresaRazaoSocial: empresaAtiva?.razaoSocial,
      empresaCnpj: empresaAtiva?.cnpj || st.ctx.cnpj,
      regimeTributario: st.ctx.regime,
      ufOrigem: st.ctx.ufEmi,
      ufDestino: ufDestinoEfetiva,
      anoCalendario: anoRef,
      dataFatoGerador: `${anoRef}-06-01`,
      finalidadeOperacao: st.ctx.finalidade,
      indFinal: st.ctx.indFinal,
      destinatarioContribuinte: !(st.ctx.indFinal === 1 && !st.ctx.ieDest),
      ...(st.ctx.st ? { stForcado: true } : {}),
      reforma: st.reforma,
      ds: st.ds,
      decisoesPersistidas: st.acertosEfetivosPorChave,
      cnaePrincipal: st.empresaCnaeInfo.cnaePrincipal,
      cnaesSecundarios: st.empresaCnaeInfo.cnaesSecundarios,
      atividade: st.empresaCnaeInfo.atividade,
      modalidadeSimples:
        st.ctx.regime === 'simples' && st.ctx.regApIBSCBSSN === '1' ? 'hibrido' : undefined,
      rastreabilidadeSnapshot: trace,
    });

    const itensEnriquecidos = enriquecerItensDeParaParametrizacao({
      baseRel,
      usaLoteOriginal,
      loteItens: st.loteItens,
      loteAuditados: st.loteAuditados,
      ncmOriginalPorIdx: st.ncmOriginalPorIdx,
      ncmBaseChaveAtiva: st.ncmBaseChaveAtiva,
      empresaCnaeInfo: st.empresaCnaeInfo,
      ctx: st.ctx,
      ufDestinoEfetiva,
      anoRef,
      reforma: st.reforma,
      ds: st.ds,
    });

    return reconciliarRelatorioComAcertos(
      { ...baseRel, itens: itensEnriquecidos },
      st.acertosEfetivosPorChave
    );
  }, [
    st.ds,
    st.p,
    st.erp,
    st.reforma,
    st.loteItens,
    st.loteAuditados,
    st.ncmOriginalPorIdx,
    st.ncmBaseChaveAtiva,
    st.ctx,
    st.rec,
    st.texto,
    empresaAtiva,
    st.empresaCnaeInfo,
    st.acertosEfetivosPorChave,
  ]);

  if (!st.ds || !st.p) {
    return (
      <div className="card">
        <span className="spin" /> carregando dataset…
      </div>
    );
  }

  const handleExportarDeParaErp = async (
    formato: FormatoExportacaoDePara,
    permitirSimulacaoHardcoded = false
  ) => {
    if (!relatorioDeParaErp || !st.p) return;
    setExportandoDeParaFormato(formato);
    setErroExportacaoDePara(null);

    const nomePadraoPorFormato: Record<FormatoExportacaoDePara, string> = { 'de-para-html': 'relatorio_de_para_erp.html', 'de-para-txt': 'relatorio_de_para_erp.txt', 'de-para-csv': 'relatorio_de_para_erp.csv', 'carga-erp-csv': 'carga_erp_saida.csv' };

    try {
      const payloadBase = montarPayloadExportacaoDePara({
        ctx: st.ctx, rec: st.rec, p: st.p, texto: st.texto, empresaRazaoSocial: empresaAtiva?.razaoSocial,
        relatorioDeParaErp, acertoItemAtivo: st.acertoItemAtivo, acertosEfetivosPorChave: st.acertosEfetivosPorChave, loteItensEfetivos: st.loteItensEfetivos,
      });

      const res = await fetch(`/api/parametrizacao-relatorio?format=${encodeURIComponent(formato)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: payloadBase, mode: 'detalhado', format: formato, trilha: 'SAIDA_ERP',
          relatorioDePara: relatorioDeParaErp, asAttachment: true, permitirSimulacaoHardcoded: Boolean(permitirSimulacaoHardcoded),
        }),
      });

      if (res.status === 503) {
        const errData = await res.json().catch(() => null);
        if (errData?.codigo === 'RTC_HARDCODED_BLOQUEADO') {
          setErroExportacaoDePara({
            codigo: 'RTC_HARDCODED_BLOQUEADO',
            mensagem:
              errData.error ||
              'Snapshot oficial RFB/Reforma indisponível (modo hardcoded). Execute npm run rfb:refresh antes de gerar laudos oficiais.',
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

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setErroExportacaoDePara({
          codigo: errData?.codigo,
          mensagem:
            errData?.error || `Erro HTTP ${res.status} ao exportar De-Para (${formato}).`,
        });
        return;
      }

      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const matchNome = cd.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
      const nomeArquivo = matchNome?.[1]?.trim() || nomePadraoPorFormato[formato];
      baixarBlobArquivo(blob, nomeArquivo);
    } catch (err: any) {
      setErroExportacaoDePara({
        mensagem: err?.message || 'Falha ao exportar relatório De-Para da Parametrização ERP.',
      });
    } finally {
      setExportandoDeParaFormato(null);
    }
  };

  return (
    <>
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Parametrização de ERP</h2>
            <span className="st-badge-norma">DF-e</span>
            <span className="st-badge-norma">NT 2026.008</span>
            <span className="st-badge-norma">SPED</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Configuração de emitente, cenário fiscal, maqueta XML e tabela de códigos para emissores ERP.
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
          ⚠️ Nenhuma empresa ativa selecionada: parametrização ERP usando cenário manual/fallback (selecione uma empresa na aba Empresas para propagar CNPJ, CNAE e regime vigentes).
        </div>
      )}

      {st.usandoItemExemplo && (
        <div
          role="status"
          aria-live="polite"
          data-testid="aviso-item-exemplo-parametrizar"
          style={{
            background: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-medium)',
            color: 'var(--ink-2)',
            borderRadius: 6,
            padding: '8px 14px',
            marginBottom: 14,
            fontSize: 12.5,
          }}
        >
          Item de exemplo para simulação — carregue uma NF-e ou digite seu produto
        </div>
      )}

      <ParametrizarCenarioFormCard
        ctx={st.ctx}
        cenarioPanelId={st.cenarioPanelId}
        cenarioAberto={st.cenarioAberto}
        onToggleCenarioAberto={() => st.setCenarioAberto((prev) => !prev)}
        onSetField={st.setField}
        onAtualizarOperacaoOuUf={st.atualizarCampoOperacaoOuUf}
        onAplicarCenario={st.aplicarCenarioSimulacaoParametrizar}
        feedbackCenario={st.feedbackCenario}
        decisaoV4={st.decisaoV4}
        bloqueadoDefinitivoV4={st.bloqueadoDefinitivoV4}
        marcadoDefinitivoErpV4={st.marcadoDefinitivoErpV4}
        onChangeMarcadoDefinitivoErpV4={st.setMarcadoDefinitivoErpV4}
        loteNode={
          <ParametrizarLoteCard
            loteItensEfetivos={st.loteItensEfetivos}
            resultadoDiagnosticoLote={st.resultadoDiagnosticoLote}
            itemLoteAtivo={st.itemLoteAtivo}
            isSimplesTradicional={st.ctx.regime === 'simples' && st.ctx.regApIBSCBSSN !== '1'}
            onExportarCsv={() => exportarLoteParametrizadoCsv(st.loteItensEfetivos, st.resultadoDiagnosticoLote)}
            onExportarJson={() => exportarLoteParametrizadoJson(st.loteItensEfetivos, st.resultadoDiagnosticoLote)}
            onLimparLote={() => { st.limparLote(); setErroExportacaoDePara(null); }}
            onCarregarItem={st.carregarItemDoLote}
          />
        }
      />

      <ParametrizarItemSugestoesCard
        rawCenarioId={st.rawCenarioId}
        texto={st.texto}
        onChangeTexto={(val) => {
          st.setTexto(val);
          if (st.itemLoteAtivo !== null) st.setItemLoteAtivo(null);
        }}
        ncmManual={st.ncmManual}
        onChangeNcmManual={(val) => {
          st.setNcmManual(val);
          st.setNcmOriginalManual(limparDigitosNcm(val));
          if (st.itemLoteAtivo !== null) st.setItemLoteAtivo(null);
        }}
        onClearNcmManual={() => {
          st.setNcmManual('');
          st.setNcmOriginalManual('');
        }}
        ctx={st.ctx}
        onSetField={st.setField}
        rec={st.rec}
        cls={st.cls}
        audItemSelecionado={st.audItemSelecionado}
        acertoItemAtivo={st.acertoItemAtivo}
        codigoProdutoAtivo={st.codigoProdutoAtivo}
        feedbackAplicacaoDePara={st.feedbackAplicacaoDePara}
        sugestoesItemAtivo={st.sugestoesItemAtivo}
        opcoesIbsCbsItem={st.opcoesIbsCbsItem}
        onChangeOpcaoIbsCbs={(chaveSel, val) =>
          st.setOpcoesIbsCbsItem((prev) => ({ ...prev, [chaveSel]: val }))
        }
        salvandoChave={salvandoChave}
        onReverterEscolha={() => void st.handleReverterEscolhaItem()}
        onAplicarEPersistirEscolha={(cand, op) => void st.handleAplicarEPersistirEscolha(cand, op)}
      />

      <ParametrizarResultadoErpCard
        p={st.p}
        erp={st.erp}
        ctx={st.ctx}
        reforma={st.reforma}
        onAbrirModalRelatorio={(modo) => st.setModalRelatorio({ aberto: true, modo })}
      />

      {relatorioDeParaErp && relatorioDeParaErp.itens.length > 0 && (
        <PainelDeParaFiscal
          relatorio={relatorioDeParaErp}
          titulo="Painel De-Para de Conformidade — Parametrização ERP (Saída)"
          onExportar={handleExportarDeParaErp}
          exportandoFormato={exportandoDeParaFormato}
          erroExportacao={erroExportacaoDePara}
          onAcaoItem={st.handleAplicarParametrizacaoDePara}
          labelAcaoItem="Aplicar Parametrização Corrigida"
          acertosPersistidos={st.acertosEfetivosPorChave}
          salvandoItemChave={salvandoChave}
          onEscolherSugestao={st.handleEscolherSugestaoPainelDePara}
          onConfirmarCamposGranulares={st.handleConfirmarCamposGranularesPainelDePara}
          onReverterAcerto={st.handleReverterSugestaoPainelDePara}
        />
      )}

      <ParametrizarModalRelatorio
        aberto={st.modalRelatorio.aberto}
        modo={st.modalRelatorio.modo}
        onFechar={() => st.setModalRelatorio({ aberto: false, modo: 'resumido' })}
        ctx={st.ctx}
        rec={st.rec}
        p={st.p}
        ds={st.ds}
        erp={st.erp}
        texto={st.texto}
        ncmManual={st.ncmManual}
        empresaRazaoSocial={empresaAtiva?.razaoSocial}
        loteItensEfetivos={st.loteItensEfetivos}
        loteAuditados={st.loteAuditados}
        itemLoteAtivo={st.itemLoteAtivo}
        acertoItemAtivo={st.acertoItemAtivo}
        acertosEfetivosPorChave={st.acertosEfetivosPorChave}
      />

      <div style={{ marginTop: 14 }}>
        <ProgressiveSection
          id="sec-parametrizar-normas"
          title="Fundamentação Normativa DF-e"
          subtitle="Base legal para leiaute XML, cClassTrib e regras de parametrização"
          minLevel="senior"
          currentLevel={nivel}
          defaultExpanded={false}
          onDemandTriggerLabel="Exibir Fundamentação Normativa DF-e"
          badge={<span className="badge amber" style={{ fontSize: '10px' }}>Nível Sênior</span>}
        >
          <LegalCitationBlock
            title="Normas de Parametrização ERP"
            citations={CITACOES_NORMATIVAS_PARAMETRIZAR}
            currentLevel={nivel}
            defaultCollapsed={false}
          />
        </ProgressiveSection>
      </div>
      <StickyActionBar
        screenState={st.loteItensEfetivos.length > 0 ? 'audited' : 'default'}
        summary={{
          itemCount: st.loteItensEfetivos.length || 1,
          customMessage: st.loteItensEfetivos.length > 0 ? `${st.loteItensEfetivos.length} item(ns) no lote · ${st.resultadoDiagnosticoLote?.totalBloqueantes ?? 0} bloqueante(s)` : '1 item em simulação ERP',
        }}
        primaryAction={{
          label: 'Exportar Carga ERP',
          onClick: () => {
            if (st.loteItensEfetivos.length > 0) exportarLoteParametrizadoCsv(st.loteItensEfetivos, st.resultadoDiagnosticoLote);
            else if (relatorioDeParaErp) void handleExportarDeParaErp('carga-erp-csv');
            else st.setModalRelatorio({ aberto: true, modo: 'resumido' });
          },
          disabled: Boolean(exportandoDeParaFormato),
          title: 'Exportar planilha de carga ERP (CSV)',
        }}
        secondaryActions={[{ id: 'rel-erp', label: 'Relatório ERP', onClick: () => st.setModalRelatorio({ aberto: true, modo: 'detalhado' }), title: 'Abrir laudo detalhado de parametrização ERP' }]}
        contextBadge={<span className="badge blue tabular-nums" style={{ fontSize: '11px', fontWeight: 600 }}>{obterRotuloRegimeResumo(st.ctx.regime, st.ctx.regApIBSCBSSN)} · {st.ctx.anoReforma}</span>}
      />
    </>
  );
}
