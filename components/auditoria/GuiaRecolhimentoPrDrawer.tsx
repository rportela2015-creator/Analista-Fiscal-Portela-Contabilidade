'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  montarCamposDinamicosGrPr,
  URL_INSTRUCOES_GRPR_SEFA_PR,
  URL_RECEITA_PR,
  type ModalidadeRecolhimentoGrPr,
} from '@/lib/fiscal/guia-grpr-campos';
import { gerarEspelhoConferenciaGrPrHtml } from '@/lib/fiscal/guia-grpr-espelho-html';
import type {
  DemonstrativoIncidenciasNfe,
  GuiaRecolhimentoConsolidada,
} from '@/lib/types/demonstrativo-incidencias';

export interface GuiaRecolhimentoPrDrawerProps {
  aberto: boolean;
  onFechar: () => void;
  guia: GuiaRecolhimentoConsolidada | null;
  demonstrativo: DemonstrativoIncidenciasNfe | null;
  dataEntradaFisicaPR?: string;
  onAlterarDataEntradaFisicaPR?: (novaDataIso: string) => void;
  codigoMunicipioPadrao?: string;
  dataReferenciaHoje?: string;
}

const FOCUSABLE_SEL =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function GuiaRecolhimentoPrDrawer({
  aberto,
  onFechar,
  guia,
  demonstrativo,
  dataEntradaFisicaPR = '',
  onAlterarDataEntradaFisicaPR,
  codigoMunicipioPadrao = '',
  dataReferenciaHoje,
}: GuiaRecolhimentoPrDrawerProps) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const modId = `${baseId}-modalidade`;
  const codManualId = `${baseId}-cod-manual`;
  const dataId = `${baseId}-data-entrada`;
  const cMunId = `${baseId}-cmun`;
  const cnpjChkId = `${baseId}-cnpj-ok`;

  const [modalidade, setModalidade] = useState<ModalidadeRecolhimentoGrPr>('POR_OPERACAO');
  const [codigoManual, setCodigoManual] = useState<string>('');
  const [cMunInput, setCMunInput] = useState<string>(codigoMunicipioPadrao);
  const [dataLocal, setDataLocal] = useState<string>(dataEntradaFisicaPR);
  const [itensSelecionados, setItensSelecionados] = useState<number[]>([]);
  const [cnpjConfirmado, setCnpjConfirmado] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>('');

  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onFecharRef = useRef(onFechar);
  const lastGuiaKeyRef = useRef<string>('');
  onFecharRef.current = onFechar;

  const guiaKey = guia && demonstrativo
    ? `${demonstrativo.chaveAcesso || demonstrativo.numeroNota || ''}|${guia.cnpjObrigado}|${guia.tributo}|${guia.documento}|${guia.itensAbrangidos.join(',')}`
    : '';
  const modDefault: ModalidadeRecolhimentoGrPr =
    demonstrativo?.crtDestinatario === '1' ? 'POR_APURACAO_DESTDA' : 'POR_OPERACAO';

  useEffect(() => {
    if (!aberto) {
      lastGuiaKeyRef.current = '';
      return;
    }
    if (!guia || lastGuiaKeyRef.current === guiaKey) return;
    lastGuiaKeyRef.current = guiaKey;
    setModalidade(modDefault);
    setCodigoManual('');
    setItensSelecionados([...guia.itensAbrangidos]);
    setCnpjConfirmado(false);
    setFeedback('');
  }, [aberto, guia, guiaKey, modDefault]);

  useEffect(() => { setDataLocal(dataEntradaFisicaPR); }, [dataEntradaFisicaPR]);
  useEffect(() => { setCMunInput(codigoMunicipioPadrao); }, [codigoMunicipioPadrao]);

  useEffect(() => {
    if (!aberto) return;
    const HtmlEl = typeof window !== 'undefined' ? window.HTMLElement : undefined;
    openerRef.current = HtmlEl && document.activeElement instanceof HtmlEl ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtnRef.current?.focus();
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onFecharRef.current();
        return;
      }
      if (ev.key === 'Tab' && panelRef.current) {
        const els = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SEL));
        if (els.length === 0) return;
        const first = els[0];
        const last = els[els.length - 1];
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      openerRef.current?.focus();
    };
  }, [aberto]);

  const resultado = useMemo(() => {
    if (!guia || !demonstrativo) return null;
    return montarCamposDinamicosGrPr({
      guia,
      demonstrativo,
      modalidade,
      codigoReceitaManual: codigoManual,
      itensSelecionados,
      dataEntradaFisicaPR: dataLocal || undefined,
      dataReferenciaHoje,
      codigoMunicipioIbge: cMunInput || undefined,
      cnpjDivergenteConfirmado: cnpjConfirmado,
    });
  }, [guia, demonstrativo, modalidade, codigoManual, itensSelecionados, dataLocal, dataReferenciaHoje, cMunInput, cnpjConfirmado]);

  if (!aberto || !guia || !demonstrativo || !resultado) return null;

  const alternarItem = (nItem: number) =>
    setItensSelecionados((prev) =>
      prev.includes(nItem) ? prev.filter((n) => n !== nItem) : [...prev, nItem].sort((a, b) => a - b)
    );

  const handleAlterarData = (nova: string) => {
    setDataLocal(nova);
    onAlterarDataEntradaFisicaPR?.(nova);
  };

  const handleCopiarResumo = async () => {
    let copiado = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(resultado.textoCopiarResumo);
        copiado = true;
      }
    } catch { /* fallback abaixo */ }
    if (!copiado) {
      try {
        const ta = document.createElement('textarea');
        ta.value = resultado.textoCopiarResumo;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copiado = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch { copiado = false; }
    }
    setFeedback(
      copiado
        ? 'Resumo dos campos 01 a 13 copiado para a área de transferência.'
        : 'Não foi possível copiar automaticamente; selecione o texto do espelho.'
    );
  };

  const handleBaixarEspelho = () => {
    const html = gerarEspelhoConferenciaGrPrHtml(resultado, {
      numeroNota: demonstrativo.numeroNota,
      serieNota: demonstrativo.serieNota,
      chaveAcesso: demonstrativo.chaveAcesso,
      razaoSocial: demonstrativo.destinatarioXml.razaoSocial,
      ufOrigem: demonstrativo.ufOrigem,
      ufDestino: demonstrativo.ufDestino,
    });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const numSeg = String(demonstrativo.numeroNota || 'sn').replace(/[^a-zA-Z0-9_-]/g, '') || 'sn';
    const tribSeg = guia.tributo.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const a = document.createElement('a');
    a.href = url;
    a.download = `espelho-grpr-nfe-${numSeg}-${tribSeg}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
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

  return (
    <div className="st-grpr-root">
      <div className="st-grpr-backdrop" onClick={onFechar} aria-hidden="true" />
      <div className="st-grpr-container">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="grpr-drawer" className="st-grpr-panel">
          <header className="st-grpr-header">
            <div>
              <h3 id={titleId} className="st-grpr-title">Emissão Assistida GR-PR — {guia.rotuloTributo}</h3>
              <p className="st-grpr-sub">Espelho de conferência (NPF nº 073/2010) · Sem código de barras oficial</p>
            </div>
            <button ref={closeBtnRef} type="button" onClick={onFechar} className="st-grpr-btn" aria-label="Fechar painel GR-PR">Fechar</button>
          </header>

          <div className="st-grpr-body">
            {bloqueios.length > 0 && (
              <div role="alert" className="st-grpr-alert st-grpr-alert-danger">
                <strong>Bloqueio para abertura do portal:</strong>
                <ul>{bloqueios.map((b) => <li key={b.codigo}>{b.mensagem}</li>)}</ul>
              </div>
            )}
            {alertas.length > 0 && (
              <div role="status" aria-live="polite" className="st-grpr-alert st-grpr-alert-warn">
                <strong>Avisos fiscais:</strong>
                <ul>{alertas.map((a) => <li key={a.codigo}>{a.mensagem}</li>)}</ul>
              </div>
            )}

            <section className="st-grpr-section" aria-label="1. Modalidade, Data e Guarda CNPJ">
              <h4 className="st-grpr-section-title">1. Modalidade, Data de Entrada &amp; Identidade</h4>
              <div className="st-grpr-grid">
                <div>
                  <label htmlFor={modId} className="st-grpr-label">Modalidade / Código de Referência</label>
                  <select id={modId} data-testid="grpr-select-modalidade" value={modalidade} onChange={(e) => setModalidade(e.target.value as ModalidadeRecolhimentoGrPr)} className="st-grpr-input">
                    {resultado.modalidadesPermitidas.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={dataId} className="st-grpr-label">Data Entrada Física no PR</label>
                  <input id={dataId} data-testid="grpr-input-data-entrada" type="date" value={dataLocal} onChange={(e) => handleAlterarData(e.target.value)} className="st-grpr-input" />
                </div>
                <div>
                  <label htmlFor={cMunId} className="st-grpr-label">Município IBGE (Campo 07)</label>
                  <input id={cMunId} type="text" inputMode="numeric" maxLength={7} value={cMunInput} onChange={(e) => setCMunInput(e.target.value.replace(/\D/g, '').slice(0, 7))} placeholder="Ex.: 4106902" className="st-grpr-input mono" />
                </div>
                {modalidade === 'MANUAL' && (
                  <div>
                    <label htmlFor={codManualId} className="st-grpr-label">Código de Receita Manual</label>
                    <input id={codManualId} type="text" maxLength={12} value={codigoManual} onChange={(e) => setCodigoManual(e.target.value)} placeholder="Ex.: 1015 ou 503-7" className="st-grpr-input mono" />
                  </div>
                )}
              </div>
              {resultado.divergenciaCnpj && (
                <label htmlFor={cnpjChkId} className="st-grpr-check-row">
                  <input id={cnpjChkId} data-testid="grpr-checkbox-cnpj-divergente" type="checkbox" checked={cnpjConfirmado} onChange={(e) => setCnpjConfirmado(e.target.checked)} />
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
                      <span className="mono">#{nItem}</span>
                      <span>{item?.cProd || 'Item'}</span>
                    </label>
                  );
                })}
              </div>
            </section>

            <section className="st-grpr-section" aria-label="3. Campos Oficiais GR-PR">
              <h4 className="st-grpr-section-title">3. Campos Oficiais GR-PR (01 a 13 — NPF nº 073/2010)</h4>
              <table className="st-grpr-table">
                <thead>
                  <tr>
                    <th scope="col">Nº</th>
                    <th scope="col">Campo</th>
                    <th scope="col" className="is-right">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {camposTabela.map(([num, label, val]) => (
                    <tr key={num}>
                      <th scope="row" className="mono">{num}</th>
                      <td>{label}</td>
                      <td className="mono tabular-nums is-right"><strong>{val}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="st-grpr-obs"><strong>Observações:</strong> {c.observacoes}</p>
            </section>

            <section className="st-grpr-section" aria-label="4. Próximos Passos">
              <h4 className="st-grpr-section-title">4. Aviso &amp; Links Oficiais SEFA/PR</h4>
              <p className="st-grpr-note">{resultado.avisoObrigatorio}</p>
              <div className="st-grpr-links">
                <a href={URL_RECEITA_PR} target="_blank" rel="noopener noreferrer" className="st-grpr-link">Receita/PR</a>
                <a href={URL_INSTRUCOES_GRPR_SEFA_PR} target="_blank" rel="noopener noreferrer" className="st-grpr-link">Instruções GR-PR</a>
              </div>
            </section>
            <div aria-live="polite" className="st-grpr-feedback">{feedback}</div>
          </div>

          <footer className="st-grpr-footer">
            <button type="button" onClick={() => void handleCopiarResumo()} className="st-grpr-btn">Copiar Campos</button>
            <button type="button" onClick={handleBaixarEspelho} className="st-grpr-btn">Baixar Espelho HTML</button>
            {resultado.podeAbrirPortalOficial ? (
              <a href={resultado.urlDestino} target="_blank" rel="noopener noreferrer" data-testid="grpr-abrir-portal" className="st-grpr-btn st-grpr-btn-accent">Abrir Portal GR-PR ↗</a>
            ) : (
              <button type="button" disabled data-testid="grpr-abrir-portal-bloqueado" className="st-grpr-btn is-disabled">Portal GR-PR Bloqueado</button>
            )}
          </footer>
        </div>
      </div>
    </div>
  );
}
