'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import { ProgressiveSection } from '@/components/ui';
import type { NivelOperacional } from '@/lib/hooks/useNivelOperacional';
import type { CampoDestinoEstoqueErp } from '@/lib/fiscal/mapeador-colunas-erp';
import type { ProcessoReferenciadoInput } from '@/lib/types/credito-estoque';
import {
  CAMPOS_DESTINO_ESTOQUE_OPTIONS,
  formatarCnpjEstoqueDisplay,
  formatarDataBr,
} from './estoque-cbs-formatters';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

export interface EstoqueConfiguracaoPanelProps {
  estado: CreditEstoqueEstadoHook;
  nivelOperacional: NivelOperacional;
  onIrParaEtapa?: (etapa: 'saneamento' | 'apuracao') => void;
}

const MAX_ARQUIVO_BYTES = 15 * 1024 * 1024;

export default function EstoqueConfiguracaoPanel({
  estado,
  nivelOperacional,
  onIrParaEtapa,
}: EstoqueConfiguracaoPanelProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO
  const uid = useId();
  const [paCompetencia, setPaCompetencia] = useState<string>('032027');
  const [dataBaseInventario, setDataBaseInventario] = useState<'2027-02-28' | '2026-12-31'>('2027-02-28');
  const [tipoEscrit, setTipoEscrit] = useState<'0' | '1'>('0');
  const [numRecAnterior, setNumRecAnterior] = useState<string>('');
  const [regimeCbs2027, setRegimeCbs2027] = useState<string>('REGULAR');
  const [codIncTrib2026, setCodIncTrib2026] = useState<1 | 2 | 3>(
    estado.diagnosticoRegimes.codIncTribSugerido
  );
  const [metodoCusteio, setMetodoCusteio] = useState<'PEPS' | 'CUSTO_MEDIO'>('PEPS');
  const [dtTransmissaoPrevista, setDtTransmissaoPrevista] = useState<string>('2027-04-15');
  const [possuiCustosIntegrados, setPossuiCustosIntegrados] = useState<boolean>(true);
  const [cnpjMatrizForm, setCnpjMatrizForm] = useState<string>(estado.empresaAtiva?.cnpj ?? '');

  const [arquivoPlanilha, setArquivoPlanilha] = useState<File | null>(null);
  const [erroArquivoLocal, setErroArquivoLocal] = useState<string | null>(null);
  const [mapeamentoEditado, setMapeamentoEditado] = useState<
    Record<string, CampoDestinoEstoqueErp | ''>
  >({});
  const [nomeTemplateNovo, setNomeTemplateNovo] = useState<string>('Template ERP Padrão');
  const [erpOrigemNovo, setErpOrigemNovo] = useState<string>('');

  const [arquivosXml, setArquivosXml] = useState<File[]>([]);
  const [reconstruirParcelasPorXml, setReconstruirParcelasPorXml] = useState<boolean>(false);

  const [processosF159, setProcessosF159] = useState<ProcessoReferenciadoInput[]>([]);
  const [procNum, setProcNum] = useState<string>('');
  const [procInd, setProcInd] = useState<'1' | '3' | '9'>('1');
  const [procTransito, setProcTransito] = useState<boolean>(false);
  const [procDesc, setProcDesc] = useState<string>('');

  useEffect(() => {
    if (estado.empresaAtiva?.cnpj) {
      setCnpjMatrizForm(estado.empresaAtiva.cnpj);
    }
    setCodIncTrib2026(estado.diagnosticoRegimes.codIncTribSugerido);
    if (estado.diagnosticoRegimes.r27 === 'SIMPLES_NACIONAL' && estado.diagnosticoRegimes.hibrido27) {
      setRegimeCbs2027('SIMPLES_HIBRIDO_REGULAR');
    } else if (estado.diagnosticoRegimes.r27 === 'SIMPLES_NACIONAL' || estado.diagnosticoRegimes.r27 === 'MEI') {
      setRegimeCbs2027('SIMPLES_DAS');
    } else {
      setRegimeCbs2027('REGULAR');
    }
  }, [
    estado.empresaAtiva?.cnpj,
    estado.diagnosticoRegimes.codIncTribSugerido,
    estado.diagnosticoRegimes.hibrido27,
    estado.diagnosticoRegimes.r27,
  ]);

  useEffect(() => {
    if (!estado.deteccaoMapeamento) return;
    const base: Record<string, CampoDestinoEstoqueErp | ''> = {};
    const salvoMap = estado.deteccaoMapeamento.templateSalvo?.mapeamento_json ?? {};
    for (const sug of estado.deteccaoMapeamento.sugestoes) {
      const alvo = salvoMap[sug.colunaOriginal] || sug.campoSugerido || '';
      base[sug.colunaOriginal] = alvo as CampoDestinoEstoqueErp | '';
    }
    setMapeamentoEditado(base);
    if (estado.deteccaoMapeamento.presetDetectado) {
      setErpOrigemNovo(estado.deteccaoMapeamento.presetDetectado);
    }
  }, [estado.deteccaoMapeamento]);

  const handleCriarLote = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!estado.empresaAtiva?.id) return;
      await estado.criarLote({
        empresa_id: estado.empresaAtiva.id,
        cnpj_matriz: cnpjMatrizForm || estado.empresaAtiva.cnpj,
        pa_competencia: paCompetencia,
        tipo_escrit: tipoEscrit,
        num_rec_anterior: tipoEscrit === '1' ? numRecAnterior.trim() || null : null,
        regime_cbs_2027: regimeCbs2027,
        regime_irpj_2026: estado.diagnosticoRegimes.r26 || 'LUCRO_REAL',
        cod_inc_trib_2026: codIncTrib2026,
        metodo_custeio: metodoCusteio,
        possui_custos_integrados: possuiCustosIntegrados,
        dt_inventario: dataBaseInventario,
        dt_transmissao_prevista: dtTransmissaoPrevista || null,
      });
    },
    [
      cnpjMatrizForm,
      codIncTrib2026,
      dataBaseInventario,
      dtTransmissaoPrevista,
      estado,
      metodoCusteio,
      numRecAnterior,
      paCompetencia,
      possuiCustosIntegrados,
      regimeCbs2027,
      tipoEscrit,
    ]
  );

  const handlePlanilhaChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      setErroArquivoLocal(null);
      setMapeamentoEditado({});
      estado.limparDeteccaoMapeamento();
      const file = e.target.files?.[0] ?? null;
      if (!file) {
        setArquivoPlanilha(null);
        return;
      }
      if (file.size > MAX_ARQUIVO_BYTES) {
        setErroArquivoLocal(
          `Arquivo "${file.name}" excede o limite de 15 MB (${(file.size / 1048576).toFixed(1)} MB).`
        );
        setArquivoPlanilha(null);
        return;
      }
      setArquivoPlanilha(file);

      const nomeLower = file.name.toLowerCase();
      const ehCsvOuXlsx =
        nomeLower.endsWith('.csv') ||
        nomeLower.endsWith('.xlsx') ||
        file.type.includes('csv') ||
        file.type.includes('spreadsheetml') ||
        file.type.includes('text');

      if (ehCsvOuXlsx) {
        await estado.detectarMapeamentoArquivo(file);
      }
    },
    [estado]
  );

  const handleXmlsChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setErroArquivoLocal(null);
    const lista = Array.from(e.target.files ?? []);
    const grande = lista.find((f) => f.size > MAX_ARQUIVO_BYTES);
    if (grande) {
      setErroArquivoLocal(`XML "${grande.name}" excede 15 MB.`);
      return;
    }
    setArquivosXml(lista);
  }, []);

  const handleAdicionarProcesso = useCallback(() => {
    const limpo = procNum.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!limpo) return;
    setProcessosF159((prev) => [
      ...prev,
      {
        num_proc: limpo.slice(0, 20),
        ind_proc: procInd,
        transito_em_julgado: procInd === '1' ? procTransito : false,
        desc_dec_jud: procDesc.trim() || null,
      },
    ]);
    setProcNum('');
    setProcDesc('');
  }, [procDesc, procInd, procNum, procTransito]);

  const handleSalvarTemplate = useCallback(async () => {
    if (!estado.deteccaoMapeamento?.headersSha256) return;
    const limpo: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(mapeamentoEditado)) {
      limpo[k] = v || null;
    }
    await estado.salvarTemplateErp({
      nome_template: nomeTemplateNovo.trim() || 'Template ERP Customizado',
      erp_origem: erpOrigemNovo.trim() || null,
      headers_sha256: estado.deteccaoMapeamento.headersSha256,
      mapeamento_json: limpo,
    });
  }, [erpOrigemNovo, estado, mapeamentoEditado, nomeTemplateNovo]);

  const handleIngerirLote = useCallback(async () => {
    if (!estado.loteAtivoId) {
      setErroArquivoLocal('Crie ou selecione um lote antes de executar a ingestão.');
      return;
    }
    if (!arquivoPlanilha) {
      setErroArquivoLocal('Selecione uma planilha (.csv ou .xlsx) até 15 MB para ingerir.');
      return;
    }

    const formData = new FormData();
    formData.append('planilha', arquivoPlanilha);
    formData.append('reconstruirParcelasPorXml', String(reconstruirParcelasPorXml));
    formData.append('apurarAposIngerir', 'true');

    if (Object.keys(mapeamentoEditado).length > 0) {
      const mapLimpo: Record<string, string | null> = {};
      for (const [col, campo] of Object.entries(mapeamentoEditado)) {
        mapLimpo[col] = campo || null;
      }
      formData.append('mapeamentoJson', JSON.stringify(mapLimpo));
    }

    for (const xmlFile of arquivosXml) {
      formData.append('xmls', xmlFile);
    }
    if (processosF159.length > 0) {
      formData.append('processosJson', JSON.stringify(processosF159));
    }

    const res = await estado.ingerirDadosLote(formData, estado.loteAtivoId);
    const cargaResp = res?.carga as Record<string, unknown> | undefined;
    const itensSalvos = Number(cargaResp?.itensSalvos ?? 0);
    if (res && itensSalvos > 0 && onIrParaEtapa) {
      onIrParaEtapa('saneamento');
    }
  }, [
    arquivoPlanilha,
    arquivosXml,
    estado,
    mapeamentoEditado,
    onIrParaEtapa,
    processosF159,
    reconstruirParcelasPorXml,
  ]);

  const busy = Boolean(estado.acaoEmAndamento);
  const loteAtual = estado.loteCompleto?.lote;

  return (
    <div
      data-testid="painel-estoque-configuracao"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
    >
      {/* Seleção & Criação de Lote (Data-base 2026-12-31) */}
      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '12px',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
              1A. Lotes de Estoque de Abertura (Data-base {formatarDataBr(dataBaseInventario)})
            </h3>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              Pós-STF (ADIs 8.053/8.071 e P&amp;R RFB Q1): padrão em 28/02/2027 (CBS em 01/03/2027, F150 até 31/08/2027); opção comparativa em 31/12/2026 (IRPJ/ECF/Bloco H). Método UEPS legalmente vedado.
            </p>
          </div>
          {loteAtual && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="badge blue">Status: {loteAtual.status_lote}</span>
              <button
                type="button"
                data-testid="btn-excluir-lote-estoque"
                className="st-btn-secondary st-touch-target"
                disabled={
                  busy ||
                  loteAtual.status_lote === 'APROVADO' ||
                  loteAtual.status_lote === 'TRANSMITIDO'
                }
                title={
                  loteAtual.status_lote === 'APROVADO' || loteAtual.status_lote === 'TRANSMITIDO'
                    ? 'Lotes aprovados ou transmitidos possuem guarda obrigatória de 5 anos (Dec. 12.955/2026 art. 610).'
                    : undefined
                }
                onClick={() => estado.excluirLoteRascunho(loteAtual.id)}
                style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
              >
                Excluir Lote
              </button>
            </div>
          )}
        </div>

        {estado.conflitoRegimeCumulativo.detectado && (
          <div
            role="alert"
            aria-live="assertive"
            data-testid="banner-conflito-regime-cumulativo"
            className="card"
            style={{
              marginBottom: '12px',
              borderLeft: '4px solid var(--warn)',
              backgroundColor: 'var(--accent-amber-subtle)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: '1 1 320px' }}>
              <strong style={{ color: 'var(--ink)', fontSize: '13px' }}>
                <span className="badge amber" style={{ marginRight: '6px' }}>Conflito</span>
                Alerta Preventivo — Conflito de Regime 2026 (GLOSA_INCOMPATIVEL_REGIME)
              </strong>
              <p className="small" style={{ margin: '4px 0 0', color: 'var(--ink)' }}>
                {estado.conflitoRegimeCumulativo.mensagem}
              </p>
            </div>
            <button
              type="button"
              data-testid="btn-corrigir-regime-cumulativo"
              className="st-btn-primary st-touch-target"
              disabled={
                busy ||
                !loteAtual ||
                loteAtual.status_lote === 'APROVADO' ||
                loteAtual.status_lote === 'TRANSMITIDO'
              }
              onClick={() => {
                void estado.atualizarCabecalhoLote({
                  cod_inc_trib_2026: 2,
                  justificativa:
                    'Ajuste de COD_INC_TRIB 2026 de 1 para 2 (Cumulativo/SN) por conflito preventivo detectado na ingestão.',
                  responsavel: 'Contador Responsável',
                  reapurarAposSalvar: true,
                });
              }}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              Corrigir para Cumulativo (COD_INC_TRIB = 2) e Reapurar
            </button>
          </div>
        )}

        {estado.lotes.length > 0 && (
          <div style={{ marginBottom: '14px' }}>
            <label htmlFor={`${uid}-lote-ativo`} className="f">
              Lote selecionado da empresa ativa
            </label>
            <select
              id={`${uid}-lote-ativo`}
              data-testid="select-lote-estoque-ativo"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%', maxWidth: '520px' }}
              value={estado.loteAtivoId ?? ''}
              onChange={(e) => estado.selecionarLote(e.target.value || null)}
            >
              {estado.lotes.map((l) => (
                <option key={l.id} value={l.id}>
                  PA {l.pa_competencia} · {formatarCnpjEstoqueDisplay(l.cnpj_matriz)} · {l.metodo_custeio} · {l.status_lote}
                </option>
              ))}
            </select>
          </div>
        )}

        <form onSubmit={handleCriarLote} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label htmlFor={`${uid}-cnpj`} className="f">CNPJ Matriz (14 chars)</label>
            <input
              id={`${uid}-cnpj`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={cnpjMatrizForm}
              onChange={(e) => setCnpjMatrizForm(e.target.value)}
              placeholder="00.000.000/0001-00"
              required
            />
          </div>

          <div>
            <label htmlFor={`${uid}-pa`} className="f">Competência PA (F150)</label>
            <select
              id={`${uid}-pa`}
              data-testid="select-pa-competencia"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={paCompetencia}
              onChange={(e) => setPaCompetencia(e.target.value)}
            >
              {dataBaseInventario === '2027-02-28' ? (
                <>
                  <option value="032027">03/2027</option>
                  <option value="042027">04/2027</option>
                  <option value="052027">05/2027</option>
                  <option value="062027">06/2027</option>
                  <option value="072027">07/2027</option>
                  <option value="082027">08/2027</option>
                </>
              ) : (
                <>
                  <option value="012027">01/2027</option>
                  <option value="022027">02/2027</option>
                  <option value="032027">03/2027</option>
                  <option value="042027">04/2027</option>
                  <option value="052027">05/2027</option>
                  <option value="062027">06/2027</option>
                </>
              )}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-tipo-esc`} className="f">Tipo Escrituração</label>
            <select
              id={`${uid}-tipo-esc`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={tipoEscrit}
              onChange={(e) => setTipoEscrit(e.target.value === '1' ? '1' : '0')}
            >
              <option value="0">0 — Original</option>
              <option value="1">1 — Retificadora</option>
            </select>
          </div>

          {tipoEscrit === '1' && (
            <div>
              <label htmlFor={`${uid}-rec-ant`} className="f">Recibo Anterior (41d)</label>
              <input
                id={`${uid}-rec-ant`}
                className="st-touch-target"
                style={{ minHeight: '44px', width: '100%' }}
                value={numRecAnterior}
                onChange={(e) => setNumRecAnterior(e.target.value)}
                required
              />
            </div>
          )}

          <div>
            <label htmlFor={`${uid}-regime-cbs`} className="f">Regime CBS 2027</label>
            <select
              id={`${uid}-regime-cbs`}
              data-testid="select-regime-cbs-2027"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={regimeCbs2027}
              onChange={(e) => setRegimeCbs2027(e.target.value)}
            >
              <option value="REGULAR">REGULAR (Lucro Real / Lucro Presumido)</option>
              <option value="SIMPLES_HIBRIDO_REGULAR">Simples Híbrido (IBS/CBS por fora) · ADI RFB 10/2026</option>
              <option value="SIMPLES_DAS">SIMPLES_DAS (Vedado art. 381)</option>
              <option value="IMUNE">IMUNE (Vedado art. 381)</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-cod-inc`} className="f">COD_INC_TRIB 2026</label>
            <select
              id={`${uid}-cod-inc`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={codIncTrib2026}
              onChange={(e) => setCodIncTrib2026(Number(e.target.value) as 1 | 2 | 3)}
            >
              <option value={1}>1 — Exclusivo Não-Cumulativo</option>
              <option value={2}>2 — Exclusivo Cumulativo / SN</option>
              <option value={3}>3 — Misto (Não-Cumulativo + Cumulativo)</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-custeio`} className="f">Método Custeio (UEPS vedado)</label>
            <select
              id={`${uid}-custeio`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={metodoCusteio}
              onChange={(e) => setMetodoCusteio(e.target.value === 'CUSTO_MEDIO' ? 'CUSTO_MEDIO' : 'PEPS')}
            >
              <option value="PEPS">PEPS (Primeiro que Entra, Primeiro que Sai)</option>
              <option value="CUSTO_MEDIO">CUSTO_MEDIO (Média Ponderada Móvel)</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-dt-inv`} className="f">Data-base do Inventário</label>
            <select
              id={`${uid}-dt-inv`}
              data-testid="select-data-base-inventario"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={dataBaseInventario}
              onChange={(e) => {
                const nova = e.target.value === '2026-12-31' ? '2026-12-31' : '2027-02-28';
                setDataBaseInventario(nova);
                setPaCompetencia(nova === '2027-02-28' ? '032027' : '022027');
              }}
            >
              <option value="2027-02-28">28/02/2027 (Padrão Pós-STF · CBS 01/03/2027)</option>
              <option value="2026-12-31">31/12/2026 (Opcional · Encerramento IRPJ/ECF)</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-dt-prev`} className="f">Previsão Transmissão F150</label>
            <input
              id={`${uid}-dt-prev`}
              type="date"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={dtTransmissaoPrevista}
              onChange={(e) => setDtTransmissaoPrevista(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
            <input
              id={`${uid}-custos-int`}
              type="checkbox"
              checked={possuiCustosIntegrados}
              onChange={(e) => setPossuiCustosIntegrados(e.target.checked)}
              style={{ width: '18px', height: '18px', flexShrink: 0 }}
            />
            <label htmlFor={`${uid}-custos-int`} className="small" style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
              Contabilidade de custos integrada (03/04)
            </label>
          </div>

          <div>
            <button
              type="submit"
              data-testid="btn-criar-lote-estoque"
              className="st-btn-primary st-touch-target"
              disabled={busy || !estado.empresaAtiva?.id}
              style={{ minHeight: '44px', width: '100%', fontSize: '12.5px' }}
            >
              {estado.acaoEmAndamento === 'CRIAR_LOTE'
                ? 'Criando...'
                : `+ Novo Lote ${formatarDataBr(dataBaseInventario)}`}
            </button>
          </div>
        </form>

        {dataBaseInventario === '2026-12-31' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="aviso-data-base-opcional-2026"
            className="card"
            style={{
              marginTop: '12px',
              borderLeft: '4px solid var(--warn)',
              backgroundColor: 'var(--accent-amber-subtle)',
              padding: '10px 12px',
            }}
          >
            <strong style={{ color: 'var(--ink)', fontSize: '12.5px' }}>
              Comparativo — Data-base opcional 31/12/2026 (IRPJ/ECF/Bloco H):
            </strong>{' '}
            <span className="small" style={{ color: 'var(--ink)' }}>
              Pós-ADIs STF 8.053/8.071 e P&amp;R RFB Q1 (30/12/2026), a vigência plena da CBS inicia em 01/03/2027, tornando <strong>28/02/2027</strong> a data-base padrão com janela F150 até <strong>31/08/2027</strong>. Use 31/12/2026 apenas para conciliação comparativa com o encerramento anual.
            </span>
          </div>
        )}

        {regimeCbs2027 === 'SIMPLES_DAS' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="aviso-simples-das-vedado"
            className="card"
            style={{
              marginTop: '12px',
              borderLeft: '4px solid var(--warn)',
              backgroundColor: 'var(--accent-amber-subtle)',
              padding: '10px 12px',
            }}
          >
            <strong style={{ color: 'var(--ink)', fontSize: '12.5px' }}>
              Restrição Legal (LC nº 214/2025, art. 381):
            </strong>{' '}
            <span className="small" style={{ color: 'var(--ink)' }}>
              No DAS não há direito ao crédito de estoque; exercendo a opção pelo Simples Híbrido (CBS Regular), o direito é assegurado pelo ADI RFB nº 10/2026.
            </span>
          </div>
        )}

        {(regimeCbs2027 === 'SIMPLES_HIBRIDO_REGULAR' ||
          loteAtual?.regime_cbs_2027 === 'SIMPLES_HIBRIDO_REGULAR' ||
          estado.alertaComplianceSimplesHibrido.ativo) && (
          <div
            role="status"
            aria-live="polite"
            data-testid="banner-compliance-simples-hibrido"
            className="card"
            style={{
              marginTop: '12px',
              borderLeft: '4px solid var(--accent-emerald)',
              backgroundColor: 'var(--accent-emerald-glow)',
              padding: '10px 12px',
            }}
          >
            <strong style={{ color: 'var(--ink)', fontSize: '13px', display: 'block', marginBottom: '4px' }}>
              Simples Híbrido (CBS Regular) — Requisitos Obrigatórios ADI RFB nº 10/2026 &amp; Resolução CGSN nº 200/2026
            </strong>
            <ul className="small" style={{ margin: 0, paddingLeft: '18px', color: 'var(--ink)', lineHeight: 1.5 }}>
              <li>Suspensão jan–fev/2027 pela Resolução CGSN nº 200/2026; início efetivo do regime regular da CBS em 01/03/2027 (data-base padrão 28/02/2027; opção comparativa 31/12/2026).</li>
              <li>Lastro documental completo por NF-es e DIs/DUIMPs idôneas de compra (vedações dos arts. 605–609 integralmente aplicadas; CST 04 elegível no rol art. 605, II).</li>
              <li>Guarda mínima obrigatória de 5 anos contados a partir do 1º período de utilização do crédito (Dec. nº 13.194/2026, art. 606 §§ 3º–4º).</li>
              <li>Monitoramento da pendência operacional <span className="mono">CBS_EST_PEND_05</span> sobre entrega do F150 (0110/DESC_EST) na EFD-Contribuições.</li>
            </ul>
          </div>
        )}
      </div>

      {/* Modelos Oficiais + Upload Planilha ERP + Mapeador Determinístico */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
              1B. Modelos Oficiais &amp; Ingestão de Planilha ERP (.csv / .xlsx até 15 MB)
            </h3>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              Mapeador 100% determinístico em 4 camadas (compatível automaticamente com planilhas v1.0 e v2.0, Domínio, TOTVS, Bling, Omie, Tiny, Bloco H, Fuzzy e Content Sniffing).
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {(['comercio', 'importacao', 'industria'] as const).map((tipo) => (
              <button
                key={tipo}
                type="button"
                data-testid={`btn-modelo-csv-${tipo}`}
                className="st-btn-secondary st-touch-target"
                disabled={busy}
                onClick={() => estado.baixarModeloCsv(tipo)}
                style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
              >
                Modelo {tipo === 'comercio' ? 'Comércio' : tipo === 'importacao' ? 'Importação' : 'Indústria BOM'}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: '1 1 280px' }}>
            <label htmlFor={`${uid}-upload-planilha`} className="f">
              Selecionar planilha de inventário em {formatarDataBr(dataBaseInventario)} (.csv ou .xlsx)
            </label>
            <input
              id={`${uid}-upload-planilha`}
              data-testid="input-upload-planilha-estoque"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handlePlanilhaChange}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%', padding: '8px' }}
            />
          </div>
          {arquivoPlanilha && (
            <span className="badge blue">
              {arquivoPlanilha.name} ({(arquivoPlanilha.size / 1024).toFixed(1)} KB)
            </span>
          )}
        </div>

        {erroArquivoLocal && (
          <div role="alert" aria-live="assertive" className="card" style={{ marginTop: '10px', padding: '8px 12px', borderLeft: '4px solid var(--bad)', color: 'var(--bad)' }}>
            {erroArquivoLocal}
          </div>
        )}

        {estado.diagnosticoIngestao &&
          (estado.diagnosticoIngestao.zeroItensValidos ||
            estado.diagnosticoIngestao.quarentena.length > 0) && (
            <div
              role={estado.diagnosticoIngestao.zeroItensValidos ? 'alert' : 'status'}
              aria-live={estado.diagnosticoIngestao.zeroItensValidos ? 'assertive' : 'polite'}
              data-testid="painel-quarentena-ingestao"
              className="card"
              style={{
                marginTop: '12px',
                borderLeft: `4px solid ${
                  estado.diagnosticoIngestao.zeroItensValidos ? 'var(--bad)' : 'var(--warn)'
                }`,
                padding: '12px',
                color: 'var(--ink)',
              }}
            >
              <strong style={{ display: 'block', fontSize: '13px', marginBottom: '4px', color: 'var(--ink)' }}>
                {estado.diagnosticoIngestao.zeroItensValidos
                  ? 'Ingestão bloqueada — nenhuma linha válida encontrada'
                  : 'Diagnóstico de Quarentena Parcial da Ingestão'}
              </strong>
              <p className="small" style={{ margin: '0 0 8px', color: 'var(--ink)' }}>
                {estado.diagnosticoIngestao.mensagem} Linhas lidas:{' '}
                <strong>{estado.diagnosticoIngestao.totalLinhasLidas}</strong> · Em quarentena:{' '}
                <strong>{estado.diagnosticoIngestao.quarentena.length}</strong>.
              </p>
              {estado.diagnosticoIngestao.quarentena.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                  <table
                    aria-label="Itens em quarentena na ingestão"
                    style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}
                  >
                    <thead>
                      <tr>
                        <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Linha</th>
                        <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>SKU</th>
                        <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Código</th>
                        <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Motivo Exato</th>
                      </tr>
                    </thead>
                    <tbody>
                      {estado.diagnosticoIngestao.quarentena.slice(0, 50).map((q, idx) => (
                        <tr
                          key={`${q.linhaPlanilha}-${q.id_item_sku}-${idx}`}
                          style={{ borderTop: '1px solid var(--border-subtle)' }}
                        >
                          <td className="tabular-nums" style={{ padding: '6px 8px' }}>{q.linhaPlanilha}</td>
                          <td className="mono" style={{ padding: '6px 8px' }}>{q.id_item_sku}</td>
                          <td className="mono" style={{ padding: '6px 8px' }}>{q.codigoMotivo}</td>
                          <td style={{ padding: '6px 8px', color: 'var(--ink)' }}>{q.mensagem}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {estado.diagnosticoIngestao.quarentena.length > 50 && (
                    <p className="small muted" style={{ margin: '6px 0 0' }}>
                      Exibindo as primeiras 50 de {estado.diagnosticoIngestao.quarentena.length} ocorrências.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

        {estado.deteccaoMapeamento && (
          <div style={{ marginTop: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <h4 style={{ margin: 0, fontSize: '13.5px', color: 'var(--ink)' }}>Grade de Mapeamento Determinístico</h4>
                {estado.deteccaoMapeamento.presetDetectado && (
                  <span className="badge blue">Preset: {estado.deteccaoMapeamento.presetDetectado}</span>
                )}
                {estado.deteccaoMapeamento.abaSelecionada && (
                  <span className="badge blue" data-testid="badge-aba-selecionada-xlsx">
                    Aba: {estado.deteccaoMapeamento.abaSelecionada}
                  </span>
                )}
                {typeof estado.deteccaoMapeamento.totalLinhasPreview === 'number' && (
                  <span className="badge blue">
                    Linhas: {estado.deteccaoMapeamento.totalLinhasPreview}
                  </span>
                )}
                {estado.deteccaoMapeamento.templateSalvo && (
                  <span className="badge ok">
                    Template PostgreSQL: {estado.deteccaoMapeamento.templateSalvo.nome_template}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <label htmlFor={`${uid}-tpl-nome`} className="sr-only">Nome do template ERP</label>
                <input
                  id={`${uid}-tpl-nome`}
                  style={{ minHeight: '44px', width: '200px' }}
                  value={nomeTemplateNovo}
                  onChange={(e) => setNomeTemplateNovo(e.target.value)}
                  placeholder="Nome do template ERP"
                />
                <button
                  type="button"
                  data-testid="btn-salvar-template-erp"
                  className="st-btn-secondary st-touch-target"
                  disabled={busy}
                  onClick={handleSalvarTemplate}
                  style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
                >
                  Salvar Template deste ERP
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table aria-label="Grade de mapeamento de colunas ERP" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr>
                    <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Coluna Original</th>
                    <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Confiança</th>
                    <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Campo Destino v2.0</th>
                  </tr>
                </thead>
                <tbody>
                  {estado.deteccaoMapeamento.sugestoes.map((sug, idx) => {
                    const confPct = Math.round(sug.confianca * 100);
                    const selId = `${uid}-map-col-${idx}`;
                    return (
                      <tr key={`${sug.colunaOriginal}-${idx}`}>
                        <td className="mono" style={{ padding: '6px 8px' }}>{sug.colunaOriginal}</td>
                        <td style={{ padding: '6px 8px' }}>
                          <span className={`badge ${confPct >= 80 ? 'ok' : 'amber'}`}>
                            {confPct}% ({sug.camadaDeteccao || sug.origemDeteccao || 'AUTO'})
                          </span>
                        </td>
                        <td style={{ padding: '6px 8px' }}>
                          <label htmlFor={selId} className="sr-only">
                            Campo destino para coluna {sug.colunaOriginal}
                          </label>
                          <select
                            id={selId}
                            style={{ minHeight: '44px', width: '100%' }}
                            value={mapeamentoEditado[sug.colunaOriginal] ?? ''}
                            onChange={(e) =>
                              setMapeamentoEditado((prev) => ({
                                ...prev,
                                [sug.colunaOriginal]: e.target.value as CampoDestinoEstoqueErp | '',
                              }))
                            }
                          >
                            <option value="">-- Ignorar coluna --</option>
                            {CAMPOS_DESTINO_ESTOQUE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Seções Recolhíveis: XMLs NF-e e Processos Referenciados F159 */}
      <ProgressiveSection
        id="estoque-sec-xmls"
        currentLevel={nivelOperacional}
        minLevel="gerencial"
        defaultExpanded={false}
        title="XMLs NF-e de Entrada (2024–2026) & Devoluções (Opcional)"
        subtitle="Desligado por padrão para reconstrução FIFO; anexe para lastro documental e captura automática de devoluções."
        badge={<span className="badge blue">{arquivosXml.length} XML(s)</span>}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <label htmlFor={`${uid}-upload-xmls`} className="f">
              Anexar arquivos XML NF-e (.xml até 15 MB cada)
            </label>
            <input
              id={`${uid}-upload-xmls`}
              type="file"
              accept=".xml,text/xml,application/xml"
              multiple
              onChange={handleXmlsChange}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%', padding: '8px' }}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
            <input
              id={`${uid}-reconstruir-xml`}
              type="checkbox"
              checked={reconstruirParcelasPorXml}
              onChange={(e) => setReconstruirParcelasPorXml(e.target.checked)}
              style={{ width: '18px', height: '18px', flexShrink: 0 }}
            />
            <label htmlFor={`${uid}-reconstruir-xml`} className="small" style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
              Reconstruir parcelas por XML (PEPS FIFO) — manter desmarcado se a planilha já informar a origem por linha
            </label>
          </div>
        </div>
      </ProgressiveSection>

      <ProgressiveSection
        id="estoque-sec-processos"
        currentLevel={nivelOperacional}
        minLevel="gerencial"
        defaultExpanded={false}
        title="Processos Referenciados (Registro F159 — Judicial / Administrativo)"
        subtitle="Processo judicial (IND_PROC=1) sem trânsito em julgado gera alerta e Crédito Contingente sem bloquear o cálculo."
        badge={<span className="badge blue">{processosF159.length} processo(s)</span>}
      >
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label htmlFor={`${uid}-proc-num`} className="f">Nº Processo (CNJ, até 20 chars)</label>
            <input
              id={`${uid}-proc-num`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={procNum}
              onChange={(e) => setProcNum(e.target.value)}
              placeholder="00012345620264047000"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-proc-ind`} className="f">Indicador IND_PROC</label>
            <select
              id={`${uid}-proc-ind`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={procInd}
              onChange={(e) => setProcInd(e.target.value as '1' | '3' | '9')}
            >
              <option value="1">1 — Judicial (RFB / PGFN)</option>
              <option value="3">3 — Administrativo (RFB)</option>
              <option value="9">9 — Outros</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-proc-desc`} className="f">Objeto / Descrição Resumida</label>
            <input
              id={`${uid}-proc-desc`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={procDesc}
              onChange={(e) => setProcDesc(e.target.value)}
              placeholder="Ex.: Mandado de Segurança"
            />
          </div>
          {procInd === '1' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
              <input
                id={`${uid}-proc-transito`}
                type="checkbox"
                checked={procTransito}
                onChange={(e) => setProcTransito(e.target.checked)}
                style={{ width: '18px', height: '18px', flexShrink: 0 }}
              />
              <label htmlFor={`${uid}-proc-transito`} className="small" style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
                Possui trânsito em julgado?
              </label>
            </div>
          )}
          <div>
            <button
              type="button"
              className="st-btn-secondary st-touch-target"
              onClick={handleAdicionarProcesso}
              style={{ minHeight: '44px', width: '100%' }}
            >
              + Adicionar Processo
            </button>
          </div>
        </div>

        {processosF159.length > 0 && (
          <ul style={{ margin: '10px 0 0', paddingLeft: '18px', fontSize: '12px' }}>
            {processosF159.map((pr, idx) => (
              <li key={`${pr.num_proc}-${idx}`} style={{ marginBottom: '4px' }}>
                <span className="mono">{pr.num_proc}</span> (IND_PROC={pr.ind_proc}){' '}
                {pr.ind_proc === '1' && !pr.transito_em_julgado ? (
                  <span className="badge amber">Sem trânsito em julgado — Crédito Contingente / F159 omitido</span>
                ) : (
                  <span className="badge ok">Apto ao F159</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </ProgressiveSection>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
        <button
          type="button"
          data-testid="btn-ingerir-lote-estoque"
          className="st-btn-primary st-touch-target"
          disabled={busy || !estado.loteAtivoId}
          onClick={handleIngerirLote}
          style={{ minHeight: '44px', padding: '10px 18px', fontSize: '13px' }}
        >
          {estado.acaoEmAndamento === 'INGERIR'
            ? 'Ingerindo inventário e XMLs...'
            : 'Ingerir Planilha, XMLs e Processos no Lote →'}
        </button>
      </div>
    </div>
  );
}
