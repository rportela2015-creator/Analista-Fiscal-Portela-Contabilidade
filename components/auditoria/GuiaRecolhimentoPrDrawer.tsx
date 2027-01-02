'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  INSTRUCAO_PORTAL_PAGAMENTOS_PR,
  montarCamposDinamicosGrPr,
  URL_INSTRUCOES_GRPR_SEFA_PR,
  URL_PORTAL_GNRE_NACIONAL,
  URL_RECEITA_PR,
  type ModalidadeRecolhimentoGrPr,
} from '@/lib/fiscal/guia-grpr-campos';
import { gerarEspelhoConferenciaGrPrHtml } from '@/lib/fiscal/guia-grpr-espelho-html';
import type { DemonstrativoIncidenciasNfe, GuiaRecolhimentoConsolidada } from '@/lib/types/demonstrativo-incidencias';
import GuiaGnreWebservicePanel from './GuiaGnreWebservicePanel';

export interface GuiaRecolhimentoPrDrawerProps {
  aberto: boolean;
  onFechar: () => void;
  guia: GuiaRecolhimentoConsolidada | null;
  demonstrativo: DemonstrativoIncidenciasNfe | null;
  dataEntradaFisicaPR?: string;
  onAlterarDataEntradaFisicaPR?: (novaDataIso: string) => void;
  codigoMunicipioPadrao?: string;
  empresaCodigoMunicipioIbge?: string;
  empresaMunicipio?: string;
  empresaUf?: string;
  empresaId?: string;
  empresaCnpj?: string;
  empresaInscricaoEstadual?: string;
  feriadosMunicipaisDdMm?: string[];
  destinatarioXmlCMun?: string;
  destinatarioXmlXMun?: string;
  dataReferenciaHoje?: string;
}

const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const CAMPOS_COM_COPIAR = new Set(['01', '02', '03', '04', '05', '07', '09']);

