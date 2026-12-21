'use client';

import React, { useEffect, useId, useState } from 'react';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

const MAX_ARQUIVO_MODO_B_BYTES = 15 * 1024 * 1024;

export interface EstoqueEscrituracaoDossiePanelProps {
  estado: CreditEstoqueEstadoHook;
}

export default function EstoqueEscrituracaoDossiePanel({
  estado,
}: EstoqueEscrituracaoDossiePanelProps) {
  // 1. TODOS OS HOOKS NO TOPO ABSOLUTO
  const uid = useId();
  const [aprovadoPor, setAprovadoPor] = useState<string>('Responsável Fiscal');
  const [dtTransmissao, setDtTransmissao] = useState<string>('');
  const [jaTransmitiu, setJaTransmitiu] = useState<boolean>(false);
  const [responsavelTecnico, setResponsavelTecnico] = useState<string>('Contador Responsável');
  const [crcResponsavel, setCrcResponsavel] = useState<string>('CRC-PR 000000/O');
  const [arquivoEfdBaseModoB, setArquivoEfdBaseModoB] = useState<File | null>(null);
  const [substituirF150Existente, setSubstituirF150Existente] = useState<boolean>(false);
  const [erroLocalModoB, setErroLocalModoB] = useState<string | null>(null);

  useEffect(() => {
    setArquivoEfdBaseModoB(null);
    setErroLocalModoB(null);
  }, [estado.loteAtivoId]);

  const lote = estado.loteCompleto?.lote;
  const busy = Boolean(estado.acaoEmAndamento);
  const protegidoContraReapuracao =
    lote?.status_lote === 'APROVADO' || lote?.status_lote === 'TRANSMITIDO';

  const handleAprovar = async (e: React.FormEvent) => {
    e.preventDefault();
    let dtIso: string | null = null;
    if (dtTransmissao.trim()) {
      dtIso = dtTransmissao.includes('T')
        ? dtTransmissao.trim()
        : `${dtTransmissao.trim()}T12:00:00Z`;
    }
    await estado.aprovarOuTransmitirLote({
      aprovado_por: aprovadoPor.trim() || 'Responsável Fiscal',
      dt_transmissao_efetiva: dtIso,
      ja_transmitiu_f150: jaTransmitiu,
    });
  };

  return (
    <div
      data-testid="painel-estoque-escrituracao-dossie"
      style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
    >
      {/* Aprovação Fiscal e Trava de Transmissão */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '14.5px', color: 'var(--ink)' }}>
              4A. Aprovação Fiscal &amp; Registro de Transmissão F150
            </h3>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              Crédito Apurado/Declarado (sujeito à homologação — CTN Art. 150). Após aprovação/transmissão, a re-apuração destrutiva é bloqueada.
            </p>
          </div>
          {lote && <span className="badge blue">Status Atual: {lote.status_lote}</span>}
        </div>

        {protegidoContraReapuracao && (
          <div className="badge ok" style={{ marginBottom: '10px', display: 'inline-block' }}>
            Proteção WORM/Auditoria ativa: lote {lote?.status_lote} por {lote?.aprovado_por ?? '-'} (bloqueado para re-apuração destrutiva)
          </div>
        )}

        <form onSubmit={handleAprovar} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label htmlFor={`${uid}-aprov-por`} className="f">Aprovado / Conferido por</label>
            <input
              id={`${uid}-aprov-por`}
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={aprovadoPor}
              onChange={(e) => setAprovadoPor(e.target.value)}
              required
            />
          </div>

          <div>
            <label htmlFor={`${uid}-dt-trans`} className="f">Data Efetiva Transmissão EFD (opcional)</label>
            <input
              id={`${uid}-dt-trans`}
              type="date"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              value={dtTransmissao}
              onChange={(e) => setDtTransmissao(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
            <input
              id={`${uid}-ja-trans`}
              type="checkbox"
              checked={jaTransmitiu}
              onChange={(e) => setJaTransmitiu(e.target.checked)}
              style={{ width: '18px', height: '18px', flexShrink: 0 }}
            />
            <label htmlFor={`${uid}-ja-trans`} className="small" style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
              Marcar F150 como já transmitido à RFB
            </label>
          </div>

          <div>
            <button
              type="submit"
              data-testid="btn-aprovar-lote-estoque"
              className="st-btn-primary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              style={{ minHeight: '44px', width: '100%', fontSize: '12.5px' }}
            >
              {estado.acaoEmAndamento === 'APROVAR' ? 'Gravando...' : 'Registrar Aprovação / Transmissão'}
            </button>
          </div>
        </form>
      </div>

      {/* SPED Modo A + Relatório HTML */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px' }}>
        <div className="card">
          <h3 style={{ margin: '0 0 6px', fontSize: '14px', color: 'var(--ink)' }}>
            4B. SPED EFD-Contribuições Modo A (F150 / F159)
          </h3>
          <p className="small muted" style={{ margin: '0 0 10px' }}>
            Gera TXT em ISO-8859-1 + CRLF (F010, F150 de 14 campos, F159 de 3 campos e deltas 0500/1010/1020). Registro 1980 é gerado pelo PGE e omitido do TXT.
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="btn-previa-sped-f150"
              className="st-btn-secondary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              onClick={() => estado.carregarPreviaSped()}
              style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
            >
              Visualizar Prévia &amp; Validações
            </button>
            <button
              type="button"
              data-testid="btn-baixar-sped-f150"
              className="st-btn-primary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              onClick={() => estado.baixarSpedModoA()}
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              Baixar integracao_f150_f159.txt
            </button>
          </div>

          {estado.previaSped && (
            <div style={{ marginTop: '10px' }}>
              <div className="small muted" style={{ marginBottom: '4px' }}>
                Linhas: F010={estado.previaSped.resumoLinhas.totalF010} · F150={estado.previaSped.resumoLinhas.totalF150} · F159={estado.previaSped.resumoLinhas.totalF159} · 0500={estado.previaSped.resumoLinhas.total0500} · 1010/1020={estado.previaSped.resumoLinhas.total1010 + estado.previaSped.resumoLinhas.total1020}
              </div>
              <pre
                data-testid="preview-sped-txt"
                className="mono"
                style={{
                  margin: 0,
                  padding: '8px',
                  borderRadius: '6px',
                  background: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: '11px',
                  maxHeight: '180px',
                  overflow: 'auto',
                }}
              >
                {estado.previaSped.txtConteudo}
              </pre>
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ margin: '0 0 6px', fontSize: '14px', color: 'var(--ink)' }}>
            4C. Relatório Executivo HTML/PDF &amp; Dossiê WORM
          </h3>
          <p className="small muted" style={{ margin: '0 0 10px' }}>
            Relatório HTML determinístico com política CSP estrita e Dossiê Digital ZIP (Parquet + XLSX + TXT ISO-8859-1 + Manifesto SHA-256) com guarda recomendada de 5 anos após o exercício seguinte ao último uso.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
            <div>
              <label htmlFor={`${uid}-resp-tec`} className="f">Responsável Técnico</label>
              <input
                id={`${uid}-resp-tec`}
                className="st-touch-target"
                style={{ minHeight: '44px', width: '100%' }}
                value={responsavelTecnico}
                onChange={(e) => setResponsavelTecnico(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor={`${uid}-crc-resp`} className="f">CRC</label>
              <input
                id={`${uid}-crc-resp`}
                className="st-touch-target"
                style={{ minHeight: '44px', width: '100%' }}
                value={crcResponsavel}
                onChange={(e) => setCrcResponsavel(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="btn-abrir-relatorio-estoque"
              className="st-btn-secondary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              onClick={() => estado.abrirRelatorioExecutivoHtml()}
              style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
            >
              Abrir Relatório Executivo HTML/PDF
            </button>

            <button
              type="button"
              data-testid="btn-gerar-dossie-worm"
              className="st-btn-primary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              onClick={() =>
                estado.gerarDossieWorm({
                  responsavelTecnico,
                  crcResponsavel,
                  ...(estado.previaMergeModoB?.txtConteudo
                    ? { efdEnriquecidaTxt: estado.previaMergeModoB.txtConteudo }
                    : {}),
                })
              }
              style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
            >
              {estado.acaoEmAndamento === 'GERAR_DOSSIE'
                ? 'Selando ZIP WORM...'
                : 'Gerar e Selar Dossiê WORM'}
            </button>

            <button
              type="button"
              data-testid="btn-baixar-dossie-zip"
              className="st-btn-secondary st-touch-target"
              disabled={busy || !estado.loteAtivoId}
              onClick={() => estado.baixarDossieZip()}
              style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
            >
              Baixar Dossiê ZIP
            </button>
          </div>

          <div className="small muted" style={{ marginTop: '10px', fontSize: '11.5px', wordBreak: 'break-all' }}>
            <div><strong>content_hash_sha256:</strong> <span className="mono">{lote?.content_hash_sha256 ?? 'PENDENTE_APURACAO'}</span></div>
            <div><strong>rfb_sqlite_sha256:</strong> <span className="mono">{lote?.rfb_sqlite_sha256 ?? 'INDISPONIVEL'}</span></div>
            {estado.dossieGerado?.jaSeladoWorm && (
              <div className="badge ok" style={{ marginTop: '4px' }}>
                WORM selado ({estado.dossieGerado.dossie?.nomeArquivoZip ?? 'pronto para download ZIP'})
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 4D. Modo B — Enriquecimento de EFD-Contribuições Completa */}
      <div className="card" data-testid="card-sped-modo-b-merge">
        <h3 style={{ margin: '0 0 6px', fontSize: '14.5px', color: 'var(--ink)' }}>
          4D. Modo B — Enriquecimento de EFD-Contribuições Completa (<code>efd_enriquecida.txt</code>)
        </h3>
        <p className="small muted" style={{ margin: '0 0 12px' }}>
          Carregue a EFD-Contribuições completa gerada pelo ERP do cliente. O merge opera estritamente em memória
          (sem alterar o arquivo original), preserva Blocos A/C/D/M/P, mantém o Bloco M isolado de NAT=18,
          omite |1980| no TXT (gerado pelo PGE) e recalcula *990 e Bloco 9 completo (ISO-8859-1 / CRLF).
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px', alignItems: 'end' }}>
          <div>
            <label htmlFor={`${uid}-efd-base-modo-b`} className="f">
              EFD-Contribuições base do ERP (.txt — máx. 15 MB)
            </label>
            <input
              key={`${uid}-${estado.loteAtivoId ?? 'none'}`}
              id={`${uid}-efd-base-modo-b`}
              data-testid="input-efd-base-modo-b"
              type="file"
              accept=".txt,.TXT"
              className="st-touch-target"
              style={{ minHeight: '44px', width: '100%' }}
              onChange={(ev) => {
                const file = ev.target.files?.[0] ?? null;
                setErroLocalModoB(null);
                if (file && file.size > MAX_ARQUIVO_MODO_B_BYTES) {
                  ev.currentTarget.value = '';
                  setArquivoEfdBaseModoB(null);
                  setErroLocalModoB('Arquivo excede o limite de 15 MB para o merge Modo B.');
                  return;
                }
                setArquivoEfdBaseModoB(file);
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
            <input
              id={`${uid}-substituir-f150-modo-b`}
              data-testid="checkbox-substituir-f150-modo-b"
              type="checkbox"
              checked={substituirF150Existente}
              onChange={(ev) => setSubstituirF150Existente(ev.target.checked)}
              style={{ width: '18px', height: '18px', flexShrink: 0 }}
            />
            <label
              htmlFor={`${uid}-substituir-f150-modo-b`}
              className="small"
              style={{ minHeight: '44px', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}
            >
              Substituir F150/F159 (NAT 18) existente (apenas Retificadora)
            </label>
          </div>
        </div>

        {erroLocalModoB && (
          <div
            role="alert"
            aria-live="assertive"
            style={{
              marginTop: '10px',
              padding: '8px 10px',
              borderRadius: '6px',
              border: '1px solid var(--bad)',
              background: 'var(--accent-crimson-subtle)',
              color: 'var(--bad)',
              fontSize: '12px',
            }}
          >
            {erroLocalModoB}
          </div>
        )}

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
          <button
            type="button"
            data-testid="btn-previa-sped-modo-b"
            className="st-btn-secondary st-touch-target"
            disabled={busy || !estado.loteAtivoId}
            onClick={() => {
              if (!arquivoEfdBaseModoB) {
                setErroLocalModoB('Selecione uma EFD-Contribuições base (.txt) antes de pré-visualizar.');
                return;
              }
              setErroLocalModoB(null);
              void estado.simularMergeSpedModoB(arquivoEfdBaseModoB, {
                substituirF150Existente,
              });
            }}
            style={{ minHeight: '44px', padding: '8px 12px', fontSize: '12px' }}
          >
            {estado.acaoEmAndamento === 'MERGE_SPED_MODO_B_PREVIA'
              ? 'Validando Merge...'
              : 'Validar & Pré-visualizar Merge (Modo B)'}
          </button>

          <button
            type="button"
            data-testid="btn-baixar-sped-modo-b"
            className="st-btn-primary st-touch-target"
            disabled={busy || !estado.loteAtivoId}
            onClick={() => {
              if (!arquivoEfdBaseModoB) {
                setErroLocalModoB('Selecione uma EFD-Contribuições base (.txt) antes de baixar.');
                return;
              }
              setErroLocalModoB(null);
              void estado.baixarSpedModoBMerge(arquivoEfdBaseModoB, {
                substituirF150Existente,
              });
            }}
            style={{ minHeight: '44px', padding: '8px 14px', fontSize: '12px' }}
          >
            {estado.acaoEmAndamento === 'BAIXAR_SPED_MODO_B'
              ? 'Gerando TXT...'
              : 'Baixar EFD Enriquecida (ISO-8859-1 / CRLF)'}
          </button>
        </div>

        {estado.previaMergeModoB && (
          <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }} data-testid="resultado-previa-modo-b">
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span className={`badge ${estado.previaMergeModoB.resumoMerge.blocoMLimpo ? 'ok' : 'red'}`}>
                {estado.previaMergeModoB.resumoMerge.blocoMLimpo
                  ? 'Bloco M Limpo (zero NAT=18)'
                  : 'Bloco M Contaminado'}
              </span>
              <span className="badge blue">|1980| omitido (gerado pelo PGE)</span>
              <span className="small muted">
                Injetados: 0500={estado.previaMergeModoB.resumoMerge.registrosInjetados.r0500} ·
                1010={estado.previaMergeModoB.resumoMerge.registrosInjetados.r1010} ·
                1020={estado.previaMergeModoB.resumoMerge.registrosInjetados.r1020} ·
                F010={estado.previaMergeModoB.resumoMerge.registrosInjetados.f010} ·
                F150={estado.previaMergeModoB.resumoMerge.registrosInjetados.f150} ·
                F159={estado.previaMergeModoB.resumoMerge.registrosInjetados.f159}
              </span>
            </div>

            {estado.previaMergeModoB.avisos.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--warn)',
                  background: 'var(--accent-amber-subtle)',
                  color: 'var(--ink)',
                  fontSize: '12px',
                }}
              >
                {estado.previaMergeModoB.avisos.map((av, idx) => (
                  <div key={`${idx}-${av.slice(0, 20)}`}>• {av}</div>
                ))}
              </div>
            )}

            <div style={{ overflowX: 'auto' }}>
              <table
                aria-label="Contadores SPED Antes e Depois do Merge Modo B"
                style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}
              >
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <th scope="col" style={{ textAlign: 'left', padding: '6px 8px' }}>Totalizador SPED</th>
                    <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Antes (EFD Base)</th>
                    <th scope="col" style={{ textAlign: 'right', padding: '6px 8px' }}>Depois (EFD Enriquecida)</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['|0990| (Bloco 0)', 'bloco0990'],
                      ['|F990| (Bloco F)', 'blocoF990'],
                      ['|1990| (Bloco 1)', 'bloco1990'],
                      ['|9990| (Bloco 9)', 'bloco9990'],
                      ['|9999| (Total Arquivo)', 'total9999'],
                    ] as const
                  ).map(([rotulo, chave]) => (
                    <tr key={chave} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                      <td className="mono" style={{ padding: '6px 8px' }}>{rotulo}</td>
                      <td className="mono" style={{ textAlign: 'right', padding: '6px 8px' }}>
                        {estado.previaMergeModoB!.resumoMerge.contadoresAntesDepois.antes[chave]}
                      </td>
                      <td className="mono" style={{ textAlign: 'right', padding: '6px 8px', fontWeight: 600 }}>
                        {estado.previaMergeModoB!.resumoMerge.contadoresAntesDepois.depois[chave]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
