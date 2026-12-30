'use client';

import React from 'react';
import type { ExtractedInvoiceData } from '@/lib/extrator-nfe-types';
import type { StatusExtincaoDebitoFornecedor } from '@/lib/fiscal/credito-tributario';
import type { ExtractedCteData } from '@/lib/fiscal/extrator-cte';
import type { NotaFiscalAuditadaSessao } from '@/lib/types/item-fiscal-auditado';
import type { ResultadoAuditoriaNfse } from '@/lib/extrator-nfse-types';
import type { Empresa } from '@/lib/fiscal/perfil-tributario';
import { formatarCnpj } from '@/lib/fiscal/perfil-tributario';
import { PainelNfseDanfse } from '../PainelNfseDanfse';

function formatarBrl(val?: number): string {
  if (val === undefined || val === null || isNaN(val)) return 'R$ 0,00';
  return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export interface AuditoriaUploadPanelProps {
  section: 'upload' | 'contexto_pr';
  empresaAtiva?: Empresa | null;
  perfilAtivo?: any;
  notaAuditadaSessao?: NotaFiscalAuditadaSessao | null;
  resultadoNfse?: ResultadoAuditoriaNfse | null;
  setResultadoNfse?: (v: ResultadoAuditoriaNfse | null) => void;
  extractedInvoice?: ExtractedInvoiceData | null;
  file?: File | null;
  setFile?: (f: File | null) => void;
  cteFobData?: ExtractedCteData | null;
  cteFobError?: string | null;
  cteFobNomeArquivo?: string;
  handleUploadCteFob?: (file: File | null) => void | Promise<void>;
  regime?: string;
  setRegime?: (v: string) => void;
  finalidade?: string;
  setFinalidade?: (v: string) => void;
  statusExtincaoRtc?: StatusExtincaoDebitoFornecedor;
  setStatusExtincaoRtc?: (v: StatusExtincaoDebitoFornecedor) => void;
  autoSync?: boolean;
  setAutoSync?: (v: boolean) => void;
  parametrosConfirmados?: boolean;
  onConfirmarParametros?: () => void;
  onTrocarEmpresa?: () => void;
  isExtracting?: boolean;
  isOrquestrando?: boolean;
  orquestracaoErro?: string | null;
  extractionError?: string | null;
  handleFileUpload?: (e: React.FormEvent) => void;
  handleExecutarOrquestracaoCompleta?: () => void;
  // Contexto PR
  crtDestinatario?: '1' | '2' | '3' | '4';
  setCrtDestinatario?: (v: '1' | '2' | '3' | '4') => void;
  destinacaoPadrao?: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado';
  setDestinacaoPadrao?: (v: 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado') => void;
  incluirIbsCbsBcIcms?: boolean;
  setIncluirIbsCbsBcIcms?: (v: boolean) => void;
  contribuinteInscritoPR?: boolean;
  setContribuinteInscritoPR?: (v: boolean) => void;
  aplicarDiferimentoParcialArt16?: boolean;
  setAplicarDiferimentoParcialArt16?: (v: boolean) => void;
  dataEntradaFisicaPR?: string;
  setDataEntradaFisicaPR?: (v: string) => void;
  exibirAvisoDataEntradaEstimada?: boolean;
  perfilOperacao?: 'B2B' | 'B2C';
  setPerfilOperacao?: (v: 'B2B' | 'B2C') => void;
}

const REGIME_OPCOES = [
  { value: 'Simples Nacional', title: 'Simples Nacional', sub: 'CRT 1 · Sem crédito' },
  { value: 'Simples Híbrido', title: 'Simples Híbrido', sub: 'CRT 1 · IBS/CBS por fora' },
  { value: 'Lucro Presumido', title: 'Lucro Presumido', sub: 'CRT 3 · Cumulativo' },
  { value: 'Lucro Real', title: 'Lucro Real', sub: 'CRT 3 · Não cumul.' },
] as const;

const FINALIDADE_OPCOES = [
  { value: 'Revenda/Comercialização', title: 'Revenda', sub: 'Comercialização' },
  { value: 'Industrialização', title: 'Insumo', sub: 'Industrialização' },
  { value: 'Uso/Consumo', title: 'Uso e Consumo', sub: 'DIFAL Base Dupla' },
  { value: 'Ativo Imobilizado', title: 'Ativo Imobilizado', sub: 'DIFAL / CIAP' },
] as const;

export default function AuditoriaUploadPanel(props: AuditoriaUploadPanelProps) {
  // Hooks estritamente no topo antes de qualquer retorno condicional (scripts/hookcheck.mjs)
  const regimeGroupRef = React.useRef<HTMLDivElement>(null);
  const finalidadeGroupRef = React.useRef<HTMLDivElement>(null);
  const [dragNfeAtivo, setDragNfeAtivo] = React.useState(false);
  const [dragCteAtivo, setDragCteAtivo] = React.useState(false);
  const [perfilLocal, setPerfilLocal] = React.useState<'B2B' | 'B2C'>('B2B');
  const [feedbackConfig, setFeedbackConfig] = React.useState<string>('');

  const registrarFeedback = React.useCallback((msg: string) => {
    setFeedbackConfig(msg);
  }, []);

  if (props.section === 'contexto_pr') {
    const {
      extractedInvoice,
      crtDestinatario = '3',
      setCrtDestinatario,
      destinacaoPadrao = 'comercializacao',
      setDestinacaoPadrao,
      incluirIbsCbsBcIcms = false,
      setIncluirIbsCbsBcIcms,
      contribuinteInscritoPR = true,
      setContribuinteInscritoPR,
      aplicarDiferimentoParcialArt16 = crtDestinatario === '2' || crtDestinatario === '3',
      setAplicarDiferimentoParcialArt16,
      dataEntradaFisicaPR = '',
      setDataEntradaFisicaPR,
      exibirAvisoDataEntradaEstimada = false,
      perfilOperacao,
      setPerfilOperacao,
    } = props;

    const perfilAtivo = perfilOperacao ?? perfilLocal;
    const alterarPerfil = (novo: 'B2B' | 'B2C') => {
      if (setPerfilOperacao) setPerfilOperacao(novo);
      else setPerfilLocal(novo);
      registrarFeedback(`Perfil da operação atualizado para ${novo}.`);
    };

    return (
      <div
        className="card"
        style={{
          marginTop: 12,
          marginBottom: 12,
          background: 'var(--bg-surface-subtle)',
          border: '1px solid var(--border-subtle)',
          padding: 12,
          borderRadius: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: '13px', color: 'var(--ink)' }}>
              Contexto da Entrada no Paraná (RICMS/PR · Dec. 7.871/2017)
            </strong>
          </div>
          <span className="badge blue mono" style={{ fontSize: '11px' }}>
            UF Origem: {extractedInvoice?.emitente?.uf || 'ND'} → Destino: {extractedInvoice?.destinatario?.uf || 'PR'}
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 10, alignItems: 'flex-end' }}>
          {props.setRegime && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '12px', color: 'var(--ink)' }}>
              <strong>Regime Tributário:</strong>
              <select
                value={props.regime === 'Regime Regular' ? 'Lucro Presumido' : (props.regime || 'Simples Nacional')}
                onChange={(e) => {
                  props.setRegime?.(e.target.value);
                  registrarFeedback(`Regime atualizado para ${e.target.value}.`);
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  fontSize: '12.5px',
                  background: 'var(--bg-surface-card)',
                  color: 'var(--ink)',
                  minHeight: '44px',
                }}
              >
                <option value="Simples Nacional">Simples Nacional (CRT 1 · DAS)</option>
                <option value="Simples Híbrido">Simples Híbrido (IBS/CBS por fora)</option>
                <option value="Lucro Presumido">Lucro Presumido (CRT 3 · Cumulativo)</option>
                <option value="Lucro Real">Lucro Real (CRT 3 · Não cumulativo)</option>
              </select>
            </label>
          )}

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '12px', color: 'var(--ink)' }}>
            <strong>Finalidade / Destinação:</strong>
            <select
              value={destinacaoPadrao}
              onChange={(e) => {
                const v = e.target.value as 'comercializacao' | 'industrializacao' | 'uso_consumo' | 'ativo_imobilizado';
                setDestinacaoPadrao?.(v);
                registrarFeedback(`Finalidade atualizada para ${v.replace('_', ' ')}.`);
              }}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                fontSize: '12.5px',
                background: 'var(--bg-surface-card)',
                color: 'var(--ink)',
                minHeight: '44px',
              }}
            >
              <option value="comercializacao">Revenda / Comercialização</option>
              <option value="industrializacao">Industrialização / Insumo</option>
              <option value="uso_consumo">Uso e Consumo</option>
              <option value="ativo_imobilizado">Ativo Imobilizado</option>
            </select>
          </label>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '12px', color: 'var(--ink)' }}>
            <label htmlFor="auditoria-data-entrada-fisica-pr">
              <strong>Data de Entrada Física no PR:</strong>
            </label>
            <input
              id="auditoria-data-entrada-fisica-pr"
              type="date"
              value={dataEntradaFisicaPR}
              onChange={(e) => {
                setDataEntradaFisicaPR?.(e.target.value);
                registrarFeedback(e.target.value ? `Data de entrada PR definida para ${e.target.value}.` : 'Data de entrada PR limpa (estimada por dhEmi).');
              }}
              style={{
                minHeight: '44px',
                padding: '6px 10px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                fontSize: '12.5px',
                background: 'var(--bg-surface-card)',
                color: 'var(--ink)',
              }}
            />
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '12px', color: 'var(--ink)' }}>
            <strong>Perfil B2B/B2C (Saída projetada):</strong>
            <select
              value={perfilAtivo}
              onChange={(e) => alterarPerfil(e.target.value as 'B2B' | 'B2C')}
              title={`Saída projetada: ${perfilAtivo} (aplicado na matriz de saída e preservado ao avançar para Precificação)`}
              style={{
                padding: '6px 10px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle)',
                fontSize: '12.5px',
                background: 'var(--bg-surface-card)',
                color: 'var(--ink)',
                minHeight: '44px',
              }}
            >
              <option value="B2B">B2B (Contribuinte / Revenda)</option>
              <option value="B2C">B2C (Consumidor Final)</option>
            </select>
            <span style={{ fontSize: '10.5px', color: 'var(--ink-2)' }}>
              Saída projetada: {perfilAtivo} (aplicado na matriz de saída e preservado ao avançar para Precificação)
            </span>
          </label>
        </div>

        <details className="st-aba01-adv-details">
          <summary className="st-aba01-adv-summary">
            <span>Parâmetros Avançados (Art. 16 / SEFA-PR 48/2026)</span>
          </summary>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, padding: '0 12px 12px', alignItems: 'center' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '12px', color: 'var(--ink)' }}>
              <strong>Regime do Destinatário (CRT):</strong>
              <select
                value={crtDestinatario}
                onChange={(e) => {
                  const novoCrt = e.target.value as '1' | '2' | '3' | '4';
                  setCrtDestinatario?.(novoCrt);
                  registrarFeedback(`CRT do destinatário ajustado para CRT ${novoCrt}.`);
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  fontSize: '12px',
                  background: 'var(--bg-surface-subtle)',
                  color: 'var(--ink)',
                  minHeight: '44px',
                }}
              >
                <option value="3">CRT 3 - Regime Normal (Lucro Real / Presumido)</option>
                <option value="1">CRT 1 - Simples Nacional (ME / EPP)</option>
                <option value="2">CRT 2 - Simples Nacional (Excesso Sublimite)</option>
                <option value="4">CRT 4 - MEI (Microempreendedor Individual)</option>
              </select>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: '11.5px',
                color: 'var(--ink-2)',
                cursor: 'pointer',
                padding: '6px 10px',
                borderRadius: 6,
                background: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
                minHeight: '44px',
              }}
              title="Conforme Consulta Tributária SEFA/PR nº 48/2026, opta-se por incluir ou não os novos tributos (IBS/CBS/IS) na Base de Cálculo do ICMS durante a transição 2026."
            >
              <input
                type="checkbox"
                checked={incluirIbsCbsBcIcms}
                onChange={(e) => {
                  setIncluirIbsCbsBcIcms?.(e.target.checked);
                  registrarFeedback(`Consulta SEFA/PR nº 48/2026: ${e.target.checked ? 'incluindo' : 'excluindo'} IBS/CBS/IS na BC do ICMS.`);
                }}
              />
              <span>
                <strong>Consulta SEFA/PR nº 48/2026:</strong> Incluir IBS/CBS/IS na BC do ICMS{' '}
                {(() => {
                  const anoDoc = Number(String(extractedInvoice?.identificacao?.dataEmissao || '').slice(0, 4)) || 2026;
                  if (anoDoc >= 2027) {
                    return <em style={{ color: 'var(--amber-fg)' }}>(Padrão 2027+)</em>;
                  }
                  return incluirIbsCbsBcIcms ? (
                    <em style={{ color: 'var(--amber-fg)' }}>(Simulação 2027 ativa em NF-e {anoDoc})</em>
                  ) : (
                    <em style={{ color: 'var(--emerald-fg)' }}>(Padrão {anoDoc} Ano-Teste: excluído)</em>
                  );
                })()}
              </span>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: '11.5px',
                color: 'var(--ink-2)',
                cursor: 'pointer',
                padding: '6px 10px',
                borderRadius: 6,
                background: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
                minHeight: '44px',
              }}
              title="Contribuinte com Inscrição Estadual ativa no PR recolhe via GR-PR + DeSTDA até o dia 3 do 2º mês subsequente no SN (Art. 74, § 16, II / Dec. PR nº 11.314/2025) ou EFD-ICMS/IPI no Regime Normal; não inscrito recolhe via GNRE antes da saída. Conferir código de receita oficial no portal SEFA/PR."
            >
              <input
                type="checkbox"
                checked={contribuinteInscritoPR}
                onChange={(e) => {
                  setContribuinteInscritoPR?.(e.target.checked);
                  registrarFeedback(`Inscrição CAD/ICMS-PR alterada para ${e.target.checked ? 'Inscrito (GR-PR / DeSTDA)' : 'Não Inscrito (GNRE)'}.`);
                }}
              />
              <span>
                <strong>Inscrito CAD/ICMS-PR:</strong> {contribuinteInscritoPR ? 'Sim (GR-PR / DeSTDA)' : 'Não Inscrito (GNRE antecipada)'}
              </span>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: '11.5px',
                color: 'var(--ink-2)',
                cursor: 'pointer',
                padding: '6px 10px',
                borderRadius: 6,
                background: 'var(--bg-surface-subtle)',
                border: '1px solid var(--border-subtle)',
                minHeight: '44px',
              }}
              title="Art. 16, § 1º, III c/c Art. 28 do Anexo VIII do RICMS/PR e Consulta SEFA/PR nº 124/2016: carga interna efetiva de 12% (diferencial de 8% sobre 4%) quando aplicável, ou alíquota nominal (ex.: 19,5%, diferencial de 15,5%)."
            >
              <input
                type="checkbox"
                checked={aplicarDiferimentoParcialArt16}
                onChange={(e) => {
                  setAplicarDiferimentoParcialArt16?.(e.target.checked);
                  registrarFeedback(`Diferimento parcial Art. 16 ${e.target.checked ? 'ativado (carga 12%)' : 'desativado (alíquota cheia)'}.`);
                }}
              />
              <span>
                <strong>Diferimento Parcial Art. 16 (Anexo VIII):</strong>{' '}
                {aplicarDiferimentoParcialArt16 ? 'Sim (Carga 12% → dif. 8%)' : 'Não (Alíq. cheia ex. 19,5% → dif. 15,5%)'}
              </span>
            </label>
          </div>
        </details>

        {feedbackConfig && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 8,
              padding: '6px 10px',
              borderRadius: 6,
              background: 'var(--info-tint-bg)',
              border: '1px solid var(--info-fg)',
              color: 'var(--info-tint-fg)',
              fontSize: '11.5px',
            }}
          >
            {feedbackConfig}
          </div>
        )}

        {exibirAvisoDataEntradaEstimada && !dataEntradaFisicaPR && (
          <div
            role="status"
            aria-live="polite"
            style={{
              marginTop: 8,
              padding: '8px 10px',
              borderRadius: 6,
              background: 'var(--amber-tint-bg)',
              border: '1px solid var(--amber-fg)',
              color: 'var(--amber-tint-fg)',
              fontSize: '11.5px',
            }}
          >
            <strong>Vencimento estimado pela data de emissão (dhEmi):</strong> informe a data de entrada física da mercadoria no Paraná para confirmar a competência e o vencimento legal (atenção especial para notas emitidas a partir do dia 25 do mês).
          </div>
        )}
      </div>
    );
  }

  const {
    empresaAtiva,
    perfilAtivo,
    notaAuditadaSessao,
    resultadoNfse,
    setResultadoNfse,
    extractedInvoice,
    file,
    setFile,
    cteFobData,
    cteFobError,
    cteFobNomeArquivo,
    handleUploadCteFob,
    regime = 'Simples Nacional',
    setRegime,
    finalidade = 'Revenda/Comercialização',
    setFinalidade,
    statusExtincaoRtc = 'EXTINTO_SPLIT',
    setStatusExtincaoRtc,
    autoSync = true,
    setAutoSync,
    parametrosConfirmados = false,
    onConfirmarParametros,
    onTrocarEmpresa,
    isExtracting = false,
    isOrquestrando = false,
    orquestracaoErro,
    extractionError,
    handleFileUpload,
    handleExecutarOrquestracaoCompleta,
  } = props;

  const regimeSelecionado =
    regime === 'Regime Regular' ? 'Lucro Presumido' : regime;

  const finalidadeSelecionada = finalidade;

  const regimeIdxAtivo = Math.max(
    0,
    REGIME_OPCOES.findIndex((o) => o.value === regimeSelecionado)
  );
  const finalidadeIdxAtivo = Math.max(
    0,
    FINALIDADE_OPCOES.findIndex((o) => o.value === finalidadeSelecionada)
  );

  const extensaoPermitida = (nomeArquivo: string, exts: readonly string[]) => {
    const lower = nomeArquivo.toLowerCase();
    return exts.some((ext) => lower.endsWith(ext));
  };

  const handleRadioKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    valores: readonly string[],
    atual: string,
    onChange?: (v: string) => void,
    groupRef?: React.RefObject<HTMLDivElement | null>
  ) => {
    const idx = Math.max(0, valores.indexOf(atual));
    let prox: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      prox = (idx + 1) % valores.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      prox = (idx - 1 + valores.length) % valores.length;
    } else if (e.key === 'Home') {
      prox = 0;
    } else if (e.key === 'End') {
      prox = valores.length - 1;
    }
    if (prox !== null) {
      e.preventDefault();
      onChange?.(valores[prox]);
      groupRef?.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[prox]?.focus();
    }
  };

  const cnaeExibicao =
    notaAuditadaSessao?.contextoEmpresa.cnaePrincipal ||
    perfilAtivo?.cnaePrincipal ||
    empresaAtiva?.cnaePrincipal ||
    '';

  const podeSubmeter = Boolean(parametrosConfirmados && file && !isExtracting && !isOrquestrando);

  return (
    <>
      {resultadoNfse && (
        <PainelNfseDanfse
          resultado={resultadoNfse}
          onVoltarParaUpload={() => {
            setResultadoNfse?.(null);
            setFile?.(null);
          }}
          empresaAtivaNome={empresaAtiva?.razaoSocial}
        />
      )}

      {!extractedInvoice && !resultadoNfse && (
        <form onSubmit={handleFileUpload} className="st-passo1-form">
          {/* Cabeçalho da Etapa + Stepper */}
          <div className="st-auditoria-header">
            <div>
              <span className="st-auditoria-eyebrow">Aba 01 · Documento Fiscal de Entrada</span>
              <h3 className="st-auditoria-heading">Parâmetros da Operação &amp; Escolha do Arquivo</h3>
            </div>
            <ol className="st-auditoria-stepper" aria-label="Etapas do envio da nota fiscal">
              <li className={`st-stepper-item ${!parametrosConfirmados ? 'is-active' : 'is-done'}`} aria-current={!parametrosConfirmados ? 'step' : undefined}>
                <span className="st-stepper-badge">{parametrosConfirmados ? '✓' : '1'}</span>
                <span className="st-stepper-label">Parâmetros</span>
              </li>
              <li className="st-stepper-sep" aria-hidden="true">›</li>
              <li className={`st-stepper-item ${parametrosConfirmados ? 'is-active' : 'is-pending'}`} aria-current={parametrosConfirmados ? 'step' : undefined}>
                <span className="st-stepper-badge">2</span>
                <span className="st-stepper-label">Arquivo XML / PDF</span>
              </li>
            </ol>
          </div>

          {/* BLOCO 1: PARÂMETROS OBRIGATÓRIOS EM DESTAQUE MÁXIMO */}
          <section className="st-passo1-card" aria-label="Parâmetros Obrigatórios da Auditoria">
            {empresaAtiva ? (
              <div className="st-empresa-destaque">
                <div className="st-empresa-destaque-info">
                  <div className="st-empresa-icon-box" aria-hidden="true">🏢</div>
                  <div style={{ minWidth: 0 }}>
                    <div className="st-empresa-meta-top">
                      <span className="st-empresa-label">Empresa Ativa (Adquirente)</span>
                      <span className="st-empresa-sync-badge">Cadastro Sincronizado</span>
                    </div>
                    <div className="st-empresa-nome">{empresaAtiva.razaoSocial}</div>
                    <div className="st-empresa-sub tabular-nums">
                      CNPJ: <span className="mono">{formatarCnpj(empresaAtiva.cnpj)}</span> · UF: <b>{empresaAtiva.uf}</b>
                      {cnaeExibicao ? (
                        <>
                          {' '}· CNAE <span className="mono">{cnaeExibicao}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onTrocarEmpresa?.()}
                  className="btn-secundario st-touch-target"
                  style={{ minHeight: '44px', flexShrink: 0 }}
                >
                  ⇄ Trocar Empresa
                </button>
              </div>
            ) : (
              <div
                role="status"
                aria-live="polite"
                className="st-empresa-fallback"
              >
                <div>
                  <strong>⚠️ Nenhuma empresa ativa selecionada no cadastro:</strong>{' '}
                  auditoria operando com parâmetros fallback (selecione uma empresa para vigência bitemporal exata na data dhEmi e confronto do CT-e FOB).
                </div>
                <button
                  type="button"
                  onClick={() => onTrocarEmpresa?.()}
                  className="btn-secundario st-touch-target"
                  style={{ minHeight: '44px', flexShrink: 0 }}
                >
                  Selecionar Empresa
                </button>
              </div>
            )}

            <div className="st-passo1-grid">
              {/* 1. Regime da Empresa Adquirente */}
              <div className="st-param-box">
                <div className="st-param-box-head">
                  <span className="st-param-box-title">1. Regime da Empresa Adquirente</span>
                  <span aria-hidden="true">🏛️</span>
                </div>
                <div
                  ref={regimeGroupRef}
                  className="st-radio-grid"
                  role="radiogroup"
                  aria-label="Regime da Empresa Adquirente"
                  onKeyDown={(e) =>
                    handleRadioKeyDown(
                      e,
                      REGIME_OPCOES.map((o) => o.value),
                      regimeSelecionado,
                      setRegime,
                      regimeGroupRef
                    )
                  }
                >
                  {REGIME_OPCOES.map((op, i) => {
                    const ativo = regimeSelecionado === op.value;
                    return (
                      <button
                        key={op.value}
                        type="button"
                        role="radio"
                        aria-checked={ativo}
                        tabIndex={i === regimeIdxAtivo ? 0 : -1}
                        data-regime={op.value}
                        onClick={() => setRegime?.(op.value)}
                        className={`st-radio-card ${ativo ? 'is-selected' : ''}`}
                      >
                        <span className="st-radio-card-title">{op.title}</span>
                        <span className="st-radio-card-sub">{op.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Finalidade da Aquisição */}
              <div className="st-param-box">
                <div className="st-param-box-head">
                  <span className="st-param-box-title">2. Finalidade da Aquisição</span>
                  <span aria-hidden="true">🚚</span>
                </div>
                <div
                  ref={finalidadeGroupRef}
                  className="st-radio-grid"
                  role="radiogroup"
                  aria-label="Finalidade da Aquisição"
                  onKeyDown={(e) =>
                    handleRadioKeyDown(
                      e,
                      FINALIDADE_OPCOES.map((o) => o.value),
                      finalidadeSelecionada,
                      setFinalidade,
                      finalidadeGroupRef
                    )
                  }
                >
                  {FINALIDADE_OPCOES.map((op, i) => {
                    const ativo = finalidadeSelecionada === op.value;
                    return (
                      <button
                        key={op.value}
                        type="button"
                        role="radio"
                        aria-checked={ativo}
                        tabIndex={i === finalidadeIdxAtivo ? 0 : -1}
                        data-finalidade={op.value}
                        onClick={() => setFinalidade?.(op.value)}
                        className={`st-radio-card ${ativo ? 'is-selected' : ''}`}
                      >
                        <span className="st-radio-card-title">{op.title}</span>
                        <span className="st-radio-card-sub">{op.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="st-passo1-footer">
              <div className="st-transicao-wrap">
                <label htmlFor="auditoria-transicao-lc214" className="st-transicao-label">
                  Transição LC 214/2025 (Art. 47):
                </label>
                <select
                  id="auditoria-transicao-lc214"
                  value={statusExtincaoRtc}
                  onChange={(e) => setStatusExtincaoRtc?.(e.target.value as StatusExtincaoDebitoFornecedor)}
                  style={{ minHeight: '44px', width: 'auto', minWidth: '240px', maxWidth: '100%' }}
                >
                  <option value="EXTINTO_SPLIT">Split Payment Extinto (Crédito Imediato)</option>
                  <option value="EXTINTO_PAGAMENTO">Extinto por Pagamento Regular</option>
                  <option value="AGUARDANDO_EXTINCAO">Aguardando Extinção (Retido Art. 47)</option>
                  <option value="SIMULACAO_PROJETADA">Simulação Projetada (IBS/CBS 2027)</option>
                </select>
              </div>
              <button
                type="button"
                data-testid="btn-confirmar-parametros"
                onClick={() => onConfirmarParametros?.()}
                className={`btn st-confirm-params-btn ${parametrosConfirmados ? 'is-confirmed' : ''}`}
                style={{ minHeight: '44px' }}
              >
                {parametrosConfirmados
                  ? '✓ Parâmetros Confirmados'
                  : 'Confirmar Parâmetros e Liberar Upload'}
              </button>
            </div>
          </section>

          {/* BLOCO 2: ESCOLHA DOS ARQUIVOS (BLOQUEADA ATÉ CONFIRMAR PARÂMETROS) */}
          <section
            className={`st-passo2-card ${parametrosConfirmados ? 'is-unlocked' : 'is-locked'}`}
            aria-label="Escolha dos Arquivos Fiscais"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              if (!parametrosConfirmados) e.preventDefault();
            }}
          >
            <div className="st-passo2-head">
              <div className="st-passo2-title-wrap">
                <span aria-hidden="true" style={{ fontSize: 18 }}>
                  {parametrosConfirmados ? '🔓' : '🔒'}
                </span>
                <h3 className="st-passo2-title">2. Escolha dos Arquivos Fiscais</h3>
              </div>
              <span
                role="status"
                aria-live="polite"
                data-testid="upload-status-pill"
                className={`st-upload-lock-pill ${parametrosConfirmados ? 'is-unlocked' : 'is-locked'}`}
              >
                {parametrosConfirmados
                  ? 'Parâmetros confirmados · Selecione o XML/PDF'
                  : 'Aguardando confirmação dos parâmetros acima'}
              </span>
            </div>

            <div className={`st-upload-grid ${parametrosConfirmados ? '' : 'st-upload-locked'}`}>
              {/* Dropzone 1: XML NF-e / PDF */}
              <label
                className={`st-upload-dropzone ${dragNfeAtivo ? 'is-drag' : ''} ${file ? 'has-file' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!parametrosConfirmados) return;
                  setDragNfeAtivo(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  setDragNfeAtivo(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragNfeAtivo(false);
                  if (!parametrosConfirmados) return;
                  const dropped = e.dataTransfer?.files?.[0] || null;
                  if (dropped && extensaoPermitida(dropped.name, ['.xml', '.pdf'])) {
                    setFile?.(dropped);
                  }
                }}
              >
                <div className="st-dropzone-icon" aria-hidden="true">📄</div>
                <div className="st-dropzone-title">Arquivo da Nota Fiscal (.xml ou .pdf)</div>
                <div className="st-dropzone-sub">
                  {file
                    ? `Selecionado: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`
                    : 'Arraste o XML NF-e modelo 55 ou clique para selecionar'}
                </div>
                <input
                  id="auditoria-upload-nfe"
                  type="file"
                  accept=".xml,.pdf"
                  disabled={!parametrosConfirmados}
                  onChange={(e) => setFile?.(e.target.files?.[0] || null)}
                  className="sr-only"
                />
              </label>

              {/* Dropzone 2: CT-e FOB Opcional */}
              <label
                className={`st-upload-dropzone is-optional ${dragCteAtivo ? 'is-drag' : ''} ${cteFobData ? 'has-file' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!parametrosConfirmados) return;
                  setDragCteAtivo(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                  setDragCteAtivo(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragCteAtivo(false);
                  if (!parametrosConfirmados) return;
                  const dropped = e.dataTransfer?.files?.[0] || null;
                  if (dropped && extensaoPermitida(dropped.name, ['.xml'])) {
                    void handleUploadCteFob?.(dropped);
                  }
                }}
              >
                <div className="st-dropzone-icon" aria-hidden="true">🚛</div>
                <div className="st-dropzone-title">CT-e FOB Complementar (Opcional)</div>
                <div className="st-dropzone-sub">
                  {cteFobData
                    ? `CT-e nº ${cteFobData.numero || 's/n'} (${cteFobNomeArquivo}) · ${formatarBrl(cteFobData.valores.vTPrest)}`
                    : 'Modelo 57 (.xml) para rateio de frete no custo CPC 16'}
                </div>
                <input
                  id="auditoria-upload-cte"
                  type="file"
                  accept=".xml"
                  disabled={!parametrosConfirmados}
                  onChange={(e) => void handleUploadCteFob?.(e.target.files?.[0] || null)}
                  className="sr-only"
                />
              </label>
            </div>

            {cteFobError && (
              <div role="alert" aria-live="polite" className="small" style={{ color: 'var(--bad)' }}>
                ⛔ {cteFobError}
              </div>
            )}

            <label className="st-autosync-row" style={{ opacity: parametrosConfirmados ? 1 : 0.6 }}>
              <input
                type="checkbox"
                checked={autoSync}
                disabled={!parametrosConfirmados}
                onChange={(e) => setAutoSync?.(e.target.checked)}
              />
              <span>⚡ Sincronizar Automaticamente com Precificação e ERP ao Auditar XML</span>
            </label>

            <div className="st-passo2-footer">
              <span className="st-param-summary-line">
                Contexto selecionado: <b>{regimeSelecionado}</b> · <b>{finalidade}</b>
              </span>
              <div className="st-passo2-actions">
                <button
                  type="submit"
                  data-testid="btn-iniciar-auditoria-nfe"
                  disabled={!podeSubmeter}
                  className="btn primary"
                  style={{ minHeight: '44px' }}
                >
                  {isExtracting ? 'Extraindo Itens (< 200ms)...' : '▶ Iniciar Auditoria da NF-e'}
                </button>
                <button
                  type="button"
                  data-testid="btn-executar-orquestracao"
                  onClick={handleExecutarOrquestracaoCompleta}
                  disabled={!podeSubmeter}
                  className="btn-secundario"
                  style={{ minHeight: '44px' }}
                  title="Executa em DAG: Extração + Motor Oficial RFB RTC + ICMS/PR v5.0.0 + Créditos 3 Camadas + 4 Regimes + Persistência"
                >
                  {isOrquestrando
                    ? '⚡ Executando Orquestrador DAG...'
                    : '⚡ Executar Orquestração Completa'}
                </button>
              </div>
            </div>
          </section>
        </form>
      )}

      {orquestracaoErro && (
        <div className="note error" role="alert" style={{ marginTop: 20 }}>
          <div className="t">Erro na orquestração fiscal da NF-e</div>
          <div className="x">{orquestracaoErro}</div>
        </div>
      )}

      {isExtracting && (
        <div className="note info" role="status" aria-live="polite" style={{ marginTop: 20 }}>
          <div className="t">Extração Determinística em Andamento...</div>
          <div className="x">
            Processamento determinístico imediato (&lt;200ms) sem invocação de LLMs. Validando 100% dos NCMs contra o catálogo oficial do Siscomex.
          </div>
        </div>
      )}

      {extractionError && (
        <div className="note error" role="alert" style={{ marginTop: 20 }}>
          <div className="t">Erro na extração do documento fiscal</div>
          <div className="x">{extractionError}</div>
        </div>
      )}
    </>
  );
}
