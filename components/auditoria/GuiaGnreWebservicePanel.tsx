'use client';

import React, { useEffect, useId, useState } from 'react';
import {
  GNRE_RECEITAS_PR, REGEX_RECEITA_GNRE, sugerirReceitaGnrePr,
  type AmbienteGnre, type RetornoConfigUfGnre, type RetornoRecepcaoLoteGnre, type RetornoResultadoLoteGnre,
} from '@/lib/fiscal/gnre-xml-builder';
import type { ResultadoCamposGrPr } from '@/lib/fiscal/guia-grpr-campos';
import type { DemonstrativoIncidenciasNfe, GuiaRecolhimentoConsolidada } from '@/lib/types/demonstrativo-incidencias';

export interface GuiaGnreWebservicePanelProps {
  guia: GuiaRecolhimentoConsolidada;
  demonstrativo: DemonstrativoIncidenciasNfe;
  resultado: ResultadoCamposGrPr;
  guiaKey?: string;
  empresaId?: string;
  cnpjDivergenteConfirmado: boolean;
  onFeedback: (msg: string) => void;
}

interface StatusGnreUi {
  certificadoEnvConfigurado: boolean;
  certificadoEmpresaConfigurado: boolean;
  certificadoEmpresaMetadados: { titular?: string; validoAte?: string; diasRestantes?: number } | null;
  producaoHabilitada: boolean;
  exigeTokenApi: boolean;
}

