'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';

interface MetadadosCertUi {
  titular: string;
  cnpjCertificado: string | null;
  emissor: string;
  validoDe: string;
  validoAte: string;
  diasRestantes: number;
  expirado: boolean;
  venceEmBreve: boolean;
  cnpjCompativelComEmpresa: boolean;
  matrizFilial: boolean;
  origemChaveCriptografia: 'ENV_MASTER_KEY' | 'LOCAL_VAULT_KEY';
}

export interface EmpresaCertificadoA1CardProps {
  empresaId: string;
  empresaCnpj: string;
}

function fmtDataBr(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('pt-BR');
}

function fmtCnpj(raw?: string | null): string {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (d.length !== 14) return raw || 'Não identificado';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export default function EmpresaCertificadoA1Card({ empresaId, empresaCnpj }: EmpresaCertificadoA1CardProps) {
  const baseId = useId();
  const [meta, setMeta] = useState<MetadadosCertUi | null>(null);
  const [carregando, setCarregando] = useState<boolean>(false);
  const [enviando, setEnviando] = useState<boolean>(false);
  const [pfxFile, setPfxFile] = useState<File | null>(null);
  const [senha, setSenha] = useState<string>('');
  const [permitirFilial, setPermitirFilial] = useState<boolean>(false);
  const [confirmarRemover, setConfirmarRemover] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  const carregar = useCallback(async (isAtivo?: () => boolean) => {
    if (!empresaId) return;
    setCarregando(true);
    try {
      const r = await fetch(`/api/empresas/${encodeURIComponent(empresaId)}/certificado`, { cache: 'no-store' });
      const data = await r.json();
      if (isAtivo && !isAtivo()) return;
      setMeta(r.ok && data?.configurado ? (data.metadados as MetadadosCertUi) : null);
    } catch {
      if (isAtivo && !isAtivo()) return;
      setMeta(null);
    } finally {
      if (!isAtivo || isAtivo()) setCarregando(false);
    }
  }, [empresaId]);

  useEffect(() => {
    let ativo = true;
    setFeedback(null);
    setConfirmarRemover(false);
    setPfxFile(null);
    setSenha('');
    setPermitirFilial(false);
    void carregar(() => ativo);
    return () => { ativo = false; };
  }, [carregar]);

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pfxFile || !senha) {
      setFeedback({ tipo: 'erro', texto: 'Selecione o arquivo .pfx/.p12 e informe a senha.' });
      return;
    }
    setEnviando(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.append('certificadoPfx', pfxFile);
      fd.append('passphrase', senha);
      fd.append('permitirMatrizFilial', String(permitirFilial));
      const r = await fetch(`/api/empresas/${encodeURIComponent(empresaId)}/certificado`, { method: 'POST', body: fd });
      const data = await r.json();
      if (!r.ok || !data.sucesso) {
        setFeedback({ tipo: 'erro', texto: data.erro || 'Falha ao validar/salvar certificado A1.' });
        return;
      }
      setMeta(data.metadados);
      setPfxFile(null);
      setFeedback({ tipo: 'ok', texto: 'Certificado digital A1 validado e armazenado com criptografia AES-256-GCM.' });
    } catch {
      setFeedback({ tipo: 'erro', texto: 'Erro de rede ao enviar certificado A1.' });
    } finally {
      setSenha('');
      setEnviando(false);
    }
  };

  const handleRemover = async () => {
    setEnviando(true);
    setFeedback(null);
    try {
      const r = await fetch(`/api/empresas/${encodeURIComponent(empresaId)}/certificado`, { method: 'DELETE' });
      if (!r.ok) {
        setFeedback({ tipo: 'erro', texto: 'Não foi possível remover o certificado.' });
        return;
      }
      setMeta(null);
      setConfirmarRemover(false);
      setFeedback({ tipo: 'ok', texto: 'Certificado A1 removido do cofre.' });
    } catch {
      setFeedback({ tipo: 'erro', texto: 'Erro de rede ao remover certificado.' });
    } finally {
      setEnviando(false);
    }
  };

  const statusClasse = !meta
    ? 'is-neutral'
    : meta.expirado
      ? 'is-danger'
      : meta.venceEmBreve
        ? 'is-warn'
        : 'is-ok';
  const statusTexto = !meta
    ? (carregando ? 'Verificando...' : 'Não configurado')
    : meta.expirado
      ? 'Expirado'
      : meta.venceEmBreve
        ? `Vence em breve (${meta.diasRestantes} dias)`
        : `Válido (${meta.diasRestantes} dias restantes)`;

  return (
    <section className="st-cert-card" aria-label="Certificado Digital A1 da Empresa" data-testid="empresa-cert-a1-card">
      <div className="st-cert-header">
        <div>
          <h4 className="st-cert-title">Certificado Digital A1 (e-CNPJ · Cofre AES-256-GCM)</h4>
          <p className="st-cert-sub">Empresa: <span className="mono">{fmtCnpj(empresaCnpj)}</span> · Reutilizado automaticamente no GNRE WebService</p>
        </div>
        <span className={`st-cert-badge ${statusClasse}`} data-testid="cert-a1-status">{statusTexto}</span>
      </div>

      {meta && (
        <div className="st-cert-meta">
          <div><span className="st-cert-k">Titular</span><strong>{meta.titular}</strong></div>
          <div>
            <span className="st-cert-k">CNPJ no Certificado</span>
            <strong className="mono">{fmtCnpj(meta.cnpjCertificado)}</strong>{' '}
            <span className={`st-cert-chip ${meta.cnpjCompativelComEmpresa ? 'is-ok' : 'is-warn'}`}>
              {meta.cnpjCompativelComEmpresa ? 'CNPJ compatível' : meta.matrizFilial ? 'Matriz/Filial' : 'Conferir CNPJ'}
            </span>
          </div>
          <div><span className="st-cert-k">Emissor</span><span>{meta.emissor}</span></div>
          <div><span className="st-cert-k">Validade</span><span className="mono">{fmtDataBr(meta.validoDe)} até {fmtDataBr(meta.validoAte)}</span></div>
          {meta.origemChaveCriptografia === 'LOCAL_VAULT_KEY' && (
            <p className="st-cert-note">Chave local de desenvolvimento ativa (<code>.vault.key</code>). Em produção, configure <code>CERT_VAULT_MASTER_KEY</code>.</p>
          )}
        </div>
      )}

      {feedback && (
        <div role={feedback.tipo === 'erro' ? 'alert' : 'status'} aria-live="polite" className={`st-cert-msg ${feedback.tipo === 'erro' ? 'is-danger' : 'is-ok'}`}>
          {feedback.texto}
        </div>
      )}

      <form onSubmit={handleSalvar} className="st-cert-form">
        <div className="st-cert-grid">
          <div>
            <label htmlFor={`${baseId}-pfx`} className="st-cert-label">Arquivo .pfx / .p12</label>
            <input id={`${baseId}-pfx`} data-testid="cert-a1-input-pfx" type="file" accept=".pfx,.p12" onChange={(e) => setPfxFile(e.target.files?.[0] ?? null)} className="st-cert-input" />
          </div>
          <div>
            <label htmlFor={`${baseId}-pwd`} className="st-cert-label">Senha do Certificado</label>
            <input id={`${baseId}-pwd`} data-testid="cert-a1-input-pwd" type="password" autoComplete="off" value={senha} onChange={(e) => setSenha(e.target.value)} className="st-cert-input" />
          </div>
        </div>
        <label htmlFor={`${baseId}-filial`} className="st-cert-check">
          <input id={`${baseId}-filial`} type="checkbox" checked={permitirFilial} onChange={(e) => setPermitirFilial(e.target.checked)} />
          <span>Permitir certificado de matriz/filial (mesma raiz CNPJ de 8 dígitos)</span>
        </label>
        <div className="st-cert-actions">
          <button type="submit" disabled={enviando} data-testid="cert-a1-btn-salvar" className="st-grpr-btn st-grpr-btn-accent">
            {enviando ? 'Validando...' : meta ? 'Substituir Certificado A1' : 'Validar e Salvar Certificado A1'}
          </button>
          {meta && !confirmarRemover && (
            <button type="button" onClick={() => setConfirmarRemover(true)} data-testid="cert-a1-btn-remover" className="st-grpr-btn">
              Remover Certificado
            </button>
          )}
          {meta && confirmarRemover && (
            <div className="st-cert-confirm">
              <span>Remover do cofre?</span>
              <button type="button" onClick={() => void handleRemover()} disabled={enviando} data-testid="cert-a1-btn-confirmar-remover" className="st-grpr-btn st-cert-danger-btn">Confirmar</button>
              <button type="button" onClick={() => setConfirmarRemover(false)} className="st-grpr-btn">Cancelar</button>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}
