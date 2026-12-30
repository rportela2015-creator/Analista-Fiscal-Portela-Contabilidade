'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { KpiStrip, type KpiItemData } from '@/components/ui';
import { fmtBrlEstoque, fmtNumEstoque, toDecEstoque } from './estoque-cbs-formatters';
import type { CreditEstoqueEstadoHook } from './useCreditoEstoqueEstado';

export interface EstoqueConciliacaoSpedPanelProps {
  estado: CreditEstoqueEstadoHook;
}

type SubAbaConciliacao = 'blocoH' | 'ecd' | 'antiDuplo' | 'blocoK' | 'radarPuc';

const SUB_ABAS_ORDEM: readonly SubAbaConciliacao[] = [
  'blocoH',
  'ecd',
  'antiDuplo',
  'blocoK',
  'radarPuc',
];

const LIMITE_LINHAS_TABELA = 100;

export default function EstoqueConciliacaoSpedPanel({
  estado,
}: EstoqueConciliacaoSpedPanelProps) {
  // Hooks estritamente no topo absoluto antes de qualquer retorno condicional
  const uid = useId();
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const [arquivosSelecionados, setArquivosSelecionados] = useState<File[]>([]);
  const [aplicarBloqueioAntiDuplo, setAplicarBloqueioAntiDuplo] = useState<boolean>(false);
  const [aplicarEnriquecimentoH, setAplicarEnriquecimentoH] = useState<boolean>(false);
  const [aplicarSugestoesK, setAplicarSugestoesK] = useState<boolean>(false);
  const [reapurarApos, setReapurarApos] = useState<boolean>(false);
  const [responsavel, setResponsavel] = useState<string>('Contador Responsável');
  const [subAbaAtiva, setSubAbaAtiva] = useState<SubAbaConciliacao>('blocoH');
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  useEffect(() => {
    setArquivosSelecionados([]);
    setErroLocal(null);
    setSubAbaAtiva('blocoH');
  }, [estado.loteAtivoId]);

  const statusLote = String(estado.loteCompleto?.lote?.status_lote ?? 'RASCUNHO');
  const loteBloqueado = statusLote === 'APROVADO' || statusLote === 'TRANSMITIDO';
  const conciliacao = estado.ultimaConciliacaoSped;
  const executando = estado.acaoEmAndamento === 'CONCILIAR_SPED';

  const kpis: KpiItemData[] = useMemo(() => {
    if (!conciliacao) return [];
    const totalPuc = toDecEstoque(conciliacao.radarPuc.saldoPisRemanescente1100).plus(
      toDecEstoque(conciliacao.radarPuc.saldoCofinsRemanescente1500)
    );
    return [
      {
        id: 'kpi-bloco-h-diff',
        label: 'Bloco H × ERP (Dif.)',
        value: conciliacao.blocoH.diferencaTotal,
        formattedValue: fmtBrlEstoque(conciliacao.blocoH.diferencaTotal),
        trafficLight: toDecEstoque(conciliacao.blocoH.diferencaTotal).abs().greaterThan('0.01')
          ? 'warning'
          : 'success',
        subValue: conciliacao.blocoH.disponivel
          ? `${conciliacao.blocoH.qtdItensConciliados} conc. / ${conciliacao.blocoH.qtdDivergencias} div.`
          : 'Não enviado',
      },
      {
        id: 'kpi-ecd-diff',
        label: 'ECD I155 × COD_CTA (Dif.)',
        value: conciliacao.ecd.diferencaTotal,
        formattedValue: fmtBrlEstoque(conciliacao.ecd.diferencaTotal),
        trafficLight: toDecEstoque(conciliacao.ecd.diferencaTotal).abs().greaterThan('0.01')
          ? 'warning'
          : 'success',
        subValue: conciliacao.ecd.disponivel
          ? `${conciliacao.ecd.qtdContasAnalisadas} contas · ${fmtNumEstoque(conciliacao.ecd.itensSemCodCtaPercentual)}% sem CTA`
          : 'Não enviada',
      },
      {
        id: 'kpi-anti-duplo',
        label: 'Anti-Duplo Crédito (2024–2026)',
        value: conciliacao.antiDuploCredito.qtdAlertasBloqueio,
        formattedValue: `${conciliacao.antiDuploCredito.qtdAlertasBloqueio} alerta(s)`,
        trafficLight: conciliacao.antiDuploCredito.qtdAlertasBloqueio > 0 ? 'danger' : 'success',
        subValue: `CBS exposta: ${fmtBrlEstoque(conciliacao.antiDuploCredito.valorTotalExpostoCbs)}`,
      },
      {
        id: 'kpi-radar-puc',
        label: 'Radar PUC 1950/1959 (12/2026)',
        value: totalPuc.toFixed(2),
        formattedValue: fmtBrlEstoque(totalPuc),
        trafficLight: 'info',
        subValue: `Grupo 100: ${fmtBrlEstoque(conciliacao.radarPuc.saldoTotalGrupo100)} · 200/300: ${fmtBrlEstoque(conciliacao.radarPuc.saldoTotalGrupo200_300)}`,
      },
    ];
  }, [conciliacao]);

  async function handleExecutarConciliacao(e: React.FormEvent) {
    e.preventDefault();
    setErroLocal(null);
    if (arquivosSelecionados.length === 0) {
      setErroLocal('Selecione ao menos um arquivo SPED/ECD (.txt) antes de executar.');
      return;
    }
    const respLimpo = responsavel.trim();
    if (respLimpo.length < 2) {
      setErroLocal('Informe o responsável técnico pela conciliação (mín. 2 caracteres).');
      return;
    }

    await estado.conciliarArquivosSped(arquivosSelecionados, {
      aplicarBloqueioAntiDuploCredito: !loteBloqueado && aplicarBloqueioAntiDuplo,
      aplicarEnriquecimentoBlocoHErp: !loteBloqueado && aplicarEnriquecimentoH,
      aplicarSugestoesBlocoK: !loteBloqueado && aplicarSugestoesK,
      reapurarAposConciliar: !loteBloqueado && reapurarApos,
      responsavel: respLimpo,
    });
  }

  function handleSubTabKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const idx = SUB_ABAS_ORDEM.indexOf(subAbaAtiva);
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % SUB_ABAS_ORDEM.length;
    else if (e.key === 'ArrowLeft')
      nextIdx = (idx - 1 + SUB_ABAS_ORDEM.length) % SUB_ABAS_ORDEM.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = SUB_ABAS_ORDEM.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const alvo = SUB_ABAS_ORDEM[nextIdx];
      if (alvo) {
        setSubAbaAtiva(alvo);
        const tabs = tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
        tabs?.[nextIdx]?.focus();
      }
    }
  }

  return (
    <div className="st-sped-panel">
      <p className="st-sped-desc">
        Carregue arquivos oficiais <strong>EFD ICMS/IPI</strong> (Blocos H / K),{' '}
        <strong>ECD</strong> (I050 / I155) e <strong>EFD-Contribuições</strong> (C170 2024–2026 e
        saldos 1100 / 1500 para Radar PUC 1950 / 1959 conforme IN RFB nº 2.355/2026). Processamento
        100% determinístico em precisão fiscal decimal, sem dependência de IA externa.
      </p>

      {loteBloqueado && (
        <div
          role="status"
          aria-live="polite"
          className="st-sped-alert-warn"
        >
          <strong>Lote {statusLote}:</strong> Mutações automáticas sobre parcelas/composições estão
          bloqueadas (HTTP 409). Você ainda pode executar o cruzamento apenas para diagnóstico e
          emissão do Radar PUC.
        </div>
      )}

      <form onSubmit={handleExecutarConciliacao} className="st-sped-form">
        <div className="st-sped-grid">
          <div className="st-sped-field">
            <label
              htmlFor={`${uid}-files`}
              className="st-sped-label"
            >
              Arquivos SPED / ECD (.txt — máx. 15 MB/arquivo, 45 MB total)
            </label>
            <input
              id={`${uid}-files`}
              type="file"
              multiple
              accept=".txt,.TXT"
              onChange={(ev) => {
                const files = ev.target.files ? Array.from(ev.target.files) : [];
                setArquivosSelecionados(files);
                setErroLocal(null);
              }}
              className="st-sped-input"
            />
            {arquivosSelecionados.length > 0 && (
              <p className="st-sped-meta">
                {arquivosSelecionados.length} arquivo(s):{' '}
                {arquivosSelecionados.map((f) => f.name).join(', ')}
              </p>
            )}
          </div>

          <div className="st-sped-field">
            <label
              htmlFor={`${uid}-responsavel`}
              className="st-sped-label"
            >
              Responsável Técnico
            </label>
            <input
              id={`${uid}-responsavel`}
              type="text"
              value={responsavel}
              onChange={(ev) => setResponsavel(ev.target.value)}
              maxLength={120}
              className="st-sped-input"
            />
          </div>
        </div>

        <fieldset className="st-sped-fieldset">
          <legend className="st-sped-legend">
            Ações Opcionais de Aplicação no Lote (desativadas por padrão — anti-sobrescrita)
          </legend>
          <div className="st-sped-check-grid">
            <label
              htmlFor={`${uid}-chk-anti-duplo`}
              className="st-sped-check"
            >
              <input
                id={`${uid}-chk-anti-duplo`}
                type="checkbox"
                checked={!loteBloqueado && aplicarBloqueioAntiDuplo}
                disabled={loteBloqueado}
                onChange={(ev) => setAplicarBloqueioAntiDuplo(ev.target.checked)}
                className="st-sped-checkbox"
              />
              <span>Bloquear parcelas com crédito prévio (CST 50..56) no lote</span>
            </label>

            <label
              htmlFor={`${uid}-chk-enriq-h`}
              className="st-sped-check"
            >
              <input
                id={`${uid}-chk-enriq-h`}
                type="checkbox"
                checked={!loteBloqueado && aplicarEnriquecimentoH}
                disabled={loteBloqueado}
                onChange={(ev) => setAplicarEnriquecimentoH(ev.target.checked)}
                className="st-sped-checkbox"
              />
              <span>Enriquecer COD_CTA / IND_PROP pelo Bloco H (glosa automática apenas IND_PROP=2)</span>
            </label>

            <label
              htmlFor={`${uid}-chk-bloco-k`}
              className="st-sped-check"
            >
              <input
                id={`${uid}-chk-bloco-k`}
                type="checkbox"
                checked={!loteBloqueado && aplicarSugestoesK}
                disabled={loteBloqueado}
                onChange={(ev) => setAplicarSugestoesK(ev.target.checked)}
                className="st-sped-checkbox"
              />
              <span>Importar sugestões de BOM MP/Embalagem (01/02) do Bloco K</span>
            </label>

            <label
              htmlFor={`${uid}-chk-reapurar`}
              className="st-sped-check"
            >
              <input
                id={`${uid}-chk-reapurar`}
                type="checkbox"
                checked={!loteBloqueado && reapurarApos}
                disabled={loteBloqueado}
                onChange={(ev) => setReapurarApos(ev.target.checked)}
                className="st-sped-checkbox"
              />
              <span>Reapurar F150 e cronograma 12x automaticamente após aplicar</span>
            </label>
          </div>
        </fieldset>

        {erroLocal && (
          <div
            role="alert"
            aria-live="assertive"
            className="st-sped-alert-err"
          >
            {erroLocal}
          </div>
        )}

        <div className="st-sped-actions">
          <button
            type="submit"
            disabled={executando || !estado.loteAtivoId}
            className="st-sped-btn st-btn-secondary"
          >
            {executando ? 'Conciliando SPED/ECD...' : 'Executar Conciliação SPED/ECD'}
          </button>
          {conciliacao && (
            <span role="status" aria-live="polite" className="st-sped-status">
              Última execução: {conciliacao.executadoEm} · {conciliacao.arquivosProcessados.length}{' '}
              arquivo(s)
            </span>
          )}
        </div>
      </form>

      {conciliacao && (
        <div className="st-sped-results">
          <KpiStrip items={kpis} />

          {conciliacao.avisosGlobais.length > 0 && (
            <div className="st-sped-alert-warn">
              <strong>Avisos da Conciliação:</strong>
              <ul className="st-sped-list">
                {conciliacao.avisosGlobais.map((av, idx) => (
                  <li key={`${idx}-${av.slice(0, 24)}`}>{av}</li>
                ))}
              </ul>
            </div>
          )}

          <div
            ref={tabListRef}
            role="tablist"
            aria-label="Resultados da Conciliação SPED/ECD"
            onKeyDown={handleSubTabKeyDown}
            className="st-sped-tabs"
          >
            {(
              [
                ['blocoH', `Bloco H (${conciliacao.blocoH.itens.length})`],
                ['ecd', `ECD I155 (${conciliacao.ecd.contas.length})`],
                ['antiDuplo', `Anti-Duplo (${conciliacao.antiDuploCredito.qtdAlertasBloqueio})`],
                ['blocoK', `Bloco K BOM (${conciliacao.blocoK.qtdSugestoesValidas})`],
                ['radarPuc', `Radar PUC 1950/1959 (${conciliacao.radarPuc.previas1950.length})`],
              ] as const
            ).map(([chave, rotulo]) => {
              const ativo = subAbaAtiva === chave;
              return (
                <button
                  key={chave}
                  id={`${uid}-tab-${chave}`}
                  type="button"
                  role="tab"
                  aria-selected={ativo}
                  aria-controls={`${uid}-panel-${chave}`}
                  tabIndex={ativo ? 0 : -1}
                  onClick={() => setSubAbaAtiva(chave)}
                  className={`st-sped-tab ${ativo ? 'is-active' : ''}`}
                >
                  {rotulo}
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            id={`${uid}-panel-${subAbaAtiva}`}
            aria-labelledby={`${uid}-tab-${subAbaAtiva}`}
            tabIndex={0}
          >
            {subAbaAtiva === 'blocoH' && (
              <div className="st-sped-table-wrap">
                {conciliacao.blocoH.itens.length === 0 ? (
                  <p className="st-sped-desc">
                    Nenhum registro Bloco H (H010) conciliado nesta execução.
                  </p>
                ) : (
                  <>
                    <table className="st-sped-table">
                      <thead>
                        <tr>
                          <th scope="col">SKU</th>
                          <th scope="col">Status</th>
                          <th scope="col">Qtd ERP / H010</th>
                          <th scope="col">Valor ERP / H010</th>
                          <th scope="col">IND_PROP</th>
                          <th scope="col">Ação</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conciliacao.blocoH.itens.slice(0, LIMITE_LINHAS_TABELA).map((it) => (
                          <tr key={it.codItem}>
                            <td className="mono">{it.codItem}</td>
                            <td>
                              <span className={`badge ${it.status === 'CONCILIADO' ? 'ok' : 'amber'}`}>
                                {it.status}
                              </span>
                            </td>
                            <td className="tabular-nums">
                              {fmtNumEstoque(it.qtdErp, 2)} / {fmtNumEstoque(it.qtdBlocoH, 2)}
                            </td>
                            <td className="tabular-nums">
                              {fmtBrlEstoque(it.vlErp)} / {fmtBrlEstoque(it.vlBlocoH)}
                            </td>
                            <td className="mono">
                              {it.indPropErp ?? '-'} / {it.indPropBlocoH ?? '-'}
                            </td>
                            <td>{it.acaoRecomendada}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {conciliacao.blocoH.itens.length > LIMITE_LINHAS_TABELA && (
                      <p className="st-sped-meta">
                        Exibindo os primeiros {LIMITE_LINHAS_TABELA} de {conciliacao.blocoH.itens.length}{' '}
                        itens. Baixe o Dossiê ZIP (`divergencias_inventario.xlsx`) para a relação integral.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {subAbaAtiva === 'ecd' && (
              <div className="st-sped-table-wrap">
                {conciliacao.ecd.contas.length === 0 ? (
                  <p className="st-sped-desc">
                    Nenhum arquivo ECD (I155) conciliado nesta execução.
                  </p>
                ) : (
                  <>
                    <table className="st-sped-table">
                      <thead>
                        <tr>
                          <th scope="col">COD_CTA</th>
                          <th scope="col">Conta Contábil</th>
                          <th scope="col">Status</th>
                          <th scope="col">Saldo ECD I155</th>
                          <th scope="col">Soma Lote ERP</th>
                          <th scope="col">Diferença</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conciliacao.ecd.contas.slice(0, LIMITE_LINHAS_TABELA).map((c) => (
                          <tr key={c.codCta}>
                            <td className="mono">{c.codCta}</td>
                            <td>{c.ctaNome ?? '-'}</td>
                            <td>
                              <span className={`badge ${c.status === 'CONCILIADO' ? 'ok' : 'red'}`}>
                                {c.status}
                              </span>
                            </td>
                            <td className="tabular-nums">{fmtBrlEstoque(c.saldoEcdI155)}</td>
                            <td className="tabular-nums">{fmtBrlEstoque(c.saldoLoteErp)}</td>
                            <td className="tabular-nums">{fmtBrlEstoque(c.diferencaValor)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {conciliacao.ecd.contas.length > LIMITE_LINHAS_TABELA && (
                      <p className="st-sped-meta">
                        Exibindo as primeiras {LIMITE_LINHAS_TABELA} de {conciliacao.ecd.contas.length}{' '}
                        contas. Baixe o Dossiê ZIP (`conciliacao_contabil.xlsx`) para a relação integral.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {subAbaAtiva === 'antiDuplo' && (
              <div className="st-sped-table-wrap">
                {conciliacao.antiDuploCredito.simplesHibridoAdi10Aplicavel && (
                  <div className="st-sped-alert-info">
                    <strong>ADI RFB nº 10/2026:</strong> Lote em Simples Híbrido — optantes no
                    Simples Nacional em 2024–2026 eram dispensados de entregar EFD-Contribuições;
                    eventuais C170 com CST 50..56 aqui apontam períodos anteriores ou migração em curso.
                  </div>
                )}
                {conciliacao.antiDuploCredito.itens.length === 0 ? (
                  <p className="st-sped-desc">
                    Nenhum conflito de duplo aproveitamento (CST 50..56) detectado.
                  </p>
                ) : (
                  <>
                    <table className="st-sped-table">
                      <thead>
                        <tr>
                          <th scope="col">SKU</th>
                          <th scope="col">Chave NF-e</th>
                          <th scope="col">CST PIS/COFINS</th>
                          <th scope="col">CBS Exposta</th>
                          <th scope="col">Justificativa</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conciliacao.antiDuploCredito.itens
                          .slice(0, LIMITE_LINHAS_TABELA)
                          .map((a, idx) => (
                            <tr key={`${a.parcelaId ?? a.codItem}-${idx}`}>
                              <td className="mono">{a.codItem}</td>
                              <td className="mono">{a.chaveDocNfe ?? '-'}</td>
                              <td className="mono">
                                {a.cstPisEncontrado ?? '-'}/{a.cstCofinsEncontrado ?? '-'}
                              </td>
                              <td className="tabular-nums">{fmtBrlEstoque(a.vlSaldoCbsLote)}</td>
                              <td>{a.justificativa}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                    {conciliacao.antiDuploCredito.itens.length > LIMITE_LINHAS_TABELA && (
                      <p className="st-sped-meta">
                        Exibindo os primeiros {LIMITE_LINHAS_TABELA} de{' '}
                        {conciliacao.antiDuploCredito.itens.length} alertas. Consulte o Dossiê ZIP para
                        a relação integral.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {subAbaAtiva === 'blocoK' && (
              <div className="st-sped-table-wrap">
                {conciliacao.blocoK.sugestoes.length === 0 ? (
                  <p className="st-sped-desc">
                    Nenhuma sugestão de composição industrial (0210/K230/K235) gerada.
                  </p>
                ) : (
                  <>
                    <table className="st-sped-table">
                      <thead>
                        <tr>
                          <th scope="col">Acabado</th>
                          <th scope="col">Insumo</th>
                          <th scope="col">Tipo SPED</th>
                          <th scope="col">Fator (%)</th>
                          <th scope="col">Origem</th>
                          <th scope="col">Elegibilidade Art. 609</th>
                        </tr>
                      </thead>
                      <tbody>
                        {conciliacao.blocoK.sugestoes.slice(0, LIMITE_LINHAS_TABELA).map((s) => (
                          <tr key={`${s.codItemAcabado}::${s.codItemMp}`}>
                            <td className="mono">{s.codItemAcabado}</td>
                            <td className="mono">{s.codItemMp}</td>
                            <td>{s.tipoItemMp ?? '-'}</td>
                            <td className="tabular-nums">{fmtNumEstoque(s.fatorSugeridoPct, 4)}%</td>
                            <td>{s.origemRegistro}</td>
                            <td>
                              <span className={`badge ${s.aplicavelDiretamente ? 'ok' : 'red'}`}>
                                {s.aplicavelDiretamente ? 'MP/Embalagem Válida' : s.motivoDescarte}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {conciliacao.blocoK.sugestoes.length > LIMITE_LINHAS_TABELA && (
                      <p className="st-sped-meta">
                        Exibindo as primeiras {LIMITE_LINHAS_TABELA} de {conciliacao.blocoK.sugestoes.length}{' '}
                        sugestões do Bloco K.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {subAbaAtiva === 'radarPuc' && (
              <div className="st-sped-table-wrap">
                <div className="st-sped-alert-info">
                  <strong>{conciliacao.radarPuc.fundamentoLegal}</strong>
                  {conciliacao.radarPuc.avisosPreventivos.map((av, idx) => (
                    <div key={`${idx}-${av.slice(0, 20)}`} className="st-sped-meta">
                      • {av}
                    </div>
                  ))}
                </div>
                {conciliacao.radarPuc.previas1950.length === 0 ? (
                  <p className="st-sped-desc">
                    Nenhum saldo remanescente positivo encontrado nos registros 1100/1500.
                  </p>
                ) : (
                  <table className="st-sped-table">
                    <thead>
                      <tr>
                        <th scope="col">Tributo</th>
                        <th scope="col">Período</th>
                        <th scope="col">COD_CRED</th>
                        <th scope="col">Grupo Natureza</th>
                        <th scope="col">Saldo 1950</th>
                        <th scope="col">Prévia 1959 / Alerta</th>
                      </tr>
                    </thead>
                    <tbody>
                      {conciliacao.radarPuc.previas1950.map((p, idx) => (
                        <tr key={`${p.tributo}-${p.perApuCred}-${p.codCred}-${idx}`}>
                          <td className="mono">{p.tributo}</td>
                          <td className="mono">{p.perApuCred}</td>
                          <td className="mono">{p.codCred}</td>
                          <td>
                            <span
                              className={`badge ${
                                p.grupoNatureza === 'GRUPO_100_TRIBUTADO_NAO_DESONERADO'
                                  ? 'amber'
                                  : 'blue'
                              }`}
                            >
                              {p.grupoNatureza}
                            </span>
                          </td>
                          <td className="tabular-nums">{fmtBrlEstoque(p.vlCredDisp)}</td>
                          <td>{p.alertaNormativo ?? '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