async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch { /* fallback abaixo */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = texto; ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

export default function GuiaRecolhimentoPrDrawer({
  aberto, onFechar, guia, demonstrativo, dataEntradaFisicaPR = '', onAlterarDataEntradaFisicaPR,
  codigoMunicipioPadrao = '', empresaCodigoMunicipioIbge, empresaMunicipio, empresaUf,
  empresaId, empresaCnpj, empresaInscricaoEstadual, feriadosMunicipaisDdMm,
  destinatarioXmlCMun, destinatarioXmlXMun, dataReferenciaHoje,
}: GuiaRecolhimentoPrDrawerProps) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const [abaAtiva, setAbaAtiva] = useState<'grpr' | 'gnre'>('grpr');
  const [modalidade, setModalidade] = useState<ModalidadeRecolhimentoGrPr>('POR_OPERACAO');
  const [codigoManual, setCodigoManual] = useState<string>('');
  const [cMunOverride, setCMunOverride] = useState<string>(codigoMunicipioPadrao);
  const [dataLocal, setDataLocal] = useState<string>(dataEntradaFisicaPR);
  const [itensSelecionados, setItensSelecionados] = useState<number[]>([]);
  const [cnpjConfirmado, setCnpjConfirmado] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');

  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const tabGrprRef = useRef<HTMLButtonElement | null>(null);
  const tabGnreRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onFecharRef = useRef(onFechar);
  const lastGuiaKeyRef = useRef<string>('');
  onFecharRef.current = onFechar;

  const guiaKey = guia && demonstrativo
    ? `${demonstrativo.chaveAcesso || demonstrativo.numeroNota || ''}|${guia.cnpjObrigado}|${guia.tributo}|${guia.documento}|${guia.itensAbrangidos.join(',')}`
    : '';
  const modDefault: ModalidadeRecolhimentoGrPr = demonstrativo?.crtDestinatario === '1' ? 'POR_APURACAO_DESTDA' : 'POR_OPERACAO';

  useEffect(() => {
    if (!aberto) { lastGuiaKeyRef.current = ''; return; }
    if (!guia || lastGuiaKeyRef.current === guiaKey) return;
    lastGuiaKeyRef.current = guiaKey;
    setAbaAtiva('grpr');
    setModalidade(modDefault);
    setCodigoManual('');
    setCMunOverride(codigoMunicipioPadrao);
    setItensSelecionados([...guia.itensAbrangidos]);
    setCnpjConfirmado(false);
    setFeedback('');
  }, [aberto, guia, guiaKey, modDefault, codigoMunicipioPadrao]);

  useEffect(() => { setDataLocal(dataEntradaFisicaPR); }, [dataEntradaFisicaPR]);
  useEffect(() => { setCMunOverride(codigoMunicipioPadrao); }, [codigoMunicipioPadrao]);

  useEffect(() => {
    if (!aberto) return;
    const HtmlEl = typeof window !== 'undefined' ? window.HTMLElement : undefined;
    openerRef.current = HtmlEl && document.activeElement instanceof HtmlEl ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus();
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { ev.preventDefault(); onFecharRef.current(); return; }
      if (ev.key === 'Tab' && panelRef.current) {
        const els = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SEL))
          .filter((el) => !el.closest('[hidden]'));
        if (els.length === 0) return;
        const first = els[0]; const last = els[els.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); document.body.style.overflow = prevOverflow; openerRef.current?.focus(); };
  }, [aberto]);

  const resultado = useMemo(() => {
    if (!guia || !demonstrativo) return null;
    return montarCamposDinamicosGrPr({
      guia, demonstrativo, modalidade, codigoReceitaManual: codigoManual, itensSelecionados,
      dataEntradaFisicaPR: dataLocal || undefined, dataReferenciaHoje,
      codigoMunicipioIbge: cMunOverride || undefined,
      empresaCodigoMunicipioIbge, empresaMunicipio, empresaUf,
      empresaCnpj, empresaInscricaoEstadual, feriadosMunicipaisDdMm,
      destinatarioXmlCMun, destinatarioXmlXMun, cnpjDivergenteConfirmado: cnpjConfirmado,
    });
  }, [guia, demonstrativo, modalidade, codigoManual, itensSelecionados, dataLocal, dataReferenciaHoje, cMunOverride, empresaCodigoMunicipioIbge, empresaMunicipio, empresaUf, empresaCnpj, empresaInscricaoEstadual, feriadosMunicipaisDdMm, destinatarioXmlCMun, destinatarioXmlXMun, cnpjConfirmado]);

  if (!aberto || !guia || !demonstrativo || !resultado) return null;

  const alternarItem = (nItem: number) =>
    setItensSelecionados((prev) => prev.includes(nItem) ? prev.filter((n) => n !== nItem) : [...prev, nItem].sort((a, b) => a - b));
  const handleAlterarData = (nova: string) => { setDataLocal(nova); onAlterarDataEntradaFisicaPR?.(nova); };
  const handleCopiar = async (valor: string, rotulo: string) => {
    const ok = await copiarTexto(valor);
    setFeedback(ok ? `${rotulo} copiado para a área de transferência.` : `Não foi possível copiar ${rotulo} automaticamente.`);
  };
  const handleBaixarEspelho = () => {
    const html = gerarEspelhoConferenciaGrPrHtml(resultado, {
      numeroNota: demonstrativo.numeroNota, serieNota: demonstrativo.serieNota,
      chaveAcesso: demonstrativo.chaveAcesso, razaoSocial: demonstrativo.destinatarioXml.razaoSocial,
      ufOrigem: demonstrativo.ufOrigem, ufDestino: demonstrativo.ufDestino,
    });
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const numSeg = String(demonstrativo.numeroNota || 'sn').replace(/[^a-zA-Z0-9_-]/g, '') || 'sn';
    const tribSeg = guia.tributo.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const a = document.createElement('a');
    a.href = url; a.download = `espelho-grpr-nfe-${numSeg}-${tribSeg}.html`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
    setFeedback('Espelho de conferência HTML gerado para impressão.');
  };

  const c = resultado.campos;
  const camposTabela: Array<[string, string, string]> = [
    ['01', 'Código da Receita', c.campo01CodigoReceita],
    ['02', 'Data de Vencimento', c.campo02DataVencimento],
    ['03', 'CAD/ICMS/PR (IE)', c.campo03CadIcms],
    ['04', 'CNPJ/CPF (XML)', c.campo04DocumentoIdentificacao],
    ['05', 'Período de Referência', c.campo05PeriodoReferencia],
    ['06', 'Número do Documento', c.campo06NumeroDocumento],
    ['07', 'Cód. Município (Anexo II)', c.campo07CodigoMunicipio],
    ['08', 'Cód. Produto (Anexo III/VI)', c.campo08CodigoProduto],
    ['09', 'Valor da Receita', c.campo09ValorReceita],
    ['10', 'Valor da Multa', c.campo10ValorMulta],
    ['11', 'Acréscimo Financeiro', c.campo11AcrescimoFinanceiro],
    ['12', 'Valor dos Juros', c.campo12ValorJuros],
    ['13', 'Total a Recolher', c.campo13TotalRecolher],
  ];
  const bloqueios = resultado.bloqueios.filter((b) => b.severidade === 'BLOQUEANTE');
  const alertas = resultado.bloqueios.filter((b) => b.severidade === 'ALERTA');
  const valorCampo07Input = cMunOverride || (/^\d{7}$/.test(c.campo07CodigoMunicipio) ? c.campo07CodigoMunicipio : '');

  const handleTabKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      ev.preventDefault();
      const prox = abaAtiva === 'grpr' ? 'gnre' : 'grpr';
      setAbaAtiva(prox);
      (prox === 'gnre' ? tabGnreRef.current : tabGrprRef.current)?.focus();
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      setAbaAtiva('grpr');
      tabGrprRef.current?.focus();
    } else if (ev.key === 'End') {
      ev.preventDefault();
      setAbaAtiva('gnre');
      tabGnreRef.current?.focus();
    }
  };

  return (
    <div className="st-grpr-root">
      <div className="st-grpr-backdrop" onClick={onFechar} aria-hidden="true" />
      <div className="st-grpr-container">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="grpr-drawer" className="st-grpr-panel">
          <header className="st-grpr-header">
            <div>
              <h3 id={titleId} className="st-grpr-title">Emissão Assistida GR-PR — {guia.rotuloTributo}</h3>
              <p className="st-grpr-sub">NPF REPR nº 37/2026 (revoga/substitui NPF nº 073/2010) · Sem código de barras oficial</p>
            </div>
            <button ref={closeBtnRef} type="button" onClick={onFechar} className="st-grpr-btn" aria-label="Fechar painel GR-PR">Fechar</button>
          </header>

          <div role="tablist" aria-label="Modalidade de emissão da guia" onKeyDown={handleTabKeyDown} className="st-grpr-tablist">
            <button ref={tabGrprRef} type="button" role="tab" id={`${baseId}-tab-grpr`} data-testid="grpr-tab-assistida" tabIndex={abaAtiva === 'grpr' ? 0 : -1} aria-selected={abaAtiva === 'grpr'} aria-controls={`${baseId}-panel-grpr`} onClick={() => setAbaAtiva('grpr')} className={`st-grpr-tab ${abaAtiva === 'grpr' ? 'is-active' : ''}`}>1. GR-PR Assistida (PIX · SEFA/PR)</button>
            <button ref={tabGnreRef} type="button" role="tab" id={`${baseId}-tab-gnre`} data-testid="grpr-tab-gnre" tabIndex={abaAtiva === 'gnre' ? 0 : -1} aria-selected={abaAtiva === 'gnre'} aria-controls={`${baseId}-panel-gnre`} onClick={() => setAbaAtiva('gnre')} className={`st-grpr-tab ${abaAtiva === 'gnre' ? 'is-active' : ''}`}>2. GNRE WebService (e-CNPJ A1)</button>
          </div>

          <div className="st-grpr-body">
            <div id={`${baseId}-panel-gnre`} role="tabpanel" aria-labelledby={`${baseId}-tab-gnre`} hidden={abaAtiva !== 'gnre'}>
              <GuiaGnreWebservicePanel guia={guia} demonstrativo={demonstrativo} resultado={resultado} guiaKey={guiaKey} empresaId={empresaId} cnpjDivergenteConfirmado={cnpjConfirmado} onFeedback={setFeedback} />
            </div>
            <div id={`${baseId}-panel-grpr`} role="tabpanel" aria-labelledby={`${baseId}-tab-grpr`} hidden={abaAtiva !== 'grpr'} className="st-grpr-gnre">
                {bloqueios.length > 0 && <div role="alert" className="st-grpr-alert st-grpr-alert-danger"><strong>Bloqueio para abertura do portal:</strong><ul>{bloqueios.map((b) => <li key={b.codigo}>{b.mensagem}</li>)}</ul></div>}
                {alertas.length > 0 && <div role="status" aria-live="polite" className="st-grpr-alert st-grpr-alert-warn"><strong>Avisos fiscais:</strong><ul>{alertas.map((a) => <li key={a.codigo}>{a.mensagem}</li>)}</ul></div>}

                <section className="st-grpr-section" aria-label="1. Modalidade, Data e Guarda CNPJ">
                  <h4 className="st-grpr-section-title">1. Modalidade, Data de Entrada &amp; Identidade</h4>
                  <div className="st-grpr-grid">
                    <div>
                      <label htmlFor={`${baseId}-mod`} className="st-grpr-label">Modalidade / Código de Referência</label>
                      <select id={`${baseId}-mod`} data-testid="grpr-select-modalidade" value={modalidade} onChange={(e) => setModalidade(e.target.value as ModalidadeRecolhimentoGrPr)} className="st-grpr-input">
                        {resultado.modalidadesPermitidas.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor={`${baseId}-data`} className="st-grpr-label">Data Entrada Física no PR</label>
                      <input id={`${baseId}-data`} data-testid="grpr-input-data-entrada" type="date" value={dataLocal} onChange={(e) => handleAlterarData(e.target.value)} className="st-grpr-input" />
                    </div>
                    <div>
                      <label htmlFor={`${baseId}-cmun`} className="st-grpr-label">Município IBGE (Campo 07)</label>
                      <input id={`${baseId}-cmun`} data-testid="grpr-input-cmun" type="text" inputMode="numeric" maxLength={7} value={valorCampo07Input} onChange={(e) => setCMunOverride(e.target.value.replace(/\D/g, '').slice(0, 7))} placeholder="Ex.: 4120606" className="st-grpr-input mono" />
                      <span className="st-grpr-selo" data-testid="grpr-selo-municipio">{resultado.seloMunicipioIbge}</span>
                    </div>
                    {modalidade === 'MANUAL' && (
                      <div>
                        <label htmlFor={`${baseId}-codman`} className="st-grpr-label">Código de Receita Manual</label>
                        <input id={`${baseId}-codman`} type="text" maxLength={12} value={codigoManual} onChange={(e) => setCodigoManual(e.target.value)} placeholder="Ex.: 1015 ou 503-7" className="st-grpr-input mono" />
                      </div>
                    )}
                  </div>
                  {resultado.divergenciaCnpj && (
                    <label htmlFor={`${baseId}-cnpj-ok`} className="st-grpr-check-row">
                      <input id={`${baseId}-cnpj-ok`} data-testid="grpr-checkbox-cnpj-divergente" type="checkbox" checked={cnpjConfirmado} onChange={(e) => setCnpjConfirmado(e.target.checked)} />
                      <span>Confirmo que a guia será preparada no CNPJ legalmente obrigado do XML (<strong className="mono">{c.campo04DocumentoIdentificacao}</strong>).</span>
                    </label>
                  )}
                </section>

                <section className="st-grpr-section" aria-label="2. Itens Abrangidos">
                  <h4 className="st-grpr-section-title">2. Itens Abrangidos ({resultado.itensSelecionados.length}/{guia.itensAbrangidos.length})</h4>
                  <div className="st-grpr-items">
                    {guia.itensAbrangidos.map((nItem) => {
                      const item = demonstrativo.itens.find((i) => i.nItem === nItem);
                      const chkId = `${baseId}-item-${nItem}`;
                      return (
                        <label key={nItem} htmlFor={chkId} className="st-grpr-item-chip">
                          <input id={chkId} type="checkbox" checked={itensSelecionados.includes(nItem)} onChange={() => alternarItem(nItem)} />
                          <span className="mono">#{nItem}</span><span>{item?.cProd || 'Item'}</span>
                        </label>
                      );
                    })}
                  </div>
                </section>

                <section className="st-grpr-section" aria-label="3. Campos Oficiais GR-PR">
                  <h4 className="st-grpr-section-title">3. Campos Oficiais GR-PR (01 a 13 — NPF REPR nº 37/2026)</h4>
                  <table className="st-grpr-table">
                    <thead><tr><th scope="col">Nº</th><th scope="col">Campo</th><th scope="col" className="is-right">Valor</th></tr></thead>
                    <tbody>
                      {camposTabela.map(([num, label, val]) => (
                        <tr key={num}>
                          <th scope="row" className="mono">{num}</th>
                          <td>{label}</td>
                          <td className="mono tabular-nums is-right">
                            <div className="st-grpr-val-cell">
                              <strong>{val}</strong>
                              {CAMPOS_COM_COPIAR.has(num) && (
                                <button type="button" data-testid={`grpr-copiar-campo-${num}`} aria-label={`Copiar Campo ${num} — ${label}`} onClick={() => void handleCopiar(val, `Campo ${num}`)} className="st-grpr-copy-btn">Copiar</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="st-grpr-obs-row">
                    <p className="st-grpr-obs"><strong>Observações:</strong> {c.observacoes}</p>
                    <button type="button" data-testid="grpr-copiar-campo-obs" aria-label="Copiar Observações da GR-PR" onClick={() => void handleCopiar(c.observacoes, 'Observações')} className="st-grpr-copy-btn">Copiar</button>
                  </div>
                </section>

                <section className="st-grpr-section" aria-label="4. Próximos Passos">
                  <h4 className="st-grpr-section-title">4. Aviso &amp; Links Oficiais SEFA/PR</h4>
                  <p className="st-grpr-pix-hint">{INSTRUCAO_PORTAL_PAGAMENTOS_PR}</p>
                  <p className="st-grpr-note">{resultado.avisoObrigatorio}</p>
                  <div className="st-grpr-links">
                    <a href={URL_RECEITA_PR} target="_blank" rel="noopener noreferrer" className="st-grpr-link">Receita/PR (DeSTDA) ↗</a>
                    <a href={URL_PORTAL_GNRE_NACIONAL} target="_blank" rel="noopener noreferrer" className="st-grpr-link">Portal GNRE Nacional ↗</a>
                    <a href={URL_INSTRUCOES_GRPR_SEFA_PR} target="_blank" rel="noopener noreferrer" className="st-grpr-link">Instruções GR-PR ↗</a>
                  </div>
                </section>
              </div>
            <div aria-live="polite" className="st-grpr-feedback">{feedback}</div>
          </div>

          <footer className="st-grpr-footer">
            <button type="button" onClick={() => void handleCopiar(resultado.textoCopiarResumo, 'Resumo dos campos 01 a 13')} className="st-grpr-btn">Copiar Campos</button>
            <button type="button" onClick={handleBaixarEspelho} className="st-grpr-btn">Baixar Espelho HTML</button>
            {resultado.podeAbrirPortalOficial ? (
              <a href={resultado.urlDestino} target="_blank" rel="noopener noreferrer" data-testid="grpr-abrir-portal" className="st-grpr-btn st-grpr-btn-accent">Abrir Portal de Pagamentos PR ↗</a>
            ) : (
              <button type="button" disabled data-testid="grpr-abrir-portal-bloqueado" className="st-grpr-btn is-disabled">Portal GR-PR Bloqueado</button>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
}