async function copiarLinhaFallback(texto: string): Promise<boolean> {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(texto); return true; } } catch { /* fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = texto; ta.setAttribute('readonly', 'true'); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); document.body.removeChild(ta); return ok;
  } catch { return false; }
}

export default function GuiaGnreWebservicePanel({
  guia, demonstrativo, resultado, guiaKey, empresaId, cnpjDivergenteConfirmado, onFeedback,
}: GuiaGnreWebservicePanelProps) {
  const baseId = useId();
  const [statusWs, setStatusWs] = useState<StatusGnreUi>({
    certificadoEnvConfigurado: false, certificadoEmpresaConfigurado: false,
    certificadoEmpresaMetadados: null, producaoHabilitada: false, exigeTokenApi: false,
  });
  const [ambiente, setAmbiente] = useState<AmbienteGnre>('homologacao');
  const [receitaSel, setReceitaSel] = useState<string>(() => sugerirReceitaGnrePr(guia.tributo, demonstrativo.crtDestinatario));
  const [receitaManual, setReceitaManual] = useState<string>('');
  const [pfxFile, setPfxFile] = useState<File | null>(null);
  const [senhaPfx, setSenhaPfx] = useState<string>('');
  const [tokenApi, setTokenApi] = useState<string>('');
  const [carregando, setCarregando] = useState<boolean>(false);
  const [erro, setErro] = useState<string>('');
  const [configUf, setConfigUf] = useState<RetornoConfigUfGnre | null>(null);
  const [recepcao, setRecepcao] = useState<RetornoRecepcaoLoteGnre | null>(null);
  const [retornoLote, setRetornoLote] = useState<RetornoResultadoLoteGnre | null>(null);

  useEffect(() => {
    let ativo = true;
    const qs = empresaId ? `?empresaId=${encodeURIComponent(empresaId)}` : '';
    fetch(`/api/gnre/status${qs}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!ativo || !data) return;
        setStatusWs({
          certificadoEnvConfigurado: Boolean(data.certificadoEnvConfigurado),
          certificadoEmpresaConfigurado: Boolean(data.certificadoEmpresaConfigurado),
          certificadoEmpresaMetadados: data.certificadoEmpresaMetadados ?? null,
          producaoHabilitada: Boolean(data.producaoHabilitada),
          exigeTokenApi: Boolean(data.exigeTokenApi),
        });
      })
      .catch(() => { /* defaults seguros */ });
    return () => { ativo = false; };
  }, [empresaId]);

  useEffect(() => {
    setReceitaSel(sugerirReceitaGnrePr(guia.tributo, demonstrativo.crtDestinatario));
    setConfigUf(null); setRecepcao(null); setRetornoLote(null); setErro(''); setSenhaPfx(''); setPfxFile(null);
  }, [guiaKey, empresaId, guia.tributo, demonstrativo.crtDestinatario]);

  const receitaEfetiva = receitaSel === 'MANUAL' ? receitaManual.trim() : receitaSel;
  const receitaValida = REGEX_RECEITA_GNRE.test(receitaEfetiva);
  const bloqueadoCnpj = resultado.divergenciaCnpj && !cnpjDivergenteConfirmado;
  const podeEmitir = !bloqueadoCnpj && resultado.valorPrincipal > 0 && receitaValida && Boolean(resultado.dataVencimentoIso) && !carregando;
  const headersAuth = (): Record<string, string> => (tokenApi.trim() ? { Authorization: `Bearer ${tokenApi.trim()}` } : {});
  const anexarCredencial = (fd: FormData) => {
    if (pfxFile) fd.append('certificadoPfx', pfxFile);
    if (senhaPfx) fd.append('senhaPfx', senhaPfx);
    if (empresaId) fd.append('empresaId', empresaId);
  };

  const handleValidarConfigUf = async () => {
    if (!receitaValida) { setErro('Informe um código de receita GNRE válido (ex.: 10009-9).'); return; }
    setCarregando(true); setErro(''); setConfigUf(null);
    try {
      const fd = new FormData();
      fd.append('uf', 'PR'); fd.append('receita', receitaEfetiva); fd.append('ambiente', ambiente);
      anexarCredencial(fd);
      const res = await fetch('/api/gnre/config-uf', { method: 'POST', headers: headersAuth(), body: fd });
      const data = await res.json();
      if (!res.ok || !data.sucesso) { setErro(data.erro || 'Falha ao consultar ConfigUF.'); return; }
      setConfigUf(data.configUf);
      onFeedback('Regras ConfigUF do Paraná carregadas.');
    } catch { setErro('Erro de rede ao consultar ConfigUF GNRE.'); }
    finally { setSenhaPfx(''); setCarregando(false); }
  };

  const handleEmitir = async () => {
    if (!podeEmitir) return;
    setCarregando(true); setErro(''); setRecepcao(null); setRetornoLote(null);
    try {
      const fd = new FormData();
      fd.append('ambiente', ambiente); fd.append('ufFavorecida', 'PR'); fd.append('receita', receitaEfetiva);
      fd.append('cnpjObrigado', resultado.cnpjObrigado);
      const ieEnvio = /^\d+$/.test(resultado.campos.campo03CadIcms.replace(/\D/g, '')) ? resultado.campos.campo03CadIcms.replace(/\D/g, '') : '';
      if (ieEnvio) fd.append('ie', ieEnvio);
      fd.append('razaoSocial', resultado.razaoSocialContribuinte);
      if (/^\d{7}$/.test(resultado.campos.campo07CodigoMunicipio)) fd.append('municipioIbge', resultado.campos.campo07CodigoMunicipio);
      fd.append('numeroDocumento', demonstrativo.numeroNota || '1');
      fd.append('periodoReferencia', resultado.periodoReferencia);
      fd.append('dataVencimentoIso', resultado.dataVencimentoIso);
      fd.append('valorPrincipal', String(resultado.valorPrincipal));
      fd.append('divergenciaCnpj', String(resultado.divergenciaCnpj));
      fd.append('confirmouCnpjDivergente', String(cnpjDivergenteConfirmado));
      fd.append('consultarResultadoInicial', 'true');
      anexarCredencial(fd);
      const res = await fetch('/api/gnre/emitir', { method: 'POST', headers: headersAuth(), body: fd });
      const data = await res.json();
      if (!res.ok || !data.sucesso) { setErro(data.erro || 'Falha ao emitir GNRE.'); return; }
      setRecepcao(data.recepcao);
      if (data.resultado) setRetornoLote(data.resultado);
      if (data.consultaErro) setErro(`Lote recebido (recibo ${data.recepcao?.numeroRecibo}), mas consulta inicial falhou: ${data.consultaErro}`);
      const usaCofre = statusWs.certificadoEmpresaConfigurado && !pfxFile;
      const hint = !usaCofre && !statusWs.certificadoEnvConfigurado && pfxFile ? ' Reinforme a senha do certificado A1 para consultar o recibo.' : '';
      onFeedback(`Lote GNRE enviado — recibo ${data.recepcao?.numeroRecibo || 'recebido'}.${hint}`);
    } catch { setErro('Erro de rede ao transmitir lote GNRE.'); }
    finally { setSenhaPfx(''); setCarregando(false); }
  };

  const handleConsultarRecibo = async () => {
    if (!recepcao?.numeroRecibo) return;
    setCarregando(true); setErro('');
    try {
      const fd = new FormData();
      fd.append('ambiente', ambiente); fd.append('numeroRecibo', recepcao.numeroRecibo); fd.append('incluirPdfGuias', 'true');
      anexarCredencial(fd);
      const res = await fetch('/api/gnre/consultar', { method: 'POST', headers: headersAuth(), body: fd });
      const data = await res.json();
      if (!res.ok || !data.sucesso) { setErro(data.erro || 'Falha ao consultar recibo.'); return; }
      setRetornoLote(data.resultado);
      onFeedback(`Situação do recibo: ${data.resultado?.situacaoProcessamento || 'ok'}.`);
    } catch { setErro('Erro de rede ao consultar recibo GNRE.'); }
    finally { setSenhaPfx(''); setCarregando(false); }
  };

  const handleBaixarPdf = () => {
    if (!retornoLote?.pdfGuiasBase64) return;
    try {
      const bin = atob(retornoLote.pdfGuiasBase64.replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
        setErro('O conteúdo retornado pelo WebService não é um PDF válido (%PDF-).'); return;
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url; a.download = `gnre-pr-${String(demonstrativo.numeroNota || 'guia').replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
      onFeedback('PDF oficial da GNRE baixado.');
    } catch { setErro('Base64 do PDF retornado pela GNRE é inválido.'); }
  };

  const handleCopiarLinha = async () => {
    if (!retornoLote?.linhaDigitavel) return;
    const ok = await copiarLinhaFallback(retornoLote.linhaDigitavel);
    onFeedback(ok ? 'Linha digitável copiada.' : 'Não foi possível copiar a linha digitável automaticamente.');
  };

  const certAtivo = statusWs.certificadoEmpresaConfigurado || statusWs.certificadoEnvConfigurado;
  const valAteBr = statusWs.certificadoEmpresaMetadados?.validoAte
    ? new Date(statusWs.certificadoEmpresaMetadados.validoAte).toLocaleDateString('pt-BR')
    : '';

  const camposUpload = (
    <>
      <div className="st-grpr-grid">
        <div>
          <label htmlFor={`${baseId}-pfx`} className="st-grpr-label">Arquivo .pfx / .p12</label>
          <input id={`${baseId}-pfx`} data-testid="gnre-input-pfx" type="file" accept=".pfx,.p12" onChange={(e) => setPfxFile(e.target.files?.[0] ?? null)} className="st-grpr-input" />
        </div>
        <div>
          <label htmlFor={`${baseId}-pwd`} className="st-grpr-label">Senha do Certificado</label>
          <input id={`${baseId}-pwd`} type="password" autoComplete="off" value={senhaPfx} onChange={(e) => setSenhaPfx(e.target.value)} className="st-grpr-input" />
        </div>
      </div>
      <p className="st-grpr-note">Usado apenas em memória nesta transmissão; nunca armazenado em banco, storage ou logs.</p>
    </>
  );

  return (
    <div data-testid="gnre-ws-panel" className="st-grpr-gnre">
      <div className="st-grpr-alert st-grpr-alert-warn">
        <strong>Atenção:</strong> A GNRE no PR <strong>não aceita PIX</strong> — quitar na rede bancária conveniada. Para PIX no Paraná, utilize a aba <strong>1. GR-PR Assistida</strong>.
      </div>
      {bloqueadoCnpj && <div role="alert" className="st-grpr-alert st-grpr-alert-danger">Emissão bloqueada: CNPJ divergente do XML. Retorne à aba GR-PR ou marque a confirmação explícita antes de transmitir.</div>}
      {erro && <div role="alert" className="st-grpr-alert st-grpr-alert-danger">{erro}</div>}

      <section className="st-grpr-section" aria-label="Configuração WebService GNRE">
        <h4 className="st-grpr-section-title">1. Ambiente &amp; Código de Receita GNRE v2.00</h4>
        <div className="st-grpr-grid">
          <div>
            <label htmlFor={`${baseId}-amb`} className="st-grpr-label">Ambiente</label>
            <select id={`${baseId}-amb`} data-testid="gnre-select-ambiente" value={ambiente} onChange={(e) => setAmbiente(e.target.value as AmbienteGnre)} className="st-grpr-input">
              <option value="homologacao">Homologação (testegnre.pe.gov.br)</option>
              <option value="producao" disabled={!statusWs.producaoHabilitada}>Produção (gnre.pe.gov.br)</option>
            </select>
            {!statusWs.producaoHabilitada && <p className="st-grpr-note">Produção desabilitada — exige <code>ENABLE_GNRE_PRODUCAO=true</code> no servidor.</p>}
          </div>
          <div>
            <label htmlFor={`${baseId}-rec`} className="st-grpr-label">Código de Receita GNRE</label>
            <select id={`${baseId}-rec`} value={receitaSel} onChange={(e) => setReceitaSel(e.target.value)} className="st-grpr-input">
              {GNRE_RECEITAS_PR.map((r) => <option key={r.codigo} value={r.codigo}>{r.codigo} — {r.descricao}</option>)}
              <option value="MANUAL">Código Manual (XXXXX-X)</option>
            </select>
          </div>
          {receitaSel === 'MANUAL' && (
            <div>
              <label htmlFor={`${baseId}-rec-man`} className="st-grpr-label">Receita Manual (XXXXX-X)</label>
              <input id={`${baseId}-rec-man`} type="text" maxLength={7} value={receitaManual} onChange={(e) => setReceitaManual(e.target.value)} placeholder="10009-9" className="st-grpr-input mono" />
            </div>
          )}
          {statusWs.exigeTokenApi && (
            <div>
              <label htmlFor={`${baseId}-tok`} className="st-grpr-label">Token API GNRE</label>
              <input id={`${baseId}-tok`} type="password" autoComplete="off" value={tokenApi} onChange={(e) => setTokenApi(e.target.value)} className="st-grpr-input" />
            </div>
          )}
        </div>
        <div className="st-grpr-links">
          <button type="button" onClick={() => void handleValidarConfigUf()} disabled={carregando || !receitaValida} className="st-grpr-btn">Validar Regras no PR (ConfigUF)</button>
        </div>
        {configUf && <p role="status" className="st-grpr-note"><strong>ConfigUF PR ({configUf.codigoSituacao}):</strong> {configUf.descricaoSituacao || 'Consultado'} · Receitas: {configUf.receitas.length}.</p>}
      </section>

      <section className="st-grpr-section" aria-label="Certificado Digital A1">
        <h4 className="st-grpr-section-title">2. Certificado Digital A1 (e-CNPJ mTLS)</h4>
        {statusWs.certificadoEmpresaConfigurado ? (
          <>
            <p role="status" className="st-grpr-note" data-testid="gnre-cert-empresa-ativo">
              Certificado A1 da empresa ativa carregado (Aba 00{valAteBr ? ` · válido até ${valAteBr}` : ''}).
            </p>
            <details className="st-grpr-details"><summary className="st-grpr-link">Usar outro arquivo .pfx temporário</summary>{camposUpload}</details>
          </>
        ) : statusWs.certificadoEnvConfigurado ? (
          <>
            <p role="status" className="st-grpr-note">Certificado A1 do servidor disponível (variáveis de ambiente server-only).</p>
            <details className="st-grpr-details"><summary className="st-grpr-link">Usar outro arquivo .pfx temporário</summary>{camposUpload}</details>
          </>
        ) : camposUpload}
        <div className="st-grpr-links">
          <button type="button" data-testid="gnre-btn-emitir" disabled={!podeEmitir} onClick={() => void handleEmitir()} className={`st-grpr-btn ${podeEmitir ? 'st-grpr-btn-accent' : 'is-disabled'}`}>
            {carregando ? 'Transmitindo...' : 'Emitir GNRE via WebService'}
          </button>
          {recepcao?.numeroRecibo && <button type="button" onClick={() => void handleConsultarRecibo()} disabled={carregando} className="st-grpr-btn">Consultar Recibo ({recepcao.numeroRecibo})</button>}
        </div>
        {!certAtivo && <p className="st-grpr-note">Dica: salve o certificado A1 na Aba 00 para reutilizá-lo automaticamente aqui.</p>}
      </section>

      {retornoLote && (
        <section className="st-grpr-section" aria-label="Retorno GNRE" role="status" aria-live="polite">
          <h4 className="st-grpr-section-title">3. Retorno do Processamento ({retornoLote.situacaoProcessamento})</h4>
          <p className="st-grpr-note">{retornoLote.descricaoSituacao}</p>
          {retornoLote.linhaDigitavel && (
            <div className="st-grpr-val-cell">
              <span className="mono">{retornoLote.linhaDigitavel}</span>
              <button type="button" onClick={() => void handleCopiarLinha()} className="st-grpr-copy-btn" aria-label="Copiar linha digitável GNRE">Copiar</button>
            </div>
          )}
          {retornoLote.nossoNumero && <p className="st-grpr-note"><strong>Nosso Número:</strong> <span className="mono">{retornoLote.nossoNumero}</span></p>}
          {retornoLote.pdfGuiasBase64 && <button type="button" onClick={handleBaixarPdf} className="st-grpr-btn st-grpr-btn-accent">Baixar PDF Oficial da GNRE</button>}
          {retornoLote.rejeicoes.length > 0 && <ul className="st-grpr-note">{retornoLote.rejeicoes.map((rj, i) => <li key={`${rj.codigo}-${i}`}><strong>{rj.codigo}:</strong> {rj.descricao}</li>)}</ul>}
        </section>
      )}
    </div>
  );
}
